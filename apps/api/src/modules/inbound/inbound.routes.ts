import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { BadRequestError } from '../../errors/app-error.js';
import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { cursorDate, exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { readInboundHistory, type HistoryBoundary } from './inbound-history.repository.js';

export interface InboundRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const historyQuery = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  from: z.string().refine(isBusinessDate).optional(),
  to: z.string().refine(isBusinessDate).optional(),
  as_of: z.string().refine(isBusinessDate).optional(),
  cursor: z.string().min(1).max(320).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const cursorSchema = z.tuple([
  z.literal(2), z.string().uuid(), z.literal(0),
  cursorDate, cursorDate, exactCursorTime, z.string().uuid(),
  z.enum(['EXPECTED', 'INITIAL', 'CHANGE', 'RECEIVING']), z.string().uuid(),
  cursorDate, z.string().refine(isBusinessDate),
]);

export function createInboundRouter(dependencies: InboundRouterDependencies) {
  const router = Router();

  router.get('/inbound/history', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = historyQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter riwayat inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      const { warehouse_id: warehouseId, mode, from, to, limit } = parsed.data;
      if (from && to && from > to) {
        throw new BadRequestError('Filter riwayat inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      }
      const actor = requireUseCaseActor(req, 'UC-07');
      requireWarehouseScope(actor, warehouseId);
      requireUjiMode(mode);

      let boundary: HistoryBoundary | undefined;
      let asOf = parsed.data.as_of ?? to ?? jakartaBusinessDate(new Date());
      if (parsed.data.cursor) {
        const cursor = readCursor(cursorSchema, parsed.data.cursor);
        if (!cursor || cursor[1] !== warehouseId ||
            cursor[3] !== (from ?? null) || cursor[4] !== (to ?? null) ||
            cursor[9] !== (parsed.data.as_of ?? null)) {
          throw new BadRequestError('Cursor riwayat inbound tidak valid.', 'INVALID_CURSOR');
        }
        boundary = [cursor[5], cursor[6], cursor[7], cursor[8]];
        asOf = cursor[10];
      }
      const rows = await readInboundHistory(dependencies.getPool(), { warehouseId, mode, from, to, asOf }, limit + 1, boundary);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const nextCursor = rows.length > limit && last
        ? writeCursor([
          2, warehouseId, 0, from ?? null, to ?? null,
          last.occurred_at_exact, last.sort_source_row_id, last.event_type, last.event_id,
          parsed.data.as_of ?? null, asOf,
        ])
        : null;
      res.json({
        data: {
          items: page.map(({ sort_source_row_id: _sortSource, ...item }) => ({
            ...item,
            occurred_at: new Date(item.occurred_at).toISOString(),
            event_time_basis: item.event_type === 'EXPECTED' ? 'REQUESTED_DATE' : 'EVENT_TIME',
            receipt_event_kind: item.event_type === 'RECEIVING'
              ? (item.correction_event_at ? 'CORRECTION' : 'RECEIPT') : null,
            mode,
          })),
          next_cursor: nextCursor,
          as_of: asOf,
          evaluation_basis: 'LIVE_EVENT_TIME',
          data_status: 'UJI',
          contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
