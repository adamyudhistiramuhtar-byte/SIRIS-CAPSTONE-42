import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import formidable, { type File, type Fields, type Files } from 'formidable';
import type { Pool } from 'pg';
import { z } from 'zod';
import { authCsrfMiddleware, authMiddleware } from '../../auth/auth.routes.js';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { AppError, BadRequestError, ConflictError, ForbiddenError } from '../../errors/app-error.js';
import { appendAuditEvent, recordAuditEvent, AUDIT_REASON_CODES, type AuditAction, type AuditOutcome, type AuditReasonCode } from '../../audit/audit.repository.js';
import { env } from '../../config/env.js';
import { getDbPool } from '../../shared/db/pool.js';
import { FixtureSourceAdapter, type ParsedFixturePackage } from './fixture-source-adapter.js';
import { TabularSourceAdapter } from './tabular-source-adapter.js';
import { assessRecovery, createPostgresRecoveryTransport } from './recovery.js';
import { PostgresImportStagingRepository, computeImportStageFingerprint, sourceHash } from './import-staging.repository.js';
import { PostgresImportPreviewService } from './import-preview.service.js';
import { commitDomainBatch } from './domain-commit.js';
import { importKinds, StageError, stageMetadata, type ImportKind, type StageActor, type StageMetadata } from './staging-contract.js';
import { isPreviewableDbStatus, toApiHistoryState } from './batch-status.js';

interface UploadPayload { fields: Fields; files: Files; }
interface ImportsRouterDependencies {
  getPool: () => Pool;
  maxBytes: number;
  previewTtlSeconds: number;
  authenticate: RequestHandler;
  csrf: RequestHandler;
}

const useCaseByKind: Record<ImportKind, string> = {
  EXPECTED: 'UC-01', COMMITMENT: 'UC-02', RECEIVING: 'UC-03', STOCK: 'UC-09', COUNT: 'UC-10',
};
const batchIdSchema = z.string().uuid();

function parseForm(req: Request, maxBytes: number): Promise<UploadPayload> {
  const form = formidable({
    multiples: false,
    maxFiles: 1,
    maxFileSize: maxBytes,
    maxTotalFileSize: maxBytes,
    maxFields: 1,
    maxFieldsSize: 16 * 1024,
    allowEmptyFiles: false,
    keepExtensions: false,
  });
  return new Promise((resolve, reject) => form.parse(req, (error, fields, files) => {
    if (error) {
      const partialFiles = Object.values(files).flatMap((value) => value ? (Array.isArray(value) ? value : [value]) : []);
      void Promise.all(partialFiles.map((file) => rm(file.filepath, { force: true }).catch(() => undefined)))
        .then(() => reject(error));
      return;
    }
    resolve({ fields, files });
  }));
}

function singleFile(files: Files): File {
  const entries = Object.entries(files);
  if (entries.length !== 1 || entries[0]?.[0] !== 'file') throw new BadRequestError('Unggah tepat satu file pada field file.', 'INVALID_MULTIPART');
  const file = Array.isArray(entries[0]?.[1]) ? entries[0]?.[1]?.[0] : entries[0]?.[1];
  if (!file) throw new BadRequestError('File impor tidak ditemukan.', 'INVALID_MULTIPART');
  return file;
}

function metadataField(fields: Fields): StageMetadata {
  const values = fields.metadata;
  const value = Array.isArray(values) ? (values.length === 1 ? values[0] : undefined) : values;
  if (!value || typeof value !== 'string') throw new BadRequestError('Field metadata harus berupa JSON tunggal.', 'INVALID_METADATA');
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new BadRequestError('Format metadata bukan JSON yang valid.', 'INVALID_METADATA'); }
  const result = stageMetadata.safeParse(parsed);
  if (!result.success) throw new BadRequestError('Metadata impor UJI tidak sesuai kontrak.', 'INVALID_METADATA');
  return result.data;
}

