import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { AuthActor } from '../../auth/auth.types.js';
import { assertTransactionalWarehouseAccess } from '../../auth/data-scope.js';
import { appendAuditEvent, recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, ConflictError, ForbiddenError } from '../../errors/app-error.js';
import { isDatabaseConnectionLoss, withTransaction } from '../../shared/db/transaction.js';
import { checkEvidenceUpload, type EvidenceMime } from './evidence-policy.js';
import { validateEvidenceStructure } from './evidence-structure.js';
import { findEvidenceTarget, readEvidence } from './evidence.repository.js';
import type { PrivateEvidenceStorage, StoredEvidence } from './private-evidence-storage.js';

export const EVIDENCE_RULE_VERSION = 'uji-evidence/6';
const MAX_FINALIZE_ATTEMPTS = 5;

type JobState = 'UPLOADING' | 'PENDING_FINALIZE' | 'READY' | 'FAILED';
interface EvidenceJob {
  id: string;
  actor_id: string;
  warehouse_id: string;
  batch_id: string;
  stock_line_id: string;
  staging_key: string;
  request_hash: string;
  file_hash: string;
  file_name: string;
  media_type: EvidenceMime;
  size_bytes: number;
  state: JobState;
  correlation_id: string;
  lease_token: string | null;
  active_lease?: boolean;
  attempts: number;
  accepted_at: Date | null;
}

export interface UploadEvidenceInput {
  actor: AuthActor;
  stockLineId: string;
  idempotencyKey: string;
  correlationId: string;
  mime: EvidenceMime;
  fileName: string;
  bytes: Buffer;
}

function stagedObject(job: EvidenceJob): StoredEvidence {
  return { key: job.staging_key, size: job.size_bytes, sha256: job.file_hash };
}

async function contentOf(bytes: Buffer, mime: EvidenceMime, target: { warehouseId: string; snapshotId: string },
                         actor: AuthActor): Promise<void> {
  const policy = checkEvidenceUpload(
    { id: actor.accountId, role: actor.role, warehouse_ids: actor.warehouses.map(({ id }) => id) },
    { warehouse_id: target.warehouseId, mode: 'UJI', stock_snapshot_id: target.snapshotId },
    mime, bytes, true,
  );
  if (!policy.ok || !(await validateEvidenceStructure(bytes, mime))) {
    throw new AppError(422, 'INVALID_FILE', 'Tipe atau struktur evidence tidak sesuai.');
  }
}

export async function lockEvidenceKey(client: PoolClient, key: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['evidence-object:' + key.toLowerCase()]);
}

async function allocateKey(client: PoolClient, key: string) {
  await lockEvidenceKey(client, key);
  const claim = await client.query('SELECT 1 FROM evidence_cleanup_claims WHERE object_key=$1', [key]);
  if (claim.rowCount) throw new ConflictError('Penyimpanan evidence perlu dicoba ulang.', 'EVIDENCE_KEY_CONFLICT');
}

