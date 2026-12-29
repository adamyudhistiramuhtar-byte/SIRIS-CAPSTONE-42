import { createHash } from 'node:crypto';
import { isStockSupport } from '../import-validation/stock-components.js';
import { stableJson } from '../import-validation/fingerprint.js';
import { formatQuantity, parseQuantity } from '../../shared/quantity.js';
import { readInventoryBasis } from '../inventory/inventory-basis.js';
import type { PersistedBatch, StoredValidationRow } from './import-staging.repository.js';

export function inventorySourceContentHash(
  batch: Pick<PersistedBatch, 'kind'> & Partial<Pick<PersistedBatch, 'metadata' | 'source_adapter_version'>>,
  rows: readonly (Pick<StoredValidationRow, 'normalized' | 'raw'> & Partial<Pick<StoredValidationRow, 'component'>>)[],
): string | null {
  if (batch.kind !== 'STOCK' && batch.kind !== 'COUNT') return null;
  const entries = rows.filter((row) => batch.kind !== 'STOCK' || !isStockSupport(row.component ?? '')).map(({ normalized, raw }) => {
    const row = { ...normalized };
    if (batch.kind === 'STOCK' && row.available_quantity === undefined) {
      const fixtureRaw = raw?.raw as Record<string, unknown> | undefined;
      if (fixtureRaw && parseQuantity(fixtureRaw['QTY TERSEDIA']) !== null) {
        row.available_quantity = fixtureRaw['QTY TERSEDIA'];
      }
    }
    for (const field of ['system_quantity', 'available_quantity', 'physical_quantity']) {
      const value = parseQuantity(row[field]);
      if (value !== null) row[field] = formatQuantity(value);
    }
    if (row.available_quantity === null) delete row.available_quantity;
    return stableJson(row);
  }).sort();
  return createHash('sha256').update(stableJson([readInventoryBasis(batch.metadata, batch.kind), entries])).digest('hex');
}
