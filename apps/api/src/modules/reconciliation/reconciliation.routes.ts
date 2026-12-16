import { Router, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import {
  reconcile,
  type CountLineInput,
  type ReconciliationInput,
  type StockLineInput,
} from './reconciliation-engine.js';

export interface ReconciliationRouterDependencies {
  authenticate: RequestHandler;
  csrf: RequestHandler;
  /** Resolusi kode material ke id master UJI. Kosong berarti kode tidak ditemukan. */
  resolveMaterialIds: (codes: readonly string[]) => Promise<Map<string, string>>;
  getPool: () => Pool;
}

const warehouseQuery = z.object({ warehouse_id: z.string().uuid() }).strict();
const runIdSchema = z.string().uuid();
const createRunInput = z.object({
  stock_snapshot_id: z.string().uuid(),
  count_session_id: z.string().uuid(),
}).strict();

const listRunsQuery = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const runLinesQuery = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

function authorize(req: Request, warehouseId: string, ucId: 'UC-12' | 'UC-13'): void {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed(ucId, session.actor.role)) throw new ForbiddenError();
  if (!session.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
}

function decodeCursor(cursor: string | undefined): { occurredAt: string; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      t?: unknown;
      id?: unknown;
    };
    if (typeof parsed.t !== 'string' || typeof parsed.id !== 'string') return null;
    if (!Number.isFinite(Date.parse(parsed.t))) return null;
    return { occurredAt: parsed.t, id: parsed.id };
  } catch {
    return null;
  }
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt, id }), 'utf8').toString('base64url');
}

interface SnapshotRow {
  id: string;
  cutoff_id: string;
  warehouse_id: string;
  mode: 'UJI' | 'ACTUAL';
  created_by: string;
  status: string;
  kind: string;
}

