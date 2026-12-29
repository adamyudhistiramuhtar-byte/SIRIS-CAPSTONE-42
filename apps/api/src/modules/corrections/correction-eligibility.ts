import type { PoolClient } from 'pg';
import { ConflictError } from '../../errors/app-error.js';
import { formatQuantity, parseQuantity } from '../../shared/quantity.js';
import { stableJson } from '../import-validation/fingerprint.js';
import { normalizedRowSchemas } from '../import-validation/normalized-row-schemas.js';
import { canReplaceReceipt } from '../inbound/inbound-correction.js';
import { inboundInstantMicros } from '../inbound/inbound-time.js';
import type { PersistedBatch, StoredValidationRow } from '../imports/import-staging.repository.js';
import { readInventoryBasis } from '../inventory/inventory-basis.js';

export function requireState(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConflictError(message, 'STATE_CONFLICT');
}

function canonicalValues(values: Record<string, unknown>, omit: readonly string[] = []) {
  return Object.fromEntries(Object.entries(values).filter(([field, value]) =>
    !omit.includes(field) && (value !== null || !['available_quantity', 'order_date', 'po_ref', 'line_ref'].includes(field)),
  ).map(([field, value]) => {
    const quantity = field.endsWith('_quantity') || field === 'quantity' ? parseQuantity(value) : null;
    return [field, quantity === null ? value : formatQuantity(quantity)];
  }));
}

export function businessValues(rows: readonly StoredValidationRow[]) {
  return rows.filter(({ component }) => component !== 'layout').map(({ component, normalized }) =>
    stableJson([component, canonicalValues(normalized)]),
  ).sort();
}

export function normalizedSnapshot(batch: PersistedBatch, rows: readonly StoredValidationRow[]) {
  return {
    source_hash: batch.source_hash, contract_version: batch.contract_version, adapter_version: batch.source_adapter_version,
    cutoff_id: batch.cutoff_id, inventory_basis: readInventoryBasis(batch.metadata, batch.kind),
    rows: rows.map(({ id, row_number, component, normalized, raw }) => {
      const parsed = normalizedRowSchemas[batch.kind].safeParse(normalized);
      const position = raw.source_position as { sheet_index?: unknown; physical_row?: unknown } | undefined;
      return { id, row_number, component,
        sheet_index: position?.sheet_index === 1 ? 1 : null,
        physical_row: typeof position?.physical_row === 'number' && Number.isSafeInteger(position.physical_row) ? position.physical_row : null,
        ...(parsed.success ? { values: parsed.data } : {}) };
    }),
  };
}

function assertInventorySupersession(source: PersistedBatch, replacement: PersistedBatch,
  before: readonly StoredValidationRow[], after: readonly StoredValidationRow[], rowId?: string) {
  const original = readInventoryBasis(source.metadata, source.kind);
  const next = readInventoryBasis(replacement.metadata, replacement.kind);
  requireState(!rowId && original && next && next.supersedes_revision === original.revision &&
    next.scenario_ref === original.scenario_ref && next.population_ref === original.population_ref &&
    next.effective_at === original.effective_at && next.stock_revision === original.stock_revision &&
    stableJson(next.planned_material_codes ?? null) === stableJson(original.planned_material_codes ?? null),
  'Gunakan revisi inventory dengan basis, populasi, UOM dan cutoff yang setara.');

  const isBalance = (row: StoredValidationRow) => row.component === 'file' || row.component === 'balance';
  const relevant = (rows: readonly StoredValidationRow[]) => rows.filter(isBalance);
  const support = (rows: readonly StoredValidationRow[]) => businessValues(rows.filter((row) => !isBalance(row)));
  const key = (row: StoredValidationRow) => stableJson([row.normalized.material_code, row.normalized.uom]);
  const previous = new Map(relevant(before).map((row) => [key(row), row]));
  const incoming = new Map(relevant(after).map((row) => [key(row), row]));
  const planned = new Set(original.planned_material_codes);
  const oldMaterials = new Set(relevant(before).map((row) => row.normalized.material_code));
  requireState(previous.size === relevant(before).length && incoming.size === relevant(after).length &&
    stableJson(support(before)) === stableJson(support(after)), 'Koreksi inventory harus mempertahankan komponen pendukung dan kunci unik.');
  const fields = source.kind === 'STOCK' ? ['system_quantity', 'available_quantity'] : ['physical_quantity', 'is_counted'];
  let changed = false;
  for (const [id, row] of previous) {
    const corrected = incoming.get(id);
    requireState(corrected && stableJson(canonicalValues(row.normalized, fields)) ===
      stableJson(canonicalValues(corrected.normalized, fields)), 'Koreksi tidak boleh menghapus material atau mengubah identitas dan UOM.');
    changed ||= stableJson(canonicalValues(row.normalized)) !== stableJson(canonicalValues(corrected.normalized));
  }
  for (const [id, row] of incoming) {
    if (previous.has(id)) continue;
    requireState(source.kind === 'COUNT' && typeof row.normalized.material_code === 'string' &&
      planned.has(row.normalized.material_code) && !oldMaterials.has(row.normalized.material_code) &&
      row.normalized.is_counted === true, 'Baris baru hanya untuk material rencana COUNT yang sebelumnya belum memiliki hasil.');
    changed = true;
  }
  requireState(changed, 'Nilai inventory yang dapat dikoreksi belum berubah.');
}