function assertMetadataMatchesFixture(metadata: StageMetadata, fixture: Record<string, unknown>): void {
  const keys: Array<keyof StageMetadata> = [
    'kind', 'warehouse_id', 'mode', 'contract_version', 'source_name', 'source_reference', 'source_timezone', 'cutoff_id',
  ];
  for (const key of keys) {
    // Fixture warehouse metadata is only a synthetic source annotation. The target
    // warehouse comes from request metadata and is independently checked against
    // the trusted server-side actor assignment before staging.
    if (key === 'warehouse_id') continue;
    const inFixture = fixture[key];
    const inRequest = metadata[key];
    if (inFixture !== inRequest && !(inFixture === undefined && inRequest === undefined)) {
      throw new BadRequestError('Metadata unggahan tidak sama dengan metadata fixture UJI.', 'METADATA_MISMATCH');
    }
  }
}

function trustedActor(req: Request): StageActor {
  const session = req.authContext;
  if (!session) throw new AppError(401, 'UNAUTHORIZED', 'Sesi tidak sah atau tidak ditemukan.');
  const warehouseIds = session.actor.warehouses.map((warehouse) => warehouse.id);
  return { actor_id: session.actor.accountId, role: session.actor.role, warehouse_ids: warehouseIds };
}

function actorFor(req: Request, metadata: Pick<StageMetadata, 'kind' | 'warehouse_id'>): StageActor {
  const actor = trustedActor(req);
  if (!isUseCaseRoleAllowed(useCaseByKind[metadata.kind], actor.role)) throw new ForbiddenError();
  if (!actor.warehouse_ids.includes(metadata.warehouse_id)) throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  return actor;
}

function errorForFormidable(error: unknown): AppError {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (code.startsWith('max') || /file too large|maxFileSize|maxTotalFileSize/i.test(String(error instanceof Error ? error.message : ''))) {
    return new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran file melampaui batas operasional UJI yang dikonfigurasi.');
  }
  return new BadRequestError('Format multipart tidak valid.', 'INVALID_MULTIPART');
}

export function stageError(error: StageError): AppError {
  switch (error.code) {
    // Kode dan pesan sama dengan pemeriksaan cutoff pada jalur commit (cutoff-lock.ts).
    case 'CUTOFF_UNVERIFIED': return new AppError(422, error.code, 'Cutoff UJI tidak ditemukan.');
    case 'INVALID_METADATA': return new BadRequestError('Metadata impor UJI tidak valid.', error.code);
    case 'ACCESS_DENIED': return new ForbiddenError();
    case 'SOURCE_REQUIRED': return new AppError(422, error.code, 'Kontrak atau sumber yang diperlukan belum tersedia.');
    case 'INVALID_FILE': return new AppError(422, error.code, 'File UJI tidak sesuai format normalized yang didukung.');
    case 'LIMIT_EXCEEDED': return new AppError(413, error.code, 'Batas operasional impor UJI terlampaui.');
    case 'OUTCOME_UNKNOWN': return new AppError(503, error.code, 'Hasil staging belum dapat dipastikan; periksa status batch sebelum mencoba kembali.');
    default: return new AppError(500, 'STAGING_FAILED', 'Penyimpanan staging UJI gagal.');
  }
}

/** Catat audit kegagalan atau penolakan operasi impor setelah transaksi bisnis selesai settle. */
async function recordImportAudit(input: {
  actorId: string;
  warehouseId: string;
  batchId: string | null;
  action: AuditAction;
  correlationId: string;
  outcome: AuditOutcome;
  reasonCode?: AuditReasonCode | null;
  contextSafe: Record<string, string | number | boolean | null>;
}): Promise<void> {
  await recordAuditEvent(getDbPool(), {
    actorId: input.actorId,
    warehouseId: input.warehouseId,
    mode: 'UJI',
    batchId: input.batchId,
    action: input.action,
    outcome: input.outcome,
    correlationId: input.correlationId,
    reasonCode: input.reasonCode ?? null,
    contextSafe: input.contextSafe,
  }).catch(() => undefined);
}