async function acquireUpload(pool: Pool, input: UploadEvidenceInput, fileHash: string) {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    const target = await findEvidenceTarget(client, input.stockLineId, input.actor);
    await assertTransactionalWarehouseAccess(client, input.actor.accountId, target.warehouse_id, 'WAREHOUSE');
    const scope = [input.actor.accountId, input.idempotencyKey];
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['evidence.create:' + scope.join(':')]);
    const requestHash = createHash('sha256').update(JSON.stringify([
      target.warehouse_id, 'UJI', input.stockLineId, input.fileName, input.mime, fileHash, input.bytes.length,
    ])).digest('hex');
    const { rows: [existing] } = await client.query<EvidenceJob>(
      `SELECT *,lease_until>clock_timestamp() AS active_lease FROM evidence_upload_jobs
       WHERE actor_id=$1 AND idempotency_key=$2 FOR UPDATE`, scope,
    );
    if (existing) {
      if (existing.request_hash !== requestHash || existing.warehouse_id !== target.warehouse_id) {
        throw new ConflictError('Idempotency-Key digunakan untuk request berbeda.', 'IDEMPOTENCY_CONFLICT');
      }
      if (existing.accepted_at) return { id: existing.id, write: null, replayed: true };
      if (existing.active_lease) throw new ConflictError('Unggahan yang sama sedang diproses.', 'EVIDENCE_IN_PROGRESS');
      const staging = randomUUID();
      await allocateKey(client, staging);
      // Preserve the old key's actual scope for orphan cleanup after rotation.
      await client.query(
        `INSERT INTO evidence_cleanup_claims(object_key,warehouse_id,batch_id,captured_identity)
         VALUES($1,$2,$3,'UNOBSERVED') ON CONFLICT DO NOTHING`,
        [existing.staging_key, existing.warehouse_id, existing.batch_id],
      );
      const { rows: [write] } = await client.query<EvidenceJob>(
        `UPDATE evidence_upload_jobs SET staging_key=$2, state='UPLOADING', lease_token=$3,
           lease_until=clock_timestamp()+interval '2 minutes', attempts=0, failure_code=NULL, renewed_at=clock_timestamp()
         WHERE id=$1 RETURNING *`, [existing.id, staging, randomUUID()],
      );
      return { id: existing.id, write, replayed: false };
    }

    const { rows: [legacy] } = await client.query<{
      status: string; response_payload: { file_hash?: string; stock_line_id?: string; response?: { evidence_id?: string } } | null;
    }>(
      `SELECT status,response_payload FROM idempotency_records WHERE actor_id=$1 AND action_type='evidence.create' AND idempotency_key=$2`, scope,
    );
    if (legacy) {
      const response = legacy.response_payload;
      if (legacy.status !== 'COMPLETED' || response?.file_hash !== fileHash ||
          response.stock_line_id !== input.stockLineId || !response.response?.evidence_id) {
        throw new ConflictError('Idempotency-Key digunakan untuk request berbeda.', 'IDEMPOTENCY_CONFLICT');
      }
      const row = await readEvidence(client, response.response.evidence_id, input.actor);
      if (row.stock_line_id !== input.stockLineId || row.file_hash !== fileHash) {
        throw new ConflictError('Hasil replay tidak sesuai target evidence.', 'IDEMPOTENCY_CONFLICT');
      }
      return { id: row.id, write: null, replayed: true };
    }

    const id = randomUUID();
    const staging = randomUUID();
    for (const key of [id, staging].sort()) await allocateKey(client, key);
    const { rows: [write] } = await client.query<EvidenceJob>(
      `INSERT INTO evidence_upload_jobs(id,actor_id,warehouse_id,batch_id,stock_line_id,idempotency_key,
        request_hash,staging_key,file_hash,file_name,media_type,size_bytes,state,lease_token,lease_until,correlation_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'UPLOADING',$13,clock_timestamp()+interval '2 minutes',$14)
       RETURNING *`,
      [id, input.actor.accountId, target.warehouse_id, target.batch_id, input.stockLineId, input.idempotencyKey,
        requestHash, staging, fileHash, input.fileName, input.mime, input.bytes.length, randomUUID(), input.correlationId],
    );
    return { id, write, replayed: false };
  });
}

async function acceptUpload(pool: Pool, job: EvidenceJob): Promise<boolean> {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    await assertTransactionalWarehouseAccess(client, job.actor_id, job.warehouse_id, 'WAREHOUSE');
    const moved = await client.query(
      `UPDATE evidence_upload_jobs
       SET state='PENDING_FINALIZE', accepted_at=clock_timestamp(), lease_token=NULL, lease_until=NULL,
           attempts=0, runnable_at=clock_timestamp(), renewed_at=clock_timestamp()
       WHERE id=$1 AND state='UPLOADING' AND lease_token=$2 AND lease_until>clock_timestamp()`,
      [job.id, job.lease_token],
    );
    if (!moved.rowCount) return false;
    await client.query(
      `INSERT INTO evidence(id,stock_line_id,file_name,media_type,size_bytes,file_hash,private_storage_key,created_by,storage_state)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_FINALIZE')`,
      [job.id, job.stock_line_id, job.file_name, job.media_type, job.size_bytes, job.file_hash, job.id, job.actor_id],
    );
    await appendAuditEvent(client, {
      actorId: job.actor_id, warehouseId: job.warehouse_id, mode: 'UJI', batchId: job.batch_id, evidenceId: job.id,
      action: 'evidence.accept', outcome: 'PENDING', correlationId: job.correlation_id, rulesVersion: EVIDENCE_RULE_VERSION,
      contextSafe: { evidence_id: job.id, stock_line_id: job.stock_line_id },
    });
    return true;
  });
}

