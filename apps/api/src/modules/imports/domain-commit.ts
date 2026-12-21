import { assertFreshPreview, assertPreviewUnexpired, readPreviewRevision, stalePreview } from './import-preview.service.js';
import { validateStagedImport } from './import-validation-context.js';
import type { Pool, PoolClient } from 'pg';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import {
  AUDIT_REASON_CODES,
  appendAuditEvent,
  recordAuditEvent,
  type AuditReasonCode,
} from '../../audit/audit.repository.js';
import { executeIdempotently } from '../../shared/db/idempotency.js';
import { isDatabaseConnectionLoss, withTransaction } from '../../shared/db/transaction.js';
import { assertTransactionalWarehouseAccess, requireUjiMode } from '../../auth/data-scope.js';
import {
  PostgresImportStagingRepository,
  type PersistedBatch,
  type StoredValidationRow,
} from './import-staging.repository.js';
import type { ImportKind, StageActor } from './staging-contract.js';
import { UJI_DOMAIN_COMMIT_WRITERS } from './domain-writers.js';

export interface DomainCommitInput {
  actor: StageActor;
  batchId: string;
  previewFingerprint: string;
  correlationId: string;
  idempotencyKey: string;
  acknowledgeWarnings?: boolean;
  acknowledgedWarnings?: readonly string[];
  warningSetHash?: string;
}

export interface DomainCommitContext {
  batch: PersistedBatch;
  rows?: readonly StoredValidationRow[];
  actor: StageActor;
  correlationId: string;
  idempotencyKey: string;
}

export interface DomainCommitWriter {
  readonly kind: ImportKind;
  readonly source: string;
  write(client: PoolClient, context: DomainCommitContext): Promise<void>;
}

export const DOMAIN_COMMIT_WRITERS = UJI_DOMAIN_COMMIT_WRITERS;

export interface DomainCommitResult {
  batch_id: string;
  state: 'COMMITTED';
  committed_count: number;
  replayed?: boolean;
}

interface ReplayPayload {
  batch_id?: string;
  fingerprint?: string;
  committed_count?: number;
}

function auditReasonForCommitError(error: unknown): AuditReasonCode | null {
  if (error instanceof ForbiddenError || error instanceof NotFoundError) return 'ACCESS_DENIED';
  const code = error instanceof AppError ? error.code : null;
  if (code === 'PREVIEW_STALE') return 'PREVIEW_CHANGED';
  if (code === 'BATCH_STATE_INVALID' || code === 'BATCH_STATE_CHANGED' || code === 'STAGING_INCOMPLETE') {
    return 'STATE_CONFLICT';
  }
  return code && (AUDIT_REASON_CODES as readonly string[]).includes(code)
    ? (code as AuditReasonCode)
    : null;
}

