import { SUPPLIER_METRIC_LABELS } from './purchasing';

export const MANAGEMENT_METRIC_LABELS: Record<string, string> = {
  ...SUPPLIER_METRIC_LABELS,
  I_VAR: 'Selisih Stok',
  I_EXACT: 'Akurasi Stok',
  I_COVER: 'Cakupan Hitung Fisik',
  I_REPEAT: 'Barang dengan Selisih Berulang',
};

export const KPI_POLICY_METRIC_BASIS: Record<string, string> = {
  OTD_R: 'Ketepatan penyelesaian fisik terhadap batas waktu barang dibutuhkan pada penerimaan yang memenuhi syarat.',
  OTD_C: 'Ketepatan penyelesaian fisik terhadap janji pengiriman yang berlaku pada penerimaan yang memenuhi syarat.',
  QUANTITY_MISMATCH_RATE: 'Persentase pesanan ditutup dengan jumlah berbeda. Penilaian memakai persentase yang sesuai.',
  S_FILL: 'Pemenuhan jumlah untuk kelompok pemasok, barang, dan satuan yang sebanding.',
  S_LEAD: 'Waktu sejak pesanan dilepas hingga barang selesai diterima. Target dinyatakan dalam hari.',
  S_CHANGE: 'Jumlah perubahan janji yang memenuhi syarat. Target dinyatakan dalam kejadian.',
  DEFECT_RATE: 'Penilaian cacat memerlukan sumber kualitas yang disetujui. Nilai belum tersedia tanpa sumber tersebut.',
};

export function metricLabel(value?: string | null): string {
  const key = value?.toUpperCase().replace(/-/g, '_');
  return key && Object.prototype.hasOwnProperty.call(MANAGEMENT_METRIC_LABELS, key)
    ? MANAGEMENT_METRIC_LABELS[key] : 'Indikator belum dikenali';
}

export function categoryName(code?: string | null) {
  if (!code) return 'Belum tersedia';
  const names: Record<string, string> = { LOW: 'Rendah', HIGH: 'Tinggi', MEDIUM: 'Sedang', GOOD: 'Baik', POOR: 'Kurang', EXCELLENT: 'Sangat baik' };
  return names[code] ?? code.replace(/_/g, ' ');
}