export function committedSupersession(source: PersistedBatch, replacement: PersistedBatch,
  before: readonly StoredValidationRow[], after: readonly StoredValidationRow[], rowId?: string) {
  if (source.kind === 'STOCK' || source.kind === 'COUNT') {
    assertInventorySupersession(source, replacement, before, after, rowId);
    return {};
  }
  const previous = before.find((row) => row.id === rowId);
  const [next] = after;
  requireState(previous && next && after.length === 1, 'Pilih satu baris sumber dan satu baris pengganti.');
  const oldRow = previous.normalized;
  const newRow = next.normalized;
  if (source.kind === 'EXPECTED') {
    const incoming = normalizedRowSchemas.EXPECTED.safeParse(newRow);
    requireState(incoming.success && typeof incoming.data.release_date === 'string' && oldRow.release_date == null &&
      stableJson(canonicalValues(oldRow, ['release_date'])) === stableJson(canonicalValues(newRow, ['release_date'])),
    'EXPECTED hanya menerima pengisian tanggal release yang hilang dengan requested, identitas, UOM dan kuantitas tetap.');
    return { replacementRow: next, expectedReleaseRef: incoming.data.source_ref };
  }
  if (source.kind === 'COMMITMENT') {
    const oldAt = inboundInstantMicros(String(oldRow.event_at));
    const newAt = inboundInstantMicros(String(newRow.event_at));
    requireState(oldRow.inbound_source_ref === newRow.inbound_source_ref && newRow.event_type === 'CHANGE' &&
      oldRow.event_ref !== newRow.event_ref && oldRow.promised_date !== newRow.promised_date &&
      oldAt !== null && newAt !== null && newAt > oldAt,
    'COMMITMENT membutuhkan event CHANGE baru pada inbound yang sama, dengan tanggal janji berbeda dan waktu event lebih baru.');
    return { replacementRow: next };
  }
  requireState(source.kind === 'RECEIVING' && oldRow.inbound_source_ref === newRow.inbound_source_ref &&
    oldRow.event_ref === newRow.supersedes_event_ref && oldRow.is_closing === false && newRow.is_closing === false &&
    (oldRow.closing_reference ?? null) === (newRow.closing_reference ?? null) && canReplaceReceipt({
      occurrenceAt: String(oldRow.received_at), correctionAt: oldRow.correction_event_at as string | null | undefined,
      closing: false, uom: String(oldRow.uom),
    }, {
      occurrenceAt: String(newRow.received_at), correctionAt: newRow.correction_event_at as string | null | undefined,
      closing: false, uom: String(newRow.uom),
    }), 'Receipt pengganti harus menunjuk receipt aktif dengan waktu fisik dan UOM yang sama.');
  requireState(parseQuantity(oldRow.received_quantity) !== parseQuantity(newRow.received_quantity), 'Kuantitas receipt tidak berubah.');
  return { replacementRow: next };
}

/** Call after taking the regular inbound dependency lock on the replacement. */
export async function assertCurrentInboundTarget(client: PoolClient, source: PersistedBatch,
  sourceRowId: string | null, replacementRow: StoredValidationRow | undefined) {
  if (!replacementRow || (source.kind !== 'EXPECTED' && source.kind !== 'COMMITMENT')) return;
  const values = replacementRow.normalized;
  if (source.kind === 'EXPECTED') {
    const target = await client.query(
      `SELECT 1 FROM inbound_references i WHERE i.mode='UJI' AND i.warehouse_id=$1 AND i.source_ref=$2
         AND i.source_row_id=$3 AND i.release_date IS NULL
         AND NOT EXISTS (SELECT 1 FROM inbound_release_revisions r WHERE r.inbound_id=i.id)`,
      [source.warehouse_id, values.source_ref, sourceRowId],
    );
    requireState(target.rowCount === 1, 'Tanggal release sumber sudah tersedia atau target berubah.');
    return;
  }
  const { rows: [current] } = await client.query<{ source_row_id: string }>(
    `SELECT e.source_row_id::text FROM commitment_events e JOIN inbound_references i ON i.id=e.inbound_id
     WHERE i.mode='UJI' AND i.warehouse_id=$1 AND i.source_ref=$2
     ORDER BY e.event_at DESC,(e.event_type='CHANGE') DESC,e.event_ref COLLATE "C" DESC LIMIT 1`,
    [source.warehouse_id, values.inbound_source_ref],
  );
  requireState(current?.source_row_id === sourceRowId, 'Event komitmen yang dikoreksi harus masih menjadi event efektif terakhir.');
}
