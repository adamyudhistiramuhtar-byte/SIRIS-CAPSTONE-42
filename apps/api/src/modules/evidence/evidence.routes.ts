import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import formidable, { type Fields, type Files } from 'formidable';
import type { Pool } from 'pg';
import { z } from 'zod';
import { assertTransactionalWarehouseAccess, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { appendAuditEvent, recordAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { cleanupEvidence } from './evidence-cleanup.js';
import { logEvidenceIntegrity, submitEvidence } from './evidence-jobs.js';
import { MAX_EVIDENCE_BYTES, safeEvidenceFilename, type EvidenceMime } from './evidence-policy.js';
import { evidenceDto, evidenceScopeJoins, evidenceWarehouseIds, readEvidence, type EvidenceRecord } from './evidence.repository.js';
import { validateEvidenceStructure } from './evidence-structure.js';
import type { PrivateEvidenceStorage } from './private-evidence-storage.js';

export interface EvidenceRouterDependencies {
  getPool: () => Pool;
  storage: PrivateEvidenceStorage | null;
  authenticate: RequestHandler;
  csrf: RequestHandler;
}

const uuid = z.string().uuid();
const allowedMedia = z.enum(['application/pdf', 'image/jpeg', 'image/png']);
const listQuery = z.object({
  warehouse_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
  mode: z.enum(['UJI','ACTUAL']).default('UJI'), cursor: z.string().min(1).max(300).optional(),
}).strict();
const listCursor = z.tuple([z.literal(1), z.string().regex(/^[a-f0-9]{64}$/), exactCursorTime, uuid]);

async function parseForm(req: Request, uploadDir: string) {
  const options = {
    uploadDir, maxFiles: 1, maxFileSize: MAX_EVIDENCE_BYTES, maxTotalFileSize: MAX_EVIDENCE_BYTES,
    maxFields: 1, maxFieldsSize: 1024, allowEmptyFiles: false, keepExtensions: false,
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
    if (Object.keys(files).length !== 1 || (Array.isArray(uploaded) && uploaded.length !== 1) || !file ||
        Object.keys(fields).length !== 1 || fields.stock_line_id?.length !== 1) {
      throw new BadRequestError('Kirim tepat satu file dan satu stock_line_id.', 'INVALID_EVIDENCE_REQUEST');
    }
    const target = uuid.safeParse(fields.stock_line_id[0]);
    if (!target.success) throw new BadRequestError('stock_line_id tidak valid.', 'INVALID_EVIDENCE_TARGET');
    const mime = allowedMedia.safeParse(file.mimetype);
    if (!mime.success) throw new AppError(422, 'INVALID_FILE', 'Tipe file evidence tidak diizinkan.');
    return { path: file.filepath, stockLineId: target.data, fileName: safeEvidenceFilename(file.originalFilename, mime.data), mime: mime.data };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { httpCode?: number }).httpCode === 413) {
      throw new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran unggahan evidence melampaui batas.');
    }
    throw new BadRequestError('Format multipart evidence tidak valid.', 'INVALID_EVIDENCE_REQUEST');
  }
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

function listScopeIdentity(ids: string[], selected?: string) {
  return createHash('sha256').update(JSON.stringify(['UJI', [...ids].sort(), selected ?? null])).digest('hex');
}

export function createEvidenceRouter(dependencies: EvidenceRouterDependencies) {
  const router = Router();

  router.post('/evidence', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    let temp: string | undefined;
    try {
      const actor = requireUseCaseActor(req, 'UC-11');
      const storage = requiredStorage(dependencies.storage);
      const idempotencyKey = uuid.safeParse(req.get('idempotency-key')?.trim());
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
      const scope = listScopeIdentity(ids, query.warehouse_id);
      const cursor = query.cursor ? readCursor(listCursor, query.cursor) : null;
      if (query.cursor && (!cursor || cursor[1] !== scope)) throw new BadRequestError('Cursor evidence tidak sesuai scope.', 'INVALID_CURSOR');
      const { rows } = await dependencies.getPool().query<{
        evidence_id: string; file_name: string; media_type: EvidenceMime; size_bytes: string; created_at_exact: string; created_at: Date;
      }>(
        `SELECT e.id::text AS evidence_id,e.file_name,e.media_type,e.size_bytes::text,e.created_at,e.storage_state AS status,
                e.verified_at,u.full_name AS uploaded_by,m.code AS material_code,m.name AS material_name,l.uom,
                l.id::text AS stock_line_id,b.id::text AS stock_batch_id,b.warehouse_id::text,w.code AS warehouse_code,
                to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact
         FROM evidence e ${evidenceScopeJoins}
         JOIN warehouses w ON w.id=b.warehouse_id LEFT JOIN users u ON u.id=e.created_by
         WHERE b.mode='UJI' AND b.warehouse_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR b.warehouse_id=$2)
           AND ($3::timestamptz IS NULL OR (e.created_at,e.id)<($3::timestamptz,$4::uuid))
         ORDER BY e.created_at DESC,e.id DESC LIMIT $5`,
        [ids, query.warehouse_id ?? null, cursor?.[2] ?? null, cursor?.[3] ?? null, query.limit + 1],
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
      res.setHeader('Content-Type', row.media_type);
      res.setHeader('Content-Disposition', 'attachment; filename="' + safeEvidenceFilename(row.file_name, row.media_type) + '"');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(bytes);
    } catch (error) {
      if (error instanceof ForbiddenError || error instanceof NotFoundError) {
        console.warn(JSON.stringify({ event: 'EVIDENCE_DOWNLOAD_DENIED', correlation_id: req.correlationId }));
      }
      next(error);
    }
  });

  return router;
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
