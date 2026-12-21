import { z } from 'zod';
import { StageError, type ImportKind, type SourceAdapter, type NormalizedSourceRow } from './staging-contract.js';

import { readInventoryBasis } from '../inventory/inventory-basis.js';
import { normalizedRowSchemas } from '../import-validation/normalized-row-schemas.js';
export { normalizedRowSchemas } from '../import-validation/normalized-row-schemas.js';

const rowSchema = z.object({ row_number: z.number().int().positive().safe(),
  component: z.string().optional(), normalized: z.unknown() }).passthrough();
const fixtureMetadata = z.object({
  kind: z.enum(['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT']),
  warehouse_id: z.string().uuid(),
  mode: z.literal('UJI'),
  source_name: z.string().min(1).max(255),
  source_reference: z.string().min(1).max(128),
  source_timezone: z.string().min(1).max(64).optional(),
  cutoff_id: z.string().uuid().optional(),
  contract_version: z.literal('proposed-0.1'),
}).passthrough();
const fixturePackage = (kind: ImportKind) => z.object({
  kind: z.literal(kind),
  contract_version: z.literal('proposed-0.1'),
  metadata: fixtureMetadata,
  rows: z.array(rowSchema).min(1),
}).passthrough();

export interface ParsedFixturePackage {
  kind: ImportKind;
  source_adapter_version: string;
  contract_version: string;
  metadata: Record<string, unknown>;
  rows: NormalizedSourceRow[];
}

/** Parser fixture sintetis SRS-37. Bukan parser CSV/XLSX atau header mitra. */
export class FixtureSourceAdapter implements SourceAdapter {
  readonly version = 'uji-fixture/proposed-0.1';
  readonly components: readonly string[];
  constructor(readonly kind: ImportKind) { this.components = [kind === 'STOCK' ? 'balance' : 'file']; }
  parsePackage(bytes: Buffer, component: string): ParsedFixturePackage {
    try {
      const file = fixturePackage(this.kind).parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
      if (file.metadata.kind !== file.kind || file.metadata.contract_version !== file.contract_version) throw new Error();
      if (file.metadata.inventory_basis && !readInventoryBasis(file.metadata, this.kind)) throw new Error();
      const seen = new Set<number>();
      const rows = file.rows.map((row) => {
        if (seen.has(row.row_number) || (row.component && row.component !== component)) throw new Error();
        seen.add(row.row_number);
        const normalized = normalizedRowSchemas[this.kind].parse(row.normalized);
        const raw = row.raw as Record<string, unknown> | undefined;
        if (this.kind === 'STOCK' && raw && Object.hasOwn(raw, 'QTY TERSEDIA')) {
          const stock = normalizedRowSchemas.STOCK.parse(normalized);
          const mapped = normalizedRowSchemas.STOCK.parse({ ...stock, available_quantity: raw['QTY TERSEDIA'] });
          if (stock.available_quantity !== undefined && stock.available_quantity !== mapped.available_quantity) throw new Error();
          return { row_number: row.row_number, component, raw: row, normalized: mapped };
        }
        return { row_number: row.row_number, component, raw: row, normalized };
      });
      return {
        kind: file.kind,
        source_adapter_version: this.version,
        contract_version: file.contract_version,
        metadata: file.metadata,
        rows,
      };
    } catch { throw new StageError('INVALID_FILE'); }
  }

  parse(bytes: Buffer, component: string): NormalizedSourceRow[] {
    return this.parsePackage(bytes, component).rows;
  }
}
