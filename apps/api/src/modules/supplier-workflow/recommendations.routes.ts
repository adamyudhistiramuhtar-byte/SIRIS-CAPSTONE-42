import { Router, type RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { assertTransactionalWarehouseAccess } from '../../auth/data-scope.js';
import { lockScopedGrants } from '../../auth/scoped-permissions.js';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { access, attachEvidence, caseEvidenceSource, evidenceIds, listPaging, mutateWorkflow, occurredAt, parseInput, readCase, readWorkflow,
  reason, requireEvidence, requireState, scopeQuery, timelineCursor, version } from './workflow.js';

const states = z.enum(['OPEN','IN_PROGRESS','AWAITING_REVIEW','RESOLVED','RETURNED']);
interface Recommendation { id:string; source_case_id:string|null; source_metric_ref:string|null; assigned_to:string; assigned_by:string;
  instruction:string; state:z.infer<typeof states>; version:number; due_at:string|null; updated_at:string; overdue:boolean }
const columns=`id::text,source_case_id::text,source_metric_ref,assigned_to::text,assigned_by::text,instruction,state,version,
  due_at::text,(state NOT IN ('RESOLVED') AND COALESCE(due_at<clock_timestamp(),false)) AS overdue,
  to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;

async function findRecommendation(client:PoolClient, warehouseId:string, id:string, lock=false) {
  const {rows:[row]}=await client.query<Recommendation>(`SELECT ${columns} FROM management_recommendations
    WHERE warehouse_id=$1 AND mode='UJI' AND id=$2 ${lock?'FOR UPDATE':''}`,[warehouseId,id]);
  if (!row) throw new NotFoundError('Rekomendasi tidak ditemukan pada scope UJI ini.');
  return row;
}

function change(row:Recommendation) { return {subjectId:row.id,subjectVersion:row.version,contextSafe:{outcome:row.state}}; }

export function createRecommendationsRouter(deps:{getPool:()=>Pool;authenticate:RequestHandler;csrf:RequestHandler}) {
  const router=Router();
  const allowed=['PURCHASING','MANAGEMENT'] as const;

  router.get('/recommendations',deps.authenticate,async (req,res,next) => {
    try {
      const q=parseInput(scopeQuery.extend({...listPaging,state:states.optional(),assignee_id:uuid.optional(),source_case_id:uuid.optional()}).strict(),req.query);
      const hash=hashImportValue([q.warehouse_id,q.state,q.assignee_id,q.source_case_id]);
      const pos=q.cursor?readCursor(timelineCursor,q.cursor):null;
      requireState(!q.cursor||pos?.[1]===hash,'Cursor rekomendasi tidak sesuai filter.');
      const data=await readWorkflow(deps.getPool(),req,allowed,async (client,ctx) => {
        const {rows}=await client.query<Recommendation>(`SELECT ${columns} FROM management_recommendations WHERE warehouse_id=$1
          AND mode='UJI' AND ($2::uuid IS NULL OR assigned_to=$2) AND ($3::text IS NULL OR state=$3)
          AND ($4::uuid IS NULL OR assigned_to=$4) AND ($5::uuid IS NULL OR source_case_id=$5)
          AND ($6::timestamptz IS NULL OR (updated_at,id)<($6::timestamptz,$7::uuid))
          ORDER BY updated_at DESC,id DESC LIMIT $8`,[ctx.warehouseId,ctx.actor.role==='PURCHASING'?ctx.actor.accountId:null,
          q.state ?? null,q.assignee_id ?? null,q.source_case_id ?? null,pos?.[2] ?? null,pos?.[3] ?? null,q.limit+1]);
        const items=rows.slice(0,q.limit);
        const last=items.at(-1);
        return {items,next_cursor:rows.length>q.limit&&last?writeCursor([1,hash,last.updated_at,last.id]):null};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.get('/recommendations/:id',deps.authenticate,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const data=await readWorkflow(deps.getPool(),req,allowed,async (client,ctx) => {
        const item=await findRecommendation(client,ctx.warehouseId,id);
        if (ctx.actor.role==='PURCHASING'&&item.assigned_to!==ctx.actor.accountId) throw new NotFoundError('Rekomendasi tidak ditemukan.');
        const grants=ctx.actor.role==='MANAGEMENT'?await lockScopedGrants(client,ctx.session,ctx.scope,false):[];
        const {rows:actions}=await client.query(`SELECT r.version,r.actor_id::text,r.action,r.reviewed_version,r.reason,r.occurred_at,
          ARRAY(SELECT e.evidence_id::text FROM recommendation_action_evidence e WHERE e.recommendation_id=r.recommendation_id
            AND e.version=r.version ORDER BY e.evidence_id) AS evidence_ids
          FROM recommendation_actions r WHERE r.recommendation_id=$1 ORDER BY r.version DESC`,[id]);
        const {rows:evidence}=await client.query(`SELECT evidence_id::text,linked_by::text FROM workflow_evidence_links
          WHERE recommendation_id=$1 AND warehouse_id=$2 AND mode='UJI' ORDER BY created_at,evidence_id`,[id,ctx.warehouseId]);
        return {...item,actions,evidence,available_actions:{respond:ctx.actor.role==='PURCHASING'&&['OPEN','IN_PROGRESS','RETURNED'].includes(item.state),
          review:item.state==='AWAITING_REVIEW'&&item.assigned_by!==ctx.actor.accountId&&grants.includes('recommendation.verify')}};
      });
      res.json({data,meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/recommendations',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const input=parseInput(z.object({source_case_id:uuid.optional(),source_metric_ref:uuid.optional(),assignee_id:uuid,
        instruction:reason,due_at:occurredAt.optional()}).strict().refine((item)=>Boolean(item.source_case_id)!==Boolean(item.source_metric_ref)),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'recommendation.assign',[hashImportValue(input)],async (client,ctx) => {
        await access('recommendation.assign')(client,ctx);
        await assertTransactionalWarehouseAccess(client,input.assignee_id,ctx.warehouseId,'PURCHASING');
        if(input.source_case_id) return {caseId:(await readCase(client,ctx.warehouseId,input.source_case_id)).id,metricId:null};
        const {rows:[finding]}=await client.query<{id:string}>(`SELECT id::text FROM supplier_scorecard_findings
          WHERE id=$1 AND warehouse_id=$2 AND mode='UJI'`,[input.source_metric_ref,ctx.warehouseId]);
        if(!finding) throw new NotFoundError('Temuan KPI terverifikasi tidak ditemukan.');
        return {caseId:null,metricId:finding.id};
      },async (client,ctx,source) => {
        const {rows:[created]}=await client.query<Recommendation>(`INSERT INTO management_recommendations(warehouse_id,mode,
          source_case_id,source_metric_ref,assigned_to,assigned_by,instruction,due_at) VALUES($1,'UJI',$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
          [ctx.warehouseId,source.caseId,source.metricId,input.assignee_id,ctx.actor.accountId,input.instruction,input.due_at ?? null]);
        await client.query(`INSERT INTO recommendation_actions(recommendation_id,version,actor_id,action,reason,occurred_at)
          VALUES ($1,1,$2,'ASSIGN',$3,clock_timestamp())`,[created.id,ctx.actor.accountId,input.instruction]);
        return {result:created,change:change(created)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/recommendations/:id/actions',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(z.discriminatedUnion('action',[
        z.object({action:z.literal('START'),expected_version:version,reason}).strict(),
        z.object({action:z.literal('SUBMIT_RESOLUTION'),expected_version:version,reason,evidence_ids:evidenceIds}).strict(),
        z.object({action:z.literal('VERIFY'),expected_version:version,reason}).strict(),
        z.object({action:z.literal('RETURN'),expected_version:version,reason}).strict(),
      ]),req.body);
      const review=input.action==='VERIFY'||input.action==='RETURN';
      const result=await mutateWorkflow(deps.getPool(),req,review?'recommendation.verify':'recommendation.respond',
        [id,hashImportValue(input)],async (client,ctx) => {
          await access(review?'recommendation.verify':'recommendation.respond')(client,ctx);
          const item=await findRecommendation(client,ctx.warehouseId,id,true);
          if (review) requireDistinctDecisionActor(ctx.actor.accountId,item.assigned_by);
          else if (item.assigned_to!==ctx.actor.accountId) throw new ForbiddenError();
          return item;
        },async (client,ctx,item) => {
          requireExpectedVersion(input.expected_version,item.version);
          let state:Recommendation['state'];
          let reviewed:number|null=null;
          if (review) {
            requireState(item.state==='AWAITING_REVIEW','Rekomendasi belum menunggu review.');
            const {rows:[submission]}=await client.query<{actor_id:string}>(`SELECT actor_id::text FROM recommendation_actions
              WHERE recommendation_id=$1 AND version=$2 AND action='SUBMIT_RESOLUTION'`,[id,item.version]);
            requireDistinctDecisionActor(ctx.actor.accountId,submission?.actor_id ?? null);
            state=input.action==='VERIFY'?'RESOLVED':'RETURNED';
            reviewed=item.version;
          } else if (input.action==='START') {
            requireState(item.state==='OPEN'||item.state==='RETURNED','Tugas belum dapat dimulai.');
            state='IN_PROGRESS';
          } else {
            requireState(input.action==='SUBMIT_RESOLUTION'&&item.state==='IN_PROGRESS','Tugas belum dalam proses.');
            const source=item.source_case_id?await readCase(client,ctx.warehouseId,item.source_case_id):null;
            const finding=item.source_metric_ref?(await client.query<{supplier_code:string}>(
              `SELECT supplier_code FROM supplier_scorecard_findings WHERE id=$1 AND warehouse_id=$2 AND mode='UJI'`,[item.source_metric_ref,ctx.warehouseId],
            )).rows[0]:null;
            const evidenceScope={recommendationId:item.id,actorId:ctx.actor.accountId};
            if (source) {
              await requireEvidence(client,ctx.warehouseId,input.evidence_ids,await caseEvidenceSource(client,source),evidenceScope);
            } else {
              requireState(finding,'Sumber rekomendasi tidak tersedia.');
              await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{supplierCode:finding.supplier_code},evidenceScope);
            }
            await attachEvidence(client,ctx,'recommendation_id',id,input.evidence_ids);
            state='AWAITING_REVIEW';
          }
          const {rows:[updated]}=await client.query<Recommendation>(`UPDATE management_recommendations SET state=$2,version=version+1,
            updated_at=clock_timestamp() WHERE id=$1 AND version=$3 RETURNING ${columns}`,[id,state,item.version]);
          requireState(updated,'Versi rekomendasi berubah.');
          await client.query(`INSERT INTO recommendation_actions(recommendation_id,version,actor_id,action,reviewed_version,reason,occurred_at)
            VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())`,[id,updated.version,ctx.actor.accountId,input.action,reviewed,input.reason]);
          if (input.action==='SUBMIT_RESOLUTION') await client.query(
            `INSERT INTO recommendation_action_evidence(recommendation_id,version,evidence_id)
             SELECT $1,$2,id FROM unnest($3::uuid[]) e(id)`,[id,updated.version,input.evidence_ids],
          );
          return {result:updated,change:change(updated)};
        });
      res.json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });
  return router;
}
