import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { withTransaction } from '../../shared/db/transaction.js';

const maxAttempts = 6;

async function deliverNext(pool: Pool) {
  const lease = randomUUID();
  const { rows:[job] } = await pool.query<{ id:string; attempts:number }>(
    `WITH eligible AS (
       SELECT id FROM workflow_outbox WHERE mode='UJI' AND completed_at IS NULL AND dead_lettered_at IS NULL
         AND available_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())
       ORDER BY available_at,occurred_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
     ) UPDATE workflow_outbox o SET lease_token=$1,lease_until=clock_timestamp()+interval '1 minute',attempts=o.attempts+1
       FROM eligible WHERE o.id=eligible.id RETURNING o.id::text,o.attempts`, [lease],
  );
  if (!job) return false;
  try {
    if (job.attempts > maxAttempts) throw new Error('DELIVERY_ATTEMPTS_EXHAUSTED');
    await withTransaction(pool,'READ COMMITTED',async (client) => {
      const { rows:[current] }=await client.query<{warehouse_id:string}>(
        `SELECT warehouse_id::text FROM workflow_outbox WHERE id=$1 AND mode='UJI' AND lease_token=$2
          AND lease_until>clock_timestamp() AND completed_at IS NULL AND dead_lettered_at IS NULL FOR UPDATE`,[job.id,lease],
      );
      if (!current) return;
      const { rowCount }=await client.query(`INSERT INTO notification_inbox(event_id,recipient_id,warehouse_id,mode)
          SELECT $1,r.recipient_id,$2,'UJI' FROM siris_workflow_recipients($1) r ON CONFLICT DO NOTHING`,[job.id,current.warehouse_id]);
      await client.query(`INSERT INTO workflow_delivery_attempts(event_id,attempt,status,recipients) VALUES($1,$2,'DELIVERED',$3)`,
        [job.id,job.attempts,rowCount ?? 0]);
      await client.query(`UPDATE workflow_outbox SET completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,last_error_code=NULL
        WHERE id=$1 AND lease_token=$2`,[job.id,lease]);
    });
  } catch {
    const exhausted=job.attempts>=maxAttempts;
    const backoff=Math.min(900,5*2**Math.min(job.attempts,8));
    await withTransaction(pool,'READ COMMITTED',async (client) => {
      const finished=await client.query(
        `UPDATE workflow_outbox SET available_at=clock_timestamp()+($3::int*interval '1 second'),lease_token=NULL,lease_until=NULL,
           last_error_code=$4,dead_lettered_at=CASE WHEN $5 THEN clock_timestamp() END
         WHERE id=$1 AND lease_token=$2 AND completed_at IS NULL AND dead_lettered_at IS NULL`,
        [job.id,lease,backoff,exhausted?'DELIVERY_ATTEMPTS_EXHAUSTED':'DELIVERY_RETRY',exhausted],
      );
      if (finished.rowCount) await client.query(`INSERT INTO workflow_delivery_attempts(event_id,attempt,status)
        VALUES($1,$2,$3)`,[job.id,job.attempts,exhausted?'DEAD_LETTER':'RETRY']);
    });
  }
  return true;
}

export function startWorkflowDelivery(pool:Pool) {
  let stopped=false;
  let active:Promise<void>|undefined;
  async function drain() {
    const {rows:[schema]}=await pool.query<{available:boolean}>(
      "SELECT to_regclass('workflow_delivery_attempts') IS NOT NULL AS available",
    );
    if (!schema?.available) return;
    for (let i=0;i<20&&!stopped;i++) if (!await deliverNext(pool)) return;
  }
  function schedule() {
    if (stopped||active) return;
    active=drain().catch(()=>console.warn(JSON.stringify({event:'WORKFLOW_DELIVERY_UNAVAILABLE'}))).finally(()=>{active=undefined;});
  }
  const timer=setInterval(schedule,5_000).unref();
  schedule();
  return async ()=>{ stopped=true; clearInterval(timer); await active; };
}
