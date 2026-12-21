import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { readInboundEvaluation } from './inbound-evaluation.service.js';
import { INBOUND_ASSESSMENT_RULES } from '../inbound/inbound-assessment.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { BadRequestError } from '../../errors/app-error.js';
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
  warehouse_id: z.string().uuid(),
  mode: z.enum(['ACTUAL', 'UJI']).default('UJI'),
  as_of: z.string().refine(isBusinessDate).optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

const exceptionCursor = z.tuple([z.literal(1), z.string().uuid(), z.literal('UJI'),
  z.string().refine(isBusinessDate), z.string().uuid()]);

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
      const { evaluations, inboundMeta } = await readInboundEvaluation(dependencies.getPool(), warehouseId, asOf);
      const { limit } = parsed.data;
      const page = evaluations.filter((item) => !cursor || item.inbound_id > cursor[4])
        .sort((a, b) => a.inbound_id.localeCompare(b.inbound_id)).slice(0, limit + 1);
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

  return router;
}
