import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import formidable, { type File, type Files } from 'formidable';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { checkEvidenceUploadAccess, EVIDENCE_CLEANUP_MIN_AGE_MS } from './evidence-policy.js';
import { preparePrivateEvidence } from './prepare-private-evidence.js';
import type { PrivateEvidenceStorage } from './private-evidence-storage.js';

export interface EvidenceRouterDependencies {
  getPool: () => Pool;
  storage: PrivateEvidenceStorage | null;
  authenticate: RequestHandler;
  csrf: RequestHandler;
}

const uuid = z.string().uuid();
const evidenceIdSchema = z.string().uuid();

function parseForm(req: Request): Promise<{ file: File; stockLineId: string }> {
  const form = formidable({
    multiples: false, maxFiles: 1, maxFileSize: 5_242_880, maxTotalFileSize: 5_242_880,
    maxFields: 1, maxFieldsSize: 16 * 1024, allowEmptyFiles: false, keepExtensions: false,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, (error, fields, files) => {
      if (error) return reject(new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran atau bentuk unggahan evidence tidak diizinkan.'));
      const file = singleFile(files);
      const stockLineId = String((fields.stock_line_id as string[] | undefined)?.[0] ?? '');
      resolve({ file, stockLineId });
    });
  });
}

function singleFile(files: Files): File {
  const entries = Object.values(files).flatMap((value) => value ? (Array.isArray(value) ? value : [value]) : []);
  if (entries.length !== 1) throw new AppError(400, 'INVALID_EVIDENCE_REQUEST', 'Tepat satu file evidence wajib dikirim.');
  return entries[0] as File;
}

/**
 * preparePrivateEvidence melempar Error dengan kode kebijakan sebagai message.
 * Kode itu dipetakan ke respons yang sudah dipakai route ini, bukan 500.
 */
function evidencePolicyError(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof AppError) return error;
  switch (error.message) {
    case 'INVALID_FILE': return new AppError(422, 'INVALID_FILE', 'Tipe file evidence tidak diizinkan.');
    case 'LIMIT_EXCEEDED': return new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran atau bentuk unggahan evidence tidak diizinkan.');
    case 'ACCESS_DENIED':
    case 'INVALID_TARGET': return new ForbiddenError();
    default: return error;
  }
}

function actor(req: Request) {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed('UC-11', session.actor.role)) throw new ForbiddenError();
  return session.actor;
}

interface EvidenceMeta {
  id: string;
  stock_line_id: string;
  file_name: string;
  media_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  size_bytes: string;
  file_hash: string;
  private_storage_key: string;
}

function metadata(row: EvidenceMeta) {
  return {
    evidence_id: row.id, stock_line_id: row.stock_line_id, file_name: row.file_name,
    size_bytes: Number(row.size_bytes), media_type: row.media_type,
  };
}

