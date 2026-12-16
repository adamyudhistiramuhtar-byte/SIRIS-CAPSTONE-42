import type { Pool, PoolClient } from 'pg';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import {
  AUDIT_REASON_CODES,
  appendAuditEvent,
  recordAuditEvent,
  type AuditReasonCode,
} from '../../audit/audit.repository.js';
import { assertLockedCutoff } from './cutoff-lock.js';
import {
  PostgresImportStagingRepository,
  type PersistedBatch,
} from './import-staging.repository.js';
import type { ImportKind, StageActor } from './staging-contract.js';
import { UJI_DOMAIN_COMMIT_WRITERS } from './domain-writers.js';

export interface DomainCommitInput {
  actor: StageActor;
  batchId: string;
  previewFingerprint: string;
  correlationId: string;
  idempotencyKey: string;
  /** `issue_key` peringatan yang diakui pemanggil (sama dengan `issue.id` pada preview). */
  acknowledgedWarningIds?: readonly string[];
}

export interface DomainCommitContext {
  batch: PersistedBatch;
  actor: StageActor;
  correlationId: string;
  idempotencyKey: string;
}

export interface DomainCommitWriter {
  readonly kind: ImportKind;
  readonly source: string;
  write(client: PoolClient, context: DomainCommitContext): Promise<void>;
}

export const DOMAIN_COMMIT_WRITERS = UJI_DOMAIN_COMMIT_WRITERS;

export interface DomainCommitResult {
  batch_id: string;
  state: 'COMMITTED';
  committed_count: number;
  replayed?: boolean;
}

interface ReplayPayload {
  batch_id?: string;
  fingerprint?: string;
  committed_count?: number;
}

function auditReasonForCommitError(error: unknown): AuditReasonCode | null {
  if (error instanceof ForbiddenError || error instanceof NotFoundError) return 'ACCESS_DENIED';
  const code = error instanceof AppError ? error.code : null;
  if (code === 'BATCH_STATE_INVALID' || code === 'BATCH_STATE_CHANGED' || code === 'STAGING_INCOMPLETE') {
    return 'STATE_CONFLICT';
  }
  return code && (AUDIT_REASON_CODES as readonly string[]).includes(code)
    ? (code as AuditReasonCode)
    : null;
}