/** Hanya kode allowlist #22/SRS-52 yang boleh masuk kolom `reason_code`. */
function reasonCodeForError(error: unknown): AuditReasonCode | undefined {
  if (error instanceof ForbiddenError) return 'ACCESS_DENIED';
  const code = error instanceof AppError ? error.code : null;
  return code && (AUDIT_REASON_CODES as readonly string[]).includes(code)
    ? (code as AuditReasonCode)
    : undefined;
}

export function createImportsRouter(dependencies: ImportsRouterDependencies) {
  const router = Router();
  const previews = new PostgresImportPreviewService(dependencies.previewTtlSeconds);
  const recoveryTransport = createPostgresRecoveryTransport(
    dependencies.getPool,
    (client, actor, batchId, correlationId) => previews.validate(client, actor, batchId, correlationId),
  );

  router.get('/imports', dependencies.authenticate, async (req, res, next) => {
    try {
      const query = z.object({
        kind: z.enum(importKinds), warehouse_id: z.string().uuid(), limit: z.coerce.number().int().min(1).max(50).default(20),
      }).strict().safeParse(req.query);
      if (!query.success) throw new BadRequestError('Filter riwayat impor UJI tidak valid.', 'INVALID_IMPORT_HISTORY_QUERY');
      const actor = trustedActor(req);
      actorFor(req, { kind: query.data.kind, warehouse_id: query.data.warehouse_id });
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const history = await repository.withClient((client) => PostgresImportStagingRepository.listOwnedBatches(
        client, actor, query.data.kind, query.data.warehouse_id, query.data.limit,
      ));
      res.json({
        data: { items: history.map((item) => ({ ...item, status: toApiHistoryState(item.status, item.preview_state) })) },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.post('/imports', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    let temporaryFile: string | undefined;
    let uploadMetadata: StageMetadata | null = null;
    try {
      if (dependencies.maxBytes <= 0) throw new AppError(503, 'IMPORT_LIMIT_NOT_CONFIGURED', 'Batas ukuran unggah UJI belum dikonfigurasi.');
      let payload: UploadPayload;
      try { payload = await parseForm(req, dependencies.maxBytes); }
      catch (error) { throw errorForFormidable(error); }
      const file = singleFile(payload.files);
      temporaryFile = file.filepath;
      const metadata = metadataField(payload.fields);
      uploadMetadata = metadata;
      const actor = actorFor(req, metadata);
      if (file.size <= 0 || file.size > dependencies.maxBytes) throw new AppError(413, 'UPLOAD_LIMIT_EXCEEDED', 'Ukuran file tidak diizinkan.');
      const bytes = await readFile(file.filepath);
      const component = metadata.kind === 'STOCK' ? 'balance' : 'file';
      const fileName = basename(file.originalFilename ?? 'uji-import');
      const lowerName = fileName.toLowerCase();
      let parsed: ParsedFixturePackage;
      if (lowerName.endsWith('.csv') || lowerName.endsWith('.xlsx')) {
        parsed = new TabularSourceAdapter(metadata.kind).parse(
          bytes, component, fileName, metadata.contract_version,
          { kind: metadata.kind, warehouse_id: metadata.warehouse_id, mode: metadata.mode,
            source_name: metadata.source_name, source_reference: metadata.source_reference,
            contract_version: metadata.contract_version, ...(metadata.source_timezone ? { source_timezone: metadata.source_timezone } : {}),
            ...(metadata.cutoff_id ? { cutoff_id: metadata.cutoff_id } : {}) },
        );
      } else if (lowerName.endsWith('.json')) {
        parsed = new FixtureSourceAdapter(metadata.kind).parsePackage(bytes, component);
        assertMetadataMatchesFixture(metadata, parsed.metadata);
      } else {
        throw new BadRequestError('Jenis file tidak didukung. Gunakan CSV UTF-8, XLSX, atau JSON fixture UJI.', 'INVALID_FILE_TYPE');
      }
      if (parsed.contract_version !== metadata.contract_version || parsed.kind !== metadata.kind) {
        throw new BadRequestError('Versi atau jenis berkas tidak sama dengan metadata permintaan.', 'CONTRACT_MISMATCH');
      }
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const idempotencyKeyHeader = req.get('idempotency-key');
      const idempotencyKey = idempotencyKeyHeader?.trim() ? idempotencyKeyHeader.trim() : null;
      if (idempotencyKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        throw new BadRequestError('Idempotency key tidak valid.', 'INVALID_IDEMPOTENCY_KEY');
      }
      const staged = await repository.createBatch({
        actor, metadata, rows: parsed.rows, fileName,
        fileSize: file.size, sourceAdapterVersion: parsed.source_adapter_version,
        sourceMetadata: parsed.metadata, sourceHash: sourceHash(bytes), correlationId: req.correlationId ?? randomUUID(),
        idempotencyKey,
        fingerprint: computeImportStageFingerprint({
          kind: metadata.kind,
          warehouseId: metadata.warehouse_id,
          mode: 'UJI',
          contractVersion: metadata.contract_version,
          sourceAdapterVersion: parsed.source_adapter_version,
          sourceHash: sourceHash(bytes),
          sourceReference: metadata.source_reference,
          sourceTimezone: metadata.source_timezone ?? null,
          cutoffId: metadata.cutoff_id ?? null,
          metadata,
          rowCount: parsed.rows.length,
        }),
        idempotencyTtlSeconds: 86400,
      });
      res.status(staged.replayed ? 200 : 201).json({
        data: { ...staged, status: toApiHistoryState(staged.status, staged.preview_state) },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) {
      if (error instanceof ForbiddenError && uploadMetadata) {
        await recordAuditEvent(getDbPool(), {
          actorId: req.authContext?.actor.accountId ?? '',
          warehouseId: uploadMetadata.warehouse_id,
          mode: 'UJI',
          batchId: null,
          action: 'import.stage',
          outcome: 'DENIED',
          correlationId: req.correlationId,
          reasonCode: 'ACCESS_DENIED',
          contextSafe: { kind: uploadMetadata.kind },
        }).catch(() => undefined);
      }
      next(error instanceof StageError ? stageError(error) : error);
    } finally {
      if (temporaryFile) await rm(temporaryFile, { force: true }).catch(() => undefined);
    }
  });

  router.post('/imports/:batchId/validation', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    const validationContextRef: { current: { batchId: string; kind: string; warehouseId: string; previousState: string | null } | null } = { current: null };
    try {
      if (dependencies.previewTtlSeconds <= 0) throw new AppError(503, 'PREVIEW_EXPIRY_NOT_CONFIGURED', 'Masa berlaku preview UJI belum dikonfigurasi.');
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      const actor = trustedActor(req);
      validationContextRef.current = {
        batchId: parsedBatchId.data,
        kind: '',
        warehouseId: actor.warehouse_ids[0] ?? '',
        previousState: null,
      };
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const result = await repository.withClient(async (client) => {
        const batch = await PostgresImportStagingRepository.findOwnedBatch(client, parsedBatchId.data, actor);
        if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch UJI tidak ditemukan.');
        const authorizedActor = actorFor(req, { kind: batch.kind, warehouse_id: batch.warehouse_id });
        validationContextRef.current = { batchId: batch.batch_id, kind: batch.kind, warehouseId: batch.warehouse_id, previousState: null };
        return previews.validate(client, authorizedActor, batch.batch_id, req.correlationId);
      });
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) {
      const context: { batchId: string; kind: string; warehouseId: string; previousState: string | null } | null = validationContextRef.current;
      if (context && context.warehouseId) {
        const securityDenial = error instanceof ForbiddenError
          || (error instanceof AppError && error.statusCode === 404);
        await recordImportAudit({
          actorId: req.authContext?.actor.accountId ?? '',
          warehouseId: context.warehouseId,
          batchId: securityDenial ? null : context.batchId,
          action: 'import.validate',
          correlationId: req.correlationId,
          outcome: securityDenial ? 'DENIED' : 'FAILURE',
          reasonCode: securityDenial ? 'ACCESS_DENIED' : reasonCodeForError(error),
          contextSafe: securityDenial
            ? { kind: context.kind, denial_reason: 'ACCESS_DENIED' }
            : { kind: context.kind, failure_code: error instanceof StageError ? error.code : error instanceof AppError ? error.code : 'VALIDATION_FAILED' },
        });
      }
      next(error);
    }
  });

  router.post('/imports/:batchId/commit', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      const input = z.object({
        preview_fingerprint: z.string().min(1).max(64),
        acknowledged_warnings: z.array(z.string()).max(100).default([]),
      }).strict().safeParse(req.body);
      if (!input.success) throw new BadRequestError('Permintaan commit UJI tidak valid.', 'INVALID_COMMIT_REQUEST');
      const idempotencyKey = req.get('idempotency-key')?.trim() ?? '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        throw new BadRequestError('Idempotency-Key wajib berupa UUID v4.', 'INVALID_IDEMPOTENCY_KEY');
      }
      const actor = trustedActor(req);
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const batch = await repository.withClient((client) =>
        PostgresImportStagingRepository.findOwnedBatch(client, parsedBatchId.data, actor),
      );
      if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch UJI tidak ditemukan.');
      actorFor(req, { kind: batch.kind, warehouse_id: batch.warehouse_id });
      const result = await commitDomainBatch(dependencies.getPool(), {
        actor,
        batchId: batch.batch_id,
        previewFingerprint: input.data.preview_fingerprint,
        correlationId: req.correlationId,
        idempotencyKey,
        acknowledgeWarnings: input.data.acknowledged_warnings.length > 0,
      });
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/imports/:batchId/recovery', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      const actor = trustedActor(req);
      const snapshot = await recoveryTransport.readBatch(actor, parsedBatchId.data);
      if (!snapshot) throw new AppError(404, 'NOT_FOUND', 'Batch UJI tidak ditemukan.');
      actorFor(req, { kind: snapshot.kind as never, warehouse_id: snapshot.warehouseId });
      const expectedSourceHash = typeof req.query.source_hash === 'string' ? req.query.source_hash : undefined;
      const assessment = assessRecovery(snapshot, new Date(), expectedSourceHash);
      res.json({ data: assessment, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/imports/:batchId/recovery', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      const input = z.object({
        action: z.enum(['REVALIDATE', 'NEW_UPLOAD', 'VALIDATE', 'QUERY_STATUS']),
        source_hash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
      }).strict().safeParse(req.body);
      if (!input.success) throw new BadRequestError('Permintaan recovery tidak valid.', 'INVALID_RECOVERY_REQUEST');
      const key = req.get('idempotency-key')?.trim() ?? '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
        throw new BadRequestError('Idempotency-Key wajib berupa UUID v4.', 'INVALID_IDEMPOTENCY_KEY');
      }
      const actor = trustedActor(req);
      const snapshot = await recoveryTransport.readBatch(actor, parsedBatchId.data);
      if (!snapshot) throw new AppError(404, 'NOT_FOUND', 'Batch UJI tidak ditemukan.');
      actorFor(req, { kind: snapshot.kind as never, warehouse_id: snapshot.warehouseId });
      const assessment = assessRecovery(snapshot, new Date(), input.data.source_hash);
      const pool = dependencies.getPool();
      const reservation = await pool.query<{ status: string; response_payload: Record<string, unknown> | null }>(
        `SELECT status, response_payload FROM idempotency_records
         WHERE actor_id=$1 AND action_type='import.recovery' AND idempotency_key=$2`,
        [actor.actor_id, key],
      );
      const existing = reservation.rows[0];
      if (existing) {
        if (existing.status !== 'COMPLETED' || existing.response_payload?.batch_id !== snapshot.batchId) {
          throw new ConflictError('Idempotency key sudah dipakai untuk operasi lain.', 'IDEMPOTENCY_CONFLICT');
        }
        return res.json({ data: { ...existing.response_payload, replayed: true }, meta: { correlation_id: req.correlationId } });
      }
      if (assessment.outcome === 'UNKNOWN') {
        throw new AppError(503, 'OUTCOME_UNKNOWN', 'Hasil mutasi sebelumnya belum dipastikan; periksa status batch sebelum mencoba lagi.');
      }
      if (!assessment.allowed_actions.includes(input.data.action)) {
        throw new ConflictError('Aksi recovery tidak diizinkan untuk keadaan batch ini.', 'RECOVERY_ACTION_NOT_ALLOWED');
      }
      if (input.data.action !== 'REVALIDATE') {
        await recordImportAudit({
          actorId: actor.actor_id, warehouseId: snapshot.warehouseId, batchId: snapshot.batchId,
          action: 'import.recovery', correlationId: req.correlationId, outcome: 'CANCELLED',
          contextSafe: { outcome: assessment.outcome, action: input.data.action },
        });
        return res.status(202).json({ data: { ...assessment, performed: false }, meta: { correlation_id: req.correlationId } });
      }
      await pool.query(
        `INSERT INTO idempotency_records (idempotency_key, actor_id, action_type, status, expires_at)
         VALUES ($1, $2, 'import.recovery', 'IN_PROGRESS', CURRENT_TIMESTAMP + interval '1 day')`,
        [key, actor.actor_id],
      );
      const preview = await recoveryTransport.revalidate(actor, snapshot.batchId, req.correlationId);
      const response = { ...assessment, performed: true, batch_id: snapshot.batchId, preview };
      await pool.query(
        `UPDATE idempotency_records SET status='COMPLETED', response_payload=$3::jsonb
         WHERE actor_id=$1 AND action_type='import.recovery' AND idempotency_key=$2`,
        [actor.actor_id, key, JSON.stringify(response)],
      );
      await recordImportAudit({
        actorId: actor.actor_id, warehouseId: snapshot.warehouseId, batchId: snapshot.batchId,
        action: 'import.recovery', correlationId: req.correlationId, outcome: 'SUCCESS',
        contextSafe: { outcome: assessment.outcome, action: input.data.action },
      });
      res.json({ data: response, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/imports/:batchId/cancellation', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    const cancellationContextRef: { current: { batchId: string; kind: string; warehouseId: string; previousState: string | null } | null } = { current: null };
    try {
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      // Kontrak request tetap menerima `reason`; nilainya tidak disalin ke audit/log (PMD-04).
      const input = z.object({ reason: z.string().trim().min(1).max(500) }).strict().safeParse(req.body);
      if (!input.success) throw new BadRequestError('Permintaan pembatalan UJI tidak valid.', 'INVALID_CANCELLATION_REQUEST');
      const actor = trustedActor(req);
      cancellationContextRef.current = {
        batchId: parsedBatchId.data,
        kind: '',
        warehouseId: actor.warehouse_ids[0] ?? '',
        previousState: null,
      };
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const result = await repository.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          const batch = await PostgresImportStagingRepository.findOwnedBatch(client, parsedBatchId.data, actor, true);
          if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch UJI tidak ditemukan.');
          cancellationContextRef.current = { batchId: batch.batch_id, kind: batch.kind, warehouseId: batch.warehouse_id, previousState: batch.status };
          if (batch.mode !== 'UJI') throw new AppError(422, 'MODE_NOT_ENABLED', 'Mode ACTUAL tidak diizinkan.');
          await PostgresImportStagingRepository.assertTransactionalAuthorization(
            client,
            actor.actor_id,
            batch.warehouse_id,
          );
          const authorizedActor = actorFor(req, { kind: batch.kind, warehouse_id: batch.warehouse_id });
          if (batch.status === 'CANCELLED') {
            await client.query('COMMIT');
            return { batch_id: batch.batch_id, state: 'CANCELLED' as const };
          }
          if (!isPreviewableDbStatus(batch.status)) {
            throw new ConflictError('Hanya batch UJI yang belum di-commit dapat dibatalkan.', 'BATCH_STATE_INVALID');
          }
          const cancelled = await client.query(
            `UPDATE import_batches
             SET status='CANCELLED', preview_state=NULL, preview_fingerprint=NULL,
                 preview_expires_at=NULL, updated_at=CURRENT_TIMESTAMP
              WHERE id=$1 AND created_by=$2 AND status IN ('STAGED','VALIDATED')`,
             [batch.batch_id, authorizedActor.actor_id],
          );
          if (cancelled.rowCount !== 1) {
            throw new ConflictError('State batch berubah selama pembatalan.', 'BATCH_STATE_CHANGED');
          }
          await appendAuditEvent(client, {
            actorId: authorizedActor.actor_id,
            warehouseId: batch.warehouse_id,
            mode: 'UJI',
            batchId: batch.batch_id,
            action: 'import.cancel',
            outcome: 'CANCELLED',
            correlationId: req.correlationId,
            reasonCode: 'USER_CANCELLED',
            contextSafe: { kind: batch.kind, previous_state: batch.status },
          });
          await client.query('COMMIT');
          return { batch_id: batch.batch_id, state: 'CANCELLED' as const };
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        }
      });
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) {
      const context = cancellationContextRef.current;
      if (context && context.warehouseId) {
        const securityDenial = error instanceof ForbiddenError
          || (error instanceof AppError && error.statusCode === 404);
        const auditOutcome: AuditOutcome = securityDenial ? 'DENIED' : 'FAILURE';
        await recordImportAudit({
          actorId: req.authContext?.actor.accountId ?? '',
          warehouseId: context.warehouseId,
          batchId: securityDenial ? null : context.batchId,
          action: 'import.cancel',
          correlationId: req.correlationId,
          outcome: auditOutcome,
          reasonCode: securityDenial ? 'ACCESS_DENIED' : reasonCodeForError(error),
          contextSafe: {
            kind: context.kind,
            ...(securityDenial ? {} : { batch_id: context.batchId }),
            previous_state: context.previousState,
          },
        });
      }
      next(error);
    }
  });

  router.get('/imports/:batchId/preview', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsedBatchId = batchIdSchema.safeParse(req.params.batchId);
      if (!parsedBatchId.success) throw new BadRequestError('ID batch tidak valid.', 'INVALID_BATCH_ID');
      const repository = new PostgresImportStagingRepository(dependencies.getPool());
      const result = await repository.withClient(async (client) => {
        const actor = trustedActor(req);
        const batch = await PostgresImportStagingRepository.findOwnedBatch(client, parsedBatchId.data, actor);
        if (!batch) throw new AppError(404, 'NOT_FOUND', 'Preview UJI tidak ditemukan.');
        const authorizedActor = actorFor(req, { kind: batch.kind, warehouse_id: batch.warehouse_id });
        return previews.getPreview(client, authorizedActor, batch.batch_id);
      });
      res.json({ data: result, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}

export const importsRouter = createImportsRouter({
  getPool: getDbPool,
  maxBytes: env.SIRIS_UJI_IMPORT_MAX_BYTES,
  previewTtlSeconds: env.SIRIS_UJI_PREVIEW_TTL_SECONDS,
  authenticate: authMiddleware(),
  csrf: authCsrfMiddleware(),
});
