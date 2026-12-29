import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { CASE_STATES, type CaseState } from '@siris/contracts';
import { assertTransactionalWarehouseAccess } from '../../auth/data-scope.js';
import { lockScopedGrants } from '../../auth/scoped-permissions.js';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { BUSINESS_TIME_ZONE, isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { sourceReference, uuid } from '../../shared/identifiers.js';
import { evaluateInboundException } from '../exception/inbound-exception.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { readInboundObservations } from '../inbound/inbound-observations.repository.js';
import { access, caseChange, caseEvidenceSource, caseFields, evidenceIds, listPaging, mutateWorkflow, occurredAt, parseInput, readCase,
  readWorkflow, reason, recordCaseAction, requireEvidence, requireState, scopeQuery, timelineCursor, version, type CaseRow } from './workflow.js';

const kinds = z.enum(['DELIVERY_DELAY','QUANTITY_MISMATCH']);
const caseKinds = z.union([kinds, z.literal('DAMAGE')]);
const date = z.string().length(10).refine(isBusinessDate);
const assignableStates: readonly CaseState[] = ['OPEN', 'INVESTIGATING'];
const contactStates: readonly CaseState[] = ['INVESTIGATING', 'WAITING_RESPONSE', 'IN_RESOLUTION'];
const fields = z.object({ expected_version:version,reason });
const action = z.discriminatedUnion('action',[
  fields.extend({ action:z.literal('ASSIGN'),assignee_id:uuid,due_at:occurredAt.optional() }).strict(),
  fields.extend({ action:z.literal('CONTACT'),channel:z.enum(['PHONE','EMAIL','MEETING','OTHER']),
    supplier_reference:sourceReference.optional(),summary:reason,occurred_at:occurredAt,evidence_ids:evidenceIds.optional() }).strict(),
  fields.extend({ action:z.literal('START_RESOLUTION') }).strict(),
  fields.extend({ action:z.literal('REQUEST_RESPONSE') }).strict(),
  fields.extend({ action:z.literal('RESUME') }).strict(),
  fields.extend({ action:z.literal('SUBMIT_REVIEW'),review_lane:z.enum(['PHYSICAL','EVALUATION']),evidence_ids:evidenceIds }).strict(),
  fields.extend({ action:z.literal('RESOLVE'),evidence_ids:evidenceIds.optional() }).strict(),
  fields.extend({ action:z.literal('RETURN_TO_INVESTIGATION'),evidence_ids:evidenceIds.optional() }).strict(),
]);

function buyerMayAct(item: CaseRow, actorId: string, operation: z.infer<typeof action>['action']) {
  if (item.issue !== 'DAMAGE') {
    return item.owner_id === actorId || (operation !== 'ASSIGN' && item.assignee_id === actorId);
  }
  if (operation === 'ASSIGN') return item.assignee_id === null || item.assignee_id === actorId;
  return operation === 'CONTACT' && item.assignee_id === actorId;
}

export function createSupplierCasesRouter(deps: { getPool:()=>Pool; authenticate:RequestHandler; csrf:RequestHandler }) {
  const router=Router();
  const buyer=access('supplier.case.resolve');
  router.get('/supplier-cases',deps.authenticate,async (req,res,next) => {
    try {
      const q=parseInput(scopeQuery.extend({ ...listPaging, state:z.enum(CASE_STATES).optional(),issue:caseKinds.optional(),
        assignee_id:uuid.optional(),source_ref:sourceReference.optional(),from:date.optional(),to:date.optional() }).strict()
        .refine((item)=>!item.from||!item.to||item.from<=item.to),req.query);
      const hash=hashImportValue([q.warehouse_id,q.state,q.issue,q.assignee_id,q.source_ref,q.from,q.to]);
      const pos=q.cursor?readCursor(timelineCursor,q.cursor):null;
      requireState(!q.cursor || pos?.[1]===hash,'Cursor kasus tidak sesuai filter.');
      const data=await readWorkflow(deps.getPool(),req,['WAREHOUSE','PURCHASING','MANAGEMENT'],async (client,ctx) => {
        const {rows}=await client.query<CaseRow>(`SELECT ${caseFields} FROM resolution_cases c
          WHERE c.warehouse_id=$1 AND c.mode='UJI'
            AND ($2::text IS NULL OR c.state=$2) AND ($4::uuid IS NULL OR c.assignee_id=$4)
            AND (c.issue=$3::text OR ($3::text IS NULL AND c.issue IN ('DELIVERY_DELAY','QUANTITY_MISMATCH')))
            AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM inbound_references i
              WHERE i.warehouse_id=c.warehouse_id AND i.mode=c.mode AND i.source_ref=$5
                AND (i.id=c.inbound_id OR EXISTS (SELECT 1 FROM damage_reports d WHERE d.id=c.damage_report_id
                  AND d.inbound_id=i.id AND d.warehouse_id=c.warehouse_id AND d.mode=c.mode))))
            AND ($6::date IS NULL OR c.occurred_at>=($6::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
            AND ($7::date IS NULL OR c.occurred_at<(($7::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
            AND ($8::timestamptz IS NULL OR (c.updated_at,c.id)<($8::timestamptz,$9::uuid))
          ORDER BY c.updated_at DESC,c.id DESC LIMIT $10`,[ctx.warehouseId,q.state ?? null,q.issue ?? null,q.assignee_id ?? null,
          q.source_ref ?? null,q.from ?? null,q.to ?? null,pos?.[2] ?? null,pos?.[3] ?? null,q.limit+1]);
        const page=rows.slice(0,q.limit);
        const last=page.at(-1);
        return {items:page.map((row)=>ctx.actor.role==='MANAGEMENT'?{id:row.id,issue:row.issue,state:row.state,version:row.version,
          due_at:row.due_at,updated_at:row.updated_at}:row),next_cursor:rows.length>q.limit&&last?writeCursor([1,hash,last.updated_at,last.id]):null};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.get('/supplier-cases/:id',deps.authenticate,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const data=await readWorkflow(deps.getPool(),req,['WAREHOUSE','PURCHASING','MANAGEMENT'],async (client,ctx) => {
        const item=await readCase(client,ctx.warehouseId,id);
        const grants=ctx.actor.role==='PURCHASING'?[]:await lockScopedGrants(client,ctx.session,ctx.scope,false);
        if (ctx.actor.role==='MANAGEMENT' && (item.issue==='DAMAGE' || !grants.includes('supplier.case.verify_evaluation'))) {
          return { id:item.id,issue:item.issue,state:item.state,version:item.version,due_at:item.due_at,updated_at:item.updated_at,
            ...(item.issue==='DAMAGE' && grants.includes('damage.oversight.read') ? {damage_report_id:item.damage_report_id} : {}) };
        }
        const {rows:actions}=await client.query(`SELECT a.case_version,a.actor_id::text,a.action,a.reason,a.review_lane,a.occurred_at,
          s.channel,s.supplier_reference,s.summary,
          ARRAY(SELECT ev.evidence_id::text FROM case_action_evidence ev WHERE ev.case_id=a.case_id
            AND ev.case_version=a.case_version ORDER BY ev.evidence_id) AS evidence_ids
          FROM case_actions a LEFT JOIN supplier_case_contacts s ON s.case_id=a.case_id AND s.case_version=a.case_version
          WHERE a.case_id=$1 ORDER BY a.case_version DESC`,[id]);
        const latest=actions[0] as {review_lane?:'PHYSICAL'|'EVALUATION';actor_id?:string} | undefined;
        const reviewRole=latest?.review_lane==='PHYSICAL'?'WAREHOUSE':'MANAGEMENT';
        const reviewPermission=reviewRole==='WAREHOUSE'?'supplier.case.verify_physical':'supplier.case.verify_evaluation';
        const visible=ctx.actor.role==='WAREHOUSE'?actions.map(({channel:_channel,supplier_reference:_ref,summary:_summary,...event})=>{
          if (item.issue==='DAMAGE' && event.action==='RECORD_SUPPLIER_FOLLOW_UP') {
            const { reason: _reason, evidence_ids: _evidence, ...status }=event;
            return status;
          }
          return event;
        }):actions;
        const purchasing=ctx.actor.role==='PURCHASING';
        const assign=purchasing && assignableStates.includes(item.state) && buyerMayAct(item,ctx.actor.accountId,'ASSIGN');
        const contact=purchasing && contactStates.includes(item.state) && buyerMayAct(item,ctx.actor.accountId,'CONTACT');
        return { ...item, actions:visible,
          available_actions: { assign, contact,
            follow_up:item.issue==='DAMAGE'?(assign || contact):purchasing && buyerMayAct(item,ctx.actor.accountId,'CONTACT'),
            review: item.issue!=='DAMAGE' && item.state==='READY_FOR_REVIEW' && !!latest?.review_lane && reviewRole===ctx.actor.role &&
              grants.includes(reviewPermission) && latest.actor_id!==ctx.actor.accountId } };
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/supplier-cases',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const input=parseInput(z.object({ inbound_id:uuid,issue:kinds,reason,due_at:occurredAt.optional() }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.create',['SUPPLIER',hashImportValue(input)],async (client,ctx) => {
        await buyer(client,ctx);
        const {rows:[anchor]}=await client.query<{source_ref:string}>(`SELECT source_ref FROM inbound_references
          WHERE id=$1 AND warehouse_id=$2 AND mode='UJI'`,[input.inbound_id,ctx.warehouseId]);
        if (!anchor) throw new NotFoundError('Inbound UJI tidak ditemukan.');
        return anchor;
      },async (client,ctx,anchor) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[`inbound:UJI:${ctx.warehouseId}`,anchor.source_ref]);
        const {inputs:[facts]}=await readInboundObservations(client,ctx.warehouseId,jakartaBusinessDate(new Date()),{inboundId:input.inbound_id});
        requireState(facts,'Fakta inbound belum tersedia.');
        const finding=evaluateInboundException(facts);
        requireState(finding.final_exceptions.includes(input.issue==='DELIVERY_DELAY'?'delivery delay':'quantity mismatch') && finding.assessment.closing_at,
          'Kasus hanya untuk exception FINAL yang eligible.');
        const {rows:[created]}=await client.query<CaseRow>(`INSERT INTO resolution_cases(warehouse_id,mode,inbound_id,issue,owner_id,
          created_by,occurred_at,due_at) VALUES($1,'UJI',$2,$3,$4,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${caseFields}`,
          [ctx.warehouseId,input.inbound_id,input.issue,ctx.actor.accountId,finding.assessment.closing_at,input.due_at ?? null]);
        if (!created) {
          const {rows:[existing]}=await client.query<CaseRow>(`SELECT ${caseFields} FROM resolution_cases WHERE warehouse_id=$1
            AND mode='UJI' AND inbound_id=$2 AND issue=$3`,[ctx.warehouseId,input.inbound_id,input.issue]);
          requireState(existing,'Kasus belum dapat dibuka.');
          return {result:existing,change:null};
        }
        await client.query(`INSERT INTO case_actions(case_id,case_version,actor_id,action,reason,occurred_at)
          VALUES ($1,1,$2,'OPEN',$3,clock_timestamp())`,[created.id,ctx.actor.accountId,input.reason]);
        return {result:created,change:caseChange(created)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/supplier-cases/:id/actions',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(action,req.body);
      const reviewer=input.action==='RESOLVE' || input.action==='RETURN_TO_INVESTIGATION';
      const result=await mutateWorkflow(deps.getPool(),req,'case.action',[id,hashImportValue(input)],async (client,ctx) => {
        if (reviewer) {
          if (ctx.actor.role!=='WAREHOUSE'&&ctx.actor.role!=='MANAGEMENT') throw new ForbiddenError();
          await access(ctx.actor.role==='WAREHOUSE'?'supplier.case.verify_physical':'supplier.case.verify_evaluation')(client,ctx);
        } else await buyer(client,ctx);
        const item=await readCase(client,ctx.warehouseId,id,false,true);
        if (reviewer ? item.issue==='DAMAGE' : !buyerMayAct(item,ctx.actor.accountId,input.action)) throw new ForbiddenError();
        return item;
      },async (client,ctx,item) => {
        requireExpectedVersion(input.expected_version,item.version);
        let state:CaseState|undefined;
        let actionName:string=input.action;
        if (input.action==='ASSIGN' && assignableStates.includes(item.state)) {
          await assertTransactionalWarehouseAccess(client,input.assignee_id,ctx.warehouseId,'PURCHASING');
          state='INVESTIGATING';
        }
        if (input.action==='CONTACT' && contactStates.includes(item.state)) {
          const check=await client.query(`SELECT 1 WHERE $1::timestamptz<=clock_timestamp() AND $1::timestamptz>=
            (SELECT occurred_at FROM resolution_cases WHERE id=$2)`,[input.occurred_at,id]);
          requireState(check.rowCount===1,'Waktu komunikasi tidak sesuai kronologi.');
          state=item.state;
          actionName='RECORD_SUPPLIER_FOLLOW_UP';
        }
        if (input.action==='REQUEST_RESPONSE' && item.state==='INVESTIGATING') state='WAITING_RESPONSE';
        if (input.action==='RESUME' && item.state==='WAITING_RESPONSE') state='INVESTIGATING';
        if (input.action==='START_RESOLUTION' && ['INVESTIGATING','WAITING_RESPONSE'].includes(item.state)) state='IN_RESOLUTION';
        if (input.action==='SUBMIT_REVIEW' && item.state==='IN_RESOLUTION') state='READY_FOR_REVIEW';
        if (reviewer && item.state==='READY_FOR_REVIEW') {
          const {rows:[proposed]}=await client.query<{actor_id:string;review_lane:string}>(`SELECT actor_id::text,review_lane
            FROM case_actions WHERE case_id=$1 AND case_version=$2 AND action='SUBMIT_REVIEW'`,[id,item.version]);
          requireState(proposed,'Pengajuan resolusi belum tersedia.');
          requireDistinctDecisionActor(ctx.actor.accountId,proposed?.actor_id ?? null);
          if (proposed.review_lane !== (ctx.actor.role==='WAREHOUSE'?'PHYSICAL':'EVALUATION')) throw new ForbiddenError();
          state=input.action==='RESOLVE'?'RESOLVED':'INVESTIGATING';
        }
        requireState(state,'Tindakan tidak sah untuk state kasus ini.');
        const evidence='evidence_ids' in input?input.evidence_ids:undefined;
        if (evidence?.length) {
          await requireEvidence(client,ctx.warehouseId,evidence,await caseEvidenceSource(client,item),{
            caseId:item.id,actorId:ctx.actor.accountId,
          });
        }
        const updated=await recordCaseAction(client,ctx,item,{action:actionName,state,reason:input.reason,evidence,
          reviewLane:input.action==='SUBMIT_REVIEW'?input.review_lane:undefined,assigneeId:input.action==='ASSIGN'?input.assignee_id:undefined,
          dueAt:input.action==='ASSIGN'?input.due_at:undefined,occurredAt:input.action==='CONTACT'?input.occurred_at:undefined});
        if (input.action==='CONTACT') await client.query(`INSERT INTO supplier_case_contacts(case_id,case_version,channel,
          supplier_reference,summary,occurred_at) VALUES ($1,$2,$3,$4,$5,$6)`,[id,updated.version,input.channel,
          input.supplier_reference ?? null,input.summary,input.occurred_at]);
        return {result:updated,change:caseChange(updated)};
      });
      res.json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });
  return router;
}
