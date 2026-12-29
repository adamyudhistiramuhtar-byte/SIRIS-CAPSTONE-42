import { createHash } from 'node:crypto';
import type { WorkflowEvidencePageDto, WorkflowEvidenceScope } from '@siris/contracts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import formidable, { type Fields, type Files } from 'formidable';
import type { Pool } from 'pg';
import { z } from 'zod';
import { assertTransactionalWarehouseAccess, requireUjiMode, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { appendAuditEvent, recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { sha256, uuid } from '../../shared/identifiers.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { cleanupEvidence } from './evidence-cleanup.js';
import { logEvidenceIntegrity, submitEvidence } from './evidence-jobs.js';
import { MAX_EVIDENCE_BYTES, safeEvidenceFilename, type EvidenceMime } from './evidence-policy.js';
import { evidenceDto, evidenceScopeJoins, evidenceWarehouseIds, readEvidence, type EvidenceRecord } from './evidence.repository.js';
import { validateEvidenceStructure } from './evidence-structure.js';
import type { PrivateEvidenceStorage } from './private-evidence-storage.js';
import { lockPurchasingEvidenceTarget, lockWorkflowEvidenceRead, readWorkflowEvidence, readWorkflowEvidenceItem,
  workflowEvidenceDto } from './workflow-evidence.js';

export interface EvidenceRouterDependencies {
  getPool: () => Pool;
  storage: PrivateEvidenceStorage | null;
  authenticate: RequestHandler;
  csrf: RequestHandler;
}

const allowedMedia = z.enum(['application/pdf', 'image/jpeg', 'image/png']);
const listQuery = z.object({
  warehouse_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
  target_type: z.enum(['STOCK','COUNT','RECEIPT']).optional(),
  mode: z.enum(['UJI','ACTUAL']).default('UJI'), cursor: z.string().min(1).max(300).optional(),
}).strict();
const listCursor = z.tuple([z.literal(1), sha256, exactCursorTime, uuid]);
const workflowScopeQuery = z.object({ warehouse_id: uuid, mode: z.enum(['UJI','ACTUAL']), case_id: uuid.optional(), recommendation_id: uuid.optional() });
const workflowListQuery = workflowScopeQuery.extend({ limit: listQuery.shape.limit, cursor: listQuery.shape.cursor }).strict();

async function parseForm(req: Request, uploadDir: string, workflow = false) {
  const options = {
    uploadDir, maxFiles: 1, maxFileSize: MAX_EVIDENCE_BYTES, maxTotalFileSize: MAX_EVIDENCE_BYTES,
    maxFields: workflow ? 0 : 1, maxFieldsSize: 1024, allowEmptyFiles: false, keepExtensions: false,
  };
  const form = formidable(options);
  try {
    const [fields, files] = await new Promise<[Fields, Files]>((resolve, reject) => {
      form.parse(req, (error, fields, files) => {
        if (error) reject(error);
        else resolve([fields, files]);
      });
    });
    const uploaded = files.file;
    const file = Array.isArray(uploaded) ? uploaded[0] : uploaded;
    if (Object.keys(files).length !== 1 || (Array.isArray(uploaded) && uploaded.length !== 1) || !file) {
      throw new BadRequestError('Kirim tepat satu berkas evidence.', 'INVALID_EVIDENCE_REQUEST');
    }
    const mime = allowedMedia.safeParse(file.mimetype);
    if (!mime.success) throw new AppError(422, 'INVALID_FILE', 'Tipe file evidence tidak diizinkan.');
    const parsedFile = { path: file.filepath, fileName: safeEvidenceFilename(file.originalFilename, mime.data), mime: mime.data };
    if (workflow) {
      if (Object.keys(fields).length) throw new BadRequestError('Target workflow berasal dari parameter URL.', 'INVALID_EVIDENCE_REQUEST');
      return parsedFile;
    }
    const field = Object.keys(fields)[0];
    const values = fields[field];
    if (Object.keys(fields).length !== 1 || !['stock_line_id','count_line_id','receipt_id'].includes(field) || values?.length !== 1) {
      throw new BadRequestError('Kirim tepat satu ID target evidence.', 'INVALID_EVIDENCE_REQUEST');
    }
    const target = uuid.safeParse(values[0]);
    if (!target.success) throw new BadRequestError('ID target evidence tidak valid.', 'INVALID_EVIDENCE_TARGET');
    const ref = field === 'stock_line_id' ? { stockLineId: target.data } : field === 'count_line_id' ? { countLineId: target.data } : { receiptId: target.data };
    return { ...parsedFile, ...ref };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { httpCode?: number }).httpCode === 413) {
      throw new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran unggahan evidence melampaui batas.');
    }
    throw new BadRequestError('Format multipart evidence tidak valid.', 'INVALID_EVIDENCE_REQUEST');
  }
}

