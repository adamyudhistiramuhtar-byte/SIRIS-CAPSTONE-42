import { Router, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { AppError, BadRequestError, ForbiddenError } from '../../errors/app-error.js';

export interface InventoryRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const snapshotQuery = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

interface SnapshotRow {
  id: string;
  batch_id: string;
  cutoff_id: string;
  mode: 'UJI';
  created_at: Date;
}

function authorize(req: Request, warehouseId: string, mode: 'ACTUAL' | 'UJI'): void {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed('UC-09', session.actor.role)) throw new ForbiddenError();
  if (!session.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
  if (mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
}

function decodeCursor(cursor: string | undefined): { createdAt: string; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: unknown; id?: unknown };
    if (typeof parsed.t !== 'string' || typeof parsed.id !== 'string' || !Number.isFinite(Date.parse(parsed.t))) return null;
    return { createdAt: parsed.t, id: parsed.id };
  } catch {
    return null;
  }
}

function encodeCursor(row: SnapshotRow): string {
  return Buffer.from(JSON.stringify({ t: row.created_at.toISOString(), id: row.id }), 'utf8').toString('base64url');
}

export function createInventoryRouter(dependencies: InventoryRouterDependencies) {
  const router = Router();

  router.get('/inventory/snapshots', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = snapshotQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter snapshot stok tidak valid.', 'INVALID_SNAPSHOT_QUERY');
      const { warehouse_id: warehouseId, mode, limit } = parsed.data;
      authorize(req, warehouseId, mode);
      const cursor = decodeCursor(parsed.data.cursor);
      if (parsed.data.cursor && !cursor) throw new BadRequestError('Cursor snapshot stok tidak valid.', 'INVALID_CURSOR');

      const conditions = ['b.warehouse_id = $1', 'b.mode = $2'];
      const values: unknown[] = [warehouseId, mode];
      if (cursor) {
        values.push(cursor.createdAt);
        const timeParam = values.length;
        values.push(cursor.id);
        const idParam = values.length;
        conditions.push(`(s.created_at, s.id) < ($${timeParam}::timestamptz, $${idParam}::uuid)`);
      }
      values.push(limit + 1);
      const rows = await dependencies.getPool().query<SnapshotRow>(
        `SELECT s.id::text AS id, s.batch_id::text AS batch_id, s.cutoff_id::text AS cutoff_id,
                b.mode, s.created_at
         FROM stock_snapshots s
         JOIN import_batches b ON b.id = s.batch_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT $${values.length}`,
        values,
      );
      const page = rows.rows.slice(0, limit);
      const items = [];
      for (const row of page) {
        const lines = await dependencies.getPool().query(
          `SELECT l.id::text AS id, m.code AS material_code, m.name AS material_name, l.uom,
                  l.system_quantity::text AS system_quantity
           FROM stock_lines l JOIN materials m ON m.id = l.material_id
           WHERE l.snapshot_id = $1 ORDER BY m.code, l.uom`,
          [row.id],
        );
        const support = await dependencies.getPool().query(
          `SELECT id::text AS id, component, payload
           FROM stock_support_rows WHERE snapshot_id = $1 ORDER BY component, id`,
          [row.id],
        );
        items.push({
          id: row.id,
          batch_id: row.batch_id,
          cutoff_id: row.cutoff_id,
          mode,
          created_at: row.created_at.toISOString(),
          lines: lines.rows,
          support_rows: support.rows,
        });
      }
      res.json({
        data: {
          items,
          next_cursor: rows.rows.length > limit && page.length > 0 ? encodeCursor(page[page.length - 1]) : null,
          data_status: 'UJI',
          contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });


  router.get('/inventory/count-sessions', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = snapshotQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter sesi hitung tidak valid.', 'INVALID_COUNT_SESSION_QUERY');
      const { warehouse_id: warehouseId, mode, limit } = parsed.data;
      authorize(req, warehouseId, mode);
      const rows = await dependencies.getPool().query(
        `SELECT cs.id::text AS id, cs.batch_id::text AS batch_id, cs.cutoff_id::text AS cutoff_id,
                cs.created_at, count(cl.id)::int AS line_count
         FROM count_sessions cs
         JOIN import_batches b ON b.id=cs.batch_id
         LEFT JOIN count_lines cl ON cl.session_id=cs.id
         WHERE b.warehouse_id=$1 AND b.mode=$2
         GROUP BY cs.id
         ORDER BY cs.created_at DESC, cs.id DESC
         LIMIT $3`,
        [warehouseId, mode, limit],
      );
      res.json({
        data: {
          items: rows.rows.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString() })),
          data_status: 'UJI', contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
