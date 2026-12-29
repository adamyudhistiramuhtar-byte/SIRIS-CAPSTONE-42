import { parseQuantity, formatQuantity, fitsStoredQuantity } from '../../shared/quantity.js';
/** Pure material-grain UJI reconciliation. The pair resolver establishes source eligibility. */
export const RECONCILIATION_RULE_VERSION = 'uji-engine/4';
export const UJI_VARIANCE_TOLERANCE = '0.000000';

export type ReconciliationStatus =
  'MATCHED' | 'DISCREPANCY' | 'COUNT_MISSING' | 'NOT_COUNTED' | 'STOCK_MISSING' | 'UOM_MISMATCH' | 'OUTSIDE_COUNT_POPULATION';

/** Kode diambil dari katalog error DOC-08; tidak ada kode baru. */
export type ReconciliationRejectCode =
  | 'WAREHOUSE_MISMATCH'
  | 'MODE_MISMATCH'
  | 'CUTOFF_MISMATCH'
  | 'CUTOFF_UNVERIFIED'
  | 'AMBIGUOUS_PAIR'
  | 'NOT_COUNTED_VALUE'
  | 'INVALID_FILE';

export interface ReconciliationContext {
  warehouse_id: string;
  mode: 'ACTUAL' | 'UJI';
  cutoff_id: string;
}

export interface StockLineInput {
  id: string;
  source_row_id?: string;
  material_id: string;
  uom: string;
  /** Desimal string numeric(20,6), misalnya "10" atau "7.250000". */
  system_quantity: string;
}

export interface CountLineInput {
  id: string;
  source_row_id?: string;
  material_id: string;
  uom: string;
  is_counted: boolean;
  /** Wajib null bila is_counted=false; wajib desimal >= 0 bila true. */
  physical_quantity: string | null;
}

export interface ReconciliationInput {
  stock: { context: ReconciliationContext; lines: readonly StockLineInput[] };
  count: { context: ReconciliationContext; lines: readonly CountLineInput[] };
  planned_material_ids?: readonly string[] | null;
  tolerance_quantity?: typeof UJI_VARIANCE_TOLERANCE;
}

/** Bentuk mengikuti DTO ReconciliationLine DOC-09. */
export interface ReconciliationLineResult {
  material_id: string;
  status: ReconciliationStatus;
  reason: string | null;
  variance: string | null;
  stock_line_id: string | null;
  count_line_id: string | null;
  stock_source_row_id: string | null;
  count_source_row_id: string | null;
  system_quantity: string | null;
  physical_quantity: string | null;
  stock_uom: string | null;
  count_uom: string | null;
}

export type ReconciliationResult =
  | { ok: true; rule_version: string; lines: ReconciliationLineResult[]; summary: ReconciliationSummary }
  | { ok: false; code: ReconciliationRejectCode; material_id?: string };

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function contextCode(
  stock: ReconciliationContext,
  count: ReconciliationContext,
): ReconciliationRejectCode | null {
  if (stock.warehouse_id !== count.warehouse_id) return 'WAREHOUSE_MISMATCH';
  if (stock.mode !== count.mode) return 'MODE_MISMATCH';
  // cutoff_id identik adalah syarat perlu, bukan bukti basis efektif (PR #14 §3).
  if (stock.cutoff_id !== count.cutoff_id) return 'CUTOFF_MISMATCH';
  // Kewenangan VERIFIED (OD-08) belum diputuskan dan ACTUAL ditahan: fail-closed.
  if (stock.mode !== 'UJI') return 'CUTOFF_UNVERIFIED';
  return null;
}

function validContext(context: ReconciliationContext): boolean {
  return (
    isText(context?.warehouse_id) &&
    isText(context?.cutoff_id) &&
    (context?.mode === 'UJI' || context?.mode === 'ACTUAL')
  );
}

interface ParsedStock {
  line: StockLineInput;
  quantity: bigint;
}

interface ParsedCount {
  line: CountLineInput;
  quantity: bigint | null;
}

type Reject = { ok: false; code: ReconciliationRejectCode; material_id?: string };

function reject(code: ReconciliationRejectCode, materialId?: string): Reject {
  return materialId === undefined
    ? { ok: false, code }
    : { ok: false, code, material_id: materialId };
}

