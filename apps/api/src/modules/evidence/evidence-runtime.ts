import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { cleanupEvidence } from './evidence-cleanup.js';
import { processEvidenceJob } from './evidence-jobs.js';
import { PrivateEvidenceStorage } from './private-evidence-storage.js';

export function configuredEvidenceStorage(root: string): PrivateEvidenceStorage | null {
  return root ? new PrivateEvidenceStorage(resolve(root), () => {
    console.warn(JSON.stringify({ event: 'EVIDENCE_PRIVATE_CLEANUP_FAILED' }));
  }) : null;
}

export function startEvidenceMaintenance(pool: Pool, storage: PrivateEvidenceStorage) {
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let nextCleanup = 0;

  async function tick() {
    for (let i = 0; !stopped && i < 10; i++) {
      if (!await processEvidenceJob(pool, storage)) break;
    }
    if (!stopped && Date.now() >= nextCleanup) {
      await cleanupEvidence(pool, storage, { shouldStop: () => stopped });
      const { rows: [queue] } = await pool.query(
        `SELECT count(*) FILTER (WHERE state='UPLOADING')::int AS uploading,
           count(*) FILTER (WHERE state='PENDING_FINALIZE')::int AS pending_finalization,
           count(*) FILTER (WHERE state='FAILED')::int AS failed,
           COALESCE(sum(attempts) FILTER (WHERE state='PENDING_FINALIZE'),0)::text AS pending_attempts,
           COALESCE(extract(epoch FROM clock_timestamp()-min(accepted_at) FILTER (WHERE state='PENDING_FINALIZE')),0)::int AS oldest_pending_seconds
         FROM evidence_upload_jobs`,
      );
      console.info(JSON.stringify({ event: 'EVIDENCE_QUEUE_STATUS', ...queue }));
      nextCleanup = Date.now() + 15 * 60_000;
    }
  }

  function schedule() {
    if (stopped || inFlight) return;
    inFlight = tick().catch(() => {
      console.warn(JSON.stringify({ event: 'EVIDENCE_MAINTENANCE_UNAVAILABLE' }));
    }).finally(() => { inFlight = null; });
  }
  const timer = setInterval(schedule, 5_000);
  timer.unref();
  schedule();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}
