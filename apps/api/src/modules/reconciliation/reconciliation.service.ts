import type { Pool } from 'pg';
import type { AuthActor } from '../../auth/auth.types.js';
import { assertTransactionalWarehouseAccess } from '../../auth/data-scope.js';
import { appendAuditEvent, recordAuditEvent } from '../../audit/audit.repository.js';
import { lockInventoryImportSource } from '../imports/import-dependencies.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { executeIdempotently } from '../../shared/db/idempotency.js';
import { isDatabaseConnectionLoss, withTransaction } from '../../shared/db/transaction.js';
import {
  evaluateReconciliationPair, resolveReconciliationPair, type ReconciliationPairIds, type UnavailablePair,
} from './reconciliation-pair.repository.js';

interface RunResponse extends ReconciliationPairIds {
  run_id: string;
  rule_version: string;
  pair_fingerprint?: string;
  reused?: boolean;
}

export function pairError(code: UnavailablePair['code']): AppError {
  if (code === 'PAIR_NOT_FOUND') return new NotFoundError('Pasangan rekonsiliasi UJI tidak ditemukan.');
  if (code === 'CUTOFF_MISMATCH') return new AppError(422, code, 'Cutoff sumber rekonsiliasi berbeda.');
  return new ConflictError('Pasangan belum memenuhi aturan rekonsiliasi UJI.', code);
}