/** Mengelompokkan per material; lebih dari satu baris pada satu sisi berarti grain ambigu. */
function indexByMaterial<T extends { line: { id: string; material_id: string } }>(
  items: T[],
): Map<string, T> | Reject {
  const byMaterial = new Map<string, T>();
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.line.id)) return reject('INVALID_FILE', item.line.material_id);
    ids.add(item.line.id);
    if (byMaterial.has(item.line.material_id))
      return reject('AMBIGUOUS_PAIR', item.line.material_id);
    byMaterial.set(item.line.material_id, item);
  }
  return byMaterial;
}

function parseStock(lines: readonly StockLineInput[]): ParsedStock[] | Reject {
  const parsed: ParsedStock[] = [];
  for (const line of lines) {
    if (!isText(line?.id) || !isText(line?.material_id) || !isText(line?.uom)) {
      return reject('INVALID_FILE', isText(line?.material_id) ? line.material_id : undefined);
    }
    // Nilai negatif diterima apa adanya; kebijakannya masih OD-05 dan tidak diputuskan di sini.
    const quantity = parseQuantity(line.system_quantity);
    if (quantity === null) return reject('INVALID_FILE', line.material_id);
    parsed.push({ line, quantity });
  }
  return parsed;
}

function parseCount(lines: readonly CountLineInput[]): ParsedCount[] | Reject {
  const parsed: ParsedCount[] = [];
  for (const line of lines) {
    if (!isText(line?.id) || !isText(line?.material_id) || !isText(line?.uom)) {
      return reject('INVALID_FILE', isText(line?.material_id) ? line.material_id : undefined);
    }
    if (typeof line.is_counted !== 'boolean') return reject('INVALID_FILE', line.material_id);
    if (!line.is_counted) {
      // Belum dihitung wajib null; nilai apa pun (termasuk "0") ditolak, tidak dibuang.
      if (line.physical_quantity !== null) return reject('NOT_COUNTED_VALUE', line.material_id);
      parsed.push({ line, quantity: null });
      continue;
    }
    const quantity = parseQuantity(line.physical_quantity);
    if (quantity === null || quantity < 0n) return reject('INVALID_FILE', line.material_id);
    parsed.push({ line, quantity });
  }
  return parsed;
}

function pairLine(
  materialId: string,
  stock: ParsedStock | undefined,
  count: ParsedCount | undefined,
  outsidePopulation: boolean,
): ReconciliationLineResult | Reject {
  const base = {
    material_id: materialId,
    stock_line_id: stock?.line.id ?? null,
    count_line_id: count?.line.id ?? null,
    stock_source_row_id: stock?.line.source_row_id ?? null,
    count_source_row_id: count?.line.source_row_id ?? null,
    system_quantity: stock ? formatQuantity(stock.quantity) : null,
    physical_quantity: count && count.quantity !== null ? formatQuantity(count.quantity) : null,
    stock_uom: stock?.line.uom ?? null,
    count_uom: count?.line.uom ?? null,
  };
  // Urutan mengikuti tabel keputusan DOC-08; sisi yang hilang tidak diisi nol.
  if (outsidePopulation) return { ...base, status: 'OUTSIDE_COUNT_POPULATION', reason: 'OUTSIDE_DECLARED_POPULATION', variance: null };
  if (!stock) return { ...base, status: 'STOCK_MISSING', reason: count ? 'NO_STOCK_ROW' : 'BOTH_OBSERVATIONS_MISSING', variance: null };
  if (!count) return { ...base, status: 'COUNT_MISSING', reason: 'NO_COUNT_ROW', variance: null };
  // UOM dibandingkan persis; alias/konversi UOM belum disetujui (A.3).
  if (stock.line.uom !== count.line.uom) return { ...base, status: 'UOM_MISMATCH', reason: 'DIFFERENT_UOM', variance: null };
  if (count.quantity === null) return { ...base, status: 'NOT_COUNTED', reason: 'NOT_OBSERVED', variance: null };
  const variance = count.quantity - stock.quantity;
  if (!fitsStoredQuantity(variance, 21)) return reject('INVALID_FILE', materialId);
  return {
    ...base,
    status: variance === 0n ? 'MATCHED' : 'DISCREPANCY',
    reason: null,
    variance: formatQuantity(variance),
  };
}

/**
 * Membandingkan satu snapshot stok dengan satu sesi hitung pada konteks yang sama.
 * Seluruh run ditolak bila konteks berbeda, ACTUAL, grain ambigu, atau ada nilai tidak sah.
 */
