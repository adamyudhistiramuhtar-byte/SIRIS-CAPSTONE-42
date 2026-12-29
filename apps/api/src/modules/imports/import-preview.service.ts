import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { assertCurrentSessionScope } from '../../auth/session-scope.js';
import { requireImportPermission } from '../../auth/permissions.js';
import { requireUjiMode } from '../../auth/data-scope.js';
import { isTransactionConflict, withTransaction } from '../../shared/db/transaction.js';
import { isStockSupport } from '../import-validation/stock-components.js';
import type { ImportValidationResult } from '../import-validation/types.js';
import { AppError, ConflictError, NotFoundError } from '../../errors/app-error.js';
import { PostgresImportStagingRepository, type PersistedBatch, type StoredValidationRow } from './import-staging.repository.js';
import type { StageActor } from './staging-contract.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { lockImportAuthorization } from './import-authorization.js';
import { isPreviewableDbStatus, toApiPreviewState } from './batch-status.js';
import { hashImportValue, UJI_VALIDATION_VERSION, validateStagedImport } from './import-validation-context.js';

export interface PersistedPreview {
  batch_id: string;
  kind: PersistedBatch['kind'];
  warehouse_id: string;
  mode: 'UJI';
  source_hash: string;
  source_adapter_version: string;
  source_coverage: 'UNKNOWN';
  duplicate_of_batch_id?: string;
  cutoff_id: string | null;
  status: 'VALID' | 'INVALID';
  state: 'INVALID' | 'PREVIEW_READY';
  status_contract_status: 'PROPOSED';
  row_count: number;
  error_count: number;
  warning_count: number;
  issues: ImportValidationResult['issues'];
  normalized_rows: Array<{ row_number: number; component: string; normalized: Record<string, unknown> }>;
  source_components?: Array<{ component: string; row_count: number }>;
  fingerprint: string;
  fingerprint_status: 'PROPOSED';
  validation_version: string;
  reference_snapshot_hash: string;
  reference_revision: null;
  reference_revision_status: 'SOURCE REQUIRED';
  preview_revision_id: string;
  warning_set_hash: string;
  warning_groups: Array<{ code: string; component: string; field?: string; count: number; affected_row_numbers: number[] }>;
  audit_event_status: 'RECORDED';
  commit_enabled: boolean;
  preview_expires_at: string;
}

export interface PreviewRevision {
  id: string;
  fingerprint: string;
  validation_fingerprint: string;
  reference_snapshot_hash: string;
  warning_set_hash: string;
  expires_at: Date;
  result: ImportValidationResult;
}

function response(batch: PersistedBatch, revision: PreviewRevision, rows: readonly StoredValidationRow[]): PersistedPreview {
  const { result } = revision;
  const warningGroups = new Map<string, { code: string; component: string; field?: string; count: number; rows: Set<number> }>();
  for (const issue of result.issues) {
    if (issue.severity !== 'WARNING') continue;
    const key = JSON.stringify([issue.code, issue.component, issue.field, issue.reason]);
    const group = warningGroups.get(key) ?? {
      code: issue.code, component: issue.component, field: issue.field, count: 0, rows: new Set<number>(),
    };
    group.count++;
    for (const number of issue.affectedRowNumbers) group.rows.add(number);
    warningGroups.set(key, group);
  }
  const components = new Map<string, number>();
  for (const row of rows) components.set(row.component, (components.get(row.component) ?? 0) + 1);
  return {
    batch_id: batch.batch_id,
    kind: batch.kind,
    warehouse_id: batch.warehouse_id,
    mode: 'UJI',
    source_hash: batch.source_hash,
    source_adapter_version: batch.source_adapter_version,
    source_coverage: 'UNKNOWN',
    ...(result.duplicateOfBatchId ? { duplicate_of_batch_id: result.duplicateOfBatchId } : {}),
    cutoff_id: batch.cutoff_id,
    status: result.status,
    state: toApiPreviewState(result.status),
    status_contract_status: result.statusContractStatus,
    row_count: result.rowCount,
    error_count: result.errorCount,
    warning_count: result.warningCount,
    issues: result.issues,
    normalized_rows: rows.filter(({ component }) => batch.kind !== 'STOCK' || !isStockSupport(component))
      .map(({ row_number, component, normalized }) => ({ row_number, component, normalized })),
    ...(batch.kind === 'STOCK' ? { source_components: [...components].map(([component, row_count]) => ({ component, row_count })) } : {}),
    fingerprint: revision.fingerprint,
    fingerprint_status: result.fingerprintStatus,
    validation_version: result.validationVersion,
    reference_snapshot_hash: revision.reference_snapshot_hash,
    reference_revision: null,
    reference_revision_status: 'SOURCE REQUIRED',
    preview_revision_id: revision.id,
    warning_set_hash: revision.warning_set_hash,
    warning_groups: [...warningGroups.values()].map(({ rows: affected, ...group }) => ({
      ...group, affected_row_numbers: [...affected].sort((left, right) => left - right),
    })),
    audit_event_status: 'RECORDED',
    commit_enabled: result.status === 'VALID',
    preview_expires_at: revision.expires_at.toISOString(),
  };
}

