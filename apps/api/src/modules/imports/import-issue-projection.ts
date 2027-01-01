import type { ImportDataIssueDto, ImportDataIssuesDto } from '@siris/contracts';
import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError } from '../../errors/app-error.js';
import type { BusinessValidationIssue, ImportValidationResult } from '../import-validation/types.js';
import { readInventoryBasis } from '../inventory/inventory-basis.js';
import { evaluateReconciliationPair, resolveReconciliationPair } from '../reconciliation/reconciliation-pair.repository.js';
import type { PersistedBatch } from './import-staging.repository.js';

const safeFields = new Set([
  'kind', 'warehouse_id', 'mode', 'contract_version', 'cutoff_id', 'inventory_basis', 'source_reference',
  'source_ref', 'material_code', 'supplier_code', 'uom', 'requested_date', 'expected_quantity', 'release_date', 'order_date',
  'po_ref', 'line_ref', 'inspection',
  'inbound_source_ref', 'event_ref', 'event_type', 'promised_date', 'event_at', 'received_quantity', 'received_at',
  'is_closing', 'physical_delivery_ref', 'closing_reference', 'supersedes_event_ref', 'correction_event_at', 'system_quantity',
  'available_quantity', 'is_counted', 'physical_quantity', 'balance_row_number',
]);

const guidance: Record<string, readonly [string, string]> = {
  MISSING_REFERENCE: ['Referensi wajib belum tersedia.', 'Verifikasi kode dan impor referensi yang sah untuk gudang dan mode ini.'],
  MISSING_BALANCE: ['Baris saldo belum tersedia.', 'Unggah ulang paket dengan baris saldo resmi dan QTY AKHIR.'],
  WAREHOUSE_MISMATCH: ['Referensi berada di luar gudang impor.', 'Gunakan sumber yang diterbitkan untuk gudang ini.'],
  MODE_MISMATCH: ['Mode sumber tidak sesuai.', 'Gunakan sumber UJI yang diterbitkan untuk impor ini.'],
  DUPLICATE_SOURCE: ['Identitas atau konten sumber sudah digunakan.', 'Tinjau histori dan gunakan versi sumber yang sah jika diperlukan.'],
  CUTOFF_MISMATCH: ['Cutoff atau tanggal efektif tidak sesuai.', 'Cocokkan cutoff simulasi, tanggal bisnis WIB dan basis sumber.'],
  AMBIGUOUS_PAIR: ['Referensi atau UOM ambigu.', 'Perbaiki binding referensi atau pilih sumber dengan UOM yang konsisten.'],
  INVALID_CLOSING: ['Data penutupan receipt tidak sah.', 'Verifikasi status, referensi dan urutan waktu di sumber penerimaan.'],
  INVALID_CORRECTION: ['Koreksi receipt tidak memenuhi aturan histori.', 'Periksa receipt aktif, UOM dan waktu koreksi di sumber resmi.'],
  NOT_COUNTED_VALUE: ['Observasi belum dihitung membawa nilai fisik.', 'Perbaiki status observasi dan nilai pada sumber count.'],
  OPTIONAL_COMPONENT_MISSING: ['Komponen pendukung stok belum disertakan.', 'Verifikasi kelengkapan paket atau akui warning pada preview ini.'],
};

export function projectImportIssue(issue: BusinessValidationIssue, closed: boolean): ImportDataIssueDto {
  const messages = Object.hasOwn(guidance, issue.code) ? guidance[issue.code] : undefined;
  const missing = issue.code === 'MISSING_REFERENCE' || issue.code === 'MISSING_BALANCE';
  const unmatched = issue.code === 'MISSING_REFERENCE' &&
    ['source_ref', 'inbound_source_ref', 'material_code', 'supplier_code'].includes(issue.field ?? '');
  const uomMismatch = issue.field === 'uom' && ['INVALID_FILE', 'AMBIGUOUS_PAIR'].includes(issue.code);
  const action = closed ? null : issue.severity === 'WARNING' && !uomMismatch ? 'REVIEW_WARNING' : 'REVALIDATE_SOURCE';
  return {
    id: issue.id, validation_issue_id: null, code: issue.code,
    status: uomMismatch ? 'UOM_MISMATCH' : unmatched ? 'UNMATCHED' : issue.severity === 'WARNING' ? 'WARNING' : missing ? 'MISSING' : 'INVALID',
    fixable: action === 'REVALIDATE_SOURCE', action,
    component: ['file', 'balance', 'movement', 'master', 'wo', 'layout'].includes(issue.component) ? issue.component : 'file',
    row_numbers: issue.affectedRowNumbers, field: issue.field && safeFields.has(issue.field) ? issue.field : null,
    message: uomMismatch ? 'UOM sumber berbeda dari referensi atau memerlukan verifikasi.' :
      messages?.[0] ?? (issue.severity === 'WARNING' ? 'Mapping sumber memerlukan verifikasi.' : 'Struktur atau nilai sumber tidak sah.'),
    resolution: messages?.[1] ?? 'Periksa field yang ditandai dan unggah versi dari sumber yang berwenang.',
  };
}

