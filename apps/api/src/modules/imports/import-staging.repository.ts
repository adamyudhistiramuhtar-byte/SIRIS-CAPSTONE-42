import { randomUUID, createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ImportKind, StageActor, StageMetadata, StageResult, NormalizedSourceRow } from './staging-contract.js';
import { StageError } from './staging-contract.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { appendAuditEvent, recordAuditEvent } from '../../audit/audit.repository.js';
import { stableJson } from '../import-validation/fingerprint.js';
import type { DbBatchStatus } from './batch-status.js';

const IMPORT_BATCH_CUTOFF_FK = 'import_batches_cutoff_id_fkey';

/**
 * cutoff_id yang tidak ada di cutoff_contexts ditolak PostgreSQL sebagai
 * foreign_key_violation (23503) pada constraint import_batches.cutoff_id.
 * Hanya constraint itu yang dipetakan; pelanggaran lain tetap STAGING_FAILED.
 */
export function isMissingCutoffReference(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23503' && constraint === IMPORT_BATCH_CUTOFF_FK;
}

export interface PersistedBatch extends Omit<StageResult, 'status'> {
  status: 'STAGED' | 'VALIDATED' | 'COMMITTED' | 'CANCELLED';
  actor_id: string;
  source_reference: string;
  source_timezone: string | null;
  cutoff_id: string | null;
  metadata: Record<string, unknown>;
  preview_state: 'VALID' | 'INVALID' | null;
  preview_fingerprint: string | null;
  preview_expires_at: string | null;
  reference_snapshot_hash: string | null;
  validation_version: string | null;
  created_at: string;
}

export interface ImportStageResult extends Omit<StageResult, 'status'> {
  status: DbBatchStatus;
  preview_state: 'VALID' | 'INVALID' | null;
}

export interface StoredValidationRow {
  id: string;
  row_number: number;
  component: string;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
}

export interface ImportHistoryItem {
  batch_id: string;
  kind: PersistedBatch['kind'];
  warehouse_id: string;
  mode: 'UJI';
  status: PersistedBatch['status'];
  preview_state: PersistedBatch['preview_state'];
  row_count: number;
  source_reference: string;
  source_hash: string;
  created_at: string;
  updated_at: string;
  preview_expires_at: string | null;
}

export function sourceHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Fingerprint operasi staging UJI (API-01); hash authoritative dari payload yang divalidasi. */
export interface ImportStageFingerprintInput {
  kind: ImportKind;
  warehouseId: string;
  mode: 'UJI';
  contractVersion: string;
  sourceAdapterVersion: string;
  sourceHash: string;
  sourceReference: string;
  sourceTimezone: string | null;
  cutoffId: string | null;
  metadata: Record<string, unknown>;
  rowCount: number;
}

export function computeImportStageFingerprint(input: ImportStageFingerprintInput): string {
  const payload = {
    kind: input.kind,
    warehouse_id: input.warehouseId,
    mode: input.mode,
    contract_version: input.contractVersion,
    source_adapter_version: input.sourceAdapterVersion,
    source_hash: input.sourceHash,
    source_reference: input.sourceReference,
    source_timezone: input.sourceTimezone,
    cutoff_id: input.cutoffId,
    metadata: input.metadata,
    row_count: input.rowCount,
  };
  return createHash('sha256').update(stableJson(payload)).digest('hex');
}