export async function submitEvidence(pool: Pool, storage: PrivateEvidenceStorage, input: UploadEvidenceInput) {
  const intent = await acquireUpload(pool, input, createHash('sha256').update(input.bytes).digest('hex')).catch((error: unknown) => {
    if (isDatabaseConnectionLoss(error)) {
      throw new AppError(503, 'EVIDENCE_UPLOAD_UNCERTAIN', 'Hasil registrasi belum diketahui. Gunakan Idempotency-Key yang sama.');
    }
    throw error;
  });
  if (intent.write) {
    const job = intent.write;
    const target = await findEvidenceTarget(pool, input.stockLineId, input.actor);
    try {
      await contentOf(input.bytes, input.mime, { warehouseId: target.warehouse_id, snapshotId: target.snapshot_id }, input.actor);
    } catch (error) {
      await failJob(pool, job, 'INVALID_FILE', true).catch(() => undefined);
      throw error;
    }
    try {
      await storage.write((async function* () { yield input.bytes; })(), job.staging_key);
      await storage.read(stagedObject(job));
      if (!await acceptUpload(pool, job)) throw new ConflictError('Lease unggahan telah berganti.', 'EVIDENCE_IN_PROGRESS');
    } catch (error) {
      console.warn(JSON.stringify({ event: 'EVIDENCE_UPLOAD_INTERRUPTED', correlation_id: job.correlation_id }));
      // Lost acknowledgment and confirmed rollback are both recoverable under the same durable identity.
      try {
        await readEvidence(pool, intent.id, input.actor);
      } catch {
        if (error instanceof ForbiddenError) throw error;
        throw new AppError(503, 'EVIDENCE_UPLOAD_UNCERTAIN', 'Hasil unggahan sedang diperiksa. Gunakan Idempotency-Key yang sama.');
      }
    }
  }
  try {
    await processEvidenceJob(pool, storage, intent.id);
  } catch {
    console.warn(JSON.stringify({ event: 'EVIDENCE_FINALIZATION_UNAVAILABLE', correlation_id: input.correlationId }));
  }
  return { row: await readEvidence(pool, intent.id, input.actor), replayed: intent.replayed };
}

async function claimJob(pool: Pool, id?: string, includeExpiredUpload = id === undefined): Promise<EvidenceJob | undefined> {
  const { rows: [job] } = await pool.query<EvidenceJob>(
    `WITH eligible AS (
        SELECT id FROM evidence_upload_jobs WHERE ($1::uuid IS NULL OR id=$1)
          AND (state='PENDING_FINALIZE' OR (state='UPLOADING' AND $3::boolean))
          AND runnable_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())
        ORDER BY runnable_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE evidence_upload_jobs j SET lease_token=$2, lease_until=clock_timestamp()+interval '2 minutes',
        attempts=attempts+1, renewed_at=clock_timestamp() FROM eligible WHERE j.id=eligible.id RETURNING j.*`,
    [id ?? null, randomUUID(), includeExpiredUpload],
  );
  return job;
}

async function completeJob(pool: Pool, job: EvidenceJob): Promise<boolean> {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    const moved = await client.query(
      `UPDATE evidence_upload_jobs SET state='READY', lease_token=NULL, lease_until=NULL,
         failure_code=NULL, renewed_at=clock_timestamp()
       WHERE id=$1 AND state='PENDING_FINALIZE' AND lease_token=$2 AND lease_until>clock_timestamp()`,
      [job.id, job.lease_token],
    );
    if (!moved.rowCount) return false;
    const updated = await client.query(
      `UPDATE evidence SET storage_state='READY', verified_at=clock_timestamp()
       WHERE id=$1 AND storage_state='PENDING_FINALIZE'`, [job.id],
    );
    if (updated.rowCount !== 1) throw new Error('EVIDENCE_STATE_INCONSISTENT');
    await appendAuditEvent(client, {
      actorId: job.actor_id, warehouseId: job.warehouse_id, mode: 'UJI', batchId: job.batch_id, evidenceId: job.id,
      action: 'evidence.create', outcome: 'SUCCESS', correlationId: job.correlation_id, rulesVersion: EVIDENCE_RULE_VERSION,
      contextSafe: { evidence_id: job.id, stock_line_id: job.stock_line_id, attempt_count: job.attempts },
    });
    return true;
  });
}