export function createReconciliationRouter(dependencies: ReconciliationRouterDependencies) {
  const router = Router();

  router.get('/inventory/reconciliation', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = warehouseQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      authorize(req, parsed.data.warehouse_id, 'UC-12');

      const pool = dependencies.getPool();
      const snapshot = await pool.query<{ id: string; cutoff_id: string }>(
        `SELECT s.id::text AS id, s.cutoff_id::text AS cutoff_id
         FROM stock_snapshots s
         JOIN import_batches b ON b.id = s.batch_id
         WHERE b.warehouse_id = $1 AND b.mode = 'UJI' AND b.status = 'COMMITTED' AND b.kind = 'STOCK'
         ORDER BY s.created_at DESC LIMIT 1`,
        [parsed.data.warehouse_id],
      );
      const stockRow = snapshot.rows[0];
      const session = stockRow ? await pool.query<{ id: string; cutoff_id: string }>(
        `SELECT s.id::text AS id, s.cutoff_id::text AS cutoff_id
         FROM count_sessions s
         JOIN import_batches b ON b.id = s.batch_id
         WHERE b.warehouse_id = $1 AND b.cutoff_id = $2 AND b.mode = 'UJI'
           AND b.status = 'COMMITTED' AND b.kind = 'COUNT'
         ORDER BY s.created_at DESC LIMIT 1`,
        [parsed.data.warehouse_id, stockRow.cutoff_id],
      ) : null;
      const countRow = session?.rows[0];

      let result: ReturnType<typeof reconcile> = {
        ok: true,
        rule_version: 'uji-engine/proposed-0.1',
        lines: [],
      };
      if (stockRow && countRow && stockRow.cutoff_id === countRow.cutoff_id) {
        const stockLines = await pool.query<{
          id: string; material_id: string; uom: string; system_quantity: string;
        }>(
          `SELECT id::text AS id, material_id::text AS material_id, uom,
                  system_quantity::text AS system_quantity
           FROM stock_lines WHERE snapshot_id = $1 ORDER BY material_id, uom`,
          [stockRow.id],
        );
        const countLines = await pool.query<{
          id: string; material_id: string; uom: string; is_counted: boolean; physical_quantity: string | null;
        }>(
          `SELECT id::text AS id, material_id::text AS material_id, uom, is_counted,
                  physical_quantity::text AS physical_quantity
           FROM count_lines WHERE session_id = $1 ORDER BY material_id, uom`,
          [countRow.id],
        );
        const input: ReconciliationInput = {
          stock: {
            context: { warehouse_id: parsed.data.warehouse_id, mode: 'UJI', cutoff_id: stockRow.cutoff_id },
            lines: stockLines.rows.map((line): StockLineInput => ({
              id: line.id, material_id: line.material_id, uom: line.uom,
              system_quantity: line.system_quantity,
            })),
          },
          count: {
            context: { warehouse_id: parsed.data.warehouse_id, mode: 'UJI', cutoff_id: countRow.cutoff_id },
            lines: countLines.rows.map((line): CountLineInput => ({
              id: line.id, material_id: line.material_id, uom: line.uom,
              is_counted: line.is_counted, physical_quantity: line.physical_quantity,
            })),
          },
        };
        const built = reconcile(input);
        if (!built.ok) throw new AppError(422, built.code, 'Rekonsiliasi UJI ditolak oleh aturan konteks/grain.');
        result = built;
      }

      const previewLines = result.ok ? result.lines : [];
      const materialIds = [...new Set(previewLines.map((line) => line.material_id))];
      const materialMap = new Map<string, { code: string; name: string }>();
      if (materialIds.length > 0) {
        const materials = await pool.query<{ id: string; code: string; name: string }>(
          `SELECT id::text AS id, code, name FROM materials WHERE id = ANY($1::uuid[])`,
          [materialIds],
        );
        for (const material of materials.rows) {
          materialMap.set(material.id, { code: material.code, name: material.name });
        }
      }
      const enrichedLines = previewLines.map((line) => ({
        ...line,
        material_code: materialMap.get(line.material_id)?.code ?? null,
        material_name: materialMap.get(line.material_id)?.name ?? null,
      }));

      const actorId = req.authContext?.actor.accountId ?? 'unknown';
      await appendAuditEvent(pool as never, {
        actorId,
        warehouseId: parsed.data.warehouse_id,
        mode: 'UJI',
        batchId: null,
        action: 'reconciliation.preview',
        outcome: 'SUCCESS',
        correlationId: req.correlationId,
        contextSafe: { warehouse_id: parsed.data.warehouse_id, source_status: 'UJI_DOMAIN' },
      });
      res.json({
        data: {
          ...result,
          lines: enrichedLines,
          data_status: 'UJI',
          contract_status: 'CANDIDATE',
          source_status: 'UJI_DOMAIN',
          warehouse_id: parsed.data.warehouse_id,
          cutoff_id: stockRow?.cutoff_id ?? null,
          open_decisions: [
            'D-05: fingerprint/reuse run dan penyimpanan reconciliation_lines belum diputuskan.',
            'D-06: pemilihan latest run dan riwayat (UC-13) belum diputuskan; tampilan ini hanya satu run on-demand.',
            'A.3/OD-05: alias UOM dan kebijakan saldo negatif belum diputuskan.',
          ],
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.post('/inventory/reconciliations', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    const input = createRunInput.safeParse(req.body);
    if (!input.success) return next(new BadRequestError('Permintaan rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_REQUEST'));
    const idempotencyKey = req.get('idempotency-key')?.trim() ?? '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      return next(new BadRequestError('Idempotency-Key wajib berupa UUID v4.', 'INVALID_IDEMPOTENCY_KEY'));
    }
    const session = req.authContext;
    if (!session) return next(new ForbiddenError());
    if (!isUseCaseRoleAllowed('UC-12', session.actor.role)) return next(new ForbiddenError());
    const actorId = session.actor.accountId;
    const warehouseIds = session.actor.warehouses.map((warehouse) => warehouse.id);
    const client = await dependencies.getPool().connect();
    let auditWarehouseId = warehouseIds[0] ?? '';
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `reconciliation.create:${actorId}:${idempotencyKey}`,
      ]);
      const reservation = await client.query<{ status: string; response_payload: Record<string, unknown> | null }>(
        `SELECT status, response_payload
         FROM idempotency_records
         WHERE actor_id=$1 AND action_type='reconciliation.create' AND idempotency_key=$2`,
        [actorId, idempotencyKey],
      );
      const existing = reservation.rows[0];
      if (existing) {
        const payload = existing.response_payload;
        if (
          existing.status === 'COMPLETED'
          && payload?.stock_snapshot_id === input.data.stock_snapshot_id
          && payload?.count_session_id === input.data.count_session_id
        ) {
          await client.query('COMMIT');
          return res.json({
            data: {
              run_id: payload.run_id,
              rule_version: payload.rule_version,
              replayed: true,
            },
            meta: { correlation_id: req.correlationId },
          });
        }
        throw new ConflictError('Operasi ditolak; periksa izin atau kesamaan request.', 'IDEMPOTENCY_CONFLICT');
      }
      await client.query(
        `INSERT INTO idempotency_records
           (idempotency_key, actor_id, action_type, status, expires_at)
         VALUES ($1, $2, 'reconciliation.create', 'IN_PROGRESS', CURRENT_TIMESTAMP + interval '1 day')`,
        [idempotencyKey, actorId],
      );

      const stock = await client.query<SnapshotRow>(
        `SELECT s.id::text AS id, s.cutoff_id::text AS cutoff_id, b.warehouse_id::text AS warehouse_id,
                b.mode, b.created_by::text AS created_by, b.status, b.kind
         FROM stock_snapshots s
         JOIN import_batches b ON b.id = s.batch_id
         WHERE s.id = $1`,
        [input.data.stock_snapshot_id],
      );
      const stockRow = stock.rows[0];
      if (!stockRow) throw new NotFoundError('Snapshot stok UJI tidak ditemukan.');
      auditWarehouseId = stockRow.warehouse_id;
      authorize(req, stockRow.warehouse_id, 'UC-12');
      if (stockRow.created_by !== actorId) throw new NotFoundError('Snapshot stok UJI tidak ditemukan.');
      if (stockRow.mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
      if (stockRow.status !== 'COMMITTED' || stockRow.kind !== 'STOCK') {
        throw new ConflictError('Snapshot stok belum berstatus COMMITTED.', 'STATE_CONFLICT');
      }

      const count = await client.query<SnapshotRow>(
        `SELECT s.id::text AS id, s.cutoff_id::text AS cutoff_id, b.warehouse_id::text AS warehouse_id,
                b.mode, b.created_by::text AS created_by, b.status, b.kind
         FROM count_sessions s
         JOIN import_batches b ON b.id = s.batch_id
         WHERE s.id = $1`,
        [input.data.count_session_id],
      );
      const countRow = count.rows[0];
      if (!countRow) throw new NotFoundError('Sesi hitung UJI tidak ditemukan.');
      if (countRow.created_by !== actorId) throw new NotFoundError('Sesi hitung UJI tidak ditemukan.');
      if (countRow.mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
      if (countRow.status !== 'COMMITTED' || countRow.kind !== 'COUNT') {
        throw new ConflictError('Sesi hitung belum berstatus COMMITTED.', 'STATE_CONFLICT');
      }

      const stockLines = await client.query<{
        id: string; material_id: string; uom: string; system_quantity: string;
      }>(
        `SELECT id::text AS id, material_id::text AS material_id, uom, system_quantity::text AS system_quantity
         FROM stock_lines WHERE snapshot_id = $1 ORDER BY material_id, uom`,
        [stockRow.id],
      );
      const countLines = await client.query<{
        id: string; material_id: string; uom: string; is_counted: boolean; physical_quantity: string | null;
      }>(
        `SELECT id::text AS id, material_id::text AS material_id, uom, is_counted,
                physical_quantity::text AS physical_quantity
         FROM count_lines WHERE session_id = $1 ORDER BY material_id, uom`,
        [countRow.id],
      );

      const runInput: ReconciliationInput = {
        stock: {
          context: {
            warehouse_id: stockRow.warehouse_id,
            mode: 'UJI',
            cutoff_id: stockRow.cutoff_id,
          },
          lines: stockLines.rows.map((line): StockLineInput => ({
            id: line.id,
            material_id: line.material_id,
            uom: line.uom,
            system_quantity: line.system_quantity,
          })),
        },
        count: {
          context: {
            warehouse_id: countRow.warehouse_id,
            mode: 'UJI',
            cutoff_id: countRow.cutoff_id,
          },
          lines: countLines.rows.map((line): CountLineInput => ({
            id: line.id,
            material_id: line.material_id,
            uom: line.uom,
            is_counted: line.is_counted,
            physical_quantity: line.physical_quantity,
          })),
        },
      };
      const result = reconcile(runInput);
      if (!result.ok) {
        throw new AppError(422, result.code, 'Rekonsiliasi UJI ditolak oleh aturan konteks/grain.');
      }

      const orderRow = await client.query<{ last_order: string }>(
        `UPDATE reconciliation_commit_sequence
         SET last_order = last_order + 1
         WHERE id = 1
         RETURNING last_order::text AS last_order`,
      );
      const commitOrder = orderRow.rows[0]?.last_order;
      if (!commitOrder) throw new AppError(500, 'TRANSACTION_FAILED', 'Alokasi urutan commit gagal.');
      const run = await client.query<{ id: string }>(
        `INSERT INTO reconciliation_runs
           (stock_snapshot_id, count_session_id, created_by, rule_version, commit_order)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id::text AS id`,
        [stockRow.id, countRow.id, actorId, result.rule_version, commitOrder],
      );
      const runId = run.rows[0]?.id;
      if (!runId) throw new AppError(500, 'TRANSACTION_FAILED', 'Run rekonsiliasi gagal dibuat.');
      for (const line of result.lines) {
        await client.query(
          `INSERT INTO reconciliation_lines
             (run_id, material_id, stock_line_id, count_line_id, status, variance)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [runId, line.material_id, line.stock_line_id, line.count_line_id, line.status, line.variance],
        );
      }
      await appendAuditEvent(client, {
        actorId,
        warehouseId: stockRow.warehouse_id,
        mode: 'UJI',
        batchId: null,
        action: 'reconciliation.create',
        outcome: 'SUCCESS',
        correlationId: req.correlationId,
        contextSafe: {
          warehouse_id: stockRow.warehouse_id,
          mode: 'UJI',
          run_id: runId,
          line_count: result.lines.length,
        },
      });
      const response = {
        run_id: runId,
        rule_version: result.rule_version,
        stock_snapshot_id: stockRow.id,
        count_session_id: countRow.id,
      };
      await client.query(
        `UPDATE idempotency_records
         SET status='COMPLETED', response_payload=$3::jsonb
         WHERE actor_id=$1 AND action_type='reconciliation.create' AND idempotency_key=$2`,
        [actorId, idempotencyKey, JSON.stringify(response)],
      );
      await client.query('COMMIT');
      res.status(201).json({ data: response, meta: { correlation_id: req.correlationId } });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (!(error instanceof ForbiddenError) && !(error instanceof NotFoundError)) {
        await dependencies.getPool().query(
          `INSERT INTO audit_events
             (actor_id, warehouse_id, mode, action, outcome, correlation_id, context_safe)
           VALUES ($1, $2, 'UJI', 'reconciliation.create', 'FAILURE', $3, $4::jsonb)`,
          [actorId, auditWarehouseId || null, req.correlationId,
            JSON.stringify({ failure_code: error instanceof AppError ? error.code : 'TRANSACTION_FAILED' })],
        ).catch(() => undefined);
      }
      next(error);
    } finally {
      client.release();
    }
  });

  router.get('/inventory/reconciliations', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = listRunsQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter riwayat rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      const { warehouse_id: warehouseId, mode, from, to, limit } = parsed.data;
      authorize(req, warehouseId, 'UC-13');
      if (mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
      const cursor = decodeCursor(parsed.data.cursor);
      if (parsed.data.cursor && !cursor) throw new BadRequestError('Cursor riwayat rekonsiliasi tidak valid.', 'INVALID_CURSOR');

      const conditions: string[] = ['b.warehouse_id = $1', 'b.mode = $2'];
      const values: unknown[] = [warehouseId, mode];
      if (from) {
        values.push(from);
        conditions.push(`rr.created_at >= $${values.length}::date`);
      }
      if (to) {
        values.push(to);
        conditions.push(`rr.created_at < ($${values.length}::date + interval '1 day')`);
      }
      if (cursor) {
        values.push(cursor.occurredAt);
        const timeParam = values.length;
        values.push(cursor.id);
        const idParam = values.length;
        conditions.push(`(rr.created_at, rr.id) < ($${timeParam}::timestamptz, $${idParam}::uuid)`);
      }
      values.push(limit + 1);
      const limitParam = values.length;

      const rows = await dependencies.getPool().query<{
        id: string; stock_snapshot_id: string; count_session_id: string;
        rule_version: string; created_at: string; warehouse_id: string; warehouse_code: string;
        material_count: number; variance_count: number; review_count: number; total_variance: string;
      }>(
        `SELECT rr.id::text AS id, rr.stock_snapshot_id::text AS stock_snapshot_id,
                rr.count_session_id::text AS count_session_id, rr.rule_version, rr.created_at,
                b.warehouse_id::text AS warehouse_id, w.code AS warehouse_code,
                agg.material_count, agg.variance_count, agg.review_count, agg.total_variance
         FROM reconciliation_runs rr
         JOIN stock_snapshots ss ON ss.id = rr.stock_snapshot_id
         JOIN import_batches b ON b.id = ss.batch_id
         JOIN warehouses w ON w.id = b.warehouse_id
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS material_count,
                  count(*) FILTER (WHERE rl.status = 'DISCREPANCY')::int AS variance_count,
                  count(*) FILTER (WHERE rl.status <> 'MATCHED')::int AS review_count,
                  COALESCE(sum(rl.variance), 0)::text AS total_variance
           FROM reconciliation_lines rl WHERE rl.run_id = rr.id
         ) agg ON true
         WHERE ${conditions.join(' AND ')}
         ORDER BY rr.created_at DESC, rr.id DESC
         LIMIT $${limitParam}`,
        values,
      );
      const page = rows.rows.slice(0, limit);
      const nextCursor = rows.rows.length > limit && page.length > 0
        ? encodeCursor(new Date(page[page.length - 1].created_at).toISOString(), page[page.length - 1].id)
        : null;
      res.json({
        data: {
          items: page.map((item) => ({
            ...item,
            status:
              item.variance_count > 0
                ? 'DISCREPANCY'
                : item.review_count > 0
                  ? 'NEEDS_REVIEW'
                  : 'MATCHED',
            created_at: new Date(item.created_at).toISOString(),
          })),
          next_cursor: nextCursor,
          data_status: 'UJI',
          contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.get('/inventory/reconciliations/:runId', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsedRunId = runIdSchema.safeParse(req.params.runId);
      if (!parsedRunId.success) throw new BadRequestError('ID run tidak valid.', 'INVALID_RUN_ID');
      const parsed = runLinesQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Parameter baris rekonsiliasi tidak valid.', 'INVALID_RECONCILIATION_QUERY');
      const session = req.authContext;
      if (!session) throw new ForbiddenError();

      const run = await dependencies.getPool().query<{
        id: string; stock_snapshot_id: string; count_session_id: string;
        rule_version: string; created_at: string; warehouse_id: string; mode: string;
      }>(
        `SELECT rr.id::text AS id, rr.stock_snapshot_id::text AS stock_snapshot_id,
                rr.count_session_id::text AS count_session_id, rr.rule_version, rr.created_at,
                b.warehouse_id::text AS warehouse_id, b.mode
         FROM reconciliation_runs rr
         JOIN stock_snapshots ss ON ss.id = rr.stock_snapshot_id
         JOIN import_batches b ON b.id = ss.batch_id
         WHERE rr.id = $1`,
        [parsedRunId.data],
      );
      const runRow = run.rows[0];
      if (!runRow) throw new NotFoundError('Run rekonsiliasi tidak ditemukan.');
      authorize(req, runRow.warehouse_id, 'UC-13');

      const values: unknown[] = [runRow.id];
      let cursorCondition = '';
      if (parsed.data.cursor) {
        let materialId: string;
        try {
          const cursor = JSON.parse(Buffer.from(parsed.data.cursor, 'base64url').toString('utf8')) as { m?: unknown };
          if (typeof cursor.m !== 'string') throw new Error();
          materialId = cursor.m;
        } catch {
          throw new BadRequestError('Cursor baris rekonsiliasi tidak valid.', 'INVALID_CURSOR');
        }
        values.push(materialId);
        cursorCondition = `AND rl.material_id > $${values.length}::uuid`;
      }
      values.push(parsed.data.limit + 1);
      const limitParam = values.length;
      const lines = await dependencies.getPool().query<{
        material_id: string; material_code: string | null; material_name: string | null;
        status: string; variance: string | null;
        stock_line_id: string | null; count_line_id: string | null;
      }>(
        `SELECT rl.material_id::text AS material_id,
                m.code AS material_code, m.name AS material_name,
                rl.status, rl.variance::text AS variance,
                rl.stock_line_id::text AS stock_line_id, rl.count_line_id::text AS count_line_id
         FROM reconciliation_lines rl
         LEFT JOIN materials m ON m.id = rl.material_id
         WHERE rl.run_id = $1 ${cursorCondition}
         ORDER BY rl.material_id
         LIMIT $${limitParam}`,
        values,
      );
      const page = lines.rows.slice(0, parsed.data.limit);
      const nextCursor = lines.rows.length > parsed.data.limit && page.length > 0
        ? Buffer.from(JSON.stringify({ m: page[page.length - 1].material_id }), 'utf8').toString('base64url')
        : null;
      res.json({
        data: {
          run_id: runRow.id,
          stock_snapshot_id: runRow.stock_snapshot_id,
          count_session_id: runRow.count_session_id,
          rule_version: runRow.rule_version,
          created_at: new Date(runRow.created_at).toISOString(),
          lines: page,
          next_cursor: nextCursor,
          data_status: 'UJI',
          contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