export class PostgresImportStagingRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * SRS-47/SRS-48: verifikasi ulang otorisasi di dalam transaksi bisnis agar
   * perubahan `users.is_active`, `user_warehouses`, atau `warehouses.is_active`
   * setelah middleware tidak dapat lolos. Baris dikunci `FOR SHARE` agar
   * perubahan otorisasi menunggu transaksi ini selesai.
   */
  static async assertTransactionalAuthorization(
    client: PoolClient,
    actorId: string,
    warehouseId: string,
  ): Promise<void> {
    const result = await client.query(
      `SELECT 1
       FROM users u
       JOIN user_warehouses uw ON uw.user_id = u.id
       JOIN warehouses w ON w.id = uw.warehouse_id
       WHERE u.id = $1 AND u.is_active = TRUE
         AND uw.warehouse_id = $2 AND w.is_active = TRUE
       FOR SHARE OF u, uw, w`,
      [actorId, warehouseId],
    );
    if (!result.rowCount) {
      throw new ForbiddenError('Otorisasi akun atau gudang tidak lagi berlaku.');
    }
  }

  async createBatch(input: {
    actor: StageActor;
    metadata: StageMetadata;
    rows: readonly NormalizedSourceRow[];
    fileName: string;
    fileSize: number;
    sourceAdapterVersion: string;
    sourceMetadata: Record<string, unknown>;
    sourceHash: string;
    correlationId: string;
    idempotencyKey?: string | null;
    fingerprint?: string | null;
    idempotencyTtlSeconds?: number;
  }): Promise<ImportStageResult> {
    const client = await this.pool.connect();
    const batchId = randomUUID();
    let commitStarted = false;
    let conflictBatchId: string | null = null;
    try {
      await client.query('BEGIN');
      if (input.idempotencyKey) {
        const inserted = await client.query(
          `INSERT INTO idempotency_records
             (idempotency_key, actor_id, action_type, status, response_payload, expires_at)
           VALUES ($1, $2, 'import.stage', 'IN_PROGRESS', NULL,
                   CURRENT_TIMESTAMP + ($3 * interval '1 second'))
           ON CONFLICT (actor_id, action_type, idempotency_key) DO UPDATE
             SET status='IN_PROGRESS', response_payload=NULL,
                 expires_at=CURRENT_TIMESTAMP + ($3 * interval '1 second')
             WHERE idempotency_records.expires_at <= CURRENT_TIMESTAMP`,
          [input.idempotencyKey, input.actor.actor_id, input.idempotencyTtlSeconds ?? 86400],
        );
        if (inserted.rowCount === 0) {
          const reservation = await client.query(
            `SELECT id, status, response_payload
             FROM idempotency_records
             WHERE actor_id = $1 AND action_type = 'import.stage' AND idempotency_key = $2
             FOR UPDATE`,
            [input.actor.actor_id, input.idempotencyKey],
          );
          if (reservation.rowCount) {
            const existing = reservation.rows[0] as {
              status: string;
              response_payload: { batch_id?: string; fingerprint?: string } | null;
            };
            await PostgresImportStagingRepository.assertTransactionalAuthorization(
              client,
              input.actor.actor_id,
              input.metadata.warehouse_id,
            );
            const storedBatchId = existing.response_payload?.batch_id ?? null;
            const storedFingerprint = existing.response_payload?.fingerprint ?? null;
            if (storedBatchId) conflictBatchId = storedBatchId;
            if (existing.status !== 'COMPLETED' || !storedBatchId) {
              await client.query('ROLLBACK').catch(() => undefined);
              throw new StageError('OUTCOME_UNKNOWN', input.correlationId, batchId);
            }
            if (storedFingerprint !== (input.fingerprint ?? null)) {
              await client.query('ROLLBACK').catch(() => undefined);
              throw new ConflictError('Operasi ditolak; periksa izin atau kesamaan request.', 'IDEMPOTENCY_CONFLICT');
            }
            const replay = await PostgresImportStagingRepository.findBatchById(client, storedBatchId, input.actor);
            if (!replay) {
              await client.query('ROLLBACK').catch(() => undefined);
              throw new NotFoundError('Batch UJI tidak ditemukan.');
            }
            await client.query('COMMIT');
            return { ...replay, replayed: true };
          }
        }
      }
      await PostgresImportStagingRepository.assertTransactionalAuthorization(
        client,
        input.actor.actor_id,
        input.metadata.warehouse_id,
      );
      await client.query(
        `INSERT INTO import_batches
          (id, warehouse_id, kind, mode, status, file_name, file_size_bytes, row_count, created_by,
           source_hash, contract_version, source_adapter_version, source_reference, source_timezone,
           cutoff_id, metadata, source_metadata)
         VALUES ($1,$2,$3,'UJI','STAGED',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb)`,
        [batchId, input.metadata.warehouse_id, input.metadata.kind, input.fileName,
          input.fileSize, input.rows.length, input.actor.actor_id, input.sourceHash,
          input.metadata.contract_version, input.sourceAdapterVersion, input.metadata.source_reference,
          input.metadata.source_timezone ?? null, input.metadata.cutoff_id ?? null,
          JSON.stringify(input.metadata), JSON.stringify(input.sourceMetadata)],
      );
      for (const row of input.rows) {
        await client.query(
          `INSERT INTO staging_rows (batch_id,row_number,raw_payload,validation_status,component,normalized_payload)
           VALUES ($1,$2,$3::jsonb,'PENDING',$4,$5::jsonb)`,
          [batchId, row.row_number, JSON.stringify(row.raw), row.component, JSON.stringify(row.normalized)],
        );
      }
      await appendAuditEvent(client, {
        actorId: input.actor.actor_id,
        warehouseId: input.metadata.warehouse_id,
        mode: 'UJI',
        batchId,
        action: 'import.stage',
        outcome: 'SUCCESS',
        correlationId: input.correlationId,
        contextSafe: {
          kind: input.metadata.kind,
          row_count: input.rows.length,
          contract_version: input.metadata.contract_version,
          source_adapter_version: input.sourceAdapterVersion,
          source_hash: input.sourceHash,
        },
      });
      if (input.idempotencyKey) {
        const saved = await client.query(
          `UPDATE idempotency_records
           SET status='COMPLETED', response_payload=$3::jsonb
           WHERE actor_id=$1 AND action_type='import.stage' AND idempotency_key=$2`,
          [input.actor.actor_id, input.idempotencyKey, JSON.stringify({ batch_id: batchId, fingerprint: input.fingerprint ?? null })],
        );
        if (saved.rowCount !== 1) {
          throw new ConflictError('Reservation idempotency tidak ditemukan.', 'IDEMPOTENCY_CONFLICT');
        }
      }
      commitStarted = true;
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof ForbiddenError || error instanceof NotFoundError) throw error;
      if (error instanceof ConflictError) {
        if (error.code === 'IDEMPOTENCY_CONFLICT') {
          await recordAuditEvent(this.pool, {
            actorId: input.actor.actor_id,
            warehouseId: input.metadata.warehouse_id,
            mode: 'UJI',
            batchId: conflictBatchId,
            action: 'import.stage',
            outcome: 'FAILURE',
            correlationId: input.correlationId,
            reasonCode: 'IDEMPOTENCY_CONFLICT',
            contextSafe: {
              kind: input.metadata.kind,
              failure_code: error.code,
            },
          }).catch(() => undefined);
        }
        throw error;
      }
      const knownFailure = error instanceof StageError
        ? error
        : isMissingCutoffReference(error)
          ? new StageError('CUTOFF_UNVERIFIED', input.correlationId, batchId)
          : null;
      await recordAuditEvent(this.pool, {
        actorId: input.actor.actor_id,
        warehouseId: input.metadata.warehouse_id,
        mode: 'UJI',
        batchId,
        action: 'import.stage',
        outcome: 'FAILURE',
        correlationId: input.correlationId,
        contextSafe: {
          kind: input.metadata.kind,
          failure_code: knownFailure ? knownFailure.code : 'STAGING_FAILED',
          row_count: input.rows.length,
          contract_version: input.metadata.contract_version,
          source_adapter_version: input.sourceAdapterVersion,
        },
      }).catch(() => undefined);
      if (knownFailure) throw knownFailure;
      throw new StageError(commitStarted ? 'OUTCOME_UNKNOWN' : 'STAGING_FAILED', input.correlationId, batchId);
    } finally {
      client.release();
    }
    return {
      batch_id: batchId,
      kind: input.metadata.kind,
      warehouse_id: input.metadata.warehouse_id,
      mode: 'UJI',
      status: 'STAGED',
      preview_state: null,
      contract_version: input.metadata.contract_version,
      source_adapter_version: input.sourceAdapterVersion,
      source_hash: input.sourceHash,
      row_count: input.rows.length,
      correlation_id: input.correlationId,
    };
  }

  async withClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try { return await work(client); } finally { client.release(); }
  }

  static async findBatchById(client: PoolClient, batchId: string, actor: StageActor): Promise<ImportStageResult | null> {
    const result = await client.query<{
      batch_id: string;
      kind: ImportKind;
      warehouse_id: string;
      mode: 'UJI';
      status: DbBatchStatus;
      preview_state: 'VALID' | 'INVALID' | null;
      contract_version: string;
      source_adapter_version: string;
      source_hash: string;
      row_count: number;
      actor_id: string;
    }>(
      `SELECT id::text AS batch_id, kind, warehouse_id::text AS warehouse_id, mode, status, preview_state,
              contract_version, source_adapter_version, source_hash, row_count, created_by::text AS actor_id
       FROM import_batches
       WHERE id = $1 AND created_by = $2 AND warehouse_id = ANY($3::uuid[])`,
      [batchId, actor.actor_id, actor.warehouse_ids],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      batch_id: row.batch_id,
      kind: row.kind,
      warehouse_id: row.warehouse_id,
      mode: row.mode,
      status: row.status,
      preview_state: row.preview_state ?? null,
      contract_version: row.contract_version,
      source_adapter_version: row.source_adapter_version,
      source_hash: row.source_hash,
      row_count: row.row_count,
      correlation_id: row.batch_id,
    };
  }

  static async findOwnedBatch(client: PoolClient, batchId: string, actor: StageActor, lock = false): Promise<PersistedBatch | null> {
    const result = await client.query(
      `SELECT id::text AS batch_id, kind, warehouse_id::text, mode, status,
              contract_version, source_adapter_version, source_hash, row_count,
              created_by::text AS actor_id, source_reference, source_timezone, cutoff_id::text,
              metadata, preview_state, preview_fingerprint, preview_expires_at,
              reference_snapshot_hash, validation_version, created_at
       FROM import_batches
       WHERE id = $1 AND created_by = $2 AND warehouse_id = ANY($3::uuid[])
       ${lock ? 'FOR UPDATE' : ''}`,
      [batchId, actor.actor_id, actor.warehouse_ids],
    );
    return result.rows[0] ?? null;
  }

  static async listOwnedBatches(client: PoolClient, actor: StageActor, kind: ImportKind, warehouseId: string, limit: number): Promise<ImportHistoryItem[]> {
    const result = await client.query(
      `SELECT id::text AS batch_id, kind, warehouse_id::text, mode, status, preview_state,
              row_count, source_reference, created_at, updated_at, preview_expires_at
       FROM import_batches
       WHERE created_by=$1 AND warehouse_id=$2 AND warehouse_id=ANY($3::uuid[])
         AND kind=$4 AND mode='UJI'
       ORDER BY created_at DESC, id DESC
       LIMIT $5`,
      [actor.actor_id, warehouseId, actor.warehouse_ids, kind, limit],
    );
    return result.rows.map((row) => ({
      ...row,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      preview_expires_at: row.preview_expires_at?.toISOString() ?? null,
    }));
  }

  static async readRows(client: PoolClient, batchId: string): Promise<StoredValidationRow[]> {
    const result = await client.query(
      `SELECT id::text, row_number, component, raw_payload AS raw, normalized_payload AS normalized
       FROM staging_rows WHERE batch_id = $1 ORDER BY component, row_number`, [batchId],
    );
    return result.rows;
  }
}
