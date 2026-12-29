import { isTransactionConflict } from '../../shared/db/transaction.js';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AppError, ConflictError } from '../../errors/app-error.js';
import { createImportValidationService } from '../import-validation/validation-service.js';
import { stableJson } from '../import-validation/fingerprint.js';
import type { NormalizedRowsByKind, ValidationMetadata } from '../import-validation/types.js';
import { importDependencies, lockImportDependencies } from './import-dependencies.js';
import { PostgresImportStagingRepository, type PersistedBatch } from './import-staging.repository.js';
import { normalizedContractForAdapter, readUjiReferenceSnapshot, referenceSnapshotHash } from './postgres-reference-snapshot.js';

export const UJI_VALIDATION_VERSION = 'siris-uji-import/5';

export function hashImportValue(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

/** Preview, read-back and writers use the same rules and reference selectors. */
export async function validateStagedImport(client: PoolClient, batch: PersistedBatch, lock = false, expectedReleaseCorrectionRef?: string) {
  const rows = await PostgresImportStagingRepository.readRows(client, batch.batch_id);
  if (rows.length !== batch.row_count || rows.some((row) => !row.normalized || !row.raw)) {
    throw new ConflictError('Data staging batch tidak lengkap.', 'STAGING_INCOMPLETE');
  }
  const contractVersion = normalizedContractForAdapter(batch.kind, batch.source_adapter_version);
  if (!contractVersion || contractVersion !== batch.contract_version) {
    throw new AppError(422, 'SOURCE_REQUIRED', 'Mapping versi adapter ke kontrak normalized belum tersedia.');
  }

  const dependencies = importDependencies(batch, rows);
  if (lock) await lockImportDependencies(client, batch, dependencies);
  const snapshot = await readUjiReferenceSnapshot(client, {
    batchId: batch.batch_id, kind: batch.kind, warehouseId: batch.warehouse_id, mode: 'UJI',
  }, dependencies, lock).catch((error: unknown) => {
    if (isTransactionConflict(error)) throw error;
    throw new AppError(503, 'REFERENCE_SOURCE_UNAVAILABLE', 'Sumber referensi UJI tidak tersedia.');
  });
  const result = await createImportValidationService({
    repository: { readReferenceSnapshot: async () => snapshot },
  }).validate({
    batchId: batch.batch_id,
    kind: batch.kind,
    warehouseId: batch.warehouse_id,
    mode: 'UJI',
    contractVersion,
    sourceHash: batch.source_hash,
    metadata: batch.metadata as ValidationMetadata,
    rows: rows.map((row) => ({
      rowNumber: row.row_number,
      component: row.component,
      normalized: row.normalized as unknown as NormalizedRowsByKind[typeof batch.kind],
    })),
    validationVersion: UJI_VALIDATION_VERSION,
    expectedReleaseCorrectionRef,
    referenceSnapshot: snapshot,
  });
  return {
    rows,
    result,
    inventoryContentHash: dependencies.inventoryContentHash ?? null,
    matchingInventoryBatchId: snapshot.matchingInventoryBatchId ?? null,
    referenceHash: referenceSnapshotHash(snapshot),
    validationFingerprint: hashImportValue([batch.source_adapter_version, result.fingerprint,
      rows.map((row) => [row.id, row.raw]), result.issues,
      ...(expectedReleaseCorrectionRef ? [expectedReleaseCorrectionRef] : [])]),
  };
}