function workflowContext(req: Request, data: z.infer<typeof workflowScopeQuery>) {
  if (!req.authContext) throw new ForbiddenError();
  const { actor, sessionId } = req.authContext;
  const { warehouse_id, mode, case_id, recommendation_id } = data;
  requireUjiMode(mode);
  requireWarehouseScope(actor, warehouse_id);
  if (Boolean(case_id) === Boolean(recommendation_id)) {
    throw new BadRequestError('Pilih satu kasus atau penugasan untuk evidence.', 'INVALID_EVIDENCE_TARGET');
  }
  const scope: WorkflowEvidenceScope = case_id ? { warehouse_id, mode, case_id } : { warehouse_id, mode, recommendation_id: recommendation_id! };
  return { actor, session: { sessionId, accountId: actor.accountId, role: actor.role }, scope };
}

function workflowQuery(req: Request) {
  const query = workflowScopeQuery.strict().safeParse(req.query);
  if (!query.success) throw new BadRequestError('Lingkup evidence workflow tidak valid.', 'INVALID_EVIDENCE_QUERY');
  return workflowContext(req, query.data);
}

function requiredStorage(storage: PrivateEvidenceStorage | null) {
  if (!storage) throw new AppError(503, 'EVIDENCE_STORAGE_NOT_CONFIGURED', 'Penyimpanan evidence UJI belum dikonfigurasi.');
  return storage;
}

function evidenceId(value: unknown) {
  const id = uuid.safeParse(value);
  if (!id.success) throw new BadRequestError('ID evidence tidak valid.', 'INVALID_EVIDENCE_ID');
  return id.data;
}

function listScopeIdentity(ids: string[], selected?: string, target?: string) {
  return createHash('sha256').update(JSON.stringify(['UJI', [...ids].sort(), selected ?? null, ...(target ? [target] : [])])).digest('hex');
}

