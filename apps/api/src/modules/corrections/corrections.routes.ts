import { IMPORT_KINDS } from '@siris/contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { authCsrfMiddleware, authMiddleware } from '../../auth/auth.routes.js';
import { env } from '../../config/env.js';
import { AppError, BadRequestError } from '../../errors/app-error.js';
import { isBusinessDate } from '../../shared/business-time.js';
import { getDbPool } from '../../shared/db/pool.js';
import { sha256 as fingerprint, sourceReference, uuid, warningId } from '../../shared/identifiers.js';
import { inboundInstantMicros } from '../inbound/inbound-time.js';
import { PostgresImportPreviewService } from '../imports/import-preview.service.js';
import { CorrectionsService } from './corrections.service.js';

const version = z.number().int().min(1).max(2147483647);
const reason = z.string().trim().min(1).max(500).refine((value) => !value.includes('\0'));
const scopedQuery = z.object({ warehouse_id: uuid, mode: z.literal('UJI') });
const view = z.enum(['owner', 'review']).default('owner');
const date = z.string().length(10).refine(isBusinessDate);
const listQuery = scopedQuery.extend({
  view, limit: z.coerce.number().int().min(1).max(50).default(20), kind: z.enum(IMPORT_KINDS).optional(),
  state: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'APPLIED', 'CANCELLED']).optional(),
  source_reference: sourceReference.optional(), requested_by: uuid.optional(), from: date.optional(), to: date.optional(),
  before_at: z.string().length(27).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/)
    .refine((value) => inboundInstantMicros(value) !== null).optional(),
  before_id: uuid.optional(),
}).strict().refine((input) => Boolean(input.before_at) === Boolean(input.before_id) &&
  (!input.from || !input.to || input.from <= input.to));
const createBody = z.object({
  workflow_kind: z.enum(['DRAFT', 'COMMITTED']), source_batch_id: uuid, replacement_batch_id: uuid,
  expected_source_preview_fingerprint: fingerprint.nullable(), replacement_preview_fingerprint: fingerprint.optional(),
  source_row_id: uuid.optional(), evidence_reference: sourceReference.optional(), reason,
}).strict().refine((body) => body.workflow_kind === 'DRAFT'
  ? !body.source_row_id && !body.replacement_preview_fingerprint && !body.evidence_reference
  : !!body.evidence_reference);
const decisionBody = z.object({ expected_version: version, reason });
const reviewBody = z.discriminatedUnion('decision', [
  decisionBody.extend({ decision: z.literal('APPROVED'), preview_fingerprint: fingerprint, warning_set_hash: fingerprint }).strict(),
  decisionBody.extend({ decision: z.literal('REJECTED') }).strict(),
]);
const applyBody = z.object({
  expected_version: version, preview_fingerprint: fingerprint,
  acknowledged_warnings: z.array(warningId).max(50_000).optional(),
  warning_set_hash: fingerprint.optional(),
}).strict();

function parse<Schema extends z.ZodTypeAny>(schema: Schema, input: unknown): z.output<Schema> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestError('Permintaan koreksi UJI tidak valid.', 'INVALID_CORRECTION_REQUEST');
  return parsed.data;
}

function context(req: Request, warehouseId: string) {
  const session = req.authContext;
  if (!session) throw new AppError(401, 'UNAUTHORIZED', 'Sesi tidak sah atau tidak ditemukan.');
  return {
    warehouseId, correlationId: req.correlationId,
    actor: {
      actor_id: session.actor.accountId, role: session.actor.role,
      warehouse_ids: session.actor.warehouses.map(({ id }) => id), session_id: session.sessionId,
    },
  };
}

function mutationContext(req: Request) {
  const scope = parse(scopedQuery.strict(), req.query);
  const key = uuid.safeParse(req.get('idempotency-key'));
  if (!key.success) throw new BadRequestError('Idempotency-Key wajib berupa UUID.', 'INVALID_IDEMPOTENCY_KEY');
  return { ...context(req, scope.warehouse_id), key: key.data };
}

export function createCorrectionsRouter() {
  const router = Router();
  const authenticate = authMiddleware();
  const csrf = authCsrfMiddleware();
  const service = () => new CorrectionsService(getDbPool(), new PostgresImportPreviewService(env.SIRIS_UJI_PREVIEW_TTL_SECONDS));

  router.get('/corrections', authenticate, async (req, res, next) => {
    try {
      const query = parse(listQuery, req.query);
      const result = await service().list(context(req, query.warehouse_id), query);
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/corrections/:id', authenticate, async (req, res, next) => {
    try {
      const scope = parse(scopedQuery.extend({ view }).strict(), req.query);
      const result = await service().detail(context(req, scope.warehouse_id), parse(uuid, req.params.id), scope.view);
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/corrections/sources/:batchId/rows/:rowId', authenticate, async (req, res, next) => {
    try {
      const scope = parse(scopedQuery.strict(), req.query);
      const { batchId, rowId } = parse(z.object({ batchId: uuid, rowId: uuid }).strict(), req.params);
      const result = await service().committedSource(context(req, scope.warehouse_id), batchId, rowId);
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/corrections', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await service().create(mutationContext(req), parse(createBody, req.body));
      res.status(replayed ? 200 : 201).json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/corrections/:id/cancellation', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await service().cancel(mutationContext(req), parse(uuid, req.params.id), parse(decisionBody.strict(), req.body));
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/corrections/:id/review', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await service().review(mutationContext(req), parse(uuid, req.params.id), parse(reviewBody, req.body));
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/corrections/:id/apply', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await service().apply(mutationContext(req), parse(uuid, req.params.id), parse(applyBody, req.body));
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}