async function failJob(pool: Pool, job: EvidenceJob, code: string, permanent: boolean) {
  await withTransaction(pool, 'READ COMMITTED', async (client) => {
    const terminal = permanent || job.attempts >= MAX_FINALIZE_ATTEMPTS;
    // An UPLOADING row retains its fencing token until a recovery claimant replaces it.
    const updated = await client.query(
      `UPDATE evidence_upload_jobs
       SET state=CASE WHEN $3 THEN 'FAILED' ELSE state END,
           lease_token=CASE WHEN $3 OR state='PENDING_FINALIZE' THEN NULL ELSE lease_token END,
           lease_until=CASE WHEN $3 OR state='PENDING_FINALIZE' THEN NULL ELSE clock_timestamp() END,
           failure_code=$4, runnable_at=clock_timestamp()+make_interval(secs=>power(2,attempts)),
           renewed_at=clock_timestamp()
       WHERE id=$1 AND lease_token=$2 AND lease_until>clock_timestamp()`, [job.id, job.lease_token, terminal, code],
    );
    if (!updated.rowCount) return;
    if (terminal && job.accepted_at) {
      await client.query("UPDATE evidence SET storage_state='FAILED' WHERE id=$1 AND storage_state='PENDING_FINALIZE'", [job.id]);
    }
    if (terminal) await appendAuditEvent(client, {
      actorId: null, warehouseId: job.warehouse_id, mode: 'UJI', batchId: job.batch_id,
      evidenceId: job.accepted_at ? job.id : undefined, action: job.accepted_at ? 'evidence.finalize' : 'evidence.upload', outcome: 'FAILURE',
      correlationId: job.correlation_id, rulesVersion: EVIDENCE_RULE_VERSION,
      contextSafe: { failure_code: code, attempt_count: job.attempts },
    });
  });
}

export async function processEvidenceJob(
  pool: Pool, storage: PrivateEvidenceStorage, id?: string, includeExpiredUpload?: boolean,
): Promise<boolean> {
  const job = await claimJob(pool, id, includeExpiredUpload);
  if (!job) return false;
  try {
    if (job.state === 'UPLOADING') {
      if (!await storage.inspect(job.staging_key)) {
        await failJob(pool, job, 'STAGED_OBJECT_MISSING', true);
      } else {
        await storage.read(stagedObject(job)); // Hash matches the bytes validated before intent creation.
        await acceptUpload(pool, job);
      }
    } else {
      await storage.finalize(stagedObject(job), job.id);
      await completeJob(pool, job);
    }
  } catch (error) {
    const code = error instanceof ForbiddenError ? 'ACCESS_DENIED'
      : (error instanceof Error && error.message === 'EVIDENCE_INTEGRITY_FAILED') ? 'EVIDENCE_INTEGRITY_FAILED'
      : 'EVIDENCE_FINALIZATION_FAILED';
    console.warn(JSON.stringify({ event: code, correlation_id: job.correlation_id, attempt: job.attempts }));
    // A CAS miss includes the case where COMMIT succeeded before the response was lost.
    await failJob(pool, job, code, code === 'ACCESS_DENIED' || code === 'EVIDENCE_INTEGRITY_FAILED');
  }
  return true;
}

export async function logEvidenceIntegrity(pool: Pool, actor: AuthActor, row: {
  id: string; batch_id: string; warehouse_id: string;
}, correlationId: string) {
  console.warn(JSON.stringify({ event: 'EVIDENCE_INTEGRITY_FAILED', correlation_id: correlationId }));
  await recordAuditEvent(pool, {
    actorId: actor.accountId, warehouseId: row.warehouse_id, mode: 'UJI', batchId: row.batch_id,
    evidenceId: row.id, action: 'evidence.integrity', outcome: 'FAILURE', correlationId,
    contextSafe: { failure_code: 'EVIDENCE_INTEGRITY_FAILED' },
  }).catch(() => undefined);
}
