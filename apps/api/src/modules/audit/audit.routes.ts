import { createHash } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { BadRequestError, NotFoundError } from '../../errors/app-error.js';
import { requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { authMiddleware } from '../../auth/auth.routes.js';
import { requirePermission } from '../../auth/permissions.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { ForbiddenError } from '../../errors/app-error.js';
import { uuid, sha256 as cursorHash } from '../../shared/identifiers.js';
import { getDbPool } from '../../shared/db/pool.js';
import { isBusinessDate } from '../../shared/business-time.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { AUDIT_ACTIONS, AUDIT_OUTCOMES, AUDIT_REASON_CODES, recordAuditEvent } from '../../audit/audit.repository.js';
import { auditEventDto, readAuditEvents } from './audit-events.repository.js';
import { readLineage } from './audit-lineage.repository.js';

const scope = { warehouse_id: uuid, mode: z.enum(['UJI','ACTUAL']).default('UJI') };
const eventFilters = {
  from: z.string().refine(isBusinessDate).optional(), to: z.string().refine(isBusinessDate).optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
};
const cursorField = z.string().min(1).max(300).optional();
const limitField = z.coerce.number().int().min(1).max(100).default(50);
const eventsCursor = z.tuple([z.literal(1), cursorHash, exactCursorTime, uuid]);
const lineageCursor = z.tuple([z.literal(1), cursorHash, uuid]);
const querySchema = z.object({
  ...scope, ...eventFilters, batch_id: uuid.optional(), action: z.enum(AUDIT_ACTIONS).optional(),
  actor_id: uuid.optional(), reason_code: z.enum(AUDIT_REASON_CODES).optional(), correlation_id: uuid.optional(),
  module: z.enum(['import','case','correction','recommendation','notification','reconciliation','evidence','work_order','audit','kpi','report']).optional(),
  entity_type: z.enum(['RUN','EVIDENCE','CASE','CORRECTION','RECOMMENDATION']).optional(), entity_id: uuid.optional(),
  limit: limitField, offset: z.coerce.number().int().min(0).max(10000).default(0), cursor: cursorField,
}).strict().refine((data) => Boolean(data.entity_type) === Boolean(data.entity_id) && !(data.offset && data.cursor));

const lineageQuery = z.object({
  ...scope, ...eventFilters, batch_id: uuid.optional(), run_id: uuid.optional(), evidence_id: uuid.optional(),
  limit: limitField, cursor: cursorField,
}).strict().refine((query) => [query.batch_id,query.run_id,query.evidence_id].filter(Boolean).length === 1);

function authorize(req: Request, context: { warehouse_id: string; mode: 'UJI' | 'ACTUAL'; from?: string; to?: string }) {
  const actor = requireUseCaseActor(req, 'UC-15');
  requireWarehouseScope(actor, context.warehouse_id);
  requireUjiMode(context.mode);
  if (context.from && context.to && context.from > context.to) throw new BadRequestError('Periode audit tidak valid.', 'INVALID_AUDIT_QUERY');
  return actor;
}

function filterHash(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function safeEvent(req: Request,event: Awaited<ReturnType<typeof readAuditEvents>>[number]) {
  const dto=auditEventDto(event);
  const actor=req.authContext?.actor;
  if (actor?.role!=='PRODUCTION' || actor.accountId===event.actor_id) return dto;
  return { id:dto.id,event_id:dto.event_id,warehouse_id:dto.warehouse_id,mode:dto.mode,action:dto.action,
    created_at:dto.created_at,outcome:dto.outcome,association_status:dto.association_status };
}

async function authorizedEvents<T>(pool: Pool, req: Request, scope: { warehouse_id:string;mode:'UJI'|'ACTUAL';from?:string;to?:string },
  read: (client: Parameters<typeof lockCurrentSessionScope>[0], viewer: {id:string;role:string}) => Promise<T>) {
  const auth=req.authContext;
  if (!auth) throw new ForbiddenError();
  requirePermission(auth.actor.role,'audit.operational.read');
  requireWarehouseScope(auth.actor,scope.warehouse_id);
  requireUjiMode(scope.mode);
  if (scope.from && scope.to && scope.from>scope.to) throw new BadRequestError('Periode audit tidak valid.','INVALID_AUDIT_QUERY');
  return withTransaction(pool,'READ COMMITTED',async (client)=>{
    await lockCurrentSessionScope(client,{sessionId:auth.sessionId,accountId:auth.actor.accountId,role:auth.actor.role},
      {warehouse_id:scope.warehouse_id,mode:'UJI'});
    return read(client,{id:auth.actor.accountId,role:auth.actor.role});
  });
}

export function createAuditRouter(authenticate: RequestHandler = authMiddleware(), pool: () => Pool = getDbPool) {
  const router = Router();
  router.get('/audit/events', authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter audit UJI tidak valid.', 'INVALID_AUDIT_QUERY');
      const { limit, offset, cursor: token, ...scopeFilters } = parsed.data;
      const fingerprint = filterHash([req.authContext?.actor.accountId,scopeFilters]);
      const cursor = token ? readCursor(eventsCursor, token) : null;
      if (token && (!cursor || cursor[1] !== fingerprint)) throw new BadRequestError('Cursor audit tidak sesuai scope dan filter.', 'INVALID_CURSOR');
      const rows = await authorizedEvents(pool(),req,scopeFilters,(client,viewer)=>readAuditEvents(client,{...scopeFilters,viewer,limit,offset,
        after: cursor ? {time:cursor[2],id:cursor[3]} : undefined}));
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const hasMore = rows.length > limit;
      res.json({ data: { events: page.map((event)=>safeEvent(req,event)), has_more: hasMore,
        next_offset: hasMore && !token ? offset + limit : null,
        next_cursor: hasMore && last ? writeCursor([1, fingerprint, last.time_exact, last.id]) : null,
      }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/audit/events/:eventId', authenticate, async (req, res, next) => {
    try {
      const query = z.object(scope).strict().safeParse(req.query);
      const id = uuid.safeParse(req.params.eventId);
      if (!query.success || !id.success) throw new BadRequestError('ID atau scope audit tidak valid.', 'INVALID_AUDIT_QUERY');
      const [row] = await authorizedEvents(pool(),req,query.data,(client,viewer)=>readAuditEvents(client,
        {warehouse_id:query.data.warehouse_id,eventId:id.data,viewer,limit:1,offset:0}));
      if (!row) throw new NotFoundError('Event audit tidak ditemukan pada scope ini.');
      res.json({ data: safeEvent(req,row), meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/audit/lineage', authenticate, async (req, res, next) => {
    try {
      const parsed = lineageQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter lineage audit tidak valid.', 'INVALID_AUDIT_LINEAGE_QUERY');
      const actor = authorize(req, parsed.data);
      const { warehouse_id, batch_id, run_id, evidence_id, limit, cursor: token, ...filters } = parsed.data;
      const fingerprint = filterHash([warehouse_id,batch_id,run_id,evidence_id,filters]);
      const cursor = token ? readCursor(lineageCursor, token) : null;
      if (token && (!cursor || cursor[1] !== fingerprint)) throw new BadRequestError('Cursor lineage tidak sesuai scope.', 'INVALID_CURSOR');
      const { lineage, events } = await withTransaction(pool(), 'REPEATABLE READ READ ONLY', async (client) => {
        const lineage = await readLineage(client, { warehouseId: warehouse_id, batchId: batch_id,
          runId: run_id, evidenceId: evidence_id, limit, afterRow: cursor?.[2] });
        const events = await readAuditEvents(client, { warehouse_id, batch_id, from: filters.from, to: filters.to,
          outcome: filters.outcome, entity_type: run_id ? 'RUN' : evidence_id ? 'EVIDENCE' : undefined,
          entity_id: run_id ?? evidence_id, limit, offset: 0 });
        return { lineage, events };
      });
      const rows = lineage.rows.slice(0, limit);
      const last = rows.at(-1);
      await recordAuditEvent(pool(), {
        actorId: actor.accountId, warehouseId: warehouse_id, mode: 'UJI', batchId: batch_id ?? null,
        runId: run_id, evidenceId: evidence_id, action: 'audit.lineage.read', outcome: 'SUCCESS',
        correlationId: req.correlationId, contextSafe: { event_count: Math.min(events.length, limit) },
      });
      res.json({
        data: { ...lineage, rows, events: events.slice(0, limit).map(auditEventDto), events_has_more: events.length > limit,
          next_cursor: lineage.rows.length > limit && last ? writeCursor([1, fingerprint, last.row_id]) : null,
          data_status: 'UJI', source_status: 'DB_DOMAIN', inbound_assessment_semantics: 'LIVE_AS_OF',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}

export const auditRouter = createAuditRouter();
