import { Router, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { BadRequestError, ForbiddenError } from '../../errors/app-error.js';

export interface WorkOrderRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const querySchema = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.literal('UJI').default('UJI'),
  work_order_ref: z.string().min(1).max(128).optional(),
}).strict();

function authorize(req: Request, warehouseId: string): void {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed('UC-06', session.actor.role)) throw new ForbiddenError();
  if (!session.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
}

export function createWorkOrderRouter(dependencies: WorkOrderRouterDependencies) {
  const router = Router();

  router.get('/materials/work-orders', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter referensi material work order tidak valid.', 'INVALID_WORK_ORDER_QUERY');
      authorize(req, parsed.data.warehouse_id);
      const pool = dependencies.getPool();
      const result = await pool.query<{
        work_order_ref: string; material_code: string; material_name: string;
        required_quantity: string; uom: string; data_status: string;
      }>(
        `SELECT w.work_order_ref, m.code AS material_code, m.name AS material_name,
                w.required_quantity::text AS required_quantity, w.uom, w.data_status
         FROM work_order_materials w JOIN materials m ON m.id = w.material_id
         WHERE w.warehouse_id=$1 AND w.data_status='UJI'
           AND ($2::text IS NULL OR w.work_order_ref=$2)
         ORDER BY w.work_order_ref, m.code`,
        [parsed.data.warehouse_id, parsed.data.work_order_ref ?? null],
      );
      await appendAuditEvent(pool as never, {
        actorId: req.authContext?.actor.accountId ?? 'unknown',
        warehouseId: parsed.data.warehouse_id, mode: 'UJI', batchId: null,
        action: 'work_order.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { warehouse_id: parsed.data.warehouse_id, row_count: result.rows.length },
      });
      res.json({
        data: {
          items: result.rows.map((row) => ({ ...row, data_status: 'CANDIDATE' })),
          warehouse_id: parsed.data.warehouse_id, data_status: 'CANDIDATE',
          contract_status: 'CANDIDATE', source_status: 'DB_DOMAIN',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
