import { ApiClientError } from '../api/client';

const businessLabels: Record<string, string> = {
  UNKNOWN: 'Belum diketahui',
  UNAVAILABLE: 'Belum tersedia',
  UNSUPPORTED_UOM: 'Satuan tidak didukung',
  MISSING_COMMITMENT: 'Janji supplier belum tersedia',
  MISSING_RELEASE_DATE: 'Tanggal rilis belum tersedia',
  MISSING_FINAL_ARRIVAL_DATE: 'Waktu kedatangan fisik belum tersedia',
  MISSING_ARRIVAL_DATE: 'Waktu kedatangan fisik belum tersedia',
  MISSING_PHYSICAL_COMPLETION: 'Waktu penyelesaian pengiriman fisik belum terverifikasi',
  NO_ELIGIBLE_DATA: 'Belum ada data yang memenuhi syarat',
  NO_VALID_COMMITMENT_HISTORY: 'Histori janji yang sah belum tersedia',
  UOM_MISMATCH: 'Satuan berbeda',
  MATERIAL_MISSING: 'Referensi material belum tersedia',
  SYNTHETIC_FIXTURE: 'Waktu dari simulasi UJI',
  DOCUMENTED_UJI: 'Bukti kedatangan fisik UJI',
  PAIR_NOT_FOUND: 'Pasangan stok dan hasil hitung belum tersedia',
  PAIR_REVISION_MISMATCH: 'Revisi stok dan hasil hitung berbeda',
  CUTOFF_MISMATCH: 'Tanggal acuan stok dan hasil hitung berbeda',
  SOURCE_SUPERSEDED: 'Sumber sudah digantikan oleh revisi baru',
  RECOMPUTE_FAILED: 'Perhitungan ulang gagal',
  INBOUND_TARGET_UNAVAILABLE: 'Pesanan untuk perhitungan ulang belum tersedia',
  ATTEMPT_LIMIT: 'Batas percobaan tercapai',
  UNKNOWN_PLANNED_POPULATION: 'Daftar material rencana hitung belum tersedia',
  NO_COMMITTED_RUN: 'Hasil rekonsiliasi belum disimpan',
  NO_COMPLETE_PAIR: 'Pasangan sumber belum lengkap',
  AMBIGUOUS_GRAIN: 'Identitas material pada sumber ambigu',
  INELIGIBLE_BASIS: 'Basis perbandingan belum memenuhi syarat',
  RULE_VERSION_UNAVAILABLE: 'Versi aturan belum tersedia',
  PINNED_UJI_REVISIONS: 'Revisi UJI tercatat',
  LEGACY_UNVERIFIED: 'Riwayat lama belum terverifikasi',
  READY: 'Siap diunduh',
  FAILED: 'Finalisasi gagal',
  PENDING_FINALIZE: 'Menunggu finalisasi',
  MISSING_DELIVERY_TIME: 'Waktu pengiriman fisik belum tersedia',
  ZERO_DENOMINATOR: 'Belum ada populasi yang memenuhi syarat',
  NOT_COMPARABLE: 'Jumlah tidak dapat dibandingkan',
  CLOSING_PROXY: 'Penutupan administratif (proksi UJI)',
  CLOSING_BUSINESS_DATE: 'Tanggal penutupan administratif',
  PHYSICAL_COMPLETION_DATE: 'Tanggal penyelesaian fisik',
  REQUESTED_BUSINESS_DATE: 'Tanggal kebutuhan',
  COMMITMENT_EVENT_BUSINESS_DATE: 'Tanggal kejadian perubahan janji',
  CUTOFF_BUSINESS_DATE: 'Tanggal cutoff',
  SCOPED_COMMITTED_UJI: 'Data UJI tersimpan pada gudang aktif',
  SUPERSEDED_SOURCE: 'Revisi sumber sebelumnya',
  NO_CANONICAL_RUN: 'Run kanonik belum tersedia',
  AMBIGUOUS_PAIR: 'Pasangan sumber ambigu',
  SHORT: 'Jumlah kurang',
  OVER: 'Jumlah lebih',
  MATCH: 'Jumlah sesuai',
  PENDING: 'Dalam proses',
  OPEN: 'Terbuka',
  FINAL: 'Ditutup',
};

export function businessLabel(value: string | null | undefined): string {
  return value ? businessLabels[value] ?? value : 'Belum tersedia';
}

export function evidenceStatusTone(status: string): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'READY') return 'success';
  if (status === 'FAILED') return 'danger';
  if (status === 'PENDING_FINALIZE') return 'warning';
  return 'neutral';
}

export function businessReadError(cause: unknown, context: string): string {
  if (cause instanceof ApiClientError) {
    if (cause.statusCode === 403) return `Akses ${context} ditolak untuk gudang atau peran ini.`;
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melanjutkan.';
    if (cause.statusCode === 404) return 'Referensi tidak ditemukan pada gudang aktif.';
    if (['STALE_VERSION', 'STATE_CONFLICT', 'PREVIEW_CHANGED', 'REPORT_PREVIEW_STALE'].includes(cause.code)) {
      return `${cause.message} Muat ulang dan tinjau data terkini sebelum melanjutkan.`;
    }
    if (['SOURCE_NOT_AVAILABLE', 'MODE_NOT_ENABLED'].includes(cause.code)) return cause.message;
    return `${cause.message} (${cause.code})`;
  }
  return `${context} belum dapat dimuat. Periksa koneksi lalu coba lagi.`;
}

export function inboundHistoryLink(item: { inbound_id: string; source_ref?: string | null }, warehouseId: string | null, asOf?: string) {
  return { path: '/inbound/history', query: {
    inbound_id: item.inbound_id, source_ref: item.source_ref ?? undefined, warehouse_id: warehouseId ?? undefined, as_of: asOf,
  } };
}
