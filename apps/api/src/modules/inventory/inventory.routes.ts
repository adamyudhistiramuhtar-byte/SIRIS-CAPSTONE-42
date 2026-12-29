import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { uuid } from '../../shared/identifiers.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { readInventoryBasis } from './inventory-basis.js';

export interface InventoryRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const querySchema = z.object({
  warehouse_id: uuid,
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
const inventoryCursor = z.tuple([z.literal(1), uuid, z.literal('UJI'), z.enum(['STOCK', 'COUNT']), exactCursorTime, uuid]);
const cutoffCursor = z.tuple([z.literal(1), uuid, z.literal('UJI'), z.string().date(), z.string().time(), uuid]);

interface InventoryItem {
  id: string;
  batch_id: string;
  cutoff_id: string;
  created_at_exact: string;
  warehouse_id: string;
  metadata: unknown;
  planned_material_ids: string[] | null;
  line_count: number;
}

type StockDetail = { snapshot_id: string } & Record<string, unknown>;

function groupStockDetails(rows: StockDetail[]) {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const { snapshot_id, ...detail } of rows) {
    const group = groups.get(snapshot_id) ?? [];
    group.push(detail);
    groups.set(snapshot_id, group);
  }
  return groups;
}

export function createInventoryRouter(dependencies: InventoryRouterDependencies) {
  const router = Router();
  router.get('/inventory/cutoffs', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter periode stok tidak valid.', 'INVALID_CUTOFF_QUERY');
      const { warehouse_id: warehouseId, mode, limit } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-09'), warehouseId);
      requireUjiMode(mode);
      const cursor = parsed.data.cursor ? readCursor(cutoffCursor, parsed.data.cursor) : null;
      if (parsed.data.cursor && (!cursor || cursor[1] !== warehouseId)) {
        throw new BadRequestError('Cursor periode stok tidak valid.', 'INVALID_CURSOR');
      }
      const { rows } = await dependencies.getPool().query<{ cutoff_id: string; cutoff_date: string; cutoff_time: string }>(
        `SELECT id::text AS cutoff_id, to_char(cutoff_date,'YYYY-MM-DD') AS cutoff_date, cutoff_time::text
         FROM cutoff_contexts
         WHERE warehouse_id=$1 AND mode=$2 AND status='SIMULATED'
           AND ($3::date IS NULL OR (cutoff_date,cutoff_time,id)<($3::date,$4::time,$5::uuid))
         ORDER BY cutoff_date DESC,cutoff_time DESC,id DESC LIMIT $6`,
        [warehouseId, mode, cursor?.[3] ?? null, cursor?.[4] ?? null, cursor?.[5] ?? null, limit + 1],
      );
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      res.json({ data: { items, next_cursor: rows.length > limit && last
        ? writeCursor([1, warehouseId, mode, last.cutoff_date, last.cutoff_time, last.cutoff_id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });
  const list = (kind: 'STOCK' | 'COUNT'): RequestHandler => async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new BadRequestError('Filter sumber persediaan tidak valid.',
          kind === 'STOCK' ? 'INVALID_SNAPSHOT_QUERY' : 'INVALID_COUNT_SESSION_QUERY');
      }
      const { warehouse_id: warehouseId, mode, limit } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, kind === 'STOCK' ? 'UC-09' : 'UC-10'), warehouseId);
      requireUjiMode(mode);
      const cursor = parsed.data.cursor ? readCursor(inventoryCursor, parsed.data.cursor) : null;
      if (parsed.data.cursor && (!cursor || cursor[1] !== warehouseId || cursor[3] !== kind)) {
        throw new BadRequestError('Cursor sumber persediaan tidak valid.', 'INVALID_CURSOR');
      }
      const pool = dependencies.getPool();
      const table = kind === 'STOCK' ? 'stock_snapshots' : 'count_sessions';
      const countProjection = kind === 'COUNT'
        ? 's.planned_material_ids, (SELECT count(*)::int FROM count_lines c WHERE c.session_id=s.id) AS line_count'
        : 'NULL::uuid[] AS planned_material_ids, 0 AS line_count';
      const { rows } = await pool.query<InventoryItem>(
        `SELECT s.id::text, s.batch_id::text, s.cutoff_id::text, b.warehouse_id::text, b.metadata,
                to_char(c.cutoff_date,'YYYY-MM-DD') AS cutoff_date, c.cutoff_time::text,
                to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact,
                ${countProjection}
         FROM ${table} s JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
         JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
         WHERE b.warehouse_id=$1 AND b.mode=$2 AND b.kind=$3 AND b.status='COMMITTED'
           AND ($4::timestamptz IS NULL OR (s.created_at,s.id)<($4::timestamptz,$5::uuid))
         ORDER BY s.created_at DESC,s.id DESC LIMIT $6`,
        [warehouseId, mode, kind, cursor?.[4] ?? null, cursor?.[5] ?? null, limit + 1],
      );
      const page = rows.slice(0, limit);
      let stockLines = new Map<string, Record<string, unknown>[]>();
      let supportRows = new Map<string, Record<string, unknown>[]>();
      if (kind === 'STOCK' && page.length) {
        const scopedSnapshots = `SELECT s.id, b.id AS batch_id
          FROM stock_snapshots s JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
          JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
          WHERE s.id=ANY($1::uuid[]) AND b.warehouse_id=$2 AND b.mode=$3 AND b.kind='STOCK' AND b.status='COMMITTED'`;
        const scope = [page.map(({ id }) => id), warehouseId, mode];
        const [lines, support] = await Promise.all([
          pool.query<StockDetail>(
            `WITH scoped AS (${scopedSnapshots})
             SELECT s.id::text AS snapshot_id, l.id::text, l.material_id::text,
                    m.code AS material_code, m.name AS material_name, l.uom,
                    l.system_quantity::text, l.available_quantity::text, r.id::text AS source_row_id, r.row_number
             FROM scoped s JOIN stock_lines l ON l.snapshot_id=s.id
             JOIN materials m ON m.id=l.material_id AND m.mode=$3
             LEFT JOIN staging_rows r ON r.id=l.source_row_id AND r.batch_id=s.batch_id
             ORDER BY s.id,m.code,l.uom,l.id`, scope,
          ),
          pool.query<StockDetail>(
            `WITH scoped AS (${scopedSnapshots})
             SELECT s.id::text AS snapshot_id, d.id::text, d.component, d.payload, r.id::text AS source_row_id
             FROM scoped s JOIN stock_support_rows d ON d.snapshot_id=s.id
             JOIN staging_rows r ON r.id=d.source_row_id AND r.batch_id=s.batch_id
             ORDER BY s.id,d.component,d.id`, scope,
          ),
        ]);
        stockLines = groupStockDetails(lines.rows);
        supportRows = groupStockDetails(support.rows);
      }
      const items = page.map(({ metadata, line_count, planned_material_ids, ...item }) => {
        const common = { ...item, mode, inventory_basis: readInventoryBasis(metadata, kind),
          created_at: new Date(item.created_at_exact).toISOString() };
        if (kind === 'COUNT') return { ...common, line_count,
          population_status: planned_material_ids ? 'DECLARED' : 'UNKNOWN' };
        return { ...common, lines: stockLines.get(item.id) ?? [], support_rows: supportRows.get(item.id) ?? [] };
      });
      const last = page.at(-1);
      res.json({
        data: { items,
          next_cursor: rows.length > limit && last
            ? writeCursor([1, warehouseId, mode, kind, last.created_at_exact, last.id]) : null,
          data_status: 'UJI', contract_status: 'PROPOSED' },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  };
  router.get('/inventory/snapshots', dependencies.authenticate, list('STOCK'));
  router.get('/inventory/count-sessions', dependencies.authenticate, list('COUNT'));
  router.get('/inventory/count-sessions/:id', dependencies.authenticate, async (req, res, next) => {
    try {
      const q = querySchema.safeParse(req.query);
      const id = uuid.safeParse(req.params.id);
      if (!q.success || !id.success) throw new BadRequestError('Filter detail count tidak valid.', 'INVALID_COUNT_SESSION_QUERY');
      const { warehouse_id: warehouseId, mode, limit } = q.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-10'), warehouseId);
      requireUjiMode(mode);
      const cursor = q.data.cursor ? readCursor(z.tuple([z.literal(1),uuid,uuid,uuid]), q.data.cursor) : null;
      if (q.data.cursor && (!cursor || cursor[1] !== warehouseId || cursor[2] !== id.data)) {
        throw new BadRequestError('Cursor detail count tidak sesuai.', 'INVALID_CURSOR');
      }
      const pool = dependencies.getPool();
      const { rows: [session] } = await pool.query<{ id: string; batch_id: string; metadata: unknown }>(
        `SELECT s.id::text,s.cutoff_id::text,b.id::text AS batch_id,b.source_hash,b.metadata
         FROM count_sessions s JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
         JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
         WHERE s.id=$1 AND b.warehouse_id=$2 AND b.mode='UJI' AND b.kind='COUNT' AND b.status='COMMITTED'`, [id.data,warehouseId],
      );
      if (!session) throw new NotFoundError('Sesi count UJI tidak ditemukan pada scope ini.');
      const { rows } = await pool.query<{ id: string }>(
        `SELECT l.id::text,l.material_id::text,m.code AS material_code,m.name AS material_name,l.uom,l.is_counted,
                l.physical_quantity::text,src.id::text AS source_row_id,src.row_number
         FROM count_lines l JOIN materials m ON m.id=l.material_id AND m.mode='UJI'
         LEFT JOIN staging_rows src ON src.id=l.source_row_id AND src.batch_id=$2
         WHERE l.session_id=$1 AND ($3::uuid IS NULL OR l.id>$3) ORDER BY l.id LIMIT $4`,
        [session.id,session.batch_id,cursor?.[3] ?? null,limit+1],
      );
      const items = rows.slice(0,limit);
      const last = items.at(-1);
      const { metadata, ...detail } = session;
      res.json({ data: { ...detail, warehouse_id: warehouseId, mode, inventory_basis: readInventoryBasis(metadata,'COUNT'), items,
        next_cursor: rows.length>limit && last ? writeCursor([1,warehouseId,session.id,last.id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });
  return router;
}
