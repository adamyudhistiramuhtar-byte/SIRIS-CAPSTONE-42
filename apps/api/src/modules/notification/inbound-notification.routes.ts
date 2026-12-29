import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { createHash } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError } from '../../errors/app-error.js';
import { readCursor, writeCursor } from '../../shared/cursor.js';
import { uuid } from '../../shared/identifiers.js';
import { INBOUND_ASSESSMENT_RULES } from '../inbound/inbound-assessment.js';
import { readInboundEvaluation } from '../exception/inbound-evaluation.service.js';
import {
  evaluateInboundExceptions, type InboundExceptionEvaluation, type InboundExceptionInput,
} from '../exception/inbound-exception.js';

export interface InboundNotificationRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const category = z.enum(['delivery_delay', 'quantity_mismatch', 'open_overdue']);
const severity = z.enum(['FINAL','OPEN']);
const querySchema = z.object({
  warehouse_id: uuid,
  mode: z.enum(['UJI','ACTUAL']).default('UJI'),
  as_of: z.string().refine(isBusinessDate).optional(),
  category: category.optional(),
  severity: severity.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().min(1).max(512).optional(),
}).strict();
const noticeCursor = z.tuple([z.literal(1), uuid, z.literal('UJI'), z.string().refine(isBusinessDate),
  category.nullable(), severity.nullable(), severity, z.string().regex(/^NOTIF-[0-9a-f]{24}$/)]);

const descriptions = {
  delivery_delay: { severity: 'FINAL', message: 'Closing inbound melewati tanggal komitmen (proksi UJI).' },
  quantity_mismatch: { severity: 'FINAL', message: 'Selisih jumlah penerimaan final pada referensi inbound.' },
  open_overdue: { severity: 'OPEN', message: 'Tanggal kebutuhan inbound terlewati dan inbound masih terbuka.' },
} as const;

function projectNotifications(evaluations: readonly InboundExceptionEvaluation[], warehouseId: string) {
  return evaluations.flatMap((evaluation) => {
    const facts = evaluation.assessment;
    const categories: Array<keyof typeof descriptions> = evaluation.final_exceptions
      .map((exception) => exception === 'delivery delay' ? 'delivery_delay' : 'quantity_mismatch');
    if (evaluation.open_overdue) categories.push('open_overdue');
    return categories.map((category) => {
      const id = createHash('sha256').update(JSON.stringify(['UJI', warehouseId, facts.inbound_id, category]))
        .digest('hex').slice(0, 24);
      return {
        notification_id: `NOTIF-${id}`, category, inbound_id: facts.inbound_id, warehouse_id: warehouseId,
        ...descriptions[category], as_of: facts.as_of, rules_version: facts.rules_version,
        source: 'inbound.exception.evaluation' as const, data_status: 'CANDIDATE' as const, mode: 'UJI' as const,
        lifecycle: facts.lifecycle, time: facts.time, quantity: facts.quantity, data_quality: facts.data_quality,
        promised_date: evaluation.diagnostics.promised_date,
      };
    });
  }).sort((a, b) => a.severity.localeCompare(b.severity) || a.notification_id.localeCompare(b.notification_id));
}

export function deriveInboundNotifications(inputs: readonly InboundExceptionInput[], warehouseId: string, asOf: string) {
  return projectNotifications(evaluateInboundExceptions(inputs.map((input) => ({ ...input, as_of: asOf }))), warehouseId);
}

export function createInboundNotificationRouter(dependencies: InboundNotificationRouterDependencies) {
  const router = Router();
  router.get('/inbound/notifications', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter notifikasi tidak valid.', 'INVALID_NOTIFICATION_QUERY');
      const query = parsed.data;
      const actor = requireUseCaseActor(req, 'UC-05');
      requireWarehouseScope(actor, query.warehouse_id);
      if (query.mode !== 'UJI') throw new AppError(422, 'SOURCE_NOT_AVAILABLE', 'Sumber notifikasi ACTUAL belum tersedia.');
      const asOf = query.as_of ?? jakartaBusinessDate(new Date());
      const cursor = query.cursor ? readCursor(noticeCursor, query.cursor) : null;
      if (query.cursor && (!cursor || cursor[1] !== query.warehouse_id || cursor[3] !== asOf ||
          cursor[4] !== (query.category ?? null) || cursor[5] !== (query.severity ?? null))) {
        throw new BadRequestError('Cursor notifikasi tidak sesuai scope dan filter.', 'INVALID_CURSOR');
      }
      const pool = dependencies.getPool();
      const { evaluations, inboundMeta } = await readInboundEvaluation(pool, query.warehouse_id, asOf);
      const notices = projectNotifications(evaluations, query.warehouse_id);
      const matching = notices.filter((item) => (!query.category || item.category === query.category) &&
        (!query.severity || item.severity === query.severity));
      const page = matching.filter((item) => !cursor || item.severity > cursor[6] ||
        (item.severity === cursor[6] && item.notification_id > cursor[7])).slice(0, query.limit + 1);
      const items = page.slice(0, query.limit).map((item) => {
        const meta = inboundMeta.get(item.inbound_id);
        return {
          ...item, source_ref: meta?.source_ref ?? null, supplier_code: meta?.supplier_code ?? null,
          supplier_name: meta?.supplier_name ?? null, requested_date: meta?.requested_date ?? null,
        };
      });
      const last = items.at(-1);
      await recordAuditEvent(pool, {
        actorId: actor.accountId, warehouseId: query.warehouse_id, mode: 'UJI', batchId: null,
        action: 'notification.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { warehouse_id: query.warehouse_id, notification_count: items.length },
      });
      res.json({ data: {
        items, total: matching.length, warehouse_id: query.warehouse_id, as_of: asOf, mode: 'UJI',
        rules_version: INBOUND_ASSESSMENT_RULES,
        data_status: 'CANDIDATE', contract_status: 'CANDIDATE', source_status: 'DB_DOMAIN', source: 'inbound.exception.evaluation',
        next_cursor: page.length > query.limit && last ? writeCursor([1, query.warehouse_id, 'UJI', asOf,
          query.category ?? null, query.severity ?? null, last.severity, last.notification_id]) : null,
      }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}
