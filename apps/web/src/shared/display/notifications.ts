import type { NotificationDto } from '../api/phase10-contracts';

export const targetLabels: Record<NotificationDto['target_type'], string> = {
  ADMIN_ACCOUNT: 'Administrasi akun',
  RECOMMENDATION: 'Rekomendasi tindak lanjut',
  KPI_POLICY: 'Pengaturan penilaian pemasok',
  CORRECTION: 'Koreksi data',
  RECONCILIATION_RUN: 'Perbandingan stok',
  DAMAGE_REPORT: 'Barang rusak',
  INBOUND_SUMMARY: 'Ringkasan penerimaan',
  DISCREPANCY_CASE: 'Selisih Stok',
  SUPPLIER_CASE: 'Masalah pemasok',
  WORK_ORDER_REFERENCE: 'Data Kebutuhan Bahan Produksi',
  INBOUND_UPDATE: 'Pesanan masuk',
};

const actionLabels: Record<string, string> = {
  IMPORT_COMMIT_STOCK: 'Data stok sistem tersimpan',
  IMPORT_COMMIT_COUNT: 'Hasil hitung fisik tersimpan',
  IMPORT_COMMIT_EXPECTED: 'Rujukan pesanan masuk tersimpan',
  IMPORT_COMMIT_COMMITMENT: 'Janji pemasok tersimpan',
  IMPORT_COMMIT_RECEIVING: 'Penerimaan tersimpan',
  CORRECTION_REQUEST: 'Koreksi diajukan',
  CORRECTION_REVIEW: 'Keputusan koreksi tercatat',
  CORRECTION_CANCEL: 'Koreksi dibatalkan',
  CORRECTION_APPLY: 'Revisi hasil koreksi diterapkan',
  CORRECTION_RECOMPUTE: 'Hasil koreksi diperbarui',
  CASE_DAMAGE_REPORT: 'Kerusakan dilaporkan',
  CASE_DAMAGE_VERIFY: 'Hasil verifikasi kerusakan tersimpan',
  CASE_DISPOSITION_DECIDE: 'Pembelian menetapkan keputusan penanganan',
  CASE_DISPOSITION_EXECUTE: 'Keputusan penanganan dilaksanakan',
  CASE_RETURN_TRACK: 'Status pengembalian diperbarui',
  CASE_CREATE: 'Masalah pemasok dibuka',
  CASE_ACTION: 'Tindak lanjut kasus tercatat',
  RECOMMENDATION_ASSIGN: 'Manajemen memberi penugasan tindak lanjut',
  RECOMMENDATION_RESPOND: 'Pengerjaan penugasan diperbarui',
  RECOMMENDATION_VERIFY: 'Manajemen mencatat hasil pemeriksaan penugasan',
  KPI_PROPOSE: 'Usulan pengaturan penilaian menunggu pemeriksaan',
  KPI_DECIDE: 'Keputusan aturan penilaian tersedia',
};

export function noticeTitle(notice: NotificationDto): string {
  return actionLabels[notice.message_code] ?? `Pembaruan ${(targetLabels[notice.target_type] ?? 'data').toLocaleLowerCase('id-ID')}`;
}

export function noticeAdvice(category: string): string {
  switch (category) {
    case 'delivery_delay': return 'Periksa tanggal penutupan dan jadwal pemasok. Waktu kedatangan fisik dinilai terpisah.';
    case 'quantity_mismatch': return 'Bandingkan jumlah yang dipesan dan diterima saat pesanan ditutup.';
    case 'open_overdue': return 'Pesanan masih berjalan setelah batas kebutuhan. Periksa jadwal pengiriman terbaru.';
    default: return 'Buka riwayat pesanan untuk memeriksa perubahan terakhir.';
  }
}