export async function commitDomainBatch(
  pool: Pool,
  input: DomainCommitInput,
  writers: Readonly<Record<ImportKind, DomainCommitWriter>> = DOMAIN_COMMIT_WRITERS,
): Promise<DomainCommitResult> {
  let auditWarehouseId: string | null = null;
  let auditKind = '';
  try {
    return await withTransaction(pool, 'READ COMMITTED', async (client) => {
      const batch = await PostgresImportStagingRepository.findOwnedBatch(client, input.batchId, input.actor, true);
      if (!batch) throw new NotFoundError('Batch UJI tidak ditemukan.');
      auditWarehouseId = batch.warehouse_id;
      auditKind = batch.kind;
      await assertTransactionalWarehouseAccess(
        client, input.actor.actor_id, batch.warehouse_id, input.actor.role,
      );
      requireUjiMode(batch.mode);
      const acknowledgement = [...new Set(input.acknowledgedWarnings ?? [])].sort();
      const { result, replayed } = await executeIdempotently<DomainCommitResult & { fingerprint: string }>(
        client,
        {
          actorId: input.actor.actor_id,
          warehouseId: batch.warehouse_id,
          mode: batch.mode,
          operation: 'import.commit',
          key: input.idempotencyKey,
          requestFields: [batch.batch_id, input.previewFingerprint, input.acknowledgeWarnings ?? false, acknowledgement,
            ...(input.warningSetHash ? [input.warningSetHash] : [])],
          retainCompleted: true,
        },
        (payload: ReplayPayload) => payload.batch_id === batch.batch_id && payload.fingerprint === input.previewFingerprint,
        async () => {
          if (batch.status !== 'VALIDATED') {
            throw new ConflictError('Batch tidak berada pada state PREVIEW_READY.', 'BATCH_STATE_INVALID');
          }
          if (batch.preview_state === null || batch.preview_state === 'INVALID') {
            throw new ConflictError('Preview UJI tidak berstatus VALID.', 'BATCH_STATE_INVALID');
          }
          await assertPreviewUnexpired(client, batch.preview_expires_at);
          if (batch.preview_fingerprint !== input.previewFingerprint) {
            throw new ConflictError('Preview berubah sejak validasi terakhir.', 'PREVIEW_CHANGED');
          }
          const revision = await readPreviewRevision(client, batch);
          if (revision.result.status !== 'VALID' || revision.result.errorCount !== 0) {
            throw new ConflictError('Preview UJI tidak berstatus VALID.', 'BATCH_STATE_INVALID');
          }
          const actual = await validateStagedImport(client, batch, true);
          await assertPreviewUnexpired(client, revision.expires_at);
          assertFreshPreview(revision, actual);
          if (actual.result.errorCount !== 0) throw stalePreview();

          const requiredIds = revision.result.issues.filter((issue) => issue.severity === 'WARNING').map((issue) => issue.id).sort();
          const hasExactIds = acknowledgement.length === requiredIds.length &&
            acknowledgement.every((id, index) => id === requiredIds[index]);
          const hasHash = input.warningSetHash !== undefined;
          if ((hasHash && (input.warningSetHash !== revision.warning_set_hash ||
              (acknowledgement.length > 0 && !hasExactIds))) || (!hasHash && !hasExactIds)) {
            throw new ConflictError('Pengakuan peringatan tidak mencakup seluruh warning pada revisi ini.', 'WARNING_ACKNOWLEDGEMENT_OPEN');
          }
          if (requiredIds.length > 0) {
            await client.query(
              `INSERT INTO import_warning_acknowledgments(preview_id,actor_id,warning_set_hash,issue_ids)
               VALUES ($1,$2,$3,$4::jsonb)`,
              [revision.id, input.actor.actor_id, revision.warning_set_hash, JSON.stringify(requiredIds)],
            );
          }
          const writer = writers[batch.kind];
          if (!writer) throw new AppError(422, 'SOURCE_REQUIRED', `Domain writer ${batch.kind} tidak tersedia.`);
          await writer.write(client, {
            batch,
            rows: actual.rows,
            actor: input.actor,
            correlationId: input.correlationId,
            idempotencyKey: input.idempotencyKey,
          });
          const committedCount = actual.rows.length;
          const updated = await client.query(
            `UPDATE import_batches
             SET status='COMMITTED', inventory_content_hash=$2, updated_at=CURRENT_TIMESTAMP
             WHERE id=$1 AND status='VALIDATED'`,
            [batch.batch_id, actual.inventoryContentHash],
          );
          if (updated.rowCount !== 1) {
            throw new ConflictError('State batch berubah selama commit.', 'BATCH_STATE_CHANGED');
          }
          await appendAuditEvent(client, {
            actorId: input.actor.actor_id,
            warehouseId: batch.warehouse_id,
            mode: 'UJI',
            batchId: batch.batch_id,
            action: 'import.commit',
            outcome: 'SUCCESS',
            correlationId: input.correlationId,
            contextSafe: {
              kind: batch.kind,
              committed_count: committedCount,
              preview_revision_id: revision.id,
            },
          });
          return {
            batch_id: batch.batch_id,
            state: 'COMMITTED',
            committed_count: committedCount,
            fingerprint: input.previewFingerprint,
          };
        },
      );
      return {
        batch_id: result.batch_id,
        state: 'COMMITTED',
        committed_count: result.committed_count ?? 0,
        ...(replayed ? { replayed: true } : {}),
      };
    });
  } catch (error) {
    if (isDatabaseConnectionLoss(error)) {
      throw new AppError(503, 'OUTCOME_UNKNOWN', 'Hasil commit belum diketahui. Gunakan Idempotency-Key yang sama.');
    }
    const securityDenial = error instanceof ForbiddenError || error instanceof NotFoundError;
    await recordAuditEvent(pool, {
      actorId: input.actor.actor_id,
      warehouseId: auditWarehouseId,
      mode: 'UJI',
      batchId: securityDenial ? null : input.batchId,
      action: 'import.commit',
      outcome: securityDenial ? 'DENIED' : 'FAILURE',
      correlationId: input.correlationId,
      reasonCode: auditReasonForCommitError(error),
      contextSafe: {
        kind: auditKind,
        failure_code: error instanceof AppError ? error.code : 'TRANSACTION_FAILED',
      },
    }).catch(() => undefined);
    throw error;
  }
}
