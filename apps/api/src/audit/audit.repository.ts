import type { Pool, PoolClient } from 'pg';

export const CANONICAL_AUDIT_ACTIONS = [
  'import.stage',
  'import.validate',
  'import.commit',
  'import.cancel',
  'import.recovery',
  'notification.read',
  'work_order.read',
  'evidence.read',
  'evidence.cleanup',
  'audit.lineage.read',
  'reconciliation.create',
  'reconciliation.preview',
  'evidence.create',
] as const;
export const LEGACY_AUDIT_ACTIONS = ['IMPORT_STAGED', 'IMPORT_VALIDATED', 'IMPORT_COMMITTED', 'IMPORT_CANCELLED'] as const;
export const AUDIT_ACTIONS = [...CANONICAL_AUDIT_ACTIONS, ...LEGACY_AUDIT_ACTIONS] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const CANONICAL_BY_LEGACY: Partial<Record<AuditAction, (typeof CANONICAL_AUDIT_ACTIONS)[number]>> = {
  IMPORT_STAGED: 'import.stage',
  IMPORT_VALIDATED: 'import.validate',
  IMPORT_COMMITTED: 'import.commit',
  IMPORT_CANCELLED: 'import.cancel',
};

export function canonicalAuditAction(action: AuditAction): AuditAction {
  return CANONICAL_BY_LEGACY[action] ?? action;
}

export const AUDIT_OUTCOMES = ['SUCCESS', 'FAILURE', 'CANCELLED', 'DENIED'] as const;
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
  actorId: string;
  warehouseId: string;
  mode: 'UJI';
  batchId: string | null;
  action: AuditAction;
  outcome: AuditOutcome;
  correlationId: string;
  reasonCode?: AuditReasonCode | null;
  contextSafe: Record<string, string | number | boolean | null>;
}

/** Insert-only repository. Payload ini sengaja tidak menerima raw file atau secret. */
export async function appendAuditEvent(client: PoolClient, event: AuditEventInput): Promise<void> {
  if (event.reasonCode && !(AUDIT_REASON_CODES as readonly string[]).includes(event.reasonCode)) {
    throw new Error('INVALID_AUDIT_REASON_CODE');
  }
  await client.query(
    `INSERT INTO audit_events
      (actor_id, warehouse_id, mode, batch_id, action, outcome, correlation_id, reason_code, context_safe)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [event.actorId, event.warehouseId, event.mode, event.batchId, event.action,
      event.outcome, event.correlationId, event.reasonCode ?? null, JSON.stringify(event.contextSafe)],
  );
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
    throw error;
  } finally {
    client.release();
  }
}