export async function createReconciliationRun(
  pool: Pool,
  actor: AuthActor,
  pair: ReconciliationPairIds & { pair_fingerprint?: string },
  idempotencyKey: string,
  correlationId: string,
) {
  let auditWarehouseId: string | undefined;
  let commitPending = false;
  const write = () => withTransaction(pool, 'READ COMMITTED', async (client) => {
    commitPending = false;
    // Authorize both historical replay references before consulting durable idempotency data.
    const { rows: [scope] } = await client.query<{ warehouse_id: string; cutoff_id: string }>(
      `SELECT sb.warehouse_id::text, s.cutoff_id::text
       FROM stock_snapshots s JOIN import_batches sb ON sb.id=s.batch_id
       JOIN count_sessions c ON c.id=$2
       JOIN import_batches cb ON cb.id=c.batch_id AND cb.warehouse_id=sb.warehouse_id AND cb.mode=sb.mode
       WHERE s.id=$1 AND sb.warehouse_id=ANY($3::uuid[]) AND sb.mode='UJI'
          AND sb.created_by=$4 AND cb.created_by=$4 AND sb.kind='STOCK' AND cb.kind='COUNT'
          AND sb.status='COMMITTED' AND cb.status='COMMITTED'`,
      [pair.stock_snapshot_id, pair.count_session_id, actor.warehouses.map((warehouse) => warehouse.id), actor.accountId],
    );
    if (!scope) throw pairError('PAIR_NOT_FOUND');
    auditWarehouseId = scope.warehouse_id;
    await assertTransactionalWarehouseAccess(client, actor.accountId, scope.warehouse_id, actor.role);

    const fields = [pair.stock_snapshot_id, pair.count_session_id];
    if (pair.pair_fingerprint) fields.push(pair.pair_fingerprint);
    const outcome = await executeIdempotently<RunResponse>(
      client,
      { actorId: actor.accountId, warehouseId: scope.warehouse_id, mode: 'UJI', operation: 'reconciliation.create',
        key: idempotencyKey, requestFields: fields, reclaimExpired: false },
      (payload) => !pair.pair_fingerprint && payload.stock_snapshot_id === pair.stock_snapshot_id &&
        payload.count_session_id === pair.count_session_id,
      async () => {
        if (!pair.pair_fingerprint) {
          throw new ConflictError('Pratinjau pasangan dan kirim pair_fingerprint untuk menyimpan hasil.', 'PAIR_PREVIEW_REQUIRED');
        }
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
          'reconciliation-pair:' + pair.stock_snapshot_id, pair.count_session_id,
        ]);
        await lockInventoryImportSource(client, scope.warehouse_id, 'COUNT', scope.cutoff_id);
        await lockInventoryImportSource(client, scope.warehouse_id, 'STOCK', scope.cutoff_id);
        const resolved = await resolveReconciliationPair(client, scope.warehouse_id, actor.accountId, { pair, forWrite: true });
        if (!resolved.ok) {
          if (resolved.code === 'INELIGIBLE_BASIS') throw new ConflictError('Basis pasangan berubah; perbarui pratinjau.', 'PAIR_STALE');
          throw pairError(resolved.code);
        }
        if (resolved.pair_fingerprint !== pair.pair_fingerprint) {
          throw new ConflictError('Fingerprint pasangan berubah; perbarui pratinjau.', 'PAIR_STALE');
        }
        const context = resolved.context;
        const { rows: [existing] } = await client.query<{ id: string; pair_fingerprint: string }>(
          `SELECT id::text, pair_fingerprint FROM reconciliation_runs
           WHERE stock_snapshot_id=$1 AND count_session_id=$2 AND rule_version=$3 AND pair_fingerprint IS NOT NULL`,
          [context.stock_snapshot_id, context.count_session_id, context.rules_version],
        );
        const response = {
          rule_version: context.rules_version, stock_snapshot_id: context.stock_snapshot_id,
          count_session_id: context.count_session_id, pair_fingerprint: resolved.pair_fingerprint,
        };
        if (existing) {
          if (existing.pair_fingerprint !== resolved.pair_fingerprint) {
            throw new ConflictError('Run tersimpan mengacu pada basis awal pasangan ini.', 'PAIR_STALE');
          }
          return { ...response, run_id: existing.id, reused: true };
        }

        const result = await evaluateReconciliationPair(client, resolved);
        if (!result.ok) throw new AppError(422, result.code, 'Data sumber ditolak oleh aturan rekonsiliasi UJI.');
        const { rows: [order] } = await client.query<{ last_order: string }>(
          'UPDATE reconciliation_commit_sequence SET last_order=last_order+1 WHERE id=1 RETURNING last_order::text',
        );
        if (!order) throw new AppError(500, 'TRANSACTION_FAILED', 'Alokasi urutan commit gagal.');
        const { rows: [run] } = await client.query<{ id: string }>(
          `INSERT INTO reconciliation_runs
             (stock_snapshot_id,count_session_id,created_by,rule_version,commit_order,
              pair_fingerprint,pair_context,result_summary,writer_xid)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,pg_current_xact_id()) RETURNING id::text`,
          [context.stock_snapshot_id, context.count_session_id, actor.accountId, result.rule_version, order.last_order,
            resolved.pair_fingerprint, JSON.stringify(context), JSON.stringify(result.summary)],
        );
        if (!run) throw new AppError(500, 'TRANSACTION_FAILED', 'Run rekonsiliasi gagal dibuat.');
        await client.query(
          `INSERT INTO reconciliation_lines
             (run_id,material_id,stock_line_id,count_line_id,status,variance,reason)
           SELECT $1,l.material_id,l.stock_line_id,l.count_line_id,l.status,l.variance,l.reason
           FROM jsonb_to_recordset($2::jsonb) AS l(
             material_id uuid,stock_line_id uuid,count_line_id uuid,status text,variance numeric,reason text)`,
          [run.id, JSON.stringify(result.lines)],
        );
        await appendAuditEvent(client, {
          actorId: actor.accountId, warehouseId: context.warehouse_id, mode: 'UJI', batchId: null,
          action: 'reconciliation.create', outcome: 'SUCCESS', correlationId,
          batchIds: [context.stock_batch_id, context.count_batch_id], runId: run.id, rulesVersion: result.rule_version,
          contextSafe: { run_id: run.id, line_count: result.lines.length, warehouse_id: context.warehouse_id, mode: 'UJI' },
        });
        return { ...response, run_id: run.id };
      },
    );
    commitPending = true;
    return outcome;
  });
  try {
    return await write();
  } catch (error) {
    if (commitPending && isDatabaseConnectionLoss(error)) {
      // Same identity and locks resolve a lost COMMIT acknowledgment before making a new domain result.
      try {
        return await write();
      } catch (retryError) {
        if (retryError instanceof AppError) throw retryError;
        throw new AppError(503, 'OUTCOME_UNKNOWN', 'Ulangi request yang sama dengan Idempotency-Key yang sama.');
      }
    }
    if (auditWarehouseId && !(error instanceof ForbiddenError) && !(error instanceof NotFoundError)) {
      await recordAuditEvent(pool, {
        actorId: actor.accountId, warehouseId: auditWarehouseId, mode: 'UJI', batchId: null,
        action: 'reconciliation.create', outcome: 'FAILURE', correlationId,
        contextSafe: { failure_code: error instanceof AppError ? error.code : 'TRANSACTION_FAILED' },
      }).catch(() => undefined);
    }
    throw error;
  }
}