export async function readPreviewRevision(client: PoolClient, batch: PersistedBatch): Promise<PreviewRevision> {
  if (!batch.preview_fingerprint) throw new NotFoundError('Preview UJI belum tersedia.');
  const { rows: [revision] } = await client.query<PreviewRevision>(
    `SELECT id::text, fingerprint, validation_fingerprint, reference_snapshot_hash, warning_set_hash, expires_at, result
     FROM import_preview_revisions WHERE batch_id=$1 AND fingerprint=$2`,
    [batch.batch_id, batch.preview_fingerprint],
  );
  if (!revision || revision.result.validationVersion !== UJI_VALIDATION_VERSION) throw stalePreview();
  return revision;
}

export function stalePreview(): ConflictError {
  return new ConflictError('Data staging, versi aturan, atau referensi relevan berubah. Validasi ulang preview.', 'PREVIEW_STALE');
}

export function assertFreshPreview(
  revision: PreviewRevision, actual: Awaited<ReturnType<typeof validateStagedImport>>,
): void {
  if (actual.referenceHash !== revision.reference_snapshot_hash ||
      actual.validationFingerprint !== revision.validation_fingerprint) throw stalePreview();
}

export class PostgresImportPreviewService {
  constructor(private readonly previewTtlSeconds: number) {}

  async validate(client: PoolClient, actor: StageActor, batchId: string, correlationId: string): Promise<PersistedPreview> {
    try {
      return await withTransaction(client, 'REPEATABLE READ', async () => {
        const batch = await PostgresImportStagingRepository.findOwnedBatch(client, batchId, actor, true);
        if (!batch) throw new NotFoundError('Batch UJI tidak ditemukan.');
        await lockImportAuthorization(client, actor, batch);
        return this.persistRevision(client, actor, batch, correlationId);
      });
    } catch (error) {
      if (isTransactionConflict(error)) throw new ConflictError('State batch berubah selama validasi.', 'BATCH_STATE_CHANGED');
      throw error;
    }
  }

