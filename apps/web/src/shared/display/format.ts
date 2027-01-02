import { ROLE_LABELS } from './navigation';
const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function jakartaParts(date: Date): { year: string; month: string; day: string; hour: string; minute: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const byType: Record<string, string> = {};
  for (const part of parts) byType[part.type] = part.value;
  return {
    year: byType.year,
    month: byType.month,
    day: byType.day,
    hour: byType.hour === '24' ? '00' : byType.hour,
    minute: byType.minute,
  };
}

function monthName(month: string): string {
  return MONTHS_ID[Number(month) - 1] ?? month;
}

/** Validate a calendar date without shifting it into the browser's time zone. */
export function readBusinessDate(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : '';
}

/** Tanggal kalender Indonesia, contoh: `14 Des 2026`. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) return `${Number(dateOnly[3])} ${monthName(dateOnly[2])} ${dateOnly[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = jakartaParts(date);
  return `${Number(parts.day)} ${monthName(parts.month)} ${parts.year}`;
}

export function formatStockPeriod(date?: string | null, time?: string | null): string {
  if (!date) return 'Periode belum tercatat';
  return time ? `${formatDate(date)} · ${time} WIB` : formatDate(date);
}

/** Tanggal dan jam Indonesia, contoh: `14 Des 2026 · 09.30 WIB`. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = jakartaParts(date);
  return `${Number(parts.day)} ${monthName(parts.month)} ${parts.year} · ${parts.hour}.${parts.minute} WIB`;
}

export function formatNumber(value: number | string | null | undefined, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || value === '') return '—';
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits }).format(number);
}

/** Preserve persisted decimal digits through presentation, including values above MAX_SAFE_INTEGER. */
export function formatQuantity(
  value: number | string | null | undefined,
  uom?: string | null,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const match = typeof value === 'string' ? /^(-?)(\d+)(?:\.(\d+))?$/.exec(value) : null;
  const formatted = match
    ? `${match[1]}${BigInt(match[2]).toLocaleString('id-ID')}${match[3]?.replace(/0+$/, '') ? `,${match[3].replace(/0+$/, '')}` : ''}`
    : formatNumber(value, 6);
  return uom ? `${formatted} ${uom}` : formatted;
}

export function formatScore(value: number | string | null | undefined, unavailable = 'Belum tersedia'): string {
  return value == null || value === '' ? unavailable : formatQuantity(value);
}

export function formatSignedQuantity(
  value: number | string | null | undefined,
  uom?: string | null,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value);
  if (/^-?0+(?:\.0+)?$/.test(text)) return formatQuantity('0', uom);
  const negative = text.startsWith('-');
  return `${negative ? '−' : '+'}${formatQuantity(negative ? text.slice(1) : value, uom)}`;
}

