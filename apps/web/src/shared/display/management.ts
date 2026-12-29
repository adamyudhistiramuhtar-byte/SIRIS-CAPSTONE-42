import { SUPPLIER_METRIC_LABELS } from './purchasing';

export const MANAGEMENT_METRIC_LABELS: Record<string, string> = {
  ...SUPPLIER_METRIC_LABELS,
  I_VAR: 'Selisih stok',
  I_EXACT: 'Akurasi kecocokan stok',
  I_COVER: 'Cakupan hitung fisik',
  I_REPEAT: 'Selisih stok berulang',
};

export const KPI_POLICY_METRIC_BASIS: Record<string, string> = {
  OTD_R: 'Ketepatan penyelesaian fisik terhadap tanggal kebutuhan pada penerimaan yang memenuhi syarat.',
  OTD_C: 'Ketepatan penyelesaian fisik terhadap janji efektif pada penerimaan yang memenuhi syarat.',
  QUANTITY_MISMATCH_RATE: 'Ketidaksesuaian kuantitas pada penerimaan final yang dapat dibandingkan. Skor memakai bagian yang sesuai.',
  S_FILL: 'Pemenuhan kuantitas untuk kelompok pemasok, material, dan satuan yang sebanding.',
  S_LEAD: 'Waktu tunggu dari rilis hingga penyelesaian fisik. Target dinyatakan dalam hari.',
  S_CHANGE: 'Jumlah perubahan janji yang memenuhi syarat. Target dinyatakan dalam kejadian.',
  DEFECT_RATE: 'Penilaian cacat memerlukan sumber kualitas yang disetujui. Nilai belum tersedia tanpa sumber tersebut.',
};