  /** Caller owns the transaction and has locked and authorized the batch. */
  async persistRevision(client: PoolClient, actor: StageActor, batch: PersistedBatch, correlationId: string,
    lockDependencies = false, expectedReleaseCorrectionRef?: string): Promise<PersistedPreview> {
    requireUjiMode(batch.mode);
    if (!isPreviewableDbStatus(batch.status) || !batch.source_hash || !batch.source_adapter_version || !batch.contract_version) {
      throw new ConflictError('State batch tidak dapat divalidasi.', 'BATCH_STATE_INVALID');
    }
    const { rows: [schema] } = await client.query<{ available: boolean }>(
      "SELECT to_regclass('correction_replacement_batches') IS NOT NULL AS available",
    );
    if (schema.available) {
      const reserved = await client.query(
        `SELECT 1 FROM correction_replacement_batches link JOIN correction_requests c ON c.id=link.request_id
         WHERE link.batch_id=$1 AND c.workflow_kind='COMMITTED' AND c.state='REQUESTED'`, [batch.batch_id],
      );
      if (reserved.rowCount) throw new ConflictError('Preview terikat ke permintaan koreksi yang sedang ditinjau.', 'APPROVAL_REQUIRED');
    }
    if (!Number.isSafeInteger(this.previewTtlSeconds) || this.previewTtlSeconds <= 0) {
      throw new AppError(503, 'PREVIEW_EXPIRY_NOT_CONFIGURED', 'Masa berlaku preview UJI belum dikonfigurasi.');
    }
    const { rows, result, referenceHash, validationFingerprint, inventoryContentHash, matchingInventoryBatchId } =
      await validateStagedImport(client, batch, lockDependencies, expectedReleaseCorrectionRef);
    const id = randomUUID();
    const fingerprint = hashImportValue([id, validationFingerprint]);
    const issues = result.issues.map((issue) => ({ ...issue, id: randomUUID() }));
    const duplicate = result.issues.some((issue) => issue.diagnosticOrigin === 'COMMITTED_SNAPSHOT' && issue.code === 'DUPLICATE_SOURCE')
      ? (await client.query<{ id: string }>(
        `SELECT id::text FROM import_batches WHERE warehouse_id=$1 AND mode='UJI' AND kind=$2
           AND status='COMMITTED' AND created_by=$3 AND cutoff_id IS NOT DISTINCT FROM $4::uuid
           AND (source_hash=$5 OR inventory_content_hash=$6 OR id=$7)
         ORDER BY created_at, id LIMIT 1`,
        [batch.warehouse_id, batch.kind, actor.actor_id, batch.cutoff_id, batch.source_hash, inventoryContentHash, matchingInventoryBatchId],
      )).rows[0] : undefined;
    const revisionResult = { ...result, issues, fingerprint, ...(duplicate ? { duplicateOfBatchId: duplicate.id } : {}) };
    const warningHash = hashImportValue([id, issues.filter((issue) => issue.severity === 'WARNING')]);

    const { rows: [revision] } = await client.query<PreviewRevision>(
      `INSERT INTO import_preview_revisions
         (id, batch_id, fingerprint, validation_fingerprint, reference_snapshot_hash, warning_set_hash,
          result, created_by, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,CURRENT_TIMESTAMP + ($9 * interval '1 second'))
       RETURNING id::text, fingerprint, validation_fingerprint, reference_snapshot_hash, warning_set_hash, expires_at, result`,
      [id, batch.batch_id, fingerprint, validationFingerprint, referenceHash, warningHash,
        JSON.stringify(revisionResult), actor.actor_id, this.previewTtlSeconds],
    );

    // Keep each projection revision addressable by downstream cases.
    const stagedByPosition = new Map(rows.map((row) => [JSON.stringify([row.component, row.row_number]), row.id]));
    const issueProjection = issues.map((issue, ordinal) => ({
      staging_row_id: stagedByPosition.get(JSON.stringify([issue.component, issue.rowNumber])) ?? null,
      severity: issue.severity, code: issue.code, field_name: issue.field ?? null, message: issue.message,
      issue_key: issue.id, issue_payload: { ...issue, preview_revision_id: id }, ordinal,
    }));
    await client.query(
      `INSERT INTO validation_issues
         (id,batch_id,staging_row_id,severity,code,field_name,message,issue_key,issue_payload,ordinal)
       SELECT i.issue_key::uuid,$1,i.staging_row_id,i.severity,i.code,i.field_name,i.message,i.issue_key,i.issue_payload,i.ordinal
       FROM jsonb_to_recordset($2::jsonb) AS i(staging_row_id uuid, severity text, code text, field_name text,
          message text, issue_key text, issue_payload jsonb, ordinal integer)`,
      [batch.batch_id, JSON.stringify(issueProjection)],
    );
    const invalidIds = [...new Set(issues.filter((issue) => issue.severity === 'ERROR').flatMap((issue) =>
      issue.affectedRowNumbers.flatMap((rowNumber) => {
        const rowId = stagedByPosition.get(JSON.stringify([issue.component, rowNumber]));
        return rowId ? [rowId] : [];
      }),
    ))];
    await client.query(
      `UPDATE staging_rows SET validation_status=CASE WHEN id=ANY($2::uuid[]) THEN 'INVALID' ELSE 'VALID' END
       WHERE batch_id=$1`,
      [batch.batch_id, invalidIds],
    );
    const updated = await client.query(
      `UPDATE import_batches
       SET status='VALIDATED', preview_state=$2, preview_fingerprint=$3, preview_expires_at=$4,
           reference_snapshot_hash=$5, validation_version=$6, validated_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND created_by=$7 AND status IN ('STAGED','VALIDATED')`,
      [batch.batch_id, result.status, fingerprint, revision.expires_at, referenceHash, UJI_VALIDATION_VERSION, actor.actor_id],
    );
    if (updated.rowCount !== 1) throw new ConflictError('State batch berubah selama validasi.', 'BATCH_STATE_CHANGED');
    await appendAuditEvent(client, {
      actorId: actor.actor_id, warehouseId: batch.warehouse_id, mode: 'UJI', batchId: batch.batch_id,
      action: 'import.validate', outcome: 'SUCCESS', correlationId,
      contextSafe: { kind: batch.kind, row_count: result.rowCount, error_count: result.errorCount,
        warning_count: result.warningCount, validation_version: UJI_VALIDATION_VERSION, fingerprint, preview_revision_id: id },
    });
    return response(batch, revision, rows);
  }

  async getPreview(client: PoolClient, actor: StageActor, batchId: string): Promise<PersistedPreview> {
    return withTransaction(client, 'REPEATABLE READ READ ONLY', async () => {
      const batch = await PostgresImportStagingRepository.findOwnedBatch(client, batchId, actor);
      if (!batch) throw new NotFoundError('Preview UJI tidak ditemukan.');
      requireUjiMode(batch.mode);
      requireImportPermission(actor.role, batch.kind);
      if (actor.session_id) await assertCurrentSessionScope(client, {
        sessionId: actor.session_id, accountId: actor.actor_id, role: actor.role,
      }, batch);
      if (!batch.preview_fingerprint) throw new NotFoundError('Preview UJI belum tersedia.');
      if (!isPreviewableDbStatus(batch.status)) throw new ConflictError('State batch tidak dapat ditampilkan.', 'BATCH_STATE_INVALID');
      const revision = await readPreviewRevision(client, batch);
      await assertPreviewUnexpired(client, batch.preview_expires_at);
      const actual = await validateStagedImport(client, batch);
      assertFreshPreview(revision, actual);
      return response(batch, revision, actual.rows);
    });
  }
}

export async function assertPreviewUnexpired(client: PoolClient, expiresAt: string | Date | null): Promise<void> {
  if (!expiresAt) throw new AppError(410, 'PREVIEW_EXPIRED', 'Preview UJI telah kedaluwarsa.');
  const { rows: [clock] } = await client.query<{ expired: boolean }>(
    'SELECT $1::timestamptz <= clock_timestamp() AS expired', [expiresAt],
  );
  if (clock.expired) throw new AppError(410, 'PREVIEW_EXPIRED', 'Preview UJI telah kedaluwarsa.');
}