export function createEvidenceRouter(dependencies: EvidenceRouterDependencies) {
  const router = Router();

  router.post('/evidence', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    let temp: string | undefined;
    try {
      const actor = requireUseCaseActor(req, 'UC-11');
      const storage = requiredStorage(dependencies.storage);
      const idempotencyKey = uuid.safeParse(req.get('idempotency-key'));
      if (!idempotencyKey.success) throw new BadRequestError('Idempotency-Key wajib berupa UUID.', 'INVALID_IDEMPOTENCY_KEY');
      temp = await mkdtemp(join(tmpdir(), 'siris-evidence-'));
      const file = await parseForm(req, temp);
      const pool = dependencies.getPool();
      const accepted = await submitEvidence(pool, storage, {
        ...file, actor, idempotencyKey: idempotencyKey.data, correlationId: req.correlationId, bytes: await readFile(file.path),
      });
      let row = accepted.row;
      if (row.storage_state === 'FAILED') throw new ConflictError('Finalisasi evidence gagal.', 'EVIDENCE_FINALIZATION_FAILED');
      if (row.storage_state === 'LEGACY_UNVERIFIED') {
        await verifyContent(pool, storage, row, actor, req.correlationId);
        await confirmLegacyReady(pool, row, actor);
        row = await readEvidence(pool, row.id, actor);
      }
      res.status(row.storage_state === 'READY' ? 201 : 202)
        .json({ data: { ...evidenceDto(row), replayed: accepted.replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof NotFoundError) {
        console.warn(JSON.stringify({ event: 'EVIDENCE_UPLOAD_DENIED', correlation_id: req.correlationId }));
      }
      next(error);
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {
        console.warn(JSON.stringify({ event: 'EVIDENCE_TEMP_CLEANUP_FAILED', correlation_id: req.correlationId }));
      });
    }
  });

  router.post('/evidence/cleanup', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const actor = requireUseCaseActor(req, 'UC-11');
      const storage = requiredStorage(dependencies.storage);
      const body = z.object({ confirmation: z.literal('CLEANUP_UJI') }).strict().safeParse(req.body);
      if (!body.success) throw new BadRequestError('Konfirmasi cleanup evidence tidak sesuai.', 'INVALID_CLEANUP_CONFIRMATION');
      // This trigger examines only objects with proven warehouse scope. Global orphans belong to the system worker.
      const result = await cleanupEvidence(dependencies.getPool(), storage, {
        warehouseIds: evidenceWarehouseIds(actor), correlationId: req.correlationId,
      });
      res.json({ data: { status: 'CLEANED', ...result }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/evidence', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = listQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter evidence tidak valid.', 'INVALID_EVIDENCE_QUERY');
      const actor = requireUseCaseActor(req, 'UC-11');
      const query = parsed.data;
      if (query.warehouse_id) requireWarehouseScope(actor, query.warehouse_id);
      if (query.mode !== 'UJI') throw new AppError(422, 'SOURCE_NOT_AVAILABLE', 'Evidence ACTUAL belum tersedia.');
      const ids = evidenceWarehouseIds(actor);
      const targetType = query.target_type ?? 'STOCK';
      const scope = listScopeIdentity(ids, query.warehouse_id, targetType === 'STOCK' ? undefined : targetType);
      const cursor = query.cursor ? readCursor(listCursor, query.cursor) : null;
      if (query.cursor && (!cursor || cursor[1] !== scope)) throw new BadRequestError('Cursor evidence tidak sesuai scope.', 'INVALID_CURSOR');
      const pool = dependencies.getPool();
      if (targetType !== 'STOCK') {
        const { rows: [schema] } = await pool.query<{ available: boolean }>(
          "SELECT to_regclass('uji_evidence_target_scope') IS NOT NULL AS available",
        );
        if (!schema?.available) throw new AppError(503, 'SOURCE_REQUIRED', 'Proyeksi target evidence belum tersedia.');
      }
      const { rows } = await pool.query<{
        evidence_id: string; file_name: string; media_type: EvidenceMime; size_bytes: string; created_at_exact: string; created_at: Date;
      }>(
        targetType === 'STOCK' ? `SELECT e.id::text AS evidence_id,e.file_name,e.media_type,e.size_bytes::text,e.created_at,e.storage_state AS status,
                e.verified_at,u.full_name AS uploaded_by,m.code AS material_code,m.name AS material_name,l.uom,
                l.id::text AS stock_line_id,b.id::text AS stock_batch_id,b.warehouse_id::text,w.code AS warehouse_code,
                to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
         FROM evidence e ${evidenceScopeJoins}
         JOIN warehouses w ON w.id=b.warehouse_id LEFT JOIN users u ON u.id=e.created_by
         WHERE b.mode='UJI' AND b.warehouse_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR b.warehouse_id=$2)
           AND ($3::timestamptz IS NULL OR (e.created_at,e.id)<($3::timestamptz,$4::uuid))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $5` :
        `SELECT e.id::text AS evidence_id,e.file_name,e.media_type,e.size_bytes::text,e.created_at,e.storage_state AS status,
                e.verified_at,t.batch_id::text AS source_batch_id,t.warehouse_id::text,t.uom,
                e.count_line_id::text,e.receipt_id::text,m.code AS material_code,m.name AS material_name,
                to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
         FROM evidence e JOIN uji_evidence_target_scope t ON t.target_kind=$6 AND t.target_id=COALESCE(e.count_line_id,e.receipt_id)
            AND (($6='COUNT' AND e.count_line_id IS NOT NULL) OR ($6='RECEIPT' AND e.receipt_id IS NOT NULL))
         JOIN materials m ON m.id=t.material_id AND m.mode='UJI'
         WHERE t.warehouse_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR t.warehouse_id=$2)
           AND ($3::timestamptz IS NULL OR (e.created_at,e.id)<($3::timestamptz,$4::uuid))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $5`,
        [ids, query.warehouse_id ?? null, cursor?.[2] ?? null, cursor?.[3] ?? null, query.limit + 1,
          ...(targetType === 'STOCK' ? [] : [targetType])],
      );
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      if (query.warehouse_id) await recordAuditEvent(dependencies.getPool(), {
        actorId: actor.accountId, warehouseId: query.warehouse_id, mode: 'UJI', batchId: null,
        action: 'evidence.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { evidence_count: page.length },
      });
      res.json({ data: {
        items: page.map((row) => ({ ...row, file_name: safeEvidenceFilename(row.file_name, row.media_type), size_bytes: Number(row.size_bytes) })),
        data_status: 'UJI', contract_status: 'PROPOSED',
        next_cursor: rows.length > query.limit && last ? writeCursor([1, scope, last.created_at_exact, last.evidence_id]) : null,
      }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/evidence/:evidenceId', dependencies.authenticate, async (req, res, next) => {
    try {
      const actor = requireUseCaseActor(req, 'UC-11');
      const row = await readEvidence(dependencies.getPool(), evidenceId(req.params.evidenceId), actor);
      res.json({ data: evidenceDto(row), meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/evidence/:evidenceId/content', dependencies.authenticate, async (req, res, next) => {
    try {
      const actor = requireUseCaseActor(req, 'UC-11');
      const pool = dependencies.getPool();
      const row = await readEvidence(pool, evidenceId(req.params.evidenceId), actor);
      if (row.storage_state === 'PENDING_FINALIZE' || row.storage_state === 'FAILED') {
        throw new ConflictError('Evidence belum siap diunduh.', 'EVIDENCE_NOT_READY');
      }
      const storage = requiredStorage(dependencies.storage);
      const bytes = await verifyContent(pool, storage, row, actor, req.correlationId);
      if (row.storage_state === 'LEGACY_UNVERIFIED') await confirmLegacyReady(pool, row, actor);
      await withTransaction(pool, 'READ COMMITTED', async (client) => {
        const fresh = await readEvidence(client, row.id, actor);
        await assertTransactionalWarehouseAccess(client, actor.accountId, fresh.warehouse_id, 'WAREHOUSE');
        if (fresh.storage_state !== 'READY') throw new ConflictError('Evidence belum siap diunduh.', 'EVIDENCE_NOT_READY');
        await appendAuditEvent(client, {
          actorId: actor.accountId, warehouseId: fresh.warehouse_id, mode: 'UJI', batchId: fresh.batch_id, evidenceId: fresh.id,
          action: 'evidence.read', outcome: 'SUCCESS', correlationId: req.correlationId, contextSafe: { evidence_id: fresh.id },
        });
      });
      setDownloadHeaders(res, row);
      res.send(bytes);
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof NotFoundError) {
        console.warn(JSON.stringify({ event: 'EVIDENCE_DOWNLOAD_DENIED', correlation_id: req.correlationId }));
      }
      next(error);
    }
  });

  router.get('/workflow/evidence', dependencies.authenticate, async (req, res, next) => {
    try {
      const query = workflowListQuery.safeParse(req.query);
      if (!query.success) throw new BadRequestError('Filter evidence workflow tidak valid.', 'INVALID_EVIDENCE_QUERY');
      const { scope, session } = workflowContext(req, query.data);
      const { limit, cursor: token } = query.data;
      const filter = createHash('sha256').update(JSON.stringify([session.accountId,session.role,scope])).digest('hex');
      const cursor = token ? readCursor(listCursor, token) : null;
      if (token && (!cursor || cursor[1] !== filter)) throw new BadRequestError('Cursor evidence tidak sesuai scope.', 'INVALID_CURSOR');
      const data = await withTransaction(dependencies.getPool(), 'READ COMMITTED', async (client): Promise<WorkflowEvidencePageDto> => {
        const access = await lockWorkflowEvidenceRead(client, scope, session);
        const rows = await readWorkflowEvidence(client, access, { limit: limit + 1, after: cursor ? [cursor[2],cursor[3]] : undefined });
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        await appendAuditEvent(client, { actorId: session.accountId, warehouseId: scope.warehouse_id, mode: 'UJI', batchId: null,
          action: 'evidence.read', outcome: 'SUCCESS', correlationId: req.correlationId,
          contextSafe: { case_id: scope.case_id ?? null, recommendation_id: scope.recommendation_id ?? null, evidence_count: page.length } });
        return { items: page.map(workflowEvidenceDto), next_cursor: rows.length > limit && last
          ? writeCursor([1,filter,last.created_at_exact,last.id]) : null };
      });
      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/workflow/evidence', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    let temp: string | undefined;
    try {
      const { actor, session, scope } = workflowQuery(req);
      if (actor.role !== 'PURCHASING') throw new ForbiddenError();
      const key = uuid.safeParse(req.get('idempotency-key'));
      if (!key.success) throw new BadRequestError('Idempotency-Key wajib berupa UUID.', 'INVALID_IDEMPOTENCY_KEY');
      const pool = dependencies.getPool();
      await withTransaction(pool, 'READ COMMITTED', (client) => lockPurchasingEvidenceTarget(client, scope, actor.accountId, false, session.sessionId));
      const storage = requiredStorage(dependencies.storage);
      temp = await mkdtemp(join(tmpdir(), 'siris-evidence-'));
      const file = await parseForm(req, temp, true);
      const accepted = await submitEvidence(pool, storage, { ...file, actor, workflow: { scope, sessionId: session.sessionId },
        idempotencyKey: key.data, correlationId: req.correlationId, bytes: await readFile(file.path) });
      const row = accepted.row;
      if (row.storage_state === 'FAILED') throw new ConflictError('Finalisasi evidence gagal.', 'EVIDENCE_FINALIZATION_FAILED');
      res.status(row.storage_state === 'READY' ? 201 : 202)
        .json({ data: { ...workflowEvidenceDto(row), replayed: accepted.replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
    finally {
      if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {
        console.warn(JSON.stringify({ event: 'EVIDENCE_TEMP_CLEANUP_FAILED', correlation_id: req.correlationId }));
      });
    }
  });

  router.get('/workflow/evidence/:evidenceId', dependencies.authenticate, async (req, res, next) => {
    try {
      const { scope, session } = workflowQuery(req);
      const id = evidenceId(req.params.evidenceId);
      const data = await withTransaction(dependencies.getPool(), 'READ COMMITTED', async (client) => {
        const access = await lockWorkflowEvidenceRead(client, scope, session);
        return workflowEvidenceDto(await readWorkflowEvidenceItem(client, access, id));
      });
      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/workflow/evidence/:evidenceId/content', dependencies.authenticate, async (req, res, next) => {
    try {
      const { actor, scope, session } = workflowQuery(req);
      const id = evidenceId(req.params.evidenceId);
      const pool = dependencies.getPool();
      const row = await withTransaction(pool, 'READ COMMITTED', async (client) => {
        const access = await lockWorkflowEvidenceRead(client, scope, session);
        return readWorkflowEvidenceItem(client, access, id);
      });
      if (row.storage_state !== 'READY') throw new ConflictError('Evidence belum siap diunduh.', 'EVIDENCE_NOT_READY');
      const bytes = await verifyContent(pool, requiredStorage(dependencies.storage), row, actor, req.correlationId);
      await withTransaction(pool, 'READ COMMITTED', async (client) => {
        const access = await lockWorkflowEvidenceRead(client, scope, session);
        const fresh = await readWorkflowEvidenceItem(client, access, id);
        if (fresh.storage_state !== 'READY') throw new ConflictError('Evidence belum siap diunduh.', 'EVIDENCE_NOT_READY');
        await appendAuditEvent(client, { actorId: actor.accountId, warehouseId: scope.warehouse_id, mode: 'UJI', batchId: fresh.batch_id,
          evidenceId: id, action: 'evidence.read', outcome: 'SUCCESS', correlationId: req.correlationId,
          contextSafe: { evidence_id: id, case_id: scope.case_id ?? null, recommendation_id: scope.recommendation_id ?? null } });
      });
      setDownloadHeaders(res, row);
      res.send(bytes);
    } catch (error) { next(error); }
  });

  return router;
}

function setDownloadHeaders(res: import('express').Response, row: EvidenceRecord) {
  res.setHeader('Content-Type', row.media_type);
  res.setHeader('Content-Disposition', 'attachment; filename="' + safeEvidenceFilename(row.file_name, row.media_type) + '"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

async function verifyContent(
  pool: Pool, storage: PrivateEvidenceStorage, row: EvidenceRecord,
  actor: ReturnType<typeof requireUseCaseActor>, correlationId: string,
) {
  try {
    const bytes = await storage.read({ key: row.private_storage_key, sha256: row.file_hash, size: Number(row.size_bytes) });
    if (row.storage_state === 'LEGACY_UNVERIFIED' && !await validateEvidenceStructure(bytes, row.media_type)) {
      throw new Error('EVIDENCE_INTEGRITY_FAILED');
    }
    return bytes;
  } catch {
    await logEvidenceIntegrity(pool, actor, row, correlationId);
    throw new AppError(500, 'EVIDENCE_INTEGRITY_FAILED', 'Evidence tidak dapat diverifikasi.');
  }
}

async function confirmLegacyReady(pool: Pool, row: EvidenceRecord, actor: ReturnType<typeof requireUseCaseActor>) {
  await withTransaction(pool, 'READ COMMITTED', async (client) => {
    const fresh = await readEvidence(client, row.id, actor);
    await assertTransactionalWarehouseAccess(client, actor.accountId, fresh.warehouse_id, 'WAREHOUSE');
    await client.query(
      "UPDATE evidence SET storage_state='READY',verified_at=clock_timestamp() WHERE id=$1 AND storage_state='LEGACY_UNVERIFIED'",
      [row.id],
    );
  });
}
