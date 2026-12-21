import type { PoolClient } from 'pg';
import { requireUjiMode } from '../../auth/data-scope.js';
import { AppError } from '../../errors/app-error.js';
import { assertFreshPreview, readPreviewRevision } from './import-preview.service.js';
import { validateStagedImport } from './import-validation-context.js';
import type { PersistedBatch } from './import-staging.repository.js';

export type RecoveryOutcome =
  | 'INVALID' | 'EXPIRED' | 'CHANGED' | 'CANCELLED' | 'UNKNOWN'
  | 'VALID' | 'STAGED' | 'COMMITTED';

export interface RecoverySnapshot {
  batchId: string;
  kind: string;
  warehouseId: string;
  status: string;
  previewState: string | null;
  previewExpiresAt: string | Date | null;
  sourceHash: string;
  idempotencyKey: string | null;
  unresolvedMutation: boolean;
  previewStale?: boolean;
}

export interface RecoveryAssessment {
  outcome: RecoveryOutcome;
  batch_id: string;
  stable_batch_uuid: string;
  source_hash: string;
  idempotency_key: string | null;
  allowed_actions: readonly string[];
  retry_mutation: boolean;
  reason: string;
}

export async function readRecoverySnapshot(client: PoolClient, batch: PersistedBatch, now: Date): Promise<RecoverySnapshot> {
  requireUjiMode(batch.mode);
  const idem = await client.query<{ idempotency_key: string; status: string }>(
    `SELECT idempotency_key, status FROM idempotency_records
     WHERE actor_id=$1 AND action_type='import.stage' AND response_payload->>'batch_id'=$2
       AND (status='COMPLETED' OR expires_at > CURRENT_TIMESTAMP)
     ORDER BY created_at DESC`,
    [batch.actor_id, batch.batch_id],
  );
  const unresolvedMutation = idem.rows.some((row) => row.status === 'IN_PROGRESS');
  let previewStale = false;
  if (batch.status === 'VALIDATED' && batch.preview_state === 'VALID' && batch.preview_expires_at &&
      new Date(batch.preview_expires_at) > now && !unresolvedMutation) {
    try {
      const revision = await readPreviewRevision(client, batch);
      assertFreshPreview(revision, await validateStagedImport(client, batch));
    } catch (error) {
      if (!(error instanceof AppError) || !['PREVIEW_STALE', 'STAGING_INCOMPLETE'].includes(error.code)) throw error;
      previewStale = true;
    }
  }
  return {
    batchId: batch.batch_id, kind: batch.kind, warehouseId: batch.warehouse_id, status: batch.status,
    previewState: batch.preview_state, previewExpiresAt: batch.preview_expires_at, sourceHash: batch.source_hash,
    idempotencyKey: idem.rows.find((row) => row.status === 'COMPLETED')?.idempotency_key ?? idem.rows[0]?.idempotency_key ?? null,
    unresolvedMutation, previewStale,
  };
}

export function assessRecovery(
  snapshot: RecoverySnapshot,
  now: Date,
  expectedSourceHash?: string,
): RecoveryAssessment {
  const base = {
    batch_id: snapshot.batchId,
    stable_batch_uuid: snapshot.batchId,
    source_hash: snapshot.sourceHash,
    idempotency_key: snapshot.idempotencyKey,
  };
  if (snapshot.unresolvedMutation) {
    return { ...base, outcome: 'UNKNOWN', allowed_actions: ['QUERY_STATUS'], retry_mutation: false,
      reason: 'Mutasi sebelumnya belum dapat dipastikan; jangan mengulang operasi sampai status(batch) dipastikan.' };
  }
  if (expectedSourceHash && expectedSourceHash !== snapshot.sourceHash) {
    return { ...base, outcome: 'CHANGED', allowed_actions: ['NEW_UPLOAD'], retry_mutation: false,
      reason: 'Hash sumber berubah; batch lama tidak dapat dipulihkan dengan sumber baru.' };
  }
  if (snapshot.status === 'CANCELLED') {
    return { ...base, outcome: 'CANCELLED', allowed_actions: ['NEW_UPLOAD'], retry_mutation: false,
      reason: 'Batch dibatalkan secara eksplisit; buat batch baru bila diperlukan.' };
  }
  if (snapshot.status === 'COMMITTED') {
    return { ...base, outcome: 'COMMITTED', allowed_actions: [], retry_mutation: false,
      reason: 'Batch sudah committed; tidak ada pemulihan yang diperlukan.' };
  }
  if (snapshot.previewState === 'INVALID') {
    return { ...base, outcome: 'INVALID', allowed_actions: ['NEW_UPLOAD'], retry_mutation: false,
      reason: 'Validasi menghasilkan error; perbaiki sumber lalu unggah batch baru.' };
  }
  if (snapshot.previewState === 'VALID' && snapshot.previewExpiresAt && new Date(snapshot.previewExpiresAt).getTime() <= now.getTime()) {
    return { ...base, outcome: 'EXPIRED', allowed_actions: ['REVALIDATE'], retry_mutation: true,
      reason: 'Preview kedaluwarsa; validasi ulang dapat dilakukan dengan idempotency key yang sama.' };
  }
  if (snapshot.previewStale) {
    return { ...base, outcome: 'CHANGED', allowed_actions: ['REVALIDATE'], retry_mutation: true,
      reason: 'Referensi relevan atau aturan validasi berubah; buat revisi preview baru.' };
  }
  if (snapshot.status === 'STAGED' && !snapshot.previewState) {
    return { ...base, outcome: 'STAGED', allowed_actions: ['VALIDATE'], retry_mutation: false,
      reason: 'Batch masih staged; jalankan validasi normal.' };
  }
  return { ...base, outcome: 'VALID', allowed_actions: [], retry_mutation: false,
    reason: 'Batch dalam keadaan valid; tidak ada pemulihan yang diperlukan.' };
}
