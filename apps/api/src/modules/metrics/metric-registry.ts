export const SUPPLIER_EVALUATION_VERSION = 'uji-supplier-evaluation/6';
export const INVENTORY_EVALUATION_VERSION = 'uji-inventory-evaluation/6';

type MetricDefinition = {
  definition: string;
  source_reference: string;
  grain: string;
  population: string;
  cohort_anchor: string;
  eligibility: string;
  exclusions: readonly string[];
  numerator: string | null;
  denominator: string | null;
  aggregation: string;
  unit: 'PERCENT' | 'DAYS' | 'COUNT' | 'QUANTITY_BY_UOM';
  tolerance: string | null;
  status: 'VERIFIED_UJI' | 'BLOCKED_SOURCE' | 'PARTIAL_UJI';
};

const timeLimit = 'Penerimaan final positif dengan referensi bukti kedatangan fisik UJI';
const finalQuantity = 'FINAL, expected positif dan penerimaan aktif sebanding';
const approvedFormula = 'DOC-03, definisi metrik SRC-09 §6.6';
const candidateMetrics = {
  OTD_R: { definition: 'Ketepatan terhadap tanggal kebutuhan', source_reference: approvedFormula + ', OD-06',
    grain: 'Inbound line/schedule', population: 'FINAL yang memiliki bukti completion dan tanggal kebutuhan',
    cohort_anchor: 'PHYSICAL_COMPLETION_DATE', eligibility: timeLimit, exclusions: ['OPEN_NOT_FINAL','MISSING_PHYSICAL_COMPLETION','MISSING_REQUESTED_DATE'],
    numerator: 'Completion pada atau sebelum requested date', denominator: 'FINAL eligible untuk R',
    aggregation: 'Rasio atas total record', unit: 'PERCENT', tolerance: null, status: 'VERIFIED_UJI' },
  OTD_C: { definition: 'Ketepatan terhadap janji efektif sebelum completion', source_reference: approvedFormula + ', OD-06',
    grain: 'Inbound line/schedule', population: 'FINAL yang memiliki bukti completion dan komitmen yang sah',
    cohort_anchor: 'PHYSICAL_COMPLETION_DATE', eligibility: timeLimit, exclusions: ['OPEN_NOT_FINAL','MISSING_PHYSICAL_COMPLETION','NO_COMMITMENT'],
    numerator: 'Completion pada atau sebelum effective commitment', denominator: 'FINAL eligible untuk C',
    aggregation: 'Rasio atas total record', unit: 'PERCENT', tolerance: null, status: 'VERIFIED_UJI' },
  QUANTITY_MISMATCH_RATE: { definition: 'Proporsi inbound FINAL dengan ketidaksesuaian kuantitas', source_reference: approvedFormula,
    grain: 'Inbound line/schedule', population: 'FINAL pada periode closing UJI',
    cohort_anchor: 'CLOSING_BUSINESS_DATE', eligibility: finalQuantity,
    exclusions: ['OPEN_NOT_FINAL','ZERO_EXPECTED_QUANTITY','NO_RECEIPTS','UOM_NOT_COMPARABLE','INVALID_RECEIPT'],
    numerator: 'SHORT dan OVER', denominator: 'Inbound FINAL dengan kuantitas eligible', aggregation: 'Rasio atas total record',
    unit: 'PERCENT', tolerance: '0', status: 'VERIFIED_UJI' },
  S_FILL: { definition: 'Pemenuhan kuantitas dengan cap sebesar expected per inbound', source_reference: approvedFormula,
    grain: 'Supplier + material + UOM', population: 'Inbound FINAL dalam grup pada periode closing UJI',
    cohort_anchor: 'CLOSING_BUSINESS_DATE', eligibility: finalQuantity + ' dan identitas grup lengkap',
    exclusions: ['ZERO_EXPECTED_QUANTITY','NO_RECEIPTS','UOM_NOT_COMPARABLE','INVALID_RECEIPT','MISSING_REFERENCE'],
    numerator: 'Σ min(active received,expected)', denominator: 'Σ expected pada record eligible',
    aggregation: 'Rasio weighted quantity dalam grup', unit: 'PERCENT', tolerance: '0', status: 'VERIFIED_UJI' },
  S_LEAD: { definition: 'Rata-rata hari kalender dari release ke completion', source_reference: approvedFormula + ', OD-06',
    grain: 'Inbound line/schedule', population: 'FINAL dengan release dan completion sah', cohort_anchor: 'PHYSICAL_COMPLETION_DATE',
    eligibility: timeLimit + ' dan completion tidak sebelum release',
    exclusions: ['OPEN_NOT_FINAL','MISSING_PHYSICAL_COMPLETION','MISSING_RELEASE_DATE','INVALID_DATE_ORDER'],
    numerator: 'Jumlah hari kalender untuk mean', denominator: 'Jumlah record FINAL eligible',
    aggregation: 'Mean hari kalender dalam Asia/Jakarta', unit: 'DAYS', tolerance: null, status: 'VERIFIED_UJI' },
  S_CHANGE: { definition: 'Jumlah CHANGE sah yang terlihat dalam periode', source_reference: approvedFormula,
    grain: 'Event CHANGE per inbound', population: 'Event pada inbound scoped, OPEN atau FINAL',
    cohort_anchor: 'COMMITMENT_EVENT_BUSINESS_DATE', eligibility: 'Histori canonical dengan INITIAL sah dan CHANGE terlihat pada as_of',
    exclusions: ['INVALID_COMMITMENT_SEQUENCE','NO_VALID_COMMITMENT_HISTORY','AFTER_CLOSING','OUTSIDE_PERIOD'],
    numerator: null, denominator: null, aggregation: 'Hitung event unik per inbound', unit: 'COUNT', tolerance: null, status: 'VERIFIED_UJI' },
  I_VAR: { definition: 'Selisih per pasangan material, dengan magnitudo per UOM', source_reference: approvedFormula + ', Phase 4',
    grain: 'Material pada cutoff', population: 'Pasangan run UJI aktif yang unik',
    cohort_anchor: 'CUTOFF_BUSINESS_DATE', eligibility: 'Baris numeric comparable dengan COUNT sah',
    exclusions: ['INVALID_PAIR','COUNT_MISSING','STOCK_MISSING','NOT_COUNTED','UOM_MISMATCH','OUTSIDE_COUNT_POPULATION'],
    numerator: null, denominator: null, aggregation: 'Physical − system, net/abs/positif/negatif per UOM',
    unit: 'QUANTITY_BY_UOM', tolerance: '0', status: 'VERIFIED_UJI' },
  I_EXACT: { definition: 'Proporsi perbandingan valid yang MATCHED', source_reference: approvedFormula,
    grain: 'Material pada cutoff', population: 'Perbandingan valid dari pasangan kanonik',
    cohort_anchor: 'CUTOFF_BUSINESS_DATE', eligibility: 'Perbandingan numeric dari run UJI eligible',
    exclusions: ['INVALID_PAIR','NO_COMPARABLE_OBSERVATIONS'], numerator: 'MATCHED', denominator: 'Pasangan valid',
    aggregation: 'Rasio atas total pasangan valid', unit: 'PERCENT', tolerance: '0', status: 'VERIFIED_UJI' },
  I_COVER: { definition: 'Proporsi item snapshot dalam cakupan yang mempunyai pasangan valid', source_reference: approvedFormula + ', V2 §inventory',
    grain: 'Item snapshot pada cutoff', population: 'Item STOCK dalam populasi COUNT yang dideklarasikan',
    cohort_anchor: 'CUTOFF_BUSINESS_DATE', eligibility: 'Run UJI eligible dan populasi COUNT diketahui',
    exclusions: ['INVALID_PAIR','UNKNOWN_PLANNED_POPULATION','OUTSIDE_COUNT_POPULATION'],
    numerator: 'Pasangan valid dalam cakupan', denominator: 'Item snapshot dalam cakupan COUNT',
    aggregation: 'Rasio atas jumlah item snapshot yang scoped, perbandingan valid boleh nol', unit: 'PERCENT',
    tolerance: '0', status: 'VERIFIED_UJI' },
  I_REPEAT: { definition: 'Material berselisih pada minimal dua cutoff berbeda', source_reference: approvedFormula + ', V2 §inventory',
    grain: 'Material longitudinal dengan unit dan basis konsisten', population: 'Material comparable pada ≥2 cutoff UJI eligible',
    cohort_anchor: 'CUTOFF_BUSINESS_DATE', eligibility: 'Material dan UOM sama dalam populasi dan skenario sebanding',
    exclusions: ['INVALID_PAIR','NO_LONGITUDINAL_COMPARISON','INCOMPATIBLE_BASIS_OR_UOM'],
    numerator: null, denominator: null, aggregation: 'Hitung material unik dengan ≥2 cutoff distinct berstatus DISCREPANCY',
    unit: 'COUNT', tolerance: '0', status: 'VERIFIED_UJI' },
} as const satisfies Record<string, MetricDefinition>;

export type MetricCode = keyof typeof candidateMetrics;
const inventoryCodes: ReadonlySet<MetricCode> = new Set(['I_VAR','I_EXACT','I_COVER','I_REPEAT']);

export function metricDefinition(code: MetricCode) {
  return {
    metric_code: code,
    ...candidateMetrics[code],
    data_status: 'UJI' as const,
    rules_version: inventoryCodes.has(code) ? INVENTORY_EVALUATION_VERSION : SUPPLIER_EVALUATION_VERSION,
    rounding: 'Nilai exact disimpan sebagai desimal atau hitungan. Persentase ditampilkan sebagai angka JSON.',
    insufficient_data: 'Value null ketika denominator nol atau populasi tidak dapat diverifikasi',
  };
}

export function metricDefinitions(domain: 'supplier' | 'inventory') {
  return (Object.keys(candidateMetrics) as MetricCode[])
    .filter((code) => inventoryCodes.has(code) === (domain === 'inventory')).map(metricDefinition);
}

export function ratioPercent(numerator: bigint, denominator: bigint): number | null {
  if (denominator === 0n) return null;
  const scale = 10n ** 12n;
  return Number((numerator * 100n * scale + denominator / 2n) / denominator) / Number(scale);
}