export async function commitDomainBatch(
  pool: Pool,
  input: DomainCommitInput,
  writers: Readonly<Record<ImportKind, DomainCommitWriter>> = DOMAIN_COMMIT_WRITERS,
): Promise<DomainCommitResult> {
  const client = await pool.connect();
  let auditWarehouseId = input.actor.warehouse_ids[0] ?? '';
  let auditKind = '';
  try {
    await client.query('BEGIN');
    const batch = await PostgresImportStagingRepository.findOwnedBatch(client, input.batchId, input.actor, true);
    if (!batch) throw new NotFoundError('Batch UJI tidak ditemukan.');
    auditWarehouseId = batch.warehouse_id;
    auditKind = batch.kind;
    await PostgresImportStagingRepository.assertTransactionalAuthorization(
      client, input.actor.actor_id, batch.warehouse_id,
    );
    if (batch.mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `import.commit:${input.actor.actor_id}:${input.idempotencyKey}`,
    ]);
    type Reservation = {
      status: string;
      response_payload: ReplayPayload | null;
      expired: boolean;
    };
    const reservation = await client.query<Reservation>(
      `SELECT status, response_payload, expires_at <= CURRENT_TIMESTAMP AS expired
       FROM idempotency_records
       WHERE actor_id = $1 AND action_type = 'import.commit' AND idempotency_key = $2`,
      [input.actor.actor_id, input.idempotencyKey],
    );
    let existing: Reservation | undefined = reservation.rows[0];
    if (existing?.expired) {
      // TTL habis: reservation lama tidak boleh memblokir operasi baru. Baris
      // dihapus di transaksi yang sama agar unique scope dapat dipakai ulang.
      await client.query(
        `DELETE FROM idempotency_records
         WHERE actor_id=$1 AND action_type='import.commit' AND idempotency_key=$2`,
        [input.actor.actor_id, input.idempotencyKey],
      );
      existing = undefined;
    }
    if (existing) {
      const payload = existing.response_payload;
      if (
        existing.status === 'COMPLETED'
        && payload?.batch_id === batch.batch_id
        && payload.fingerprint === input.previewFingerprint
      ) {
        await client.query('COMMIT');
        return {
          batch_id: batch.batch_id,
          state: 'COMMITTED',
          committed_count: payload.committed_count ?? 0,
          replayed: true,
        };
      }
      throw new ConflictError('Operasi ditolak; periksa izin atau kesamaan request.', 'IDEMPOTENCY_CONFLICT');
    }
    await client.query(
      `INSERT INTO idempotency_records
         (idempotency_key, actor_id, action_type, status, expires_at)
       VALUES ($1, $2, 'import.commit', 'IN_PROGRESS', CURRENT_TIMESTAMP + interval '1 day')`,
      [input.idempotencyKey, input.actor.actor_id],
    );

    if (batch.status !== 'VALIDATED') {
      throw new ConflictError('Batch tidak berada pada state PREVIEW_READY.', 'BATCH_STATE_INVALID');
    }
    if (batch.preview_state === null || batch.preview_state === 'INVALID') {
      throw new ConflictError('Preview UJI tidak berstatus VALID.', 'BATCH_STATE_INVALID');
    }
    if (!batch.preview_expires_at) {
      throw new AppError(410, 'PREVIEW_EXPIRED', 'Preview UJI telah kedaluwarsa.');
    }
    const expiration = await client.query<{ expired: boolean }>(
      'SELECT $1::timestamptz <= CURRENT_TIMESTAMP AS expired', [batch.preview_expires_at],
    );
    if (expiration.rows[0]?.expired) {
      throw new AppError(410, 'PREVIEW_EXPIRED', 'Preview UJI telah kedaluwarsa.');
    }
    if (batch.preview_fingerprint !== input.previewFingerprint) {
      throw new ConflictError('Preview berubah sejak validasi terakhir.', 'PREVIEW_CHANGED');
    }
    const warnings = await client.query<{ issue_key: string | null }>(
      "SELECT issue_key FROM validation_issues WHERE batch_id=$1 AND severity='WARNING'",
      [batch.batch_id],
    );
    const acknowledged = new Set(input.acknowledgedWarningIds ?? []);
    // issue_key NULL tidak dapat dicocokkan; validasi ulang batch mengisinya kembali.
    if (warnings.rows.some((row) => row.issue_key === null || !acknowledged.has(row.issue_key))) {
      throw new ConflictError('Peringatan preview belum diakui.', 'WARNING_ACKNOWLEDGEMENT_OPEN');
    }
    if (['STOCK', 'COUNT'].includes(batch.kind)) {
      await assertLockedCutoff(client, {
        batchId: batch.batch_id,
        kind: batch.kind,
        warehouseId: batch.warehouse_id,
        mode: 'UJI',
        cutoffId: batch.cutoff_id ?? '',
      });
    }
    const writer = writers[batch.kind];
    if (!writer) throw new AppError(422, 'SOURCE_REQUIRED', `Domain writer ${batch.kind} tidak tersedia.`);
    await writer.write(client, {
      batch,
      actor: input.actor,
      correlationId: input.correlationId,
      idempotencyKey: input.idempotencyKey,
    });
    const rows = await PostgresImportStagingRepository.readRows(client, batch.batch_id);
    const committedCount = rows.length;
    const updated = await client.query(
      `UPDATE import_batches
       SET status='COMMITTED', updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND status='VALIDATED'`,
      [batch.batch_id],
    );
    if (updated.rowCount !== 1) {
      throw new ConflictError('State batch berubah selama commit.', 'BATCH_STATE_CHANGED');
    }
    await appendAuditEvent(client, {
      actorId: input.actor.actor_id,
      warehouseId: batch.warehouse_id,
      mode: 'UJI',
      batchId: batch.batch_id,
      action: 'import.commit',
      outcome: 'SUCCESS',
      correlationId: input.correlationId,
      contextSafe: {
        kind: batch.kind,
        committed_count: committedCount,
      },
    });
    const result: DomainCommitResult = {
      batch_id: batch.batch_id,
      state: 'COMMITTED',
      committed_count: committedCount,
    };
    await client.query(
      `UPDATE idempotency_records
       SET status='COMPLETED', response_payload=$3::jsonb
       WHERE actor_id=$1 AND action_type='import.commit' AND idempotency_key=$2`,
      [input.actor.actor_id, input.idempotencyKey,
        JSON.stringify({ ...result, fingerprint: input.previewFingerprint })],
    );
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const securityDenial = error instanceof ForbiddenError || error instanceof NotFoundError;
    await recordAuditEvent(pool, {
      actorId: input.actor.actor_id,
      warehouseId: auditWarehouseId,
      mode: 'UJI',
      batchId: securityDenial ? null : input.batchId,
      action: 'import.commit',
      outcome: securityDenial ? 'DENIED' : 'FAILURE',
      correlationId: input.correlationId,
      reasonCode: auditReasonForCommitError(error),
      contextSafe: {
        kind: auditKind,
        failure_code: error instanceof AppError ? error.code : 'TRANSACTION_FAILED',
      },
    }).catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
