import { Router, type RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { DISPOSITION_OPTIONS, type DamageReportDetails as Damage } from '@siris/contracts';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { lockScopedGrants, requireScopedGrant } from '../../auth/scoped-permissions.js';
import { ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { formatQuantity, parseQuantity } from '../../shared/quantity.js';
import { sourceReference, uuid } from '../../shared/identifiers.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { assertBuyerCaseEvidenceAccess, canBuyerAccessCaseEvidence } from '../evidence/workflow-evidence.js';
import { sourceDecimal, sourceUom } from '../import-validation/normalized-row-schemas.js';
import { readDamageOversight } from './damage-oversight.js';
import { access, attachEvidence, caseChange, evidenceIds, listPaging, mutateWorkflow, occurredAt, parseInput, readCase,
  readWorkflow, reason, recordCaseAction, requireEvidence, requireState, scopeQuery, timelineCursor, version } from './workflow.js';

const positive = sourceDecimal.refine((value) => (parseQuantity(value) ?? 0n) > 0n);
const report = z.object({ damaged_quantity: positive, uom: sourceUom, condition: reason,
  quarantine_reference: sourceReference.optional(), occurred_at: occurredAt, reason, evidence_ids: evidenceIds });
const dispute = z.object({ expected_version: version, reason, evidence_ids: evidenceIds });

interface Decision { version: number; option: typeof DISPOSITION_OPTIONS[number]; quantity: string; uom: string; effective_at: string }
interface ReturnTrack { id: string; version: number; state: string; quantity: string; disposition_version: number; erp_reference: string }
const dispositionStates = ['REPORTED', 'QUARANTINED', 'AWAITING_DISPOSITION', 'AWAITING_EXECUTION'];
const damageJoin = `FROM damage_reports d JOIN receiving_events r ON r.id=d.receipt_id AND r.inbound_id=d.inbound_id
 JOIN inbound_references i ON i.id=d.inbound_id AND i.warehouse_id=d.warehouse_id AND i.mode=d.mode`;
const damageColumns = `d.id::text,d.warehouse_id::text,d.inbound_id::text,d.receipt_id::text,d.reported_by::text,d.state,d.version,
 d.damaged_quantity::text,r.received_quantity::text,d.uom,d.condition,d.quarantine_reference,i.source_ref,
 to_char(d.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at,
 to_char(d.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;

async function readDamage(client: PoolClient, warehouseId: string, id: string, lock = false) {
  const { rows: [item] } = await client.query<Damage>(`SELECT ${damageColumns} ${damageJoin}
      WHERE d.id=$1 AND d.warehouse_id=$2 AND d.mode='UJI' ${lock ? 'FOR UPDATE OF d' : ''}`, [id,warehouseId]);
  if (!item) throw new NotFoundError('Laporan kerusakan UJI tidak ditemukan.');
  return item;
}

async function activeReceipt(client: PoolClient, warehouseId: string, receiptId: string) {
  const { rows: [anchor] } = await client.query<{ id: string; source_ref: string }>(
    `SELECT i.id::text,i.source_ref FROM receiving_events r JOIN inbound_references i ON i.id=r.inbound_id
     WHERE r.id=$1 AND i.warehouse_id=$2 AND i.mode='UJI'`, [receiptId,warehouseId],
  );
  if (!anchor) throw new NotFoundError('Penerimaan UJI tidak ditemukan pada gudang ini.');
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[`inbound:UJI:${warehouseId}`,anchor.source_ref]);
  const { rows: [receipt] } = await client.query<{ id: string; uom: string; received_quantity: string; received_at: string }>(
    `SELECT r.id::text,r.uom,r.received_quantity::text,
            to_char(r.received_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS received_at
     FROM receiving_events r JOIN uji_evidence_target_scope t ON t.target_kind='RECEIPT' AND t.target_id=r.id
     WHERE r.id=$1 AND t.warehouse_id=$2 AND r.received_quantity>0
       AND NOT EXISTS (SELECT 1 FROM receiving_events n WHERE n.inbound_id=r.inbound_id AND n.supersedes_receiving_id=r.id)`,
    [receiptId,warehouseId],
  );
  requireState(receipt, 'Penerimaan tidak memiliki kuantitas fisik aktif yang eligible.');
  return { ...receipt, inboundId: anchor.id };
}

async function lastDecision(client: PoolClient, damageId: string) {
  return (await client.query<Decision>(`SELECT version,option,quantity::text,uom,
    to_char(effective_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_at FROM disposition_versions
    WHERE damage_report_id=$1 ORDER BY version DESC LIMIT 1`,[damageId])).rows[0];
}

async function findReturn(client: PoolClient, damageId: string, decisionVersion: number) {
  return (await client.query<ReturnTrack>(`SELECT id::text,version,state,quantity::text,disposition_version,erp_reference
    FROM supplier_return_tracks WHERE damage_report_id=$1 AND disposition_version=$2 FOR UPDATE`,[damageId,decisionVersion])).rows[0];
}

async function moveReturn(client: PoolClient, item: ReturnTrack, state: string, actorId: string, cause: string, time?: string) {
  const result = await client.query(`UPDATE supplier_return_tracks SET state=$2,version=version+1,updated_at=clock_timestamp()
      WHERE id=$1 AND version=$3`,[item.id,state,item.version]);
  requireState(result.rowCount === 1,'Versi retur berubah.');
  await client.query(`INSERT INTO supplier_return_actions(return_id,return_version,state,actor_id,reason,occurred_at)
    VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz,clock_timestamp()))`,[item.id,item.version+1,state,actorId,cause,time ?? null]);
  return { ...item, state, version: item.version+1 };
}

function requireQty(quantity: string, maximum: string, uom: string, sourceUomValue: string) {
  const qty = parseQuantity(quantity);
  const cap = parseQuantity(maximum);
  requireState(qty !== null && cap !== null && qty > 0n && qty <= cap && uom === sourceUomValue, 'Kuantitas atau UOM tidak sesuai sumber.');
}

async function requireTime(client: PoolClient, time: string, since?: string) {
  const { rows: [clock] } = await client.query<{ valid: boolean }>(
    `SELECT $1::timestamptz<=clock_timestamp() AND ($2::timestamptz IS NULL OR $1::timestamptz >= $2) AS valid`,[time,since ?? null]);
  requireState(clock?.valid,'Waktu kejadian berada di luar urutan proses.');
}

export function createDamageRouter(deps: { getPool: () => Pool; authenticate: RequestHandler; csrf: RequestHandler }) {
  const router = Router();
  const w = access('damage.report');
  const p = access('supplier.disposition.decide');
  const v = access('damage.verify');
  const ret = access('supplier.return.manage');

  router.get('/management/damage-reports/:id',deps.authenticate,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      parseInput(scopeQuery.strict(),req.query);
      const data=await readWorkflow(deps.getPool(),req,['MANAGEMENT'],async (client,ctx) => {
        await requireScopedGrant(client,ctx.session,ctx.scope,'damage.oversight.read');
        const report=await readDamage(client,ctx.warehouseId,id);
        return readDamageOversight(client,report);
      });
      res.set('Cache-Control','private, no-store').json({data,meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.get('/damage-reports',deps.authenticate,async (req,res,next) => {
    try {
      const q = parseInput(scopeQuery.extend({ ...listPaging, state: z.enum(['REPORTED','QUARANTINED','AWAITING_DISPOSITION',
        'AWAITING_EXECUTION','VERIFIED','RETURNED']).optional(), receipt_id: uuid.optional(), source_ref: sourceReference.optional() }).strict(),req.query);
      const hash = hashImportValue([q.warehouse_id,q.state,q.receipt_id,q.source_ref]);
      const pos = q.cursor ? readCursor(timelineCursor,q.cursor) : null;
      requireState(!q.cursor || pos?.[1]===hash,'Cursor laporan kerusakan tidak sesuai scope dan filter.');
      const data = await readWorkflow(deps.getPool(),req,['WAREHOUSE','PURCHASING','MANAGEMENT'],async (client,ctx) => {
        const { rows } = await client.query<Damage>(`SELECT ${damageColumns} ${damageJoin} WHERE d.warehouse_id=$1 AND d.mode='UJI'
          AND ($2::text IS NULL OR d.state=$2) AND ($3::uuid IS NULL OR d.receipt_id=$3) AND ($4::text IS NULL OR i.source_ref=$4)
          AND ($5::timestamptz IS NULL OR (d.updated_at,d.id)<($5::timestamptz,$6::uuid))
          ORDER BY d.updated_at DESC,d.id DESC LIMIT $7`,[ctx.warehouseId,q.state ?? null,q.receipt_id ?? null,q.source_ref ?? null,
          pos?.[2] ?? null,pos?.[3] ?? null,q.limit+1]);
        const page = rows.slice(0,q.limit);
        const last = page.at(-1);
        return { items: page.map((item) => ctx.actor.role==='MANAGEMENT'
          ? { id:item.id,state:item.state,version:item.version,updated_at:item.updated_at } : item,
        ), next_cursor: rows.length>q.limit && last ? writeCursor([1,hash,last.updated_at,last.id]) : null };
      });
      res.json({ data, meta:{ correlation_id:req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/damage-reports/:id',deps.authenticate,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const data=await readWorkflow(deps.getPool(),req,['WAREHOUSE','PURCHASING','MANAGEMENT'],async (client,ctx) => {
        const damage=await readDamage(client,ctx.warehouseId,id);
        if (ctx.actor.role==='MANAGEMENT') return { id,state:damage.state,version:damage.version,updated_at:damage.updated_at };
        const c=await readCase(client,ctx.warehouseId,id,true);
        const { rows: decisions }=await client.query<Decision>(`SELECT version,option,quantity::text,uom,decided_by::text,supplier_confirmation_ref,
          reason,effective_at FROM disposition_versions WHERE damage_report_id=$1 ORDER BY version DESC`,[id]);
        const { rows: executions }=await client.query<{disposition_version:number;performed_by:string}>(`SELECT id::text,
          disposition_version,performed_by::text,execution_reference,quantity::text,uom,executed_at,condition
          FROM damage_executions WHERE damage_report_id=$1 ORDER BY recorded_at DESC,id DESC`,[id]);
        const { rows: verifications }=await client.query(`SELECT id::text,return_id::text,execution_id::text,outcome,quantity::text,
          disposition_version,reason,verified_at FROM damage_verifications WHERE damage_report_id=$1 ORDER BY verified_at DESC,id DESC`,[id]);
        const { rows: returns }=await client.query<ReturnTrack>(`SELECT id::text,disposition_version,erp_reference,state,version,quantity::text,uom
          FROM supplier_return_tracks WHERE damage_report_id=$1 AND warehouse_id=$2 AND mode='UJI' ORDER BY disposition_version DESC`,[id,ctx.warehouseId]);
        const { rows: revisions }=await client.query(`SELECT revision,damaged_quantity::text,condition,quarantine_reference,
          occurred_at,actor_id::text,reason FROM damage_report_revisions WHERE damage_report_id=$1 ORDER BY revision DESC`,[id]);
        const grants=ctx.actor.role==='WAREHOUSE'?await lockScopedGrants(client,ctx.session,ctx.scope,false):[];
        const good=(parseQuantity(damage.received_quantity) ?? 0n)-(parseQuantity(damage.damaged_quantity) ?? 0n);
        const decision=decisions[0];
        const execution=executions.find((row)=>row.disposition_version===decision?.version);
        const track=returns.find((row)=>row.disposition_version===decision?.version);
        const returnReady=decision?.option!=='RETURN' || track?.state==='CONFIRMED' ||
          (track?.state==='AWAITING_VERIFICATION' && damage.state==='RETURNED');
        const purchasing=ctx.actor.role==='PURCHASING'&&canBuyerAccessCaseEvidence(c,ctx.actor.accountId);
        return { ...damage, good_quantity:formatQuantity(good), case_id:c.id, case_state:c.state,
          decisions,executions,verifications,returns,revisions,
          available_actions:{ revise:ctx.actor.role==='WAREHOUSE'&&ctx.actor.accountId===damage.reported_by&&!decision,
            decide:purchasing&&dispositionStates.includes(damage.state)&&!execution&&!track,
            execute:ctx.actor.role==='WAREHOUSE'&&!!decision&&returnReady&&c.state!=='READY_FOR_REVIEW'&&
              ['AWAITING_EXECUTION','RETURNED'].includes(damage.state),
            verify:grants.includes('damage.verify')&&c.state==='READY_FOR_REVIEW'&&!!execution&&execution.performed_by!==ctx.actor.accountId,
            return_close:purchasing&&track?.state==='VERIFIED' } };
      });
      res.json({ data,meta:{correlation_id:req.correlationId} });
    } catch (error) { next(error); }
  });

  router.post('/damage-reports',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const input=parseInput(report.extend({ receipt_id:uuid }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.damage.report',[hashImportValue(input)],async (client,ctx) => {
        await w(client,ctx);
        return activeReceipt(client,ctx.warehouseId,input.receipt_id);
      },async (client,ctx,receipt) => {
        requireQty(input.damaged_quantity,receipt.received_quantity,input.uom,receipt.uom);
        await requireTime(client,input.occurred_at,receipt.received_at);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{ receiptId:receipt.id });
        const state=input.quarantine_reference ? 'QUARANTINED' : 'AWAITING_DISPOSITION';
        const { rows:[damage] }=await client.query<{ id:string }>(`INSERT INTO damage_reports(warehouse_id,mode,inbound_id,receipt_id,
          reported_by,damaged_quantity,uom,condition,quarantine_reference,state,occurred_at)
          VALUES($1,'UJI',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::text`,[ctx.warehouseId,receipt.inboundId,receipt.id,
          ctx.actor.accountId,input.damaged_quantity,input.uom,input.condition,input.quarantine_reference ?? null,state,input.occurred_at]);
        await client.query(`INSERT INTO damage_report_revisions(damage_report_id,revision,damaged_quantity,condition,quarantine_reference,
          occurred_at,actor_id,reason) VALUES ($1,1,$2,$3,$4,$5,$6,$7)`,[damage.id,input.damaged_quantity,input.condition,
          input.quarantine_reference ?? null,input.occurred_at,ctx.actor.accountId,input.reason]);
        const { rows:[c] }=await client.query<{ id:string }>(`INSERT INTO resolution_cases(warehouse_id,mode,damage_report_id,issue,
            owner_id,created_by,occurred_at) VALUES($1,'UJI',$2,'DAMAGE',$3,$3,$4) RETURNING id::text`,
          [ctx.warehouseId,damage.id,ctx.actor.accountId,input.occurred_at]);
        await client.query(`INSERT INTO case_actions(case_id,case_version,actor_id,action,reason,occurred_at)
          VALUES ($1,1,$2,'DAMAGE_REPORT',$3,$4)`,[c.id,ctx.actor.accountId,input.reason,input.occurred_at]);
        await attachEvidence(client,ctx,'damage_report_id',damage.id,input.evidence_ids);
        return { result:{ damage_id:damage.id,case_id:c.id,state,version:1 },change:{ subjectId:c.id,subjectVersion:1,contextSafe:{outcome:state} } };
      });
      res.status(result.replayed?200:201).json({ data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId} });
    } catch (error) { next(error); }
  });

  router.patch('/damage-reports/:id',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(report.extend({expected_version:version}).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.damage.revise',[id,hashImportValue(input)],async (client,ctx) => {
        await w(client,ctx);
        const damage=await readDamage(client,ctx.warehouseId,id,true);
        if (damage.reported_by!==ctx.actor.accountId) throw new ForbiddenError();
        return damage;
      },async (client,ctx,damage) => {
        requireExpectedVersion(input.expected_version,damage.version);
        requireState(!await lastDecision(client,id),'Laporan hanya dapat direvisi sebelum keputusan disposisi.');
        const receipt=await activeReceipt(client,ctx.warehouseId,damage.receipt_id);
        requireQty(input.damaged_quantity,receipt.received_quantity,input.uom,receipt.uom);
        await requireTime(client,input.occurred_at,receipt.received_at);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:receipt.id});
        const state=input.quarantine_reference ? 'QUARANTINED' : 'AWAITING_DISPOSITION';
        const current=damage.version+1;
        await client.query(`UPDATE damage_reports SET damaged_quantity=$2,condition=$3,quarantine_reference=$4,occurred_at=$5,
          state=$6,version=$7,updated_at=clock_timestamp() WHERE id=$1`,[id,input.damaged_quantity,input.condition,
          input.quarantine_reference ?? null,input.occurred_at,state,current]);
        await client.query(`INSERT INTO damage_report_revisions(damage_report_id,revision,damaged_quantity,condition,quarantine_reference,
          occurred_at,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,current,input.damaged_quantity,input.condition,
          input.quarantine_reference ?? null,input.occurred_at,ctx.actor.accountId,input.reason]);
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        const changed=await recordCaseAction(client,ctx,c,{action:'DAMAGE_REVISE',state:c.state,reason:input.reason,evidence:input.evidence_ids});
        await attachEvidence(client,ctx,'damage_report_id',id,input.evidence_ids);
        return {result:{damage_id:id,state,version:current},change:caseChange(changed)};
      });
      res.json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/damage-reports/:id/dispositions',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(dispute.extend({ option:z.enum(DISPOSITION_OPTIONS),quantity:positive,uom:sourceUom,
        supplier_confirmation_ref:sourceReference,due_at:occurredAt.optional() }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.disposition.decide',[id,hashImportValue(input)],async (client,ctx) => {
        await p(client,ctx);
        const damage=await readDamage(client,ctx.warehouseId,id,true);
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        assertBuyerCaseEvidenceAccess(c,ctx.actor.accountId);
        return { damage,c };
      },async (client,ctx,{ damage,c }) => {
        requireExpectedVersion(input.expected_version,damage.version);
        requireState(dispositionStates.includes(damage.state),'Disposisi belum dapat diubah.');
        requireQty(input.quantity,damage.damaged_quantity,input.uom,damage.uom);
        await activeReceipt(client,ctx.warehouseId,damage.receipt_id);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:damage.receipt_id},{caseId:c.id,actorId:ctx.actor.accountId});
        const earlier=await lastDecision(client,id);
        if (earlier) {
          const used=await client.query(`SELECT 1 FROM damage_executions WHERE damage_report_id=$1 AND disposition_version=$2
            UNION ALL SELECT 1 FROM supplier_return_tracks WHERE damage_report_id=$1 AND disposition_version=$2`,[id,earlier.version]);
          requireState(!used.rowCount,'Keputusan sudah digunakan untuk pelaksanaan atau retur.');
        }
        const decision=(earlier?.version ?? 0)+1;
        await client.query(`INSERT INTO disposition_versions(damage_report_id,version,previous_version,option,decided_by,
          supplier_confirmation_ref,reason,quantity,uom,effective_at,due_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp(),$10)`,
          [id,decision,earlier?.version ?? null,input.option,ctx.actor.accountId,input.supplier_confirmation_ref,input.reason,input.quantity,input.uom,input.due_at ?? null]);
        await client.query(`UPDATE damage_reports SET state='AWAITING_EXECUTION',version=version+1,updated_at=clock_timestamp() WHERE id=$1`,[id]);
        const changed=await recordCaseAction(client,ctx,c,{action:'DISPOSITION',state:'IN_RESOLUTION',reason:input.reason,
          evidence:input.evidence_ids,assigneeId:c.assignee_id ?? ctx.actor.accountId,dueAt:input.due_at});
        return {result:{damage_id:id,decision_version:decision,version:damage.version+1,state:'AWAITING_EXECUTION'},change:caseChange(changed)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/damage-reports/:id/return',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(dispute.extend({ decision_version:version,erp_reference:sourceReference,
        quantity:positive,uom:sourceUom,occurred_at:occurredAt }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.return.track',[id,'APPROVED',hashImportValue(input)],async (client,ctx) => {
        await ret(client,ctx);
        const damage=await readDamage(client,ctx.warehouseId,id,true);
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        assertBuyerCaseEvidenceAccess(c,ctx.actor.accountId);
        return { damage,c };
      },async (client,ctx,{ damage,c }) => {
        requireExpectedVersion(input.expected_version,damage.version);
        const decision=await lastDecision(client,id);
        requireState(decision?.option==='RETURN' && decision.version===input.decision_version && damage.state==='AWAITING_EXECUTION',
          'Retur memerlukan disposisi RETURN aktif.');
        requireQty(input.quantity,decision.quantity,input.uom,decision.uom);
        requireState(parseQuantity(input.quantity)===parseQuantity(decision.quantity),'Kuantitas retur harus sama dengan alokasi keputusan.');
        await requireTime(client,input.occurred_at,decision.effective_at);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:damage.receipt_id},{caseId:c.id,actorId:ctx.actor.accountId});
        const { rows:[track] }=await client.query<{ id:string }>(`INSERT INTO supplier_return_tracks(warehouse_id,mode,damage_report_id,
          disposition_version,erp_reference,quantity,uom,created_by) VALUES ($1,'UJI',$2,$3,$4,$5,$6,$7) RETURNING id::text`,
          [ctx.warehouseId,id,decision.version,input.erp_reference,input.quantity,input.uom,ctx.actor.accountId]);
        await client.query(`INSERT INTO supplier_return_actions(return_id,return_version,state,actor_id,reason,occurred_at)
          VALUES($1,1,'APPROVED',$2,$3,$4)`,[track.id,ctx.actor.accountId,input.reason,input.occurred_at]);
        await attachEvidence(client,ctx,'return_id',track.id,input.evidence_ids);
        const changed=await recordCaseAction(client,ctx,c,{action:'RETURN_TRACK',state:c.state,reason:input.reason,evidence:input.evidence_ids});
        return {result:{return_id:track.id,state:'APPROVED',version:1},change:caseChange(changed)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/damage-reports/:id/return/:returnId/actions',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const trackId=parseInput(uuid,req.params.returnId);
      const input=parseInput(dispute.extend({ state:z.enum(['SENT','CONFIRMED','CLOSED']),occurred_at:occurredAt }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.return.track',[id,trackId,hashImportValue(input)],async (client,ctx) => {
        await ret(client,ctx);
        const damage=await readDamage(client,ctx.warehouseId,id,true);
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        assertBuyerCaseEvidenceAccess(c,ctx.actor.accountId);
        return { damage,c };
      },async (client,ctx,{ damage,c }) => {
        const decision=await lastDecision(client,id);
        requireState(decision?.option==='RETURN','Keputusan retur tidak tersedia.');
        const track=await findReturn(client,id,decision.version);
        if (track?.id!==trackId) throw new NotFoundError('Retur tidak ditemukan pada laporan ini.');
        requireExpectedVersion(input.expected_version,track.version);
        const from={SENT:'APPROVED',CONFIRMED:'SENT',CLOSED:'VERIFIED'}[input.state];
        requireState(track.state===from,'Transisi retur tidak sesuai urutan.');
        const { rows:[previous] }=await client.query<{ occurred_at:string }>(`SELECT to_char(occurred_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at FROM supplier_return_actions WHERE return_id=$1 AND return_version=$2`,[trackId,track.version]);
        requireState(previous,'Riwayat status retur tidak tersedia.');
        await requireTime(client,input.occurred_at,previous.occurred_at);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:damage.receipt_id},{caseId:c.id,actorId:ctx.actor.accountId});
        if (input.state==='CLOSED') {
          const accepted=await client.query(`SELECT 1 FROM damage_verifications WHERE return_id=$1 AND damage_report_id=$2 AND outcome='VERIFIED'`,[trackId,id]);
          requireState(accepted.rowCount===1,'Penutupan retur memerlukan verifikasi fisik terhubung.');
        }
        const moved=await moveReturn(client,track,input.state,ctx.actor.accountId,input.reason,input.occurred_at);
        await attachEvidence(client,ctx,'return_id',trackId,input.evidence_ids);
        const changed=await recordCaseAction(client,ctx,c,{action:'RETURN_TRACK',state:input.state==='CLOSED'?'RESOLVED':c.state,
          reason:input.reason,evidence:input.evidence_ids,occurredAt:input.occurred_at});
        return {result:{return_id:trackId,state:moved.state,version:moved.version},change:caseChange(changed)};
      });
      res.json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/damage-reports/:id/executions',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(dispute.extend({ decision_version:version,execution_reference:sourceReference,quantity:positive,
        uom:sourceUom,executed_at:occurredAt,condition:reason }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.disposition.execute',[id,hashImportValue(input)],async (client,ctx) => {
        await w(client,ctx); return readDamage(client,ctx.warehouseId,id,true);
      },async (client,ctx,damage) => {
        requireExpectedVersion(input.expected_version,damage.version);
        const decision=await lastDecision(client,id);
        requireState(decision?.version===input.decision_version && ['AWAITING_EXECUTION','RETURNED'].includes(damage.state),'Keputusan aktif diperlukan.');
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        requireState(c.state!=='READY_FOR_REVIEW','Pelaksanaan sebelumnya masih menunggu verifikasi.');
        requireQty(input.quantity,decision.quantity,input.uom,decision.uom);
        requireState(parseQuantity(input.quantity)===parseQuantity(decision.quantity),'Pelaksanaan harus meliputi alokasi keputusan.');
        await requireTime(client,input.executed_at,decision.effective_at);
        await activeReceipt(client,ctx.warehouseId,damage.receipt_id);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:damage.receipt_id});
        if (decision.option==='RETURN') {
          const track=await findReturn(client,id,decision.version);
          requireState(track && (track.state==='CONFIRMED' || (track.state==='AWAITING_VERIFICATION' && damage.state==='RETURNED')),
            'Retur harus dikonfirmasi sebelum pelaksanaan dilaporkan.');
          if (track.state==='CONFIRMED') {
            const {rows:[confirmed]}=await client.query<{occurred_at:string}>(`SELECT to_char(occurred_at AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at FROM supplier_return_actions WHERE return_id=$1 AND return_version=$2`,[track.id,track.version]);
            await requireTime(client,input.executed_at,confirmed?.occurred_at);
            await moveReturn(client,track,'AWAITING_VERIFICATION',ctx.actor.accountId,input.reason,input.executed_at);
          }
        }
        const {rows:[operation]}=await client.query<{id:string}>(`INSERT INTO damage_executions(damage_report_id,disposition_version,
          performed_by,execution_reference,quantity,uom,executed_at,condition) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text`,
          [id,decision.version,ctx.actor.accountId,input.execution_reference,input.quantity,input.uom,input.executed_at,input.condition]);
        await client.query(`UPDATE damage_reports SET state='AWAITING_EXECUTION',version=version+1,updated_at=clock_timestamp() WHERE id=$1`,[id]);
        const changed=await recordCaseAction(client,ctx,c,{action:'EXECUTE_DISPOSITION',state:'READY_FOR_REVIEW',reason:input.reason,
          occurredAt:input.executed_at,evidence:input.evidence_ids});
        return {result:{execution_id:operation.id,damage_id:id,state:'READY_FOR_REVIEW',version:damage.version+1},change:caseChange(changed)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });

  router.post('/damage-reports/:id/verifications',deps.authenticate,deps.csrf,async (req,res,next) => {
    try {
      const id=parseInput(uuid,req.params.id);
      const input=parseInput(dispute.extend({ decision_version:version,execution_id:uuid,outcome:z.enum(['VERIFIED','RETURNED']),
        quantity:sourceDecimal.refine((value) => !value.startsWith('-')),uom:sourceUom,condition:reason }).strict(),req.body);
      const result=await mutateWorkflow(deps.getPool(),req,'case.damage.verify',[id,hashImportValue(input)],async (client,ctx) => {
        await v(client,ctx); return readDamage(client,ctx.warehouseId,id,true);
      },async (client,ctx,damage) => {
        requireExpectedVersion(input.expected_version,damage.version);
        const c=await readCase(client,ctx.warehouseId,id,true,true);
        const decision=await lastDecision(client,id);
        requireState(c.state==='READY_FOR_REVIEW' && decision?.version===input.decision_version,'Pelaksanaan dengan keputusan aktif wajib tersedia.');
        const { rows:[execution] }=await client.query<{id:string;performed_by:string;execution_reference:string;quantity:string;uom:string;executed_at:string}>(
          `SELECT id::text,performed_by::text,execution_reference,quantity::text,uom,
                  to_char(executed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS executed_at
           FROM damage_executions WHERE damage_report_id=$1 AND disposition_version=$2 ORDER BY recorded_at DESC,id DESC LIMIT 1`,[id,decision.version]);
        requireState(execution?.id===input.execution_id,'Pelaksanaan terbaru berubah.');
        requireDistinctDecisionActor(ctx.actor.accountId,execution.performed_by);
        const qty=parseQuantity(input.quantity);
        const performed=parseQuantity(execution.quantity);
        requireState(qty!==null && performed!==null && qty>=0n && qty<=performed && input.uom===execution.uom &&
          (input.outcome==='RETURNED' || qty===performed),'Verifikasi harus cocok dengan kuantitas dan UOM pelaksanaan.');
        await activeReceipt(client,ctx.warehouseId,damage.receipt_id);
        await requireEvidence(client,ctx.warehouseId,input.evidence_ids,{receiptId:damage.receipt_id});
        const track=decision.option==='RETURN' ? await findReturn(client,id,decision.version) : undefined;
        requireState(decision.option!=='RETURN' || track?.state==='AWAITING_VERIFICATION','Retur belum menunggu verifikasi.');
        const {rows:[verification]}=await client.query<{id:string}>(`INSERT INTO damage_verifications(warehouse_id,mode,damage_report_id,
          disposition_version,execution_id,execution_reference,return_id,verifier_id,outcome,quantity,uom,reason,executed_at,condition)
          VALUES ($1,'UJI',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id::text`,[ctx.warehouseId,id,decision.version,
          execution.id,execution.execution_reference,track?.id ?? null,ctx.actor.accountId,input.outcome,input.quantity,input.uom,input.reason,
          execution.executed_at,input.condition]);
        if (track && input.outcome==='VERIFIED') await moveReturn(client,track,'VERIFIED',ctx.actor.accountId,input.reason);
        await attachEvidence(client,ctx,'verification_id',verification.id,input.evidence_ids);
        await client.query(`UPDATE damage_reports SET state=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1`,[id,input.outcome]);
        const caseState=input.outcome==='RETURNED'?'INVESTIGATING':track?'IN_RESOLUTION':'RESOLVED';
        const changed=await recordCaseAction(client,ctx,c,{action:'PHYSICAL_VERIFICATION',
          state:caseState,reason:input.reason,evidence:input.evidence_ids});
        return {result:{verification_id:verification.id,damage_id:id,return_id:track?.id ?? null,state:input.outcome,version:damage.version+1},change:caseChange(changed)};
      });
      res.status(result.replayed?200:201).json({data:{...result.result,replayed:result.replayed},meta:{correlation_id:req.correlationId}});
    } catch (error) { next(error); }
  });
  return router;
}