async function inventoryComparison(client: PoolClient, batch: PersistedBatch) {
  const issues: ImportDataIssueDto[] = [];
  if (batch.status !== 'COMMITTED' || !batch.cutoff_id || (batch.kind !== 'STOCK' && batch.kind !== 'COUNT')) {
    return { issues, fingerprint: null };
  }
  const pair = await resolveReconciliationPair(client, batch.warehouse_id, batch.actor_id, { cutoffId: batch.cutoff_id });
  const stock = batch.kind === 'STOCK';
  if (!pair.ok || !pair.can_commit || batch.batch_id !== (stock ? pair.context.stock_batch_id : pair.context.count_batch_id)) {
    return { issues, fingerprint: null };
  }
  const result = await evaluateReconciliationPair(client, pair);
  if (!result.ok) return { issues, fingerprint: null };
  const positions = (await client.query<{ id: string; row_number: number; component: string }>(
    'SELECT id::text, row_number, component FROM staging_rows WHERE batch_id=$1', [batch.batch_id],
  )).rows;
  const byId = new Map(positions.map((row) => [row.id, row]));
  for (const line of result.lines) {
    if (!['UOM_MISMATCH', 'STOCK_MISSING', 'COUNT_MISSING'].includes(line.status)) continue;
    const row = byId.get((stock ? line.stock_source_row_id : line.count_source_row_id) ?? '');
    const id = stock ? line.stock_line_id : line.count_line_id;
    if (!row || !id) continue;
    const uom = line.status === 'UOM_MISMATCH';
    issues.push({ id, validation_issue_id: null, code: line.status, status: uom ? 'UOM_MISMATCH' : 'UNMATCHED',
      action: null, fixable: false, component: row.component, row_numbers: [row.row_number],
      field: uom ? 'uom' : 'material_code',
      message: uom ? 'UOM saldo dan hitung fisik berbeda.' : 'Material tidak memiliki baris pada sisi pembanding.',
      resolution: 'Periksa sumber saldo dan hasil hitung untuk basis yang sama.' });
  }
  return { issues, fingerprint: pair.pair_fingerprint };
}