export function createEvidenceRouter(dependencies: EvidenceRouterDependencies) {
  const router = Router();

  router.post('/evidence', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const sessionActor = actor(req);
      if (!dependencies.storage) throw new AppError(503, 'EVIDENCE_STORAGE_NOT_CONFIGURED', 'Penyimpanan evidence UJI belum dikonfigurasi.');
      const upload = await parseForm(req);
      if (!uuid.safeParse(upload.stockLineId).success) throw new BadRequestError('stock_line_id tidak valid.', 'INVALID_EVIDENCE_TARGET');
      const idempotencyKey = req.get('idempotency-key')?.trim() ?? '';
      if (!uuid.safeParse(idempotencyKey).success) throw new BadRequestError('Idempotency-Key wajib berupa UUID v4.', 'INVALID_IDEMPOTENCY_KEY');

      const bytes = await readFile(upload.file.filepath);
      const fileHash = createHash('sha256').update(bytes).digest('hex');
      const fileName = basename(upload.file.originalFilename ?? 'evidence-uji');
      const mime = (upload.file.mimetype ?? '') as 'application/pdf' | 'image/jpeg' | 'image/png';
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mime)) throw new AppError(422, 'INVALID_FILE', 'Tipe file evidence tidak diizinkan.');

      const pool = dependencies.getPool();
      const client = await pool.connect();
      let storedKey: string | null = null;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `evidence.create:${sessionActor.accountId}:${idempotencyKey}`,
        ]);
        const reservation = await client.query<{ status: string; response_payload: Record<string, unknown> | null }>(
          `SELECT status, response_payload FROM idempotency_records
           WHERE actor_id=$1 AND action_type='evidence.create' AND idempotency_key=$2`,
          [sessionActor.accountId, idempotencyKey],
        );
        const existing = reservation.rows[0];
        if (existing) {
          const payload = existing.response_payload;
          if (existing.status === 'COMPLETED' && payload?.file_hash === fileHash && payload?.stock_line_id === upload.stockLineId) {
            await client.query('COMMIT');
            return res.status(201).json({ data: payload.response, meta: { correlation_id: req.correlationId } });
          }
          throw new ConflictError('Operasi ditolak; periksa izin atau kesamaan request.', 'IDEMPOTENCY_CONFLICT');
        }
        await client.query(
          `INSERT INTO idempotency_records (idempotency_key, actor_id, action_type, status, expires_at)
           VALUES ($1,$2,'evidence.create','IN_PROGRESS',CURRENT_TIMESTAMP + interval '1 day')`,
          [idempotencyKey, sessionActor.accountId],
        );

        const line = await client.query<{
          id: string; snapshot_id: string; warehouse_id: string; mode: 'UJI' | 'ACTUAL';
        }>(
          `SELECT l.id::text AS id, s.id::text AS snapshot_id, b.warehouse_id::text, b.mode
           FROM stock_lines l
           JOIN stock_snapshots s ON s.id=l.snapshot_id
           JOIN import_batches b ON b.id=s.batch_id
           WHERE l.id=$1`, [upload.stockLineId],
        );
        const row = line.rows[0];
        if (!row) throw new NotFoundError('Baris stok UJI tidak ditemukan.');
        if (row.mode !== 'UJI') throw new ForbiddenError();
        const evidenceActor = {
          id: sessionActor.accountId, role: sessionActor.role,
          warehouse_ids: sessionActor.warehouses.map((w) => w.id),
        };
        const access = checkEvidenceUploadAccess(
          evidenceActor,
          { warehouse_id: row.warehouse_id, mode: 'UJI', stock_snapshot_id: row.snapshot_id },
          true,
        );
        if (!access.ok) throw new ForbiddenError();

        const saved = await preparePrivateEvidence({
          actor: evidenceActor,
          target: { warehouse_id: row.warehouse_id, mode: 'UJI', stock_snapshot_id: row.snapshot_id },
          uploadAuthorized: true,
          mime,
          content: (async function* () { yield bytes; })(),
          storage: dependencies.storage,
          onCleanupFailure: () => undefined,
        }).catch((error: unknown) => { throw evidencePolicyError(error); });
        storedKey = saved.key;
        const inserted = await client.query<EvidenceMeta>(
          `INSERT INTO evidence
             (stock_line_id, file_name, media_type, size_bytes, file_hash, private_storage_key, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id::text, stock_line_id::text, file_name, media_type, size_bytes::text, file_hash, private_storage_key`,
          [upload.stockLineId, fileName, mime, saved.size, saved.sha256, saved.key, sessionActor.accountId],
        );
        const response = metadata(inserted.rows[0]);
        await client.query(
          `UPDATE idempotency_records SET status='COMPLETED', response_payload=$3::jsonb
           WHERE actor_id=$1 AND action_type='evidence.create' AND idempotency_key=$2`,
          [sessionActor.accountId, idempotencyKey, JSON.stringify({ file_hash: fileHash, stock_line_id: upload.stockLineId, response })],
        );
        await appendAuditEvent(client, {
          actorId: sessionActor.accountId, warehouseId: row.warehouse_id, mode: row.mode, batchId: null,
          action: 'evidence.create', outcome: 'SUCCESS', correlationId: req.correlationId,
          contextSafe: { evidence_id: response.evidence_id, stock_line_id: response.stock_line_id },
        });
        await client.query('COMMIT');
        res.status(201).json({ data: response, meta: { correlation_id: req.correlationId } });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        if (storedKey) await dependencies.storage.remove(storedKey).catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) { next(error); }
  });

  router.post('/evidence/cleanup', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const sessionActor = actor(req);
      if (!dependencies.storage) throw new AppError(503, 'EVIDENCE_STORAGE_NOT_CONFIGURED', 'Penyimpanan evidence UJI belum dikonfigurasi.');
      if (!isUseCaseRoleAllowed('UC-11', sessionActor.role)) throw new ForbiddenError();
      const body = z.object({ confirmation: z.literal('CLEANUP_UJI') }).strict().safeParse(req.body);
      if (!body.success) throw new BadRequestError('Konfirmasi cleanup evidence tidak sesuai.', 'INVALID_CLEANUP_CONFIRMATION');
      const pool = dependencies.getPool();
      const referenced = await pool.query<{ key: string }>('SELECT private_storage_key AS key FROM evidence');
      const used = new Set(referenced.rows.map((row) => row.key));
      const orphans = (await dependencies.storage.listObjects()).filter((object) => !used.has(object.key));
      const now = Date.now();
      const expired = orphans.filter((object) => now - object.modifiedAtMs > EVIDENCE_CLEANUP_MIN_AGE_MS);
      for (const { key } of expired) await dependencies.storage.remove(key);
      const warehouseId = sessionActor.warehouses[0]?.id ?? '';
      await appendAuditEvent(pool as never, {
        actorId: sessionActor.accountId, warehouseId, mode: 'UJI', batchId: null,
        action: 'evidence.cleanup', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { removed_objects: expired.length, skipped_recent: orphans.length - expired.length },
      });
      res.json({ data: { status: 'CLEANED', removed_objects: expired.length }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  const listQuery = z.object({
    warehouse_id: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }).strict();

  router.get('/evidence', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = listQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter bukti kartu stok tidak valid.', 'INVALID_EVIDENCE_QUERY');
      const sessionActor = actor(req);
      const warehouseIds = sessionActor.warehouses.map((warehouse) => warehouse.id);
      if (parsed.data.warehouse_id && !warehouseIds.includes(parsed.data.warehouse_id)) {
        throw new ForbiddenError('Gudang berada di luar assignment sesi.');
      }
      const pool = dependencies.getPool();
      const result = await pool.query<{
        evidence_id: string; file_name: string; media_type: string; size_bytes: string;
        created_at: string; uploaded_by: string | null;
        material_code: string | null; material_name: string | null; uom: string | null;
        stock_line_id: string; warehouse_id: string; warehouse_code: string;
      }>(
        `SELECT e.id::text AS evidence_id, e.file_name, e.media_type, e.size_bytes::text AS size_bytes,
                e.created_at, u.full_name AS uploaded_by,
                m.code AS material_code, m.name AS material_name, l.uom,
                l.id::text AS stock_line_id, b.warehouse_id::text AS warehouse_id,
                w.code AS warehouse_code
         FROM evidence e
         JOIN stock_lines l ON l.id = e.stock_line_id
         JOIN stock_snapshots s ON s.id = l.snapshot_id
         JOIN import_batches b ON b.id = s.batch_id
         JOIN materials m ON m.id = l.material_id
         JOIN warehouses w ON w.id = b.warehouse_id
         LEFT JOIN users u ON u.id = e.created_by
         WHERE b.mode='UJI' AND b.warehouse_id = ANY($1::uuid[])
           AND ($2::uuid IS NULL OR b.warehouse_id = $2)
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT $3`,
        [warehouseIds, parsed.data.warehouse_id ?? null, parsed.data.limit],
      );
      await appendAuditEvent(pool as never, {
        actorId: sessionActor.accountId, warehouseId: parsed.data.warehouse_id ?? warehouseIds[0] ?? '',
        mode: 'UJI', batchId: null,
        action: 'evidence.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { warehouse_id: parsed.data.warehouse_id ?? null, evidence_count: result.rows.length },
      });
      res.json({
        data: {
          items: result.rows.map((row) => ({
            ...row,
            size_bytes: Number(row.size_bytes),
            created_at: new Date(row.created_at).toISOString(),
          })),
          data_status: 'UJI',
          contract_status: 'PROPOSED',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  const findEvidence = async (evidenceId: string, sessionActor: ReturnType<typeof actor>): Promise<EvidenceMeta> => {
    const result = await dependencies.getPool().query<EvidenceMeta>(
      `SELECT e.id::text, e.stock_line_id::text, e.file_name, e.media_type, e.size_bytes::text,
              e.file_hash, e.private_storage_key
       FROM evidence e
       JOIN stock_lines l ON l.id=e.stock_line_id
       JOIN stock_snapshots s ON s.id=l.snapshot_id
       JOIN import_batches b ON b.id=s.batch_id
       WHERE e.id=$1 AND b.mode='UJI'
         AND b.warehouse_id = ANY($2::uuid[])`,
      [evidenceId, sessionActor.warehouses.map((w) => w.id)],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundError('Evidence UJI tidak ditemukan.');
    return row;
  };

  router.get('/evidence/:evidenceId', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = evidenceIdSchema.safeParse(req.params.evidenceId);
      if (!parsed.success) throw new BadRequestError('ID evidence tidak valid.', 'INVALID_EVIDENCE_ID');
      const row = await findEvidence(parsed.data, actor(req));
      res.json({ data: metadata(row), meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/evidence/:evidenceId/content', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = evidenceIdSchema.safeParse(req.params.evidenceId);
      if (!parsed.success) throw new BadRequestError('ID evidence tidak valid.', 'INVALID_EVIDENCE_ID');
      if (!dependencies.storage) throw new AppError(503, 'EVIDENCE_STORAGE_NOT_CONFIGURED', 'Penyimpanan evidence UJI belum dikonfigurasi.');
      const row = await findEvidence(parsed.data, actor(req));
      const bytes = await dependencies.storage.read({
        key: row.private_storage_key, sha256: row.file_hash, size: Number(row.size_bytes),
      }).catch(() => { throw new AppError(500, 'EVIDENCE_INTEGRITY_FAILED', 'Evidence tidak dapat dibaca.'); });
      res.setHeader('Content-Type', row.media_type);
      res.setHeader('Content-Disposition', `attachment; filename="${row.file_name.replace(/["\\\r\n]/g, '_')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(bytes);
    } catch (error) { next(error); }
  });

  return router;
}
