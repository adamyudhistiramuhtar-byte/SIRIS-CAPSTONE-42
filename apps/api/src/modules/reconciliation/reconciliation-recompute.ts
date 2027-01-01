import type { Pool } from 'pg';
import { isDatabaseConnectionLoss, isTransactionConflict, withTransaction } from '../../shared/db/transaction.js';
import { lockInventoryImportSource } from '../imports/import-dependencies.js';
import { evaluateReconciliationPair, resolveReconciliationPair } from './reconciliation-pair.repository.js';

const maxAttempts = 5;

async function processNext(pool: Pool): Promise<boolean> {
  const state: { failedJob?: { id: string; attempts: number } } = {};
  try {
    return await withTransaction(pool, 'READ COMMITTED', async (client) => {
      state.failedJob = undefined;
      const { rows: [job] } = await client.query<{
        id: string; warehouse_id: string; cutoff_id: string; batch_id: string; kind: 'COUNT' | 'STOCK'; attempts: number;
      }>(
        `SELECT j.correction_id::text AS id,j.warehouse_id::text,b.cutoff_id::text,b.id::text AS batch_id,b.kind,j.attempts
         FROM correction_recompute_jobs j JOIN correction_requests c ON c.id=j.correction_id
           AND c.warehouse_id=j.warehouse_id AND c.mode=j.mode AND c.state='APPLIED'
         JOIN import_batches b ON b.id=c.replacement_batch_id AND b.warehouse_id=j.warehouse_id AND b.mode=j.mode
           AND b.kind IN ('COUNT','STOCK') AND b.status='COMMITTED'
         WHERE j.domain='RECONCILIATION' AND j.mode='UJI' AND j.status='PENDING' AND j.available_at<=clock_timestamp()
         ORDER BY j.available_at,j.correction_id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,
      );
      if (!job) return false;
      state.failedJob = { id: job.id, attempts: job.attempts };
      await lockInventoryImportSource(client, job.warehouse_id, 'COUNT', job.cutoff_id);
      await lockInventoryImportSource(client, job.warehouse_id, 'STOCK', job.cutoff_id);
      const { rows: [source] } = await client.query<{ superseded: boolean }>(
        'SELECT uji_inventory_revision_superseded(b) AS superseded FROM import_batches b WHERE b.id=$1', [job.batch_id],
      );
      if (source?.superseded) {
        await client.query(`UPDATE correction_recompute_jobs SET status='FAILED',finished_at=clock_timestamp(),
          failure_code='SOURCE_SUPERSEDED',attempts=attempts+1 WHERE correction_id=$1`, [job.id]);
        return true;
      }
      const pair = await resolveReconciliationPair(client, job.warehouse_id, '', { cutoffId: job.cutoff_id });
      if (!pair.ok || (job.kind === 'STOCK' ? pair.context.stock_batch_id : pair.context.count_batch_id) !== job.batch_id) {
        await client.query(
          `UPDATE correction_recompute_jobs SET attempts=attempts+1,
             status=CASE WHEN attempts+1 >= $2 THEN 'FAILED' ELSE 'PENDING' END,
             failure_code=CASE WHEN attempts+1 >= $2 THEN $3::text END,
             finished_at=CASE WHEN attempts+1 >= $2 THEN clock_timestamp() END,
             available_at=clock_timestamp()+interval '2 minutes'
           WHERE correction_id=$1`,
          [job.id, maxAttempts, pair.ok ? 'PAIR_REVISION_MISMATCH' : pair.code],
        );
        return true;
      }
      const result = await evaluateReconciliationPair(client, pair);
      if (!result.ok) throw new Error('RECONCILIATION_RESULT_UNAVAILABLE');
      await client.query(
        `INSERT INTO reconciliation_assessment_revisions(correction_id,warehouse_id,mode,cutoff_id,stock_snapshot_id,
           count_session_id,pair_fingerprint,rules_version,result) VALUES ($1,$2,'UJI',$3,$4,$5,$6,$7,$8::jsonb)`,
        [job.id, job.warehouse_id, job.cutoff_id, pair.context.stock_snapshot_id, pair.context.count_session_id,
          pair.pair_fingerprint, result.rule_version, JSON.stringify({ context: pair.context, summary: result.summary, lines: result.lines })],
      );
      await client.query(`UPDATE correction_recompute_jobs SET status='READY',finished_at=clock_timestamp(),attempts=attempts+1
        WHERE correction_id=$1`, [job.id]);
      return true;
    });
  } catch (error) {
    if (!state.failedJob) throw error;
    const { id, attempts } = state.failedJob;
    const terminal = !(isDatabaseConnectionLoss(error) || isTransactionConflict(error)) || attempts + 1 >= maxAttempts;
    await pool.query(
      `UPDATE correction_recompute_jobs SET attempts=attempts+1,status=CASE WHEN $3 THEN 'FAILED' ELSE 'PENDING' END,
       finished_at=CASE WHEN $3 THEN clock_timestamp() END,failure_code=CASE WHEN $3 THEN 'RECOMPUTE_FAILED' END,
       available_at=clock_timestamp()+interval '30 seconds' WHERE correction_id=$1 AND attempts=$2 AND status='PENDING'`,
      [id, attempts, terminal],
    );
    return true;
  }
}

export function startReconciliationRecompute(pool: Pool) {
  let stopped = false;
  let active: Promise<void> | undefined;
  async function drain() {
    const { rows: [schema] } = await pool.query<{ available: boolean }>(
      "SELECT to_regclass('reconciliation_assessment_revisions') IS NOT NULL AS available",
    );
    if (!schema?.available) return;
    for (let i = 0; i < 5 && !stopped; i++) {
      if (!await processNext(pool)) return;
    }
  }
  function schedule() {
    if (stopped || active) return;
    active = drain().catch(() => console.warn(JSON.stringify({ event: 'RECONCILIATION_RECOMPUTE_UNAVAILABLE' })))
      .finally(() => { active = undefined; });
  }
  const timer = setInterval(schedule, 10_000).unref();
  schedule();
  return async () => { stopped = true; clearInterval(timer); await active; };
}
