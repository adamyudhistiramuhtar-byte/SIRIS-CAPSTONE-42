import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { cursorDate, exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { sha256, uuid } from '../../shared/identifiers.js';
import { hashImportValue } from '../imports/import-validation-context.js';
import { readInboundHistory, type HistoryBoundary } from './inbound-history.repository.js';
import { businessDate, inboundSearch, projectInboundOrder, readInboundAssessmentRevision, readInboundCaseLinks, readInboundDetails,
  selectInboundOrders, validInboundRanges } from './inbound-order-read.js';

export interface InboundRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const scopeQuery = z.object({
  warehouse_id: uuid,
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  as_of: businessDate.optional(),
});
const pagination = {
  cursor: z.string().min(1).max(320).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
const historyQuery = scopeQuery.merge(inboundSearch).extend({
  ...pagination, from: businessDate.optional(), to: businessDate.optional(),
  source_batch_id: uuid.optional(), source_actor_id: uuid.optional(),
}).strict().refine(validInboundRanges);
const ordersQuery = scopeQuery.merge(inboundSearch).extend(pagination).strict().refine(validInboundRanges);

const cursorSchema = z.tuple([
  z.literal(2), uuid, z.literal(0),
  cursorDate, cursorDate, exactCursorTime, uuid,
  z.enum(['EXPECTED', 'INITIAL', 'CHANGE', 'RECEIVING']), uuid,
  cursorDate, z.string().refine(isBusinessDate),
]);
const filteredHistoryCursor = z.tuple([z.literal(3), sha256, businessDate, exactCursorTime, uuid,
  z.enum(['EXPECTED', 'INITIAL', 'CHANGE', 'RECEIVING']), uuid]);
const ordersCursor = z.tuple([z.literal(1), sha256, businessDate, uuid]);

export function createInboundRouter(dependencies: InboundRouterDependencies) {
  const router = Router();

  router.get('/inbound/history', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = historyQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter riwayat inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      const { warehouse_id: warehouseId, mode, from, to, limit, source_batch_id: sourceBatchId,
        source_actor_id: sourceActorId } = parsed.data;
      if (from && to && from > to) {
        throw new BadRequestError('Filter riwayat inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      }
      const actor = requireUseCaseActor(req, 'UC-07');
      requireWarehouseScope(actor, warehouseId);
      requireUjiMode(mode);

      let boundary: HistoryBoundary | undefined;
      let asOf = parsed.data.as_of ?? to ?? jakartaBusinessDate(new Date());
      const filters = inboundSearch.parse(parsed.data);
      const hasOrderFilters = Object.values(filters).some((value) => value !== undefined);
      const hasSourceFilters = sourceBatchId !== undefined || sourceActorId !== undefined;
      const filtered = hasOrderFilters || hasSourceFilters;
      const fingerprint = hashImportValue([warehouseId, mode, from, to, parsed.data.as_of, filters,
        ...(hasSourceFilters ? [sourceBatchId, sourceActorId] : [])]);
      if (parsed.data.cursor) {
        if (filtered) {
          const cursor = readCursor(filteredHistoryCursor, parsed.data.cursor);
          if (!cursor || cursor[1] !== fingerprint) throw new BadRequestError('Cursor riwayat inbound tidak valid.', 'INVALID_CURSOR');
          asOf = cursor[2];
          boundary = [cursor[3], cursor[4], cursor[5], cursor[6]];
        } else {
          const cursor = readCursor(cursorSchema, parsed.data.cursor);
          if (!cursor || cursor[1] !== warehouseId || cursor[3] !== (from ?? null) || cursor[4] !== (to ?? null) ||
              cursor[9] !== (parsed.data.as_of ?? null)) throw new BadRequestError('Cursor riwayat inbound tidak valid.', 'INVALID_CURSOR');
          boundary = [cursor[5], cursor[6], cursor[7], cursor[8]];
          asOf = cursor[10];
        }
      }
      const historyScope = { warehouseId, mode, from, to, asOf, sourceBatchId, sourceActorId };
      const rows = hasOrderFilters
        ? await withTransaction(dependencies.getPool(), 'REPEATABLE READ READ ONLY', async (client) => {
          const selected = await selectInboundOrders(client, warehouseId, asOf, filters);
          const inboundIds = selected.evaluations.map((item) => item.inbound_id);
          return readInboundHistory(client, { ...historyScope, inboundIds }, limit + 1, boundary);
        })
        : await readInboundHistory(dependencies.getPool(), historyScope, limit + 1, boundary);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const nextCursor = rows.length > limit && last
        ? writeCursor(filtered ? [3, fingerprint, asOf, last.occurred_at_exact, last.sort_source_row_id, last.event_type, last.event_id] : [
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
            material_name_basis: item.material_name == null ? null : 'CURRENT_MASTER',
            order_date_reason: item.order_date == null ? 'SOURCE_FIELD_UNAVAILABLE' : null,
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

  router.get('/inbound/orders', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = ordersQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter daftar inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      const { warehouse_id: warehouseId, mode, limit, cursor } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-07'), warehouseId);
      requireUjiMode(mode);
      const filters = inboundSearch.parse(parsed.data);
      const fingerprint = hashImportValue([warehouseId, mode, parsed.data.as_of, filters]);
      const position = cursor ? readCursor(ordersCursor, cursor) : null;
      if (cursor && (!position || position[1] !== fingerprint)) throw new BadRequestError('Cursor inbound tidak valid.', 'INVALID_CURSOR');
      const asOf = position?.[2] ?? parsed.data.as_of ?? jakartaBusinessDate(new Date());
      const result = await withTransaction(dependencies.getPool(), 'REPEATABLE READ READ ONLY', async (client) => {
        const { evaluations, inboundMeta } = await selectInboundOrders(client, warehouseId, asOf, filters);
        const rows = evaluations.filter((item) => !position || item.inbound_id > position[3]).slice(0, limit + 1);
        const page = rows.slice(0, limit);
        const cases = await readInboundCaseLinks(client, warehouseId, page.map((item) => item.inbound_id));
        const last = page.at(-1);
        return { items: page.map((item) => projectInboundOrder(item, inboundMeta.get(item.inbound_id)!, warehouseId, cases)),
          next_cursor: rows.length > limit && last ? writeCursor([1, fingerprint, asOf, last.inbound_id]) : null };
      });
      res.json({ data: { ...result, warehouse_id: warehouseId, mode, as_of: asOf }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/inbound/orders/:id', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = scopeQuery.strict().safeParse(req.query);
      const parsedId = uuid.safeParse(req.params.id);
      if (!parsed.success || !parsedId.success) throw new BadRequestError('Scope atau ID inbound tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      const { warehouse_id: warehouseId, mode } = parsed.data;
      const id = parsedId.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-07'), warehouseId);
      requireUjiMode(mode);
      const asOf = parsed.data.as_of ?? jakartaBusinessDate(new Date());
      const data = await withTransaction(dependencies.getPool(), 'REPEATABLE READ READ ONLY', async (client) => {
        const { evaluations: [item], inboundMeta } = await selectInboundOrders(client, warehouseId, asOf, { inbound_id: id });
        if (!item) throw new NotFoundError('Inbound UJI tidak ditemukan pada gudang ini.');
        const cases = await readInboundCaseLinks(client, warehouseId, [id]);
        const detail = await readInboundDetails(client, warehouseId, item);
        return { ...projectInboundOrder(item, inboundMeta.get(id)!, warehouseId, cases), ...detail, assessment: item.assessment };
      });
      res.json({ data: { ...data, warehouse_id: warehouseId, mode, as_of: asOf }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/inbound/orders/:id/revisions/:correctionId', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = scopeQuery.strict().safeParse(req.query);
      const ids = z.object({ id: uuid, correctionId: uuid }).strict().safeParse(req.params);
      if (!parsed.success || !ids.success) throw new BadRequestError('Scope atau ID revisi tidak valid.', 'INVALID_INBOUND_HISTORY_QUERY');
      const { warehouse_id: warehouseId, mode } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-07'), warehouseId);
      requireUjiMode(mode);
      const asOf = parsed.data.as_of ?? jakartaBusinessDate(new Date());
      const result = await withTransaction(dependencies.getPool(), 'REPEATABLE READ READ ONLY', (client) =>
        readInboundAssessmentRevision(client, warehouseId, ids.data.id, ids.data.correctionId, asOf),
      );
      if (!result) throw new NotFoundError('Revisi penilaian inbound UJI belum tersedia pada scope ini.');
      res.json({ data: { ...result, warehouse_id: warehouseId, mode }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}
