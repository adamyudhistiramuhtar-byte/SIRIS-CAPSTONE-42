import type { Pool, PoolClient } from 'pg';

export const CANONICAL_AUDIT_ACTIONS = [
  'import.stage',
  'import.validate',
  'import.commit',
  'import.cancel',
  'import.recovery',
  'notification.read',
  'notification.mark_read',
  'work_order.read',
  'evidence.read',
  'evidence.cleanup',
  'audit.lineage.read',
  'reconciliation.create',
  'reconciliation.preview',
  'report.create',
  'report.export',
  'evidence.create',
  'evidence.accept',
  'evidence.upload',
  'evidence.finalize',
  'evidence.integrity',
] as const;
export const LEGACY_AUDIT_ACTIONS = ['IMPORT_STAGED', 'IMPORT_VALIDATED', 'IMPORT_COMMITTED', 'IMPORT_CANCELLED'] as const;
export const ADMINISTRATIVE_AUDIT_ACTIONS = [
  'account.create', 'account.access.update', 'account.reset', 'account.reset.target.read', 'account.permission.update', 'account.bootstrap',
] as const;
const OPERATIONAL_WORKFLOW_ACTIONS = ['correction.request', 'correction.revise', 'correction.review', 'correction.apply', 'correction.cancel',
  'case.create', 'case.action', 'case.damage.report', 'case.damage.revise', 'case.disposition.decide',
  'case.disposition.execute', 'case.return.track', 'case.damage.verify', 'recommendation.assign',
  'recommendation.respond', 'recommendation.verify', 'kpi.propose', 'kpi.decide'] as const;
export const AUDIT_ACTIONS = [...CANONICAL_AUDIT_ACTIONS, ...LEGACY_AUDIT_ACTIONS, ...OPERATIONAL_WORKFLOW_ACTIONS] as const;
export type WorkflowAuditAction = 'import.commit' | (typeof OPERATIONAL_WORKFLOW_ACTIONS)[number] |
  Exclude<(typeof ADMINISTRATIVE_AUDIT_ACTIONS)[number], 'account.reset.target.read'>;
export type AuditAction = (typeof AUDIT_ACTIONS)[number] | (typeof ADMINISTRATIVE_AUDIT_ACTIONS)[number];

const CANONICAL_BY_LEGACY: Partial<Record<AuditAction, (typeof CANONICAL_AUDIT_ACTIONS)[number]>> = {
  IMPORT_STAGED: 'import.stage',
  IMPORT_VALIDATED: 'import.validate',
  IMPORT_COMMITTED: 'import.commit',
  IMPORT_CANCELLED: 'import.cancel',
};

export function canonicalAuditAction(action: AuditAction): AuditAction {
  return CANONICAL_BY_LEGACY[action] ?? action;
}

