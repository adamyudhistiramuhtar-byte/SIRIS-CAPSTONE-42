import type { WorkflowEvidenceDto, WorkflowEvidenceScope } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { assertTransactionalWarehouseAccess } from '../../auth/data-scope.js';
import { requirePermission } from '../../auth/permissions.js';
import { requireScopedGrant } from '../../auth/scoped-permissions.js';
import { lockCurrentSessionScope, type ScopedSessionIdentity } from '../../auth/session-scope.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { safeEvidenceFilename } from './evidence-policy.js';
import type { EvidenceRecord } from './evidence.repository.js';
import { damageOversightAssociations } from './damage-oversight-associations.js';

interface CaseEvidenceTarget {
  state: string;
  issue: 'DAMAGE' | 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH';
  owner_id: string;
  assignee_id: string | null;
  receipt_id: string | null;
  inbound_id: string | null;
}
interface RecommendationEvidenceTarget {
  state: string;
  assigned_to: string;
  assigned_by: string;
}

async function readCaseTarget(client: PoolClient, warehouseId: string, caseId: string) {
  const { rows: [item] } = await client.query<CaseEvidenceTarget>(
    `SELECT c.state,c.issue,c.owner_id::text,c.assignee_id::text,d.receipt_id::text,c.inbound_id::text
     FROM resolution_cases c LEFT JOIN damage_reports d ON d.id=c.damage_report_id AND d.warehouse_id=c.warehouse_id AND d.mode=c.mode
     WHERE c.id=$1 AND c.warehouse_id=$2 AND c.mode='UJI' AND c.issue IN ('DAMAGE','DELIVERY_DELAY','QUANTITY_MISMATCH')
     FOR SHARE OF c`, [caseId, warehouseId],
  );
  if (!item) throw new NotFoundError('Kasus bukti UJI tidak ditemukan.');
  return item;
}

async function readTaskTarget(client: PoolClient, warehouseId: string, id: string) {
  const { rows: [item] } = await client.query<RecommendationEvidenceTarget>(
    `SELECT state,assigned_to::text,assigned_by::text FROM management_recommendations
     WHERE id=$1 AND warehouse_id=$2 AND mode='UJI' FOR SHARE`, [id, warehouseId],
  );
  if (!item) throw new NotFoundError('Penugasan bukti UJI tidak ditemukan.');
  return item;
}

type CaseBuyerAssignment = Pick<CaseEvidenceTarget, 'issue' | 'owner_id' | 'assignee_id'>;
export function canBuyerAccessCaseEvidence(target: CaseBuyerAssignment, actorId: string) {
  return target.issue === 'DAMAGE' ? target.assignee_id === null || target.assignee_id === actorId
    : target.owner_id === actorId || target.assignee_id === actorId;
}

export function assertBuyerCaseEvidenceAccess(target: CaseBuyerAssignment, actorId: string) {
  if (!canBuyerAccessCaseEvidence(target, actorId)) throw new ForbiddenError('Bukti kasus berada di luar tanggung jawab akun ini.');
}

type EvidenceAccess = {
  actorId: string;
  scope: WorkflowEvidenceScope;
  lane: 'BUYER' | 'PHYSICAL' | 'EVALUATION' | 'DAMAGE' | 'DAMAGE_OVERSIGHT' | 'TASK_REVIEW';
  receiptId?: string | null;
  inboundId?: string | null;
};

export async function lockPurchasingEvidenceTarget(
  client: PoolClient, scope: WorkflowEvidenceScope, actorId: string, write: boolean, sessionId?: string,
): Promise<EvidenceAccess> {
  if (sessionId) await lockCurrentSessionScope(client, { role: 'PURCHASING', accountId: actorId, sessionId }, scope);
  else await assertTransactionalWarehouseAccess(client, actorId, scope.warehouse_id, 'PURCHASING');
  const access = { actorId, scope, lane: 'BUYER' as const };
  if (scope.case_id !== undefined) {
    requirePermission('PURCHASING', 'case.supplier_follow_up');
    const item = await readCaseTarget(client, scope.warehouse_id, scope.case_id);
    assertBuyerCaseEvidenceAccess(item, actorId);
    if (write && ['RESOLVED', 'CANCELLED'].includes(item.state)) {
      throw new ConflictError('Kasus sudah ditutup.', 'STATE_CONFLICT');
    }
    return { ...access, receiptId: item.receipt_id, inboundId: item.inbound_id };
  }
  if (!scope.recommendation_id) throw new ForbiddenError();
  requirePermission('PURCHASING', 'recommendation.respond');
  const item = await readTaskTarget(client, scope.warehouse_id, scope.recommendation_id);
  if (item.assigned_to !== actorId) throw new ForbiddenError('Penugasan bukti berada di luar tanggung jawab akun ini.');
  if (write && item.state !== 'IN_PROGRESS') throw new ConflictError('Penugasan belum dalam pengerjaan.', 'STATE_CONFLICT');
  return access;
}

