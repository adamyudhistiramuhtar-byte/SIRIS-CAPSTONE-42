import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { isBusinessDate } from '../../shared/business-time.js';
import { cursorDate, exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { sha256 as fingerprint, sourceReference, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { listReconciliationRuns, readReconciliationLines, readReconciliationRun } from './reconciliation-history.repository.js';
import { evaluateReconciliationPair, resolveReconciliationPair } from './reconciliation-pair.repository.js';
import { createReconciliationRun, pairError } from './reconciliation.service.js';

export interface ReconciliationRouterDependencies {
  authenticate: RequestHandler;
  csrf: RequestHandler;
  getPool: () => Pool;
}

const mode = z.enum(['ACTUAL', 'UJI']).default('UJI');
const cursorToken = z.string().min(1).max(512).optional();
const pageLimit = z.coerce.number().int().min(1).max(200).default(50);
const pairInput = z.object({ stock_snapshot_id: uuid, count_session_id: uuid });
const createRunInput = pairInput.extend({ pair_fingerprint: fingerprint.optional() }).strict();
const previewQuery = pairInput.partial().extend({
  warehouse_id: uuid, mode, cutoff_id: uuid.optional(), cursor: cursorToken, limit: pageLimit,
}).strict().refine((query) => !!query.stock_snapshot_id === !!query.count_session_id);
const listRunsQuery = z.object({
  warehouse_id: uuid, mode, from: z.string().refine(isBusinessDate).optional(),
  to: z.string().refine(isBusinessDate).optional(), cursor: cursorToken,
  cutoff_id: uuid.optional(), actor_id: uuid.optional(), run_id: uuid.optional(), material_code: sourceReference.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
const runLinesQuery = z.object({ cursor: cursorToken, limit: pageLimit, mode,
  material_code: sourceReference.optional(), uom: sourceReference.pipe(z.string().max(32)).optional(),
  status: z.enum(['MATCHED','DISCREPANCY','COUNT_MISSING','NOT_COUNTED','STOCK_MISSING','UOM_MISMATCH','OUTSIDE_COUNT_POPULATION']).optional(),
}).strict();
const runCursorFields = [
  z.literal(2), uuid, z.literal('UJI'), cursorDate, cursorDate,
  z.string().regex(/^[1-9][0-9]{0,18}$/).refine((s) => BigInt(s) <= 9223372036854775807n).nullable(),
  exactCursorTime, uuid,
] as const;
const runCursor = z.union([z.tuple([...runCursorFields]),z.tuple([...runCursorFields,fingerprint])]);
const lineCursor = z.union([z.tuple([z.literal(1),uuid,uuid]), z.tuple([z.literal(1),uuid,uuid,fingerprint])]);
const previewCursor = z.tuple([z.literal(1), fingerprint, uuid]);

function invalidCursor() {
  return new BadRequestError('Cursor rekonsiliasi tidak valid untuk hasil ini.', 'INVALID_CURSOR');
}

export function createReconciliationRouter(dependencies: ReconciliationRouterDependencies) {
  const router = Router();
  router.get('/inventory/reconciliation', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = previewQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      const query = parsed.data;
      const actor = requireUseCaseActor(req, 'UC-12');
      requireWarehouseScope(actor, query.warehouse_id);
      requireUjiMode(query.mode);
      const explicitPair = pairInput.safeParse(query);
      const pool = dependencies.getPool();
      const data = await withTransaction(pool, 'REPEATABLE READ READ ONLY', async (client) => {
        const pair = await resolveReconciliationPair(client, query.warehouse_id, actor.accountId, {
          cutoffId: query.cutoff_id, pair: explicitPair.success ? explicitPair.data : undefined,
        });
        if (!pair.ok) {
          if (pair.code === 'PAIR_NOT_FOUND') throw pairError(pair.code);
          return { ...pair, lines: [], cutoff_id: query.cutoff_id ?? null };
        }
        const result = await evaluateReconciliationPair(client, pair);
        if (!result.ok) throw new AppError(422, result.code, 'Rekonsiliasi UJI ditolak oleh aturan konteks/grain.');
        const cursor = query.cursor ? readCursor(previewCursor, query.cursor) : null;
        if (query.cursor && (!cursor || cursor[1] !== pair.pair_fingerprint)) throw invalidCursor();
        const page = result.lines.filter((line) => !cursor || line.material_id > cursor[2]).slice(0, query.limit + 1);
        const visible = page.slice(0, query.limit);
        const { rows } = await client.query<{ id: string; code: string; name: string }>(
          'SELECT id::text,code,name FROM materials WHERE mode=$1 AND id=ANY($2::uuid[])',
          ['UJI', visible.map((line) => line.material_id)],
        );
        const names = new Map(rows.map((row) => [row.id, row]));
        const last = visible.at(-1);
        return {
          ...result, ...pair.context, pair_fingerprint: pair.pair_fingerprint, can_commit: pair.can_commit,
          fallback: pair.fallback, latest_cutoff_date: pair.latest_cutoff_date, latest_cutoff_status: pair.latest_cutoff_status,
          lines: visible.map((line) => ({ ...line, material_code: names.get(line.material_id)?.code ?? null,
            material_name: names.get(line.material_id)?.name ?? null })),
          next_cursor: page.length > query.limit && last ? writeCursor([1, pair.pair_fingerprint, last.material_id]) : null,
        };
      });
      await recordAuditEvent(pool, {
        actorId: actor.accountId, warehouseId: query.warehouse_id, mode: 'UJI', batchId: null,
        action: 'reconciliation.preview', outcome: data.ok ? 'SUCCESS' : 'FAILURE', correlationId: req.correlationId,
        contextSafe: data.ok ? { warehouse_id: query.warehouse_id, source_status: 'UJI_DOMAIN' } : { failure_code: data.code },
      });
      res.json({
        data: { ...data, data_status: 'UJI', contract_status: 'CANDIDATE', source_status: 'UJI_DOMAIN',
          warehouse_id: query.warehouse_id, open_decisions: ['Otoritas pemilihan revisi dan basis waktu ACTUAL memerlukan keputusan stakeholder.'] },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.post('/inventory/reconciliations', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    const input = createRunInput.safeParse(req.body);
    if (!input.success) return next(new BadRequestError('Permintaan rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_REQUEST'));
    const idempotencyKey = uuid.safeParse(req.get('idempotency-key'));
    if (!idempotencyKey.success) {
      return next(new BadRequestError('Idempotency-Key wajib berupa UUID.', 'INVALID_IDEMPOTENCY_KEY'));
    }
    try {
      const actor = requireUseCaseActor(req, 'UC-12');
      const { result, replayed } = await createReconciliationRun(
        dependencies.getPool(), actor, input.data, idempotencyKey.data, req.correlationId,
      );
      if (replayed || result.reused) {
        return res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
      }
      res.status(201).json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/inventory/reconciliations', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = listRunsQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter riwayat rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      const filters = parsed.data;
      const warehouseId = filters.warehouse_id;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-13'), warehouseId);
      requireUjiMode(filters.mode);
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new BadRequestError('Filter riwayat rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      }
      const cursor = filters.cursor ? readCursor(runCursor, filters.cursor) : null;
      const extra = [filters.cutoff_id,filters.actor_id,filters.run_id,filters.material_code];
      const cut = extra.some(Boolean) ? hashImportValue(extra) : undefined;
      const cursorFilter = cursor && cursor.length === 9 ? cursor[8] : undefined;
      if (filters.cursor && (!cursor || cursor[1] !== warehouseId || cursor[3] !== (filters.from ?? null) ||
          cursor[4] !== (filters.to ?? null) || cursorFilter !== cut)) throw invalidCursor();
      const rows = await listReconciliationRuns(dependencies.getPool(), { warehouseId, mode: 'UJI' }, filters,
        cursor && { order: cursor[5], time: cursor[6], id: cursor[7] });
      const page = rows.slice(0, filters.limit);
      const last = page.at(-1);
      res.json({
        data: {
          items: page.map((item) => {
            const groups = item.result_summary?.by_uom.filter((unit) => unit.signed_net !== null) ?? [];
            return { ...item, created_at: new Date(item.created_at_exact).toISOString(),
              ordering_status: item.commit_order === null ? 'AMBIGUOUS_ORDER' : 'COMMIT_ORDER',
              total_variance: groups.length === 1 ? groups[0].signed_net : null,
              status: item.variance_count > 0 ? 'DISCREPANCY'
                : item.review_count > 0 || !item.result_summary?.comparable_material_count ? 'NEEDS_REVIEW' : 'MATCHED' };
          }),
          next_cursor: rows.length > filters.limit && last
            ? writeCursor([2, warehouseId, 'UJI', filters.from ?? null, filters.to ?? null, last.commit_order, last.created_at_exact, last.id,
              ...(cut ? [cut] : [])])
            : null,
          data_status: 'UJI', contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.get('/inventory/reconciliations/:runId', dependencies.authenticate, async (req, res, next) => {
    try {
      const runId = uuid.safeParse(req.params.runId);
      if (!runId.success) throw new BadRequestError('ID run tidak valid.', 'INVALID_RUN_ID');
      const query = runLinesQuery.safeParse(req.query);
      if (!query.success) throw new BadRequestError('Parameter baris rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      const actor = requireUseCaseActor(req, 'UC-13');
      requireUjiMode(query.data.mode);
      const pool = dependencies.getPool();
      const run = await readReconciliationRun(pool, runId.data, actor.warehouses.map(({ id }) => id));
      if (!run) throw new NotFoundError('Run rekonsiliasi tidak ditemukan.');
      const cursor = query.data.cursor ? readCursor(lineCursor, query.data.cursor) : null;
      const extra = [query.data.material_code,query.data.status,query.data.uom];
      const cut = extra.some(Boolean) ? hashImportValue(extra) : undefined;
      const cursorFilter = cursor && cursor.length === 4 ? cursor[3] : undefined;
      if (query.data.cursor && (!cursor || cursor[1] !== run.id || cursorFilter !== cut)) throw invalidCursor();
      const lines = await readReconciliationLines(pool, run, query.data.limit, cursor?.[2] ?? null, query.data);
      const page = lines.slice(0, query.data.limit);
      const last = page.at(-1);
      res.json({
        data: {
          ...run, run_id: run.id, created_at: new Date(run.created_at_exact).toISOString(),
          ordering_status: run.commit_order === null ? 'AMBIGUOUS_ORDER' : 'COMMIT_ORDER',
          lines: page,
          next_cursor: lines.length > query.data.limit && last ? writeCursor([1, run.id, last.material_id, ...(cut ? [cut] : [])]) : null,
          data_status: 'UJI', contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });
  router.get('/inventory/reconciliation-revisions/:id', dependencies.authenticate, async (req, res, next) => {
    try {
      const id = uuid.safeParse(req.params.id);
      const q = z.object({ mode, warehouse_id: uuid }).strict().safeParse(req.query);
      if (!id.success || !q.success) throw new BadRequestError('Scope revisi rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      requireWarehouseScope(requireUseCaseActor(req, 'UC-13'), q.data.warehouse_id);
      requireUjiMode(q.data.mode);
      const { rows: [item] } = await dependencies.getPool().query(
        `SELECT j.correction_id::text,j.status,j.failure_code,r.cutoff_id::text,r.pair_fingerprint,r.rules_version,
                r.result->'context' AS source_context,r.result->'summary' AS summary
         FROM correction_recompute_jobs j LEFT JOIN reconciliation_assessment_revisions r
           ON r.correction_id=j.correction_id AND r.warehouse_id=j.warehouse_id AND r.mode=j.mode
         WHERE j.warehouse_id=$1 AND j.mode='UJI' AND j.correction_id=$2 AND j.domain='RECONCILIATION'`,
        [q.data.warehouse_id,id.data],
      );
      if (!item) throw new NotFoundError('Revisi rekonsiliasi tidak ditemukan pada scope ini.');
      res.json({ data: { ...item, warehouse_id: q.data.warehouse_id, mode: q.data.mode }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });
  return router;
}
