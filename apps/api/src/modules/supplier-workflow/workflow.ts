import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { CaseState } from '@siris/contracts';
import { requireWarehouseScope } from '../../auth/data-scope.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { lockWorkflowPermission } from '../../domain/rules/workflow-access.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { AUDIT_REASON_CODES, recordAuditEvent, type AuditReasonCode, type WorkflowAuditAction } from '../../audit/audit.repository.js';
import { executeWorkflowMutation } from '../../shared/db/workflow-mutation.js';
import { isDatabaseConnectionLoss, withTransaction } from '../../shared/db/transaction.js';
import { uuid } from '../../shared/identifiers.js';
import { exactCursorTime } from '../../shared/cursor.js';
import { sourceInstant } from '../import-validation/normalized-row-schemas.js';

export const scopeQuery = z.object({ warehouse_id: uuid, mode: z.literal('UJI').default('UJI') });
export const reason = z.string().trim().min(1).max(500).refine((value) => !value.includes('\0'));
export const version = z.number().int().min(1).max(2_147_483_646);
export const evidenceIds = z.array(uuid).min(1).max(10).refine((ids) => new Set(ids).size === ids.length);
export const occurredAt = sourceInstant;
export const listPaging = { limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().min(1).max(240).optional() };
export const timelineCursor = z.tuple([z.literal(1), z.string().length(64), exactCursorTime, uuid]);

export function parseInput<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestError('Permintaan workflow supplier tidak valid.', 'INVALID_WORKFLOW_REQUEST');
  return parsed.data;
}

export function workflowScope(req: Request) {
  const { warehouse_id: warehouseId } = parseInput(scopeQuery, req.query);
  if (!req.authContext) throw new ForbiddenError();
  const { actor, sessionId } = req.authContext;
  requireWarehouseScope(actor, warehouseId);
  return { warehouseId, scope: { warehouse_id: warehouseId, mode: 'UJI' as const }, actor,
    session: { sessionId, accountId: actor.accountId, role: actor.role }, correlationId: req.correlationId };
}

type Context = ReturnType<typeof workflowScope>;
type Access = (client: PoolClient, context: Context) => Promise<void>;
export function access(action: Parameters<typeof lockWorkflowPermission>[3]): Access {
  return (client, context) => lockWorkflowPermission(client, context.session, context.scope, action);
}

export async function readWorkflow<T>(pool: Pool, req: Request, permittedRoles: readonly string[], work: (client: PoolClient, context: Context) => Promise<T>) {
  const context = workflowScope(req);
  if (!permittedRoles.includes(context.actor.role)) throw new ForbiddenError();
  return withTransaction(pool, 'REPEATABLE READ', async (client) => {
    await lockCurrentSessionScope(client, context.session, context.scope);
    return work(client, context);
  });
}

export interface CaseRow {
  id: string; state: CaseState; version: number; warehouse_id: string; owner_id: string; assignee_id: string | null;
  issue: 'DAMAGE' | 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH'; inbound_id: string | null; damage_report_id: string | null;
  due_at: string | null; updated_at: string;
}