export function reconcile(input: ReconciliationInput): ReconciliationResult {
  if (input?.tolerance_quantity !== undefined && input.tolerance_quantity !== UJI_VARIANCE_TOLERANCE) {
    return reject('INVALID_FILE');
  }
  if (!validContext(input?.stock?.context) || !validContext(input?.count?.context)) {
    return reject('INVALID_FILE');
  }
  if (!Array.isArray(input.stock.lines) || !Array.isArray(input.count.lines)) {
    return reject('INVALID_FILE');
  }
  const contextRejection = contextCode(input.stock.context, input.count.context);
  if (contextRejection) return reject(contextRejection);

  const stockParsed = parseStock(input.stock.lines);
  if (!Array.isArray(stockParsed)) return stockParsed;
  const countParsed = parseCount(input.count.lines);
  if (!Array.isArray(countParsed)) return countParsed;

  const stockByMaterial = indexByMaterial(stockParsed);
  if (!(stockByMaterial instanceof Map)) return stockByMaterial;
  const countByMaterial = indexByMaterial(countParsed);
  if (!(countByMaterial instanceof Map)) return countByMaterial;

  const population = input.planned_material_ids ? new Set(input.planned_material_ids) : null;
  const materials = [...new Set([...stockByMaterial.keys(), ...countByMaterial.keys(), ...(population ?? [])])].sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );
  const lines: ReconciliationLineResult[] = [];
  for (const materialId of materials) {
    const line = pairLine(materialId, stockByMaterial.get(materialId), countByMaterial.get(materialId), !!population && !population.has(materialId));
    if ('ok' in line) return line;
    lines.push(line);
  }
  return { ok: true, rule_version: RECONCILIATION_RULE_VERSION, lines, summary: summarizeReconciliation(lines) };
}

interface Counts {
  comparable_material_count: number;
  variance_count: number;
  null_variance_count: number;
  not_comparable_count: number;
  missing_stock_count: number;
  missing_count_count: number;
  not_counted_count: number;
  outside_population_count: number;
}

interface Magnitudes {
  signed_net: string | null;
  absolute: string | null;
  positive: string | null;
  negative: string | null;
}

export interface ReconciliationSummary extends Counts {
  material_count: number;
  by_uom: Array<Counts & Magnitudes & { uom: string }>;
}

function emptyCounts(): Counts {
  return { comparable_material_count: 0, variance_count: 0, null_variance_count: 0, not_comparable_count: 0,
    missing_stock_count: 0, missing_count_count: 0, not_counted_count: 0, outside_population_count: 0 };
}

function countLine(counts: Counts, line: ReconciliationLineResult) {
  if (line.variance === null) counts.null_variance_count++;
  else counts.comparable_material_count++;
  if (line.status === 'DISCREPANCY') counts.variance_count++;
  if (line.status === 'UOM_MISMATCH') counts.not_comparable_count++;
  if (line.status === 'NOT_COUNTED') counts.not_counted_count++;
  if (line.status === 'OUTSIDE_COUNT_POPULATION') counts.outside_population_count++;
  if (line.status === 'STOCK_MISSING') counts.missing_stock_count++;
  if (line.status === 'COUNT_MISSING' || line.reason === 'BOTH_OBSERVATIONS_MISSING') counts.missing_count_count++;
}

function summarizeReconciliation(lines: readonly ReconciliationLineResult[]): ReconciliationSummary {
  const counts = emptyCounts();
  const units = new Map<string, { counts: Counts; positive: bigint; negative: bigint }>();
  for (const line of lines) {
    countLine(counts, line);
    // Attribute non-numeric observations to the stock UOM when one exists.
    const uom = line.stock_uom ?? line.count_uom;
    if (!uom) continue;
    const group = units.get(uom) ?? { counts: emptyCounts(), positive: 0n, negative: 0n };
    countLine(group.counts, line);
    const variance = parseQuantity(line.variance, 21);
    if (variance !== null && variance > 0n) group.positive += variance;
    if (variance !== null && variance < 0n) group.negative -= variance;
    units.set(uom, group);
  }
  return {
    ...counts, material_count: lines.length,
    by_uom: [...units.keys()].sort().map((uom) => {
      const { counts, positive, negative } = units.get(uom)!;
      const available = counts.comparable_material_count > 0;
      return { uom, ...counts,
        signed_net: available ? formatQuantity(positive - negative) : null,
        absolute: available ? formatQuantity(positive + negative) : null,
        positive: available ? formatQuantity(positive) : null,
        negative: available ? formatQuantity(negative) : null };
    }),
  };
}
