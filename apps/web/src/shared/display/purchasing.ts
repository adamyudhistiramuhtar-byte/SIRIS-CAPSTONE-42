import type { RecommendationDetail, SupplierAction, SupplierChannel, SupplierIssue } from '../api/purchasing-contracts';

export const SUPPLIER_ISSUES: Record<SupplierIssue, string> = {
  DELIVERY_DELAY: 'Keterlambatan penerimaan final',
  QUANTITY_MISMATCH: 'Ketidaksesuaian jumlah final',
  DAMAGE: 'Kerusakan barang',
};

export const SUPPLIER_CHANNELS: Record<SupplierChannel, string> = {
  PHONE: 'Telepon', EMAIL: 'Email', MEETING: 'Pertemuan', OTHER: 'Saluran lain',
};

export const SUPPLIER_ACTIONS: Record<SupplierAction, string> = {
  ASSIGN: 'Tetapkan penanggung jawab',
  CONTACT: 'Catat Komunikasi Supplier',
  REQUEST_RESPONSE: 'Tandai menunggu tanggapan pemasok',
  RESUME: 'Lanjutkan investigasi',
  START_RESOLUTION: 'Mulai penyelesaian',
  SUBMIT_REVIEW: 'Ajukan penyelesaian untuk verifikasi',
};

export const SUPPLIER_HISTORY: Record<string, string> = {
  ...SUPPLIER_ACTIONS, OPEN: 'Kasus dibuka', RECORD_SUPPLIER_FOLLOW_UP: 'Komunikasi pemasok dicatat',
  SUBMIT_REVIEW: 'Penyelesaian diajukan untuk verifikasi', RESOLVE: 'Penyelesaian terverifikasi',
  RETURN_TO_INVESTIGATION: 'Dikembalikan untuk investigasi', DAMAGE_REPORT: 'Kerusakan dilaporkan',
  DAMAGE_REVISE: 'Laporan kerusakan direvisi', DISPOSITION: 'Keputusan disposisi dicatat',
  EXECUTE_DISPOSITION: 'Pelaksanaan fisik dicatat', VERIFY_DAMAGE: 'Verifikasi fisik dicatat', RETURN_TRACK: 'Status retur diperbarui',
  VERIFY_PHYSICAL: 'Verifikasi fisik dicatat', ADDITION: 'Penambahan barang',
};

export const RECOMMENDATION_ACTIONS: Record<RecommendationDetail['actions'][number]['action'], string> = {
  ASSIGN: 'Ditugaskan oleh Management', START: 'Pengerjaan dimulai', SUBMIT_RESOLUTION: 'Hasil diajukan untuk diperiksa',
  VERIFY: 'Hasil diterima oleh Management', RETURN: 'Dikembalikan oleh Management untuk perbaikan',
};

export const SUPPLIER_METRIC_LABELS: Record<string, string> = {
  OTD_R: 'Ketepatan pengiriman terhadap jadwal kebutuhan',
  OTD_C: 'Ketepatan pengiriman terhadap janji efektif pemasok',
  QMR: 'Tingkat ketidaksesuaian jumlah',
  QUANTITY_MISMATCH_RATE: 'Tingkat ketidaksesuaian jumlah',
  S_FILL: 'Pemenuhan pesanan pemasok',
  S_LEAD: 'Waktu tunggu pengiriman',
  S_CHANGE: 'Perubahan janji pemasok',
  DEFECT_RATE: 'Tingkat barang cacat',
};