export const caseFields = `id::text,state,version,warehouse_id::text,owner_id::text,assignee_id::text,issue,
    inbound_id::text,damage_report_id::text,due_at::text,
    to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;

export async function readCase(client: PoolClient, warehouseId: string, targetId: string, fromDamage = false, lock = false) {
  const { rows: [item] } = await client.query<CaseRow>(
    `SELECT ${caseFields} FROM resolution_cases WHERE warehouse_id=$1 AND mode='UJI'
       AND ${fromDamage ? 'damage_report_id' : 'id'}=$2 AND issue IN ('DAMAGE','DELIVERY_DELAY','QUANTITY_MISMATCH')
     ${lock ? 'FOR UPDATE' : ''}`, [warehouseId,targetId],
  );
  if (!item) throw new NotFoundError('Kasus supplier tidak ditemukan pada scope UJI ini.');
  return item;
}

export function requireState(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConflictError(message, 'STATE_CONFLICT');
}

export async function caseEvidenceSource(client: PoolClient, item: CaseRow) {
  if (item.issue !== 'DAMAGE') {
    requireState(item.inbound_id, 'Sumber inbound kasus tidak tersedia.');
    return { inboundId: item.inbound_id };
  }
  const { rows: [damage] } = await client.query<{ receipt_id: string }>(
    `SELECT receipt_id::text FROM damage_reports WHERE id=$1 AND warehouse_id=$2 AND mode='UJI'`,
    [item.damage_report_id, item.warehouse_id],
  );
  requireState(damage, 'Sumber penerimaan kasus kerusakan tidak tersedia.');
  return { receiptId: damage.receipt_id };
}

export async function requireEvidence(client: PoolClient, warehouseId: string, ids: readonly string[],
  source: { receiptId?: string; inboundId?: string; supplierCode?: string } = {},
  workflow?: { actorId: string; caseId?: string; recommendationId?: string },
) {
  const legacy =
    `SELECT e.id FROM evidence e JOIN uji_evidence_target_scope t ON (t.target_kind='RECEIPT' AND t.target_id=e.receipt_id)
         OR (t.target_kind='STOCK' AND t.target_id=e.stock_line_id) OR (t.target_kind='COUNT' AND t.target_id=e.count_line_id)
     WHERE e.storage_state='READY' AND t.warehouse_id=$1 AND e.id=ANY($2::uuid[])
       AND ($3::uuid IS NULL OR (t.target_kind='RECEIPT' AND t.target_id=$3))
       AND ($4::uuid IS NULL OR (t.target_kind='RECEIPT' AND t.parent_id=$4))
       AND ($5::text IS NULL OR (t.target_kind='RECEIPT' AND EXISTS (
         SELECT 1 FROM inbound_references i LEFT JOIN staging_rows r ON r.id=i.source_row_id
           AND EXISTS (SELECT 1 FROM import_batches b WHERE b.id=r.batch_id AND b.warehouse_id=i.warehouse_id AND b.mode=i.mode
             AND b.kind='EXPECTED' AND b.status='COMMITTED')
         WHERE i.id=t.parent_id AND i.warehouse_id=$1 AND i.mode='UJI'
           AND COALESCE(i.supplier_code_at_import,r.normalized_payload->>'supplier_code')=$5)))`;
  const scoped = workflow ? `UNION SELECT e.id FROM evidence e JOIN evidence_upload_jobs j ON j.id=e.id
    WHERE j.warehouse_id=$1 AND e.id=ANY($2::uuid[]) AND e.storage_state='READY' AND (
      (e.supplier_case_id=$6 AND (e.created_by=$8 OR EXISTS (
        SELECT 1 FROM case_action_evidence a WHERE a.case_id=$6 AND a.evidence_id=e.id
      )))
      OR (e.recommendation_id=$7 AND (e.created_by=$8 OR EXISTS (
        SELECT 1 FROM recommendation_action_evidence a WHERE a.recommendation_id=$7 AND a.evidence_id=e.id
      )))
    )` : '';
  const matches = await client.query(`${legacy} ${scoped}`, [warehouseId, ids, source.receiptId ?? null,
    source.inboundId ?? null, source.supplierCode ?? null,
    ...(workflow ? [workflow.caseId ?? null, workflow.recommendationId ?? null, workflow.actorId] : []),
  ],
  );
  if (matches.rowCount !== ids.length) throw new ConflictError('Bukti READY tidak cocok dengan target dan gudang.', 'SOURCE_REQUIRED');
}

export async function attachEvidence(client: PoolClient, ctx: Context, column: 'damage_report_id' | 'verification_id' | 'return_id' | 'recommendation_id',
  targetId: string, ids: readonly string[]) {
  await client.query(`INSERT INTO workflow_evidence_links(warehouse_id,mode,evidence_id,${column},linked_by)
    SELECT $1,'UJI',id,$2,$3 FROM unnest($4::uuid[]) e(id) ON CONFLICT DO NOTHING`, [ctx.warehouseId,targetId,ctx.actor.accountId,ids]);
}

export async function recordCaseAction(client: PoolClient, ctx: Context, row: CaseRow, input: { action: string; state: CaseState;
  reason: string; evidence?: readonly string[]; assigneeId?: string; dueAt?: string; reviewLane?: string; occurredAt?: string }) {
  const { rows: [updated] } = await client.query<CaseRow>(
    `UPDATE resolution_cases SET state=$2,version=version+1,updated_at=clock_timestamp(),
       assignee_id=COALESCE($3::uuid,assignee_id),due_at=COALESCE($4::timestamptz,due_at)
     WHERE id=$1 AND warehouse_id=$5 AND mode='UJI' AND version=$6 RETURNING ${caseFields}`,
    [row.id,input.state,input.assigneeId ?? null,input.dueAt ?? null,ctx.warehouseId,row.version],
  );
  requireState(updated, 'Versi kasus berubah.');
  await client.query(
    `INSERT INTO case_actions(case_id,case_version,actor_id,action,reason,occurred_at,review_lane)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz,clock_timestamp()),$7)`,
    [row.id,updated.version,ctx.actor.accountId,input.action,input.reason,input.occurredAt ?? null,input.reviewLane ?? null],
  );
  if (input.evidence?.length) await client.query(`INSERT INTO case_action_evidence(case_id,case_version,evidence_id)
    SELECT $1,$2,id FROM unnest($3::uuid[]) e(id)`, [row.id,updated.version,input.evidence]);
  return updated;
}

export async function mutateWorkflow<Resource, Result extends object>(pool: Pool, req: Request, operation: WorkflowAuditAction,
  fields: readonly (string | boolean | readonly string[])[], authorize: (client: PoolClient, ctx: Context) => Promise<Resource>,
  work: (client: PoolClient, ctx: Context, resource: Resource) => Promise<{ result: Result; change: {
    subjectId: string; subjectVersion: number; contextSafe?: Record<string,string|number|boolean|null> } | null }>,
) {
  const ctx = workflowScope(req);
  const key = parseInput(uuid, req.get('idempotency-key'));
  let authorized = false;
  try {
    return await withTransaction(pool, 'READ COMMITTED', (client) => {
      authorized = false;
      return executeWorkflowMutation(client, {
        actorId: ctx.actor.accountId, warehouseId: ctx.warehouseId, mode: 'UJI', correlationId: ctx.correlationId,
        key, operation, requestFields: fields, retainCompleted: true,
      }, async () => {
        const resource = await authorize(client, ctx);
        authorized = true;
        return resource;
      }, () => false, (resource) => work(client, ctx, resource));
    });
  } catch (error) {
    if (isDatabaseConnectionLoss(error)) throw new AppError(503,'OUTCOME_UNKNOWN','Hasil workflow belum diketahui. Gunakan Idempotency-Key yang sama.');
    const failure = (error as { code?: string } | null)?.code === '23505'
      ? new ConflictError('Identitas atau versi workflow sudah digunakan.', 'STATE_CONFLICT') : error;
    if (authorized) {
      const denied = failure instanceof ForbiddenError;
      const errorCode = failure instanceof AppError ? failure.code : 'TRANSACTION_FAILED';
      const reasonCode: AuditReasonCode = denied ? 'ACCESS_DENIED' : (AUDIT_REASON_CODES as readonly string[]).includes(errorCode)
        ? errorCode as AuditReasonCode : 'TRANSACTION_FAILED';
      await recordAuditEvent(pool, {
        actorId: ctx.actor.accountId, warehouseId: ctx.warehouseId, mode: 'UJI', batchId: null,
        action: operation, outcome: denied ? 'DENIED' : 'FAILURE', correlationId: ctx.correlationId,
        reasonCode, contextSafe: { failure_code: errorCode },
      }).catch(() => undefined);
    }
    throw failure;
  }
}

export function caseChange(row: CaseRow) {
  return { subjectId: row.id, subjectVersion: row.version, contextSafe: { outcome: row.state } };
}