export async function lockWorkflowEvidenceRead(
  client: PoolClient, scope: WorkflowEvidenceScope, session: ScopedSessionIdentity,
): Promise<EvidenceAccess> {
  const { accountId: actorId, role, sessionId } = session;
  if (role === 'PURCHASING') return lockPurchasingEvidenceTarget(client, scope, actorId, false, sessionId);
  const access = { actorId, scope };
  if (scope.recommendation_id) {
    await requireScopedGrant(client, session, scope, 'recommendation.verify');
    const item = await readTaskTarget(client, scope.warehouse_id, scope.recommendation_id);
    if (item.assigned_by === actorId || item.assigned_to === actorId) throw new ForbiddenError();
    return { ...access, lane: 'TASK_REVIEW' };
  }
  if (!scope.case_id || (role !== 'WAREHOUSE' && role !== 'MANAGEMENT')) throw new ForbiddenError();
  await lockCurrentSessionScope(client, session, scope);
  const item = await readCaseTarget(client, scope.warehouse_id, scope.case_id);
  if (item.issue === 'DAMAGE') {
    if (role === 'MANAGEMENT') {
      await requireScopedGrant(client, session, scope, 'damage.oversight.read');
      return { ...access, lane: 'DAMAGE_OVERSIGHT' };
    }
    await requireScopedGrant(client, session, scope, 'damage.verify');
    return { ...access, lane: 'DAMAGE' };
  }
  if (role === 'WAREHOUSE') {
    await requireScopedGrant(client, session, scope, 'supplier.case.verify_physical');
    return { ...access, lane: 'PHYSICAL' };
  }
  await requireScopedGrant(client, session, scope, 'supplier.case.verify_evaluation');
  return { ...access, lane: 'EVALUATION' };
}

export interface WorkflowEvidenceRecord extends EvidenceRecord {
  created_at_exact: string;
  supplier_case_id: string | null;
  recommendation_id: string | null;
  storage_state: WorkflowEvidenceDto['status'];
}

/** New evidence stays on its exact target. Legacy receipt evidence is only projected through related cases or prior task submissions. */
export async function readWorkflowEvidence(client: PoolClient, access: EvidenceAccess, options: {
  id?: string; limit: number; after?: readonly [string, string];
}): Promise<WorkflowEvidenceRecord[]> {
  const { scope, actorId, lane, receiptId, inboundId } = access;
  const { rows } = await client.query<WorkflowEvidenceRecord>(
    `SELECT e.id::text,e.stock_line_id::text,e.receipt_id::text,e.supplier_case_id::text,e.recommendation_id::text,
            e.file_name,e.media_type,e.size_bytes::text,e.file_hash,e.private_storage_key,e.storage_state,e.verified_at,
            COALESCE(j.warehouse_id,t.warehouse_id)::text AS warehouse_id,t.batch_id::text,
            COALESCE(e.supplier_case_id,e.recommendation_id,t.parent_id)::text AS snapshot_id,
            to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
     FROM evidence e
     LEFT JOIN evidence_upload_jobs j ON j.id=e.id
     LEFT JOIN uji_evidence_target_scope t ON t.target_kind='RECEIPT' AND t.target_id=e.receipt_id
     WHERE e.storage_state IN ('PENDING_FINALIZE','READY','FAILED') AND ($10::uuid IS NULL OR e.id=$10)
       AND ($8::timestamptz IS NULL OR (e.created_at,e.id)<($8::timestamptz,$9::uuid))
       AND (
         (j.warehouse_id=$1 AND $4='BUYER' AND e.created_by=$5
           AND (e.supplier_case_id=$2 OR e.recommendation_id=$3))
         OR (e.storage_state='READY' AND (
           ($4='BUYER' AND t.warehouse_id=$1 AND (e.receipt_id=$6 OR t.parent_id=$7))
           OR ($4='DAMAGE_OVERSIGHT' AND e.id IN (SELECT allowed.evidence_id FROM (${damageOversightAssociations}) allowed))
           OR ((j.warehouse_id=$1 AND e.supplier_case_id=$2) OR t.warehouse_id=$1) AND EXISTS (
             SELECT 1 FROM case_action_evidence ev JOIN case_actions a ON a.case_id=ev.case_id AND a.case_version=ev.case_version
             WHERE ev.case_id=$2 AND ev.evidence_id=e.id AND (
               $4='BUYER' OR ($4 IN ('PHYSICAL','EVALUATION') AND a.action='SUBMIT_REVIEW' AND a.review_lane=$4)
               OR ($4='DAMAGE' AND a.action IN ('DISPOSITION','RETURN_TRACK'))
             )
           )
           OR ((j.warehouse_id=$1 AND e.recommendation_id=$3) OR t.warehouse_id=$1)
             AND $4 IN ('BUYER','TASK_REVIEW') AND EXISTS (
               SELECT 1 FROM recommendation_action_evidence ev WHERE ev.recommendation_id=$3 AND ev.evidence_id=e.id
             )
         ))
       )
     ORDER BY e.created_at DESC,e.id DESC LIMIT $11`,
    [scope.warehouse_id, scope.case_id ?? null, scope.recommendation_id ?? null, lane, actorId,
      receiptId ?? null, inboundId ?? null, options.after?.[0] ?? null, options.after?.[1] ?? null, options.id ?? null, options.limit],
  );
  return rows;
}

export async function readWorkflowEvidenceItem(client: PoolClient, access: EvidenceAccess, id: string) {
  const [item] = await readWorkflowEvidence(client, access, { id, limit: 1 });
  if (!item) throw new NotFoundError('Bukti tidak ditemukan pada lingkup workflow ini.');
  return item;
}

export function workflowEvidenceDto(row: WorkflowEvidenceRecord): WorkflowEvidenceDto {
  return {
    evidence_id: row.id, warehouse_id: row.warehouse_id, mode: 'UJI', case_id: row.supplier_case_id,
    recommendation_id: row.recommendation_id, receipt_id: row.receipt_id ?? null,
    file_name: safeEvidenceFilename(row.file_name, row.media_type), media_type: row.media_type,
    size_bytes: Number(row.size_bytes), status: row.storage_state, verified_at: row.verified_at?.toISOString() ?? null,
    created_at: row.created_at_exact,
  };
}
