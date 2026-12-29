import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { BUSINESS_TIME_ZONE, isBusinessDate } from '../../shared/business-time.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { sha256, sourceReference, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import type { InventoryRouterDependencies } from './inventory.routes.js';

const scope = z.object({ warehouse_id: uuid, mode: z.literal('UJI').default('UJI') });
const pagination = { limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().min(1).max(300).optional() };
const materialQuery = scope.extend({ ...pagination, search: sourceReference.optional() }).strict();
const materialCursor = z.tuple([z.literal(1), sha256, uuid]);
const movementQuery = scope.extend({ ...pagination, material_code: sourceReference.optional(),
  direction: z.enum(['IN', 'OUT']).optional(), from: z.string().refine(isBusinessDate).optional(), to: z.string().refine(isBusinessDate).optional(),
}).strict().refine((query) => !query.from || !query.to || query.from <= query.to);
const movementCursor = z.tuple([z.literal(1), sha256, exactCursorTime, uuid]);

const catalogSource = `FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
 JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id AND b.kind='STOCK' AND b.status='COMMITTED'
 JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode AND c.status='SIMULATED'
 JOIN staging_rows src ON src.id=l.source_row_id AND src.batch_id=b.id`;

export function createInventoryCatalogRouter({ getPool, authenticate }: InventoryRouterDependencies) {
  const router = Router();
  const listMaterials = (detail: boolean): RequestHandler => async (req, res, next) => {
    try {
      const query = (detail ? scope.strict() : materialQuery).safeParse(req.query);
      const id = detail ? uuid.safeParse(req.params.id) : null;
      if (!query.success || (id && !id.success)) throw new BadRequestError('Filter material UJI tidak valid.', 'INVALID_MATERIAL_QUERY');
      const { warehouse_id: warehouseId, mode } = query.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-09'), warehouseId);
      const options = materialQuery.parse(query.data);
      const fingerprint = hashImportValue([warehouseId, mode, options.search]);
      const position = options.cursor ? readCursor(materialCursor, options.cursor) : null;
      if (options.cursor && (!position || position[1] !== fingerprint)) throw new BadRequestError('Cursor material tidak valid.', 'INVALID_CURSOR');
      const { rows } = await getPool().query<{ material_id: string }>(
        `WITH candidates AS (
           SELECT l.material_id,l.id AS stock_line_id,l.uom,l.system_quantity,l.available_quantity,
                  b.id AS batch_id,b.source_hash,src.id AS source_row_id,c.id AS cutoff_id,c.cutoff_date,c.cutoff_time,
                  rank() OVER (PARTITION BY l.material_id ORDER BY c.cutoff_date DESC,c.cutoff_time DESC) AS latest
           ${catalogSource}
           WHERE b.warehouse_id=$1 AND b.mode='UJI' AND NOT uji_inventory_revision_superseded(b)
             AND ($2::uuid IS NULL OR l.material_id=$2) AND ($4::uuid IS NULL OR l.material_id>$4)
         ), scoped AS (
           SELECT material_id,count(*)::int AS latest_count,
             jsonb_agg(jsonb_build_object('stock_line_id',stock_line_id,'uom',uom,'system_quantity',system_quantity::text,
               'available_quantity',available_quantity::text,'batch_id',batch_id,'source_hash',source_hash,
               'source_row_id',source_row_id,'cutoff_id',cutoff_id,'cutoff_date',cutoff_date)) AS latest_values
           FROM candidates WHERE latest=1 GROUP BY material_id
         )
         SELECT m.id::text AS material_id,m.code AS material_code,m.name AS material_name,
                CASE WHEN s.latest_count=1 THEN s.latest_values->0 END AS stock_observation,
                CASE WHEN s.latest_count=1 THEN 'AVAILABLE' ELSE 'AMBIGUOUS_SOURCE' END AS stock_status,
                NULL::text AS location,NULL::text AS minimum_quantity,'SOURCE_UNAVAILABLE' AS master_attributes_status
         FROM scoped s JOIN materials m ON m.id=s.material_id AND m.mode='UJI'
         WHERE ($3::text IS NULL OR strpos(lower(m.code),lower($3))>0 OR strpos(lower(m.name),lower($3))>0)
         ORDER BY m.id LIMIT $5`,
        [warehouseId, id?.success ? id.data : null, options.search ?? null, position?.[2] ?? null, options.limit + 1],
      );
      if (detail && !rows[0]) throw new NotFoundError('Material stok UJI tidak ditemukan pada scope ini.');
      const items = rows.slice(0, options.limit);
      const last = items.at(-1);
      res.json({ data: detail ? { ...items[0], warehouse_id: warehouseId, mode } : { items, warehouse_id: warehouseId, mode,
        next_cursor: rows.length > options.limit && last ? writeCursor([1, fingerprint, last.material_id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  };
  router.get('/inventory/materials', authenticate, listMaterials(false));
  router.get('/inventory/materials/:id', authenticate, listMaterials(true));

  router.get('/inventory/movements', authenticate, async (req, res, next) => {
    try {
      const parsed = movementQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter movement UJI tidak valid.', 'INVALID_MOVEMENT_QUERY');
      const q = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-09'), q.warehouse_id);
      const fingerprint = hashImportValue([q.warehouse_id, q.material_code, q.direction, q.from, q.to]);
      const position = q.cursor ? readCursor(movementCursor, q.cursor) : null;
      if (q.cursor && (!position || position[1] !== fingerprint)) throw new BadRequestError('Cursor movement tidak valid.', 'INVALID_CURSOR');
      const { rows } = await getPool().query<{ id: string; occurred_at: string }>(
        `WITH candidate AS (
           SELECT d.id,d.payload,src.id AS source_row_id,b.id AS source_batch_id,b.source_hash,
                  (d.payload->>'occurred_at')::timestamptz AS time,
                  row_number() OVER (PARTITION BY d.payload->>'movement_ref',d.payload->>'material_code',d.payload->>'uom'
                    ORDER BY b.created_at DESC,b.id DESC,d.id DESC) AS revision
           FROM stock_support_rows d JOIN stock_snapshots s ON s.id=d.snapshot_id
           JOIN import_batches b ON b.id=s.batch_id AND b.kind='STOCK' AND b.status='COMMITTED' AND b.cutoff_id=s.cutoff_id
           JOIN staging_rows src ON src.id=d.source_row_id AND src.batch_id=b.id
           WHERE b.warehouse_id=$1 AND b.mode='UJI' AND d.component='movement' AND src.component='movement'
             AND NOT uji_inventory_revision_superseded(b)
             AND ($2::text IS NULL OR d.payload->>'material_code'=$2)
         )
         SELECT id::text,payload->>'movement_ref' AS movement_ref,payload->>'material_code' AS material_code,
                payload->>'uom' AS uom,payload->>'quantity' AS quantity,payload->>'direction' AS direction,
                source_row_id::text,source_batch_id::text,source_hash,
                to_char(time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at
         FROM candidate WHERE revision=1 AND ($3::text IS NULL OR payload->>'direction'=$3)
           AND ($4::date IS NULL OR time>=($4::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
           AND ($5::date IS NULL OR time<(($5::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
           AND ($6::timestamptz IS NULL OR (time,id)<($6::timestamptz,$7::uuid))
         ORDER BY time DESC,id DESC LIMIT $8`, [q.warehouse_id, q.material_code ?? null, q.direction ?? null,
          q.from ?? null, q.to ?? null, position?.[2] ?? null, position?.[3] ?? null, q.limit + 1],
      );
      const items = rows.slice(0, q.limit);
      const last = items.at(-1);
      res.json({ data: { items, warehouse_id: q.warehouse_id, mode: 'UJI', source_coverage: 'UNKNOWN',
        next_cursor: rows.length > q.limit && last ? writeCursor([1, fingerprint, last.occurred_at, last.id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });
  return router;
}
