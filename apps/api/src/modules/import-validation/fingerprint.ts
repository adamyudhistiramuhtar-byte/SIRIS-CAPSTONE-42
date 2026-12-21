import { createHash } from 'node:crypto';
import type { ImportKind, ReferenceSnapshot, ValidationMode } from './types.js';

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function stableJson(value: unknown): string {
  if (value === undefined) return '"__undefined__"';
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : '"__non_finite_number__"';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => compareText(left, right));
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

function sortedSnapshot(snapshot: ReferenceSnapshot): ReferenceSnapshot {
  const sort = <T>(values: readonly T[]): T[] => [...values].sort((left, right) => {
    const a = stableJson(left);
    const b = stableJson(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return {
    version: snapshot.version,
    materials: sort(snapshot.materials),
    suppliers: sort(snapshot.suppliers),
    expected: sort(snapshot.expected),
    commitments: sort(snapshot.commitments),
    cutoffs: sort(snapshot.cutoffs),
    receipts: sort(snapshot.receipts ?? []),
    existingSource: snapshot.existingSource,
  };
}

export function computeValidationFingerprint(input: {
  batchId: string;
  kind: ImportKind;
  warehouseId: string;
  mode: ValidationMode;
  cutoffId: string | null;
  contractVersion: string;
  sourceHash: string;
  validationVersion: string;
  metadata: Record<string, unknown>;
  rows: readonly unknown[];
  referenceSnapshot: ReferenceSnapshot;
}): string {
  const canonicalRows = [...input.rows].sort((left, right) => {
    const a = left as { rowNumber?: number; component?: string };
    const b = right as { rowNumber?: number; component?: string };
    return compareText(a.component ?? '', b.component ?? '') || (a.rowNumber ?? 0) - (b.rowNumber ?? 0);
  });
  const payload = {
    batchId: input.batchId,
    kind: input.kind,
    warehouseId: input.warehouseId,
    mode: input.mode,
    cutoffId: input.cutoffId,
    contractVersion: input.contractVersion,
    sourceHash: input.sourceHash,
    validationVersion: input.validationVersion,
    metadata: input.metadata,
    rows: canonicalRows,
    referenceSnapshot: sortedSnapshot(input.referenceSnapshot),
  };
  return createHash('sha256').update(stableJson(payload)).digest('hex');
}
