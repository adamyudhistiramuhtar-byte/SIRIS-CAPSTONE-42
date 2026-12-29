import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError } from '../../errors/app-error.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { sha256, sourceReference, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { listWorkOrderMaterials } from './work-order.repository.js';

export interface WorkOrderRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const ref = sourceReference;
const querySchema = z.object({
  warehouse_id: uuid,
  mode: z.enum(['UJI', 'ACTUAL']).default('UJI'),
  work_order_ref: ref.optional(),
  material_code: ref.optional(),
  inbound_source_ref: ref.optional(),
  cursor: z.string().min(1).max(1400).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const workOrderCursor = z.tuple([z.literal(1), uuid, z.literal('UJI'), ref.nullable(), ref.nullable(), ref, ref, ref, uuid]);
const inboundWorkOrderCursor = z.tuple([z.literal(2), sha256, ref, ref, ref, uuid]);

export function createWorkOrderRouter(dependencies: WorkOrderRouterDependencies) {
  const router = Router();

  router.get('/materials/work-orders', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter referensi material work order tidak valid.', 'INVALID_WORK_ORDER_QUERY');
      const query = parsed.data;
      const actor = requireUseCaseActor(req, 'UC-06');
      requireWarehouseScope(actor, query.warehouse_id);
      if (query.mode === 'ACTUAL') throw new AppError(422, 'SOURCE_NOT_AVAILABLE', 'Sumber kebutuhan work order ACTUAL belum tersedia.');
      const fingerprint = hashImportValue([query.warehouse_id, query.mode, query.work_order_ref, query.material_code, query.inbound_source_ref]);
      let after: { workOrder: string; materialCode: string; uom: string; id: string } | undefined;
      if (query.cursor) {
        if (query.inbound_source_ref) {
          const cursor = readCursor(inboundWorkOrderCursor, query.cursor);
          if (!cursor || cursor[1] !== fingerprint) throw new BadRequestError('Cursor work order tidak valid.', 'INVALID_CURSOR');
          after = { workOrder: cursor[2], materialCode: cursor[3], uom: cursor[4], id: cursor[5] };
        } else {
          const cursor = readCursor(workOrderCursor, query.cursor);
          if (!cursor || cursor[1] !== query.warehouse_id || cursor[3] !== (query.work_order_ref ?? null) ||
              cursor[4] !== (query.material_code ?? null)) throw new BadRequestError('Cursor work order tidak valid.', 'INVALID_CURSOR');
          after = { workOrder: cursor[5], materialCode: cursor[6], uom: cursor[7], id: cursor[8] };
        }
      }
      const pool = dependencies.getPool();
      const rows = await listWorkOrderMaterials(pool, {
        warehouseId: query.warehouse_id, workOrderRef: query.work_order_ref, materialCode: query.material_code, limit: query.limit,
        inboundRef: query.inbound_source_ref, after,
      });
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      await recordAuditEvent(pool, {
        actorId: actor.accountId, warehouseId: query.warehouse_id, mode: 'UJI', batchId: null,
        action: 'work_order.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { warehouse_id: query.warehouse_id, row_count: page.length },
      });
      res.json({
        data: {
          items: page.map(({ id, recorded_at, ...item }) => ({
            ...item, data_status: 'UJI', source_record_id: id, recorded_at: recorded_at.toISOString(),
            provenance_status: item.source_batch_id ? 'SOURCE_LINKED' : 'LEGACY_WITHOUT_SOURCE',
            inbound_link_status: item.inbound_source_ref ? 'LINKED' : 'SOURCE_UNAVAILABLE',
          })),
          warehouse_id: query.warehouse_id, mode: 'UJI', data_status: 'UJI',
          contract_status: 'CANDIDATE', source_status: 'DB_DOMAIN', observation_type: 'MATERIAL_REQUIREMENT',
          source_coverage: 'UNKNOWN',
          next_cursor: rows.length > query.limit && last
            ? writeCursor(query.inbound_source_ref ? [2, fingerprint, last.work_order_ref, last.material_code, last.uom, last.id]
              : [1, query.warehouse_id, 'UJI', query.work_order_ref ?? null, query.material_code ?? null,
                last.work_order_ref, last.material_code, last.uom, last.id]) : null,
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
