import { readInventoryBasis, type InventoryBasis } from '../inventory/inventory-basis.js';
import { inventorySourceContentHash } from './inventory-source-content.js';
import type { PoolClient } from 'pg';
import type { PersistedBatch, StoredValidationRow } from './import-staging.repository.js';

export interface ImportDependencies {
  materialCodes: string[];
  supplierCodes: string[];
  inboundRefs: string[];
  closingInboundRefs?: string[];
  correctionInboundRefs?: string[];
  inspectionRefs?: string[];
  events: Array<{ inbound_ref: string; event_ref: string }>;
  cutoffId: string | null;
  sourceHash: string;
  inventoryContentHash?: string | null;
  inventoryBasis?: InventoryBasis | null;
  sourceReference: string | null;
  sourceName: string | null;
}

export function importDependencies(batch: PersistedBatch, rows: readonly StoredValidationRow[]): ImportDependencies {
  const keys = (field: string) => [...new Set(rows.flatMap(({ normalized }) =>
    typeof normalized?.[field] === 'string' ? [normalized[field]] : [],
  ))].sort();
  const inboundRefs = batch.kind === 'EXPECTED' ? keys('source_ref') : keys('inbound_source_ref');
  const sourceName = (batch.metadata as { source_name?: unknown } | null)?.source_name;
  const inventoryBasis = readInventoryBasis(batch.metadata, batch.kind);
  const inspectionRefs = [...new Set(rows.flatMap(({ normalized }) => {
    const inspection = normalized.inspection as { inspection_ref?: unknown } | undefined;
    return typeof inspection?.inspection_ref === 'string' ? [inspection.inspection_ref] : [];
  }))].sort();
  return {
    inventoryBasis,
    materialCodes: [...new Set([...keys('material_code'), ...(inventoryBasis?.planned_material_codes ?? [])])].sort(),
    supplierCodes: keys('supplier_code'),
    inboundRefs,
    closingInboundRefs: [...new Set(rows.flatMap(({ normalized }) =>
      normalized?.is_closing === true && typeof normalized.inbound_source_ref === 'string' ? [normalized.inbound_source_ref] : [],
    ))].sort(),
    correctionInboundRefs: [...new Set(rows.flatMap(({ normalized }) =>
      typeof normalized?.supersedes_event_ref === 'string' && typeof normalized.inbound_source_ref === 'string' ? [normalized.inbound_source_ref] : [],
    ))].sort(),
    ...(inspectionRefs.length ? { inspectionRefs } : {}),
    events: rows.flatMap(({ normalized }) =>
      typeof normalized?.inbound_source_ref === 'string' && typeof normalized.event_ref === 'string'
        ? [{ inbound_ref: normalized.inbound_source_ref, event_ref: normalized.event_ref }] : [],
    ),
    cutoffId: batch.kind === 'STOCK' || batch.kind === 'COUNT' ? batch.cutoff_id : null,
    sourceHash: batch.source_hash,
    inventoryContentHash: inventorySourceContentHash(batch, rows),
    sourceReference: batch.source_reference,
    sourceName: typeof sourceName === 'string' ? sourceName : null,
  };
}

/** The same inbound locks cover EXPECTED, COMMITMENT and RECEIVING, including absent rows. */
export async function lockImportDependencies(
  client: PoolClient, batch: PersistedBatch, dependencies: ImportDependencies,
): Promise<void> {
  const scope = `inbound:UJI:${batch.warehouse_id}`;
  for (const ref of dependencies.inboundRefs) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [scope, ref]);
  }
  for (const ref of dependencies.inspectionRefs ?? []) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [`inspection:UJI:${batch.warehouse_id}`, ref]);
  }
  if (batch.kind === 'STOCK' || batch.kind === 'COUNT') {
    await lockInventoryImportSource(client, batch.warehouse_id, batch.kind, dependencies.cutoffId ?? '');
  }
}

/** Use COUNT then STOCK when a transaction needs both source locks. */
export async function lockInventoryImportSource(
  client: PoolClient, warehouseId: string, kind: 'COUNT' | 'STOCK', cutoffId: string,
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
    `inventory-import:UJI:${warehouseId}:${kind}`, cutoffId,
  ]);
}