export function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(size)} ${units[index]}`;
}

/**
 * Identifier pendek stabil untuk kode sumber UJI.
 * Contoh: `UJI-PO-2026-002` → `PO-002`, `UJI-MAT-02` → `MAT-02`,
 * `UJI-SUP-02` → `SUP-02`, `COM-UJI-002` → `COM-002`.
 * Identifier lain dikembalikan apa adanya.
 */
export function compactDisplayId(value: string | null | undefined): string {
  if (!value) return '—';
  let prefix = '';
  let rest = value;
  if (/^COM-UJI-/.test(value)) {
    prefix = 'COM-';
    rest = value.slice('COM-UJI-'.length);
  } else if (/^UJI-/.test(value)) {
    rest = value.slice('UJI-'.length);
  } else {
    return value;
  }
  const segments = rest.split('-');
  if (segments.length >= 3) return `${segments[0]}-${segments[segments.length - 1]}`;
  return prefix ? `${prefix}${segments.join('-')}` : segments.join('-');
}

/**
 * Label pendek stabil untuk identifier panjang (UUID atau hash).
 * Identifier asli tetap dipakai pada API dan tidak diubah.
 */
export function shortId(prefix: string, value: string | null | undefined): string {
  if (!value) return '—';
  const compact = value.replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (compact.length < 8) return value;
  return `${prefix}-${compact.slice(-6)}`;
}

/** Pendekkan UUID dan hash teknis pada tampilan, termasuk di dalam teks. */
export function compactTechnicalRefs(text: string): string {
  return text.replace(/\b(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[a-f\d]{64})\b/gi,
    (value) => shortId('REF', value));
}

export const BATCH_STATUS_LABELS: Record<string, string> = {
  LATE: 'Terlambat', OVERDUE: 'Terlambat', ON_TIME: 'Tepat waktu', OPEN: 'Masih berjalan',
  UNKNOWN: 'Belum diketahui', NOT_COMPARABLE: 'Tidak dapat dibandingkan', FINAL: 'Sudah ditutup',
  STAGED: 'Menunggu pemeriksaan data',
  VALID: 'Data lolos pemeriksaan',
  INVALID: 'Perlu diperbaiki',
  PREVIEW_READY: 'Siap ditinjau',
  COMMITTED: 'Tersimpan dalam simulasi',
  CANCELLED: 'Dibatalkan',
  FAILED: 'Gagal diproses',
  SOURCE_REQUIRED: 'Sumber data belum tersedia',
  BLOCKED: 'Belum dapat digunakan',
};

export const NOTIFICATION_CATEGORY_LABELS: Record<string, string> = {
  delivery_delay: 'Keterlambatan pengiriman',
  quantity_mismatch: 'Selisih jumlah penerimaan',
  open_overdue: 'Melewati batas waktu barang dibutuhkan',
};

export const SEVERITY_LABELS: Record<string, string> = {
  FINAL: 'Sudah ditutup',
  OPEN: 'Masih berjalan',
};

export const EXCEPTION_LABELS: Record<string, string> = {
  'delivery delay': 'Keterlambatan pengiriman',
  'quantity mismatch': 'Selisih jumlah penerimaan',
};

export const RECONCILIATION_STATUS_LABELS: Record<string, string> = {
  MATCHED: 'Stok sesuai',
  DISCREPANCY: 'Ada selisih',
  NEEDS_REVIEW: 'Perlu diperiksa',
  COUNT_MISSING: 'Hasil hitung belum tersedia',
  NOT_COUNTED: 'Belum dihitung',
  STOCK_MISSING: 'Data stok sistem belum tersedia',
  OUTSIDE_COUNT_POPULATION: 'Barang di luar daftar penghitungan',
  UOM_MISMATCH: 'Satuan berbeda',
};

export const AUDIT_OUTCOME_LABELS: Record<string, string> = {
  SUCCESS: 'Berhasil',
  FAILURE: 'Gagal',
  CANCELLED: 'Dibatalkan',
  DENIED: 'Ditolak',
  PARTIAL: 'Sebagian',
  PENDING: 'Menunggu proses',
  REPLAYED: 'Permintaan diulang',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  IMPORT_STAGED: 'Penyimpanan sementara (format lama)',
  IMPORT_VALIDATED: 'Pemeriksaan unggahan (format lama)',
  IMPORT_COMMITTED: 'Simpan unggahan (format lama)',
  IMPORT_CANCELLED: 'Batalkan unggahan (format lama)',
  'import.stage': 'Simpan penyimpanan sementara',
  'import.staged': 'Simpan penyimpanan sementara',
  'import.validate': 'Pemeriksaan unggahan',
  'import.validated': 'Pemeriksaan unggahan',
  'import.preview': 'Pratinjau unggahan',
  'import.commit': 'Simpan unggahan',
  'import.committed': 'Simpan unggahan',
  'import.cancel': 'Batalkan unggahan',
  'import.cancelled': 'Batalkan unggahan',
  'reconciliation.preview': 'Pratinjau perbandingan stok',
  'reconciliation.create': 'Buat perbandingan stok',
  'reconciliation.run': 'Jalankan perbandingan stok',
  'evidence.create': 'Unggah bukti kartu stok',
  'evidence.read': 'Buka daftar bukti kartu stok',
  'evidence.cleanup': 'Bersihkan bukti kartu stok',
  'notification.read': 'Buka pemberitahuan pesanan masuk',
  'work_order.read': 'Buka kebutuhan barang perintah kerja produksi',
  'audit.lineage.read': 'Buka riwayat aktivitas sistem',
  'auth.login': 'Masuk aplikasi',
  'auth.logout': 'Keluar aplikasi',
  'account.bootstrap': 'Aktifkan akses administrasi',
  'account.create': 'Tambah akun',
  'account.access.update': 'Perbarui akses akun',
  'account.reset': 'Atur ulang kata sandi',
  'account.reset.target.read': 'Periksa akun untuk mengatur ulang kata sandi',
  'account.permission.update': 'Perbarui izin akun',
  'correction.request': 'Ajukan koreksi',
  'correction.review': 'Periksa koreksi',
  'correction.cancel': 'Batalkan koreksi',
  'correction.apply': 'Terapkan koreksi',
  'correction.recompute': 'Hitung ulang setelah koreksi',
  'case.damage.report': 'Laporkan kerusakan',
  'case.damage.verify': 'Periksa barang rusak',
  'case.disposition.decide': 'Tentukan penanganan barang',
  'case.disposition.execute': 'Catat pelaksanaan penanganan',
  'case.return.track': 'Perbarui pengembalian barang',
  'case.create': 'Buka masalah',
  'case.action': 'Tindak lanjuti masalah',
  'recommendation.assign': 'Berikan tugas',
  'recommendation.respond': 'Perbarui tugas',
  'recommendation.verify': 'Periksa hasil tugas',
  'kpi.propose': 'Usulkan pengaturan penilaian pemasok',
  'kpi.decide': 'Putuskan usulan pengaturan penilaian',
};

export function statusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return BATCH_STATUS_LABELS[status] ?? 'Status belum diketahui';
}

const WORKFLOW_STATE_LABELS: Record<string, string> = {
  OPEN: 'Masih berjalan',
  INVESTIGATING: 'Sedang diperiksa',
  WAITING_RESPONSE: 'Menunggu tanggapan',
  IN_RESOLUTION: 'Sedang ditindaklanjuti',
  IN_PROGRESS: 'Dalam proses',
  READY_FOR_REVIEW: 'Menunggu pemeriksaan hasil',
  AWAITING_REVIEW: 'Menunggu pemeriksaan',
  RETURNED: 'Perlu ditindaklanjuti kembali',
  RESOLVED: 'Masalah selesai',
  CANCELLED: 'Dibatalkan',
};

export function workflowStateLabel(state: string): string {
  return WORKFLOW_STATE_LABELS[state] ?? statusLabel(state);
}

export function categoryLabel(category: string | null | undefined): string {
  if (!category) return '—';
  return NOTIFICATION_CATEGORY_LABELS[category] ?? 'Pemberitahuan lainnya';
}

export function severityLabel(severity: string | null | undefined): string {
  if (!severity) return '—';
  return SEVERITY_LABELS[severity] ?? 'Tingkat belum diketahui';
}

export function exceptionLabel(exception: string | null | undefined): string {
  if (!exception) return '—';
  return EXCEPTION_LABELS[exception] ?? 'Masalah lainnya';
}

export function reconciliationStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return RECONCILIATION_STATUS_LABELS[status] ?? 'Status belum diketahui';
}

export function outcomeLabel(outcome: string | null | undefined): string {
  if (!outcome) return '—';
  return AUDIT_OUTCOME_LABELS[outcome] ?? 'Hasil belum diketahui';
}

export function actionLabel(action: string | null | undefined): string {
  if (!action) return '—';
  return AUDIT_ACTION_LABELS[action] ?? 'Aktivitas lainnya';
}

export function moduleLabel(action: string | null | undefined): string {
  const key = (action ?? '').toLowerCase();
  if (key.includes('import') || key.includes('staging')) return 'Unggah data';
  if (key.includes('reconciliation')) return 'Perbandingan stok';
  if (key.includes('evidence')) return 'Bukti Kartu Stok';
  if (key.includes('notification')) return 'Pemberitahuan';
  if (key.includes('work_order')) return 'Perintah Kerja Produksi';
  if (key.includes('audit')) return 'Riwayat Aktivitas';
  if (key.includes('auth')) return 'Masuk ke Sistem';
  if (key.includes('exception') || key.includes('inbound')) return 'Pesanan Masuk';
  return 'Sistem';
}

export function roleLabel(role: string | null | undefined): string {
  return role ? ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? 'Peran belum diketahui' : '—';
}
