import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { readInboundEvaluation } from './inbound-evaluation.service.js';
import { INBOUND_ASSESSMENT_RULES } from '../inbound/inbound-assessment.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { BadRequestError } from '../../errors/app-error.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { uuid } from '../../shared/identifiers.js';
import { issueLinks, readInboundCaseLinks, selectInboundOrders } from '../inbound/inbound-order-read.js';
import {
  projectInboundException,
  summarizeInboundExceptions,
  summarizeOperationalFindings,
} from './inbound-exception.js';

export interface InboundExceptionRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const querySchema = z.object({
  warehouse_id: uuid,
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  as_of: z.string().refine(isBusinessDate).optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

const exceptionCursor = z.tuple([z.literal(1), uuid, z.literal('UJI'), z.string().refine(isBusinessDate), uuid]);

export function createInboundExceptionRouter(dependencies: InboundExceptionRouterDependencies) {
  const router = Router();

  router.get('/inbound/exceptions', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter exception inbound tidak valid.', 'INVALID_EXCEPTION_QUERY');
      const { warehouse_id: warehouseId, mode } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, 'UC-04'), warehouseId);
      if (mode !== 'UJI') throw new BadRequestError('Mode ACTUAL tidak diizinkan.', 'MODE_NOT_ENABLED');
      const asOf = parsed.data.as_of ?? jakartaBusinessDate(new Date());

      const cursor = parsed.data.cursor ? readCursor(exceptionCursor, parsed.data.cursor) : null;
      if (parsed.data.cursor && (!cursor || cursor[1] !== warehouseId || cursor[3] !== asOf)) {
        throw new BadRequestError('Cursor evaluasi tidak sesuai scope dan tanggal.', 'INVALID_CURSOR');
      }
      const { limit } = parsed.data;
      const { evaluations, inboundMeta, page, cases } = await withTransaction(dependencies.getPool(), 'REPEATABLE READ READ ONLY', async (client) => {
        const selected = await selectInboundOrders(client, warehouseId, asOf, {});
        const page = selected.evaluations.filter((item) => !cursor || item.inbound_id > cursor[4]).slice(0, limit + 1);
        const cases = await readInboundCaseLinks(client, warehouseId, page.slice(0, limit).map((item) => item.inbound_id));
        return { ...selected, page, cases };
      });
      const items = page.slice(0, limit).map((evaluation) => {
        const meta = inboundMeta.get(evaluation.inbound_id);
        return {
          ...projectInboundException(evaluation),
          source_ref: meta?.source_ref ?? null,
          supplier_code: meta?.supplier_code ?? null,
          supplier_name: meta?.supplier_name ?? null,
          requested_date: meta?.requested_date ?? null,
          promised_date: evaluation.diagnostics.promised_date,
          closing_date: evaluation.diagnostics.closing_date,
          expected_quantity: meta?.expected_quantity ?? null,
          total_received: evaluation.diagnostics.total_received,
          variance: meta ? evaluation.diagnostics.quantity_variance : null,
          uom: meta?.uom ?? null,
          assessment: evaluation.assessment,
          final_issues: issueLinks(evaluation, warehouseId, cases),
          eligibility: {
            time: !evaluation.is_final ? 'OPEN' : evaluation.assessment.time.status === 'UNKNOWN' ? 'MISSING_COMMITMENT' : 'CLOSING_PROXY',
            quantity: !evaluation.is_final ? 'OPEN' : evaluation.assessment.quantity.status === 'NOT_COMPARABLE' ? 'NOT_COMPARABLE'
              : evaluation.assessment.quantity.status === 'UNKNOWN' ? 'SOURCE_UNAVAILABLE' : 'ELIGIBLE',
            physical_delivery: 'SOURCE_UNAVAILABLE',
          },
        };
      });
      res.json({
        data: {
          items, mode, rules_version: INBOUND_ASSESSMENT_RULES,
          next_cursor: page.length > limit && items.length
            ? writeCursor([1, warehouseId, mode, asOf, items[items.length - 1].inbound_id]) : null,
          summary: { ...summarizeInboundExceptions(evaluations), ...summarizeOperationalFindings(evaluations) },
          as_of: asOf,
          warehouse_id: warehouseId,
          data_status: 'UJI',
          contract_status: 'PROPOSED',
          open_decisions: [
            'OD-06: basis tanggal delay, validitas penutup, dan koreksi receiving masih OPEN.',
          ],
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.get('/inbound/exceptions/summary', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.omit({ cursor: true, limit: true }).safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter ringkasan exception inbound tidak valid.', 'INVALID_EXCEPTION_QUERY');
      const { warehouse_id: warehouseId, mode } = parsed.data;
      requireWarehouseScope(requireUseCaseActor(req, req.authContext?.actor.role === 'MANAGEMENT' ? 'UC-08' : 'UC-04'), warehouseId);
      if (mode !== 'UJI') throw new BadRequestError('Mode ACTUAL tidak diizinkan.', 'MODE_NOT_ENABLED');
      const asOf = parsed.data.as_of ?? jakartaBusinessDate(new Date());
      const { evaluations } = await readInboundEvaluation(dependencies.getPool(), warehouseId, asOf);
      const { total, final, open, open_overdue } = summarizeInboundExceptions(evaluations);
      res.json({ data: { warehouse_id: warehouseId, mode, as_of: asOf, rules_version: INBOUND_ASSESSMENT_RULES,
        total, final, open, open_overdue_count: open_overdue.length, ...summarizeOperationalFindings(evaluations) },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}