/** Called only with a batch already authorized for the current source owner. */
export async function readImportIssueProjection(
  client: PoolClient,
  batch: PersistedBatch,
  revisionId: string | undefined,
  offset: number,
  limit: number,
  comparisonFingerprint?: string,
): Promise<ImportDataIssuesDto> {
  const { rows: [preview] } = await client.query<{ id: string; result: ImportValidationResult }>(
    `SELECT id::text, result FROM import_preview_revisions
     WHERE batch_id=$1 AND ($2::uuid IS NULL OR id=$2)
     ORDER BY (fingerprint=$3) DESC NULLS LAST, created_at DESC, id DESC LIMIT 1`,
    [batch.batch_id, revisionId ?? null, batch.preview_fingerprint],
  );
  if (revisionId && !preview) throw new NotFoundError('Revisi preview UJI tidak ditemukan.');

  const closed = batch.status === 'COMMITTED' || batch.status === 'CANCELLED';
  const comparison = preview ? await inventoryComparison(client, batch) : { issues: [], fingerprint: null };
  if (comparisonFingerprint && comparisonFingerprint !== comparison.fingerprint) {
    throw new ConflictError('Basis pembanding berubah. Buka halaman pertama untuk memuat ulang isu.', 'PREVIEW_STALE');
  }
  const issues = [...(preview?.result.issues ?? []).map((issue) => projectImportIssue(issue, closed)), ...comparison.issues];
  const planned = batch.kind === 'COUNT' ? readInventoryBasis(batch.metadata, batch.kind)?.planned_material_codes : undefined;
  const { rows: [schema] } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('correction_recompute_jobs') IS NOT NULL AS available",
  );
  const correctionEnabled = schema.available && batch.status === 'COMMITTED';
  const reservedTargets = correctionEnabled ? (await client.query<{ source_row_id: string | null }>(
    `SELECT source_row_id::text FROM correction_requests WHERE source_batch_id=$1 AND warehouse_id=$2 AND mode='UJI'
        AND state IN ('REQUESTED','APPROVED','APPLIED')`, [batch.batch_id, batch.warehouse_id],
  )).rows : [];
  const reserved = new Set(reservedTargets.map(({ source_row_id }) => source_row_id));
  const allowInventoryCorrection = correctionEnabled && !reserved.has(null) && !!readInventoryBasis(batch.metadata, batch.kind);
  if (preview && planned) {
    const { rows: [coverage] } = await client.query<{ missing_count: number }>(
      `SELECT count(*)::int AS missing_count FROM unnest($2::text[]) p(code)
       WHERE NOT EXISTS (
         SELECT 1 FROM staging_rows s WHERE s.batch_id=$1 AND s.normalized_payload->>'material_code'=p.code
       )`, [batch.batch_id, planned],
    );
    if (coverage.missing_count) issues.push({
      id: preview.id, validation_issue_id: null, code: 'COUNT_MISSING', status: 'MISSING',
      action: !closed ? 'REVALIDATE_SOURCE' : allowInventoryCorrection ? 'REQUEST_CORRECTION' : null,
      fixable: !closed || allowInventoryCorrection,
      component: 'file', row_numbers: [], field: 'material_code', message: `${coverage.missing_count} material dalam populasi belum memiliki baris count.`,
      resolution: 'Cocokkan populasi rencana dengan sumber hitung dan unggah revisi jika perlu.',
    });
  }
  const items = issues.slice(offset, offset + limit);
  if (items.length) {
    const { rows: stored } = await client.query<{ id: string; issue_key: string }>(
      'SELECT id::text, issue_key FROM validation_issues WHERE batch_id=$1 AND issue_key=ANY($2::text[])',
      [batch.batch_id, items.map((item) => item.id)],
    );
    const issueIds = new Map(stored.map((issue) => [issue.issue_key, issue.id]));
    for (const item of items) item.validation_issue_id = issueIds.get(item.id) ?? null;
  }
  let rowsRemaining = false;
  if (preview && (batch.kind === 'COUNT' || batch.kind === 'EXPECTED') && offset + limit >= issues.length) {
    const { rows } = await client.query<{ id: string; row_number: number; component: string }>(
      `SELECT s.id::text, s.row_number, s.component FROM staging_rows s
       WHERE s.batch_id=$1 AND (($4::text='COUNT' AND s.normalized_payload->'is_counted'='false'::jsonb
         AND s.normalized_payload->'physical_quantity'='null'::jsonb)
         OR ($4='EXPECTED' AND s.normalized_payload->>'release_date' IS NULL))
       ORDER BY s.component, s.row_number, s.id LIMIT $3 OFFSET $2`,
      [batch.batch_id, Math.max(0, offset - issues.length), limit - items.length + 1, batch.kind],
    );
    rowsRemaining = rows.length > limit - items.length;
    for (const row of rows.slice(0, limit - items.length)) {
      const isCount = batch.kind === 'COUNT';
      const canRequest = isCount ? allowInventoryCorrection : correctionEnabled && !reserved.has(row.id);
      items.push({ id: row.id, validation_issue_id: null, code: isCount ? 'NOT_COUNTED' : 'RELEASE_MISSING',
        status: isCount ? 'NOT_COUNTED' : 'MISSING', fixable: !closed || canRequest, component: row.component,
        action: !closed ? 'REVALIDATE_SOURCE' : canRequest ? 'REQUEST_CORRECTION' : null,
        row_numbers: [row.row_number], field: isCount ? 'physical_quantity' : 'release_date',
        message: isCount ? 'Baris belum dihitung.' : 'Tanggal release belum tersedia pada sumber ini.',
        resolution: isCount ? 'Gunakan hasil hitung berwenang saat data tersedia.' : 'Gunakan ekspor berwenang yang memuat tanggal release.' });
    }
  }
  const requestedRows = items.flatMap((item) => item.row_numbers.map((position) => ({ component: item.component, position })));
  if (requestedRows.length) {
    const { rows } = await client.query<{ row_id: string; position: number; component: string; sheet_index: number | null; physical_row: number | null }>(
      `SELECT s.id::text AS row_id, s.row_number AS position, s.component,
          CASE WHEN s.raw_payload#>>'{source_position,sheet_index}'='1' THEN 1 END AS sheet_index,
          CASE WHEN s.raw_payload#>>'{source_position,physical_row}' ~ '^[1-9][0-9]{0,8}$'
            THEN (s.raw_payload#>>'{source_position,physical_row}')::int END AS physical_row
       FROM staging_rows s WHERE s.batch_id=$1 AND EXISTS (
         SELECT 1 FROM jsonb_to_recordset($2::jsonb) p(component text,position int)
         WHERE s.component=p.component AND s.row_number=p.position
       )`, [batch.batch_id, JSON.stringify(requestedRows)],
    );
    const lineage = new Map(rows.map(({ component, position, ...source }) => [`${component}:${position}`, source]));
    for (const item of items) item.source_rows = item.row_numbers.flatMap((position) => {
      const source = lineage.get(`${item.component}:${position}`);
      return source ? [source] : [];
    });
  }
  return {
    batch_id: batch.batch_id, preview_revision_id: preview?.id ?? null, kind: batch.kind,
    warehouse_id: batch.warehouse_id, mode: 'UJI', source_reference: batch.source_reference, owner_id: batch.actor_id,
    comparison_fingerprint: comparison.fingerprint,
    items, next_offset: offset + limit < issues.length || rowsRemaining ? offset + limit : null,
  };
}
