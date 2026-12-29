import type { Pool } from 'pg';
import { BUSINESS_TIME_ZONE } from '../../shared/business-time.js';
import { isDatabaseConnectionLoss, isTransactionConflict, withTransaction } from '../../shared/db/transaction.js';
import { evaluateInboundException } from '../exception/inbound-exception.js';
import { readInboundObservations } from './inbound-observations.repository.js';

const maxAttempts = 5;

interface ClaimedJob { correction_id: string; warehouse_id: string; attempts: number }

async function processInboundCorrection(pool: Pool): Promise<boolean> {
  const { rows: [job] } = await pool.query<ClaimedJob>(
    `WITH runnable AS (
       SELECT correction_id FROM correction_recompute_jobs
       WHERE domain='INBOUND' AND mode='UJI' AND status='PENDING' AND available_at<=clock_timestamp()
         AND (lease_until IS NULL OR lease_until<=clock_timestamp())
       ORDER BY available_at,correction_id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE correction_recompute_jobs j SET attempts=j.attempts+1, lease_until=clock_timestamp()+interval '60 seconds'
     FROM runnable WHERE j.correction_id=runnable.correction_id
     RETURNING j.correction_id::text,j.warehouse_id::text,j.attempts`,
  );
  if (!job) return false;
  try {
    await withTransaction(pool, 'READ COMMITTED', async (client) => {
      const { rows: [target] } = await client.query<{
        inbound_id: string | null; source_ref: string; version: number; effective_at: string; as_of: string;
      }>(
        `SELECT i.id::text AS inbound_id,i.source_ref,c.version,
                to_char(c.effective_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_at,
                (c.effective_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text AS as_of
         FROM correction_recompute_jobs j JOIN correction_requests c ON c.id=j.correction_id
           AND c.mode=j.mode AND c.warehouse_id=j.warehouse_id AND c.state='APPLIED' AND c.workflow_kind='COMMITTED'
         JOIN correction_revisions r ON r.request_id=c.id AND r.revision=c.reviewed_revision
         JOIN import_batches b ON b.id=c.source_batch_id AND b.mode=c.mode AND b.warehouse_id=c.warehouse_id
         JOIN staging_rows s ON s.id=r.replacement_row_id AND s.batch_id=r.replacement_batch_id
         LEFT JOIN inbound_references i ON i.mode=c.mode AND i.warehouse_id=c.warehouse_id
           AND i.source_ref=CASE WHEN b.kind='EXPECTED' THEN s.normalized_payload->>'source_ref'
                                 ELSE s.normalized_payload->>'inbound_source_ref' END
         WHERE j.correction_id=$1 AND j.warehouse_id=$2 AND j.domain='INBOUND' AND j.status='PENDING'
           AND j.attempts=$3 AND j.lease_until>clock_timestamp() FOR UPDATE OF j`,
        [job.correction_id, job.warehouse_id, job.attempts],
      );
      if (!target) throw new InboundTargetError();
      if (!target.inbound_id || job.attempts > maxAttempts) throw new InboundTargetError();
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',
        [`inbound:UJI:${job.warehouse_id}`, target.source_ref]);
      const { inputs: [input] } = await readInboundObservations(client, job.warehouse_id, target.as_of,
        { inboundId: target.inbound_id, recordedThrough: target.effective_at });
      if (!input) throw new InboundTargetError();
      const evaluated = evaluateInboundException(input);
      await client.query(
        `INSERT INTO inbound_assessment_revisions(correction_id,inbound_id,warehouse_id,mode,correction_version,effective_at,as_of,rules_version,assessment)
         VALUES ($1,$2,$3,'UJI',$4,$5,$6,$7,$8::jsonb)`,
        [job.correction_id, target.inbound_id, job.warehouse_id, target.version, target.effective_at, target.as_of,
          evaluated.assessment.rules_version, JSON.stringify(evaluated)],
      );
      await client.query(
        `UPDATE correction_recompute_jobs SET status='READY', finished_at=clock_timestamp(),lease_until=NULL
         WHERE correction_id=$1 AND attempts=$2 AND status='PENDING'`, [job.correction_id, job.attempts],
      );
    });
  } catch (error) {
    const transient = isDatabaseConnectionLoss(error) || isTransactionConflict(error);
    const terminal = !transient || job.attempts >= maxAttempts;
    const reason = job.attempts > maxAttempts ? 'ATTEMPT_LIMIT' :
      error instanceof InboundTargetError ? 'INBOUND_TARGET_UNAVAILABLE' : 'RECOMPUTE_FAILED';
    await pool.query(
      `UPDATE correction_recompute_jobs SET
         status=CASE WHEN $3 THEN 'FAILED' ELSE 'PENDING' END,
         finished_at=CASE WHEN $3 THEN clock_timestamp() END,
         failure_code=CASE WHEN $3 THEN $4::text END,
         available_at=clock_timestamp()+($5::int * interval '1 second'), lease_until=NULL
       WHERE correction_id=$1 AND attempts=$2 AND status='PENDING'`,
      [job.correction_id, job.attempts, terminal, reason, Math.min(job.attempts, maxAttempts) * 10],
    );
  }
  return true;
}

class InboundTargetError extends Error {}

export function startInboundRecompute(pool: Pool) {
  let stopped = false;
  let inFlight: Promise<void> | undefined;

  async function drain() {
    const { rows: [schema] } = await pool.query<{ available: boolean }>(
      "SELECT to_regclass('inbound_assessment_revisions') IS NOT NULL AS available",
    );
    if (!schema?.available) return;
    for (let n = 0; n < 10 && !stopped; n++) {
      if (!await processInboundCorrection(pool)) return;
    }
  }

  function schedule() {
    if (stopped || inFlight) return;
    inFlight = drain().catch(() => {
      console.warn(JSON.stringify({ event: 'INBOUND_RECOMPUTE_UNAVAILABLE' }));
    }).finally(() => { inFlight = undefined; });
  }
  const timer = setInterval(schedule, 5_000).unref();
  schedule();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}