export const AUDIT_OUTCOMES = ['SUCCESS', 'FAILURE', 'CANCELLED', 'DENIED', 'PENDING', 'REPLAYED'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/**
 * Allowlist #22 yang sudah dipakai sebelum SRS-52. Nilai ini dipertahankan agar
 * baris historis dan pemanggil lama tetap kompatibel.
 */
export const LEGACY_AUDIT_REASON_CODES = [
  'TRANSACTION_FAILED',
  'ACCESS_DENIED',
  'USER_CANCELLED',
  'DATABASE_UNAVAILABLE',
  'INVALID_METADATA',
  'INVALID_FILE',
  'LIMIT_EXCEEDED',
  'SOURCE_REQUIRED',
  'CUTOFF_UNVERIFIED',
] as const;

/**
 * PMD-03: enam kode penolakan bisnis SRS-52, diambil persis dari SERAH_TERIMA
 * PERSISTENCE SRS-52 (tanpa penamaan ulang).
 */
export const SRS52_DENIAL_REASON_CODES = [
  'IDEMPOTENCY_CONFLICT',
  'PREVIEW_CHANGED',
  'PREVIEW_EXPIRED',
  'STATE_CONFLICT',
  'WARNING_ACKNOWLEDGEMENT_OPEN',
  'MODE_NOT_ENABLED',
] as const;

export const AUDIT_REASON_CODES = [...LEGACY_AUDIT_REASON_CODES, ...SRS52_DENIAL_REASON_CODES] as const;
export type AuditReasonCode = (typeof AUDIT_REASON_CODES)[number];

export interface AuditEventInput {
  actorId: string | null;
  warehouseId: string | null;
  mode: 'UJI';
  batchId: string | null;
  batchIds?: readonly string[];
  runId?: string;
  evidenceId?: string;
  rulesVersion?: string;
  action: AuditAction;
  outcome: AuditOutcome;
  correlationId: string;
  reasonCode?: AuditReasonCode | null;
  contextSafe: Record<string, string | number | boolean | null>;
}

const numericAuditFields = new Set(['row_count','error_count','warning_count','committed_count','evidence_count',
  'line_count','notification_count','event_count','removed_objects','attempt_count','task_age_seconds','access_version','correction_version','case_version','recommendation_version','policy_version']);
const idAuditFields = new Set(['warehouse_id','batch_id','preview_revision_id','run_id','evidence_id','stock_line_id','account_id','correction_id','case_id','recommendation_id','notification_id','policy_id','report_id']);
const codeAuditFields = new Set(['kind','failure_code','source_status','mode','outcome','previous_state','stage']);
const versionAuditFields = new Set(['contract_version','source_adapter_version','validation_version','rules_version']);
const uuidValue = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const versionValue = /^(?:proposed|uji|siris|candidate)[a-z0-9./-]{0,56}$/;

export function sanitizeAuditContext(context: Record<string, unknown>) {
  const sanitized: AuditEventInput['contextSafe'] = {};
  for (const [key, value] of Object.entries(context ?? {})) {
    if (numericAuditFields.has(key) && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) sanitized[key] = value;
    if (idAuditFields.has(key) && typeof value === 'string' && uuidValue.test(value)) sanitized[key] = value;
    if (codeAuditFields.has(key) && typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(value)) sanitized[key] = value;
    if (versionAuditFields.has(key) && typeof value === 'string' && versionValue.test(value)) sanitized[key] = value;
    if (key === 'permission' && typeof value === 'string' && /^[a-z.]{1,64}$/.test(value)) sanitized[key] = value;
    if (key === 'granted' && typeof value === 'boolean') sanitized[key] = value;
    if (key === 'action' && (value === 'REVALIDATE' || value === 'CANCEL')) sanitized[key] = value;
  }
  return sanitized;
}

/** Add only scoped source associations and append within the caller's transaction. */
export async function appendAuditEvent(client: PoolClient, event: AuditEventInput): Promise<string | null> {
  if (event.reasonCode && !(AUDIT_REASON_CODES as readonly string[]).includes(event.reasonCode)) {
    throw new Error('INVALID_AUDIT_REASON_CODE');
  }
  const { rows: [inserted] } = await client.query<{ id: string }>(
    `INSERT INTO audit_events
      (actor_id, warehouse_id, mode, batch_id, action, outcome, correlation_id, reason_code, context_safe,
       actor_kind, run_id, evidence_id, rules_version)
     VALUES ($1,$2,$3,(SELECT id FROM import_batches WHERE id=$4 AND warehouse_id=$2 AND mode=$3),
       $5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13) RETURNING id::text`,
    [event.actorId, event.warehouseId, event.mode, event.batchId, event.action,
      event.outcome, event.correlationId, event.reasonCode ?? null, JSON.stringify(sanitizeAuditContext(event.contextSafe)),
      event.actorId === null ? 'SYSTEM' : 'USER', event.runId ?? null, event.evidenceId ?? null,
      event.rulesVersion && versionValue.test(event.rulesVersion) ? event.rulesVersion : null],
  );
  const batches = [...new Set([...(event.batchId ? [event.batchId] : []), ...(event.batchIds ?? [])])];
  if (inserted && batches.length > 0) {
    await client.query(
      `INSERT INTO audit_event_batches(event_id,batch_id)
       SELECT $1,id FROM import_batches WHERE id=ANY($2::uuid[]) AND warehouse_id=$3 AND mode=$4`,
      [inserted.id, batches, event.warehouseId, event.mode],
    );
  }
  return inserted?.id ?? null;
}

/**
 * Mencatat event audit pada transaksi baru, dipisah dari transaksi operasi yang
 * sedang rollback, sehingga kegagalan operasi tidak ikut terhapus dari jejak audit.
 */
export async function recordAuditEvent(pool: Pool, event: AuditEventInput): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await appendAuditEvent(client, event);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.warn(JSON.stringify({ event: 'AUDIT_PERSISTENCE_FAILED', correlation_id: event.correlationId, action: event.action }));
    throw error;
  } finally {
    client.release();
  }
}
