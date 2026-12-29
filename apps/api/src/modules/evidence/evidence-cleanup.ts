import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { EVIDENCE_RULE_VERSION, lockEvidenceKey } from './evidence-jobs.js';
import type { PrivateEvidenceStorage } from './private-evidence-storage.js';

const AGE_MS = 24 * 60 * 60 * 1000;
const LIMIT = 40;

interface CleanupClaim {
  warehouse_id: string | null;
  batch_id: string | null;
  captured_identity: string;
}

async function claimObject(
  pool: Pool, key: string, identity: string | null, retirementScope?: readonly string[],
): Promise<CleanupClaim | null> {
  return withTransaction(pool, 'READ COMMITTED', async (client) => {
    await lockEvidenceKey(client, key);
    const { rows: [existing] } = await client.query<CleanupClaim & { removed_at: Date | null }>(
      'SELECT * FROM evidence_cleanup_claims WHERE object_key=$1 FOR UPDATE', [key],
    );
    const { rows: [job] } = await client.query<{
      id: string; warehouse_id: string; batch_id: string | null; state: string; live: boolean;
    }>(
      `SELECT id::text,warehouse_id::text,batch_id::text,state,COALESCE(lease_until>clock_timestamp(),false) AS live
       FROM evidence_upload_jobs WHERE staging_key=$1 OR id=$1 FOR UPDATE`, [key],
    );
    if (job && (job.id === key.toLowerCase() || job.live || job.state === 'UPLOADING' || job.state === 'PENDING_FINALIZE')) return null;
    const references = await client.query('SELECT 1 FROM evidence WHERE lower(private_storage_key)=lower($1) LIMIT 1', [key]);
    if (references.rowCount) return null;
    const warehouse = job?.warehouse_id ?? existing?.warehouse_id ?? null;
    const batch = job?.batch_id ?? existing?.batch_id ?? null;
    if (retirementScope && (warehouse === null || !retirementScope.includes(warehouse))) return null;
    if (existing?.removed_at && (!identity || existing.captured_identity === identity)) return null;
    const captured = identity ?? existing?.captured_identity;
    if (!captured) return null;
    if (existing && existing.captured_identity !== 'UNOBSERVED' && identity !== null &&
        existing.captured_identity !== identity && !existing.removed_at) return null;
    const { rows: [claim] } = await client.query<CleanupClaim>(
      `INSERT INTO evidence_cleanup_claims(object_key,warehouse_id,batch_id,captured_identity)
       VALUES($1,$2,$3,$4) ON CONFLICT(object_key)
       DO UPDATE SET captured_identity=EXCLUDED.captured_identity,removed_at=NULL
       RETURNING warehouse_id::text,batch_id::text,captured_identity`,
      [key, warehouse, batch, captured],
    );
    return claim;
  });
}

export async function cleanupEvidence(pool: Pool, storage: PrivateEvidenceStorage, options: {
  correlationId?: string;
  warehouseIds?: readonly string[];
  shouldStop?: () => boolean;
} = {}) {
  const correlationId = options.correlationId ?? randomUUID();
  const { rows: unfinished } = await pool.query<{ key: string }>(
    `SELECT object_key::text AS key FROM evidence_cleanup_claims WHERE removed_at IS NULL
       AND ($1::uuid[] IS NULL OR warehouse_id=ANY($1))
       ORDER BY claimed_at,object_key LIMIT $2`, [options.warehouseIds ?? null, LIMIT],
  );
  const keys = new Set([...unfinished.map(({ key }) => key), ...await storage.listKeys()]);
  let removed = 0;
  let candidates = 0;
  for (const key of keys) {
    if (options.shouldStop?.() || candidates >= LIMIT) break;
    try {
      const object = await storage.inspect(key);
      if (object && Date.now() - object.modifiedAt < AGE_MS) continue;
      const claim = await claimObject(pool, key, object?.identity ?? null, options.warehouseIds);
      if (!claim) continue;
      candidates++;
      if (!await storage.removeClaimed(key, claim.captured_identity)) continue;
      const confirmed = await withTransaction(pool, 'READ COMMITTED', async (client) => {
        const marked = await client.query(
          `UPDATE evidence_cleanup_claims SET removed_at=clock_timestamp()
           WHERE object_key=$1 AND removed_at IS NULL AND captured_identity=$2`, [key, claim.captured_identity],
        );
        if (!marked.rowCount) return false;
        await appendAuditEvent(client, {
          actorId: null, warehouseId: claim.warehouse_id, mode: 'UJI', batchId: claim.batch_id,
          action: 'evidence.cleanup', outcome: 'SUCCESS', correlationId, rulesVersion: EVIDENCE_RULE_VERSION,
          contextSafe: { removed_objects: object ? 1 : 0 },
        });
        return true;
      });
      if (confirmed && object) removed++;
    } catch {
      // No removal is attempted if claiming failed. An incomplete release remains retryable.
      console.warn(JSON.stringify({ event: 'EVIDENCE_CLEANUP_RETRY', correlation_id: correlationId }));
    }
  }
  if (candidates > 0) console.info(JSON.stringify({ event: 'EVIDENCE_CLEANUP', correlation_id: correlationId, candidates, removed }));
  return { removed_objects: removed, candidate_objects: candidates };
}
