import type { RecommendationDetail, SupplierAction, SupplierChannel, SupplierIssue } from '../api/purchasing-contracts';

export const SUPPLIER_ISSUES: Record<SupplierIssue, string> = {
  DELIVERY_DELAY: 'Keterlambatan penerimaan yang ditutup',
  QUANTITY_MISMATCH: 'Selisih jumlah saat pesanan ditutup',
  DAMAGE: 'Kerusakan barang',
};

export const SUPPLIER_CHANNELS: Record<SupplierChannel, string> = {
  PHONE: 'Telepon', EMAIL: 'Email', MEETING: 'Pertemuan', OTHER: 'Cara lain',
};

export const SUPPLIER_ACTIONS: Record<SupplierAction, string> = {
  ASSIGN: 'Tetapkan penanggung jawab',
  CONTACT: 'Catat Komunikasi dengan Pemasok',
  REQUEST_RESPONSE: 'Tandai menunggu tanggapan pemasok',
  RESUME: 'Lanjutkan pemeriksaan',
  START_RESOLUTION: 'Mulai penyelesaian',
  SUBMIT_REVIEW: 'Ajukan penyelesaian untuk verifikasi',
};

export const SUPPLIER_HISTORY: Record<string, string> = {
  ...SUPPLIER_ACTIONS, OPEN: 'Kasus dibuka', RECORD_SUPPLIER_FOLLOW_UP: 'Komunikasi pemasok dicatat',
  SUBMIT_REVIEW: 'Penyelesaian diajukan untuk verifikasi', RESOLVE: 'Penyelesaian terverifikasi',
  RETURN_TO_INVESTIGATION: 'Dikembalikan untuk pemeriksaan masalah', DAMAGE_REPORT: 'Kerusakan dilaporkan',
  DAMAGE_REVISE: 'Laporan kerusakan direvisi', DISPOSITION: 'Keputusan penanganan barang dicatat',
  EXECUTE_DISPOSITION: 'Pelaksanaan fisik dicatat', VERIFY_DAMAGE: 'Verifikasi fisik dicatat', RETURN_TRACK: 'Status pengembalian diperbarui',
  VERIFY_PHYSICAL: 'Verifikasi fisik dicatat', ADDITION: 'Penambahan barang',
};

export const RECOMMENDATION_ACTIONS: Record<RecommendationDetail['actions'][number]['action'], string> = {
  ASSIGN: 'Ditugaskan oleh Manajemen', START: 'Pengerjaan dimulai', SUBMIT_RESOLUTION: 'Hasil diajukan untuk diperiksa',
  VERIFY: 'Hasil diterima oleh Manajemen', RETURN: 'Dikembalikan oleh Manajemen untuk perbaikan',
};

export const SUPPLIER_METRIC_LABELS: Record<string, string> = {
  OTD_R: 'Tepat Waktu sesuai Kebutuhan',
  OTD_C: 'Tepat Waktu sesuai Janji Pemasok',
  QMR: 'Ketidaksesuaian Jumlah Barang',
  QUANTITY_MISMATCH_RATE: 'Ketidaksesuaian Jumlah Barang',
  S_FILL: 'Pemenuhan Pesanan',
  S_LEAD: 'Rata-rata Lama Pengiriman',
  S_CHANGE: 'Perubahan Jadwal Pengiriman',
  DEFECT_RATE: 'Persentase Barang Rusak',
};
