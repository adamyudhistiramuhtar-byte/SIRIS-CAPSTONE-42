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
  STAGED: 'Menunggu validasi',
  VALID: 'Valid',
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
  open_overdue: 'Melewati tanggal kebutuhan',
};

export const SEVERITY_LABELS: Record<string, string> = {
  FINAL: 'Final',
  OPEN: 'Belum final',
};

export const EXCEPTION_LABELS: Record<string, string> = {
  'delivery delay': 'Keterlambatan pengiriman',
  'quantity mismatch': 'Selisih jumlah penerimaan',
};

export const RECONCILIATION_STATUS_LABELS: Record<string, string> = {
  MATCHED: 'Sesuai',
  DISCREPANCY: 'Ada selisih',
  NEEDS_REVIEW: 'Perlu ditinjau',
  COUNT_MISSING: 'Hasil hitung tidak tersedia',
  NOT_COUNTED: 'Belum dihitung',
  STOCK_MISSING: 'Data stok tidak tersedia',
  OUTSIDE_COUNT_POPULATION: 'Di luar populasi hitung',
  UOM_MISMATCH: 'Satuan tidak sesuai',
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
  IMPORT_STAGED: 'Staging impor (format lama)',
  IMPORT_VALIDATED: 'Validasi impor (format lama)',
  IMPORT_COMMITTED: 'Simpan impor (format lama)',
  IMPORT_CANCELLED: 'Batalkan impor (format lama)',
  'import.stage': 'Simpan staging impor',
  'import.staged': 'Simpan staging impor',
  'import.validate': 'Validasi impor',
  'import.validated': 'Validasi impor',
  'import.preview': 'Pratinjau impor',
  'import.commit': 'Simpan data impor',
  'import.committed': 'Simpan data impor',
  'import.cancel': 'Batalkan impor',
  'import.cancelled': 'Batalkan impor',
  'reconciliation.preview': 'Pratinjau rekonsiliasi',
  'reconciliation.create': 'Buat rekonsiliasi',
  'reconciliation.run': 'Jalankan rekonsiliasi',
  'evidence.create': 'Unggah bukti kartu stok',
  'evidence.read': 'Buka daftar bukti kartu stok',
  'evidence.cleanup': 'Bersihkan bukti kartu stok',
  'notification.read': 'Buka pemberitahuan pesanan masuk',
  'work_order.read': 'Buka kebutuhan material work order',
  'audit.lineage.read': 'Buka riwayat aktivitas sistem',
  'auth.login': 'Masuk aplikasi',
  'auth.logout': 'Keluar aplikasi',
  'account.bootstrap': 'Aktifkan akses administrasi',
  'account.create': 'Tambah akun',
  'account.access.update': 'Perbarui akses akun',
  'account.reset': 'Reset kata sandi',
  'account.reset.target.read': 'Periksa akun untuk reset',
  'account.permission.update': 'Perbarui izin akun',
  'kpi.propose': 'Usulkan kebijakan KPI pemasok',
  'kpi.decide': 'Putuskan usulan kebijakan KPI',
};

function humanize(value: string): string {
  return value
    .replace(/[._-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function statusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return BATCH_STATUS_LABELS[status] ?? humanize(status);
}

const WORKFLOW_STATE_LABELS: Record<string, string> = {
  OPEN: 'Terbuka',
  INVESTIGATING: 'Dalam penyelidikan',
  WAITING_RESPONSE: 'Menunggu tanggapan',
  IN_RESOLUTION: 'Dalam tindak lanjut',
  IN_PROGRESS: 'Dalam proses',
  READY_FOR_REVIEW: 'Menunggu verifikasi',
  AWAITING_REVIEW: 'Menunggu peninjauan',
  RETURNED: 'Dikembalikan untuk tindak lanjut',
  RESOLVED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

export function workflowStateLabel(state: string): string {
  return WORKFLOW_STATE_LABELS[state] ?? statusLabel(state);
}

export function categoryLabel(category: string | null | undefined): string {
  if (!category) return '—';
  return NOTIFICATION_CATEGORY_LABELS[category] ?? humanize(category);
}

export function severityLabel(severity: string | null | undefined): string {
  if (!severity) return '—';
  return SEVERITY_LABELS[severity] ?? humanize(severity);
}

export function exceptionLabel(exception: string | null | undefined): string {
  if (!exception) return '—';
  return EXCEPTION_LABELS[exception] ?? humanize(exception);
}

export function reconciliationStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return RECONCILIATION_STATUS_LABELS[status] ?? humanize(status);
}

export function outcomeLabel(outcome: string | null | undefined): string {
  if (!outcome) return '—';
  return AUDIT_OUTCOME_LABELS[outcome] ?? humanize(outcome);
}

export function actionLabel(action: string | null | undefined): string {
  if (!action) return '—';
  return AUDIT_ACTION_LABELS[action] ?? humanize(action);
}

export function moduleLabel(action: string | null | undefined): string {
  const key = (action ?? '').toLowerCase();
  if (key.includes('import') || key.includes('staging')) return 'Impor';
  if (key.includes('reconciliation')) return 'Rekonsiliasi';
  if (key.includes('evidence')) return 'Bukti Kartu Stok';
  if (key.includes('notification')) return 'Pemberitahuan';
  if (key.includes('work_order')) return 'Work Order';
  if (key.includes('audit')) return 'Audit';
  if (key.includes('auth')) return 'Autentikasi';
  if (key.includes('exception') || key.includes('inbound')) return 'Pesanan Masuk';
  return 'Sistem';
}

export function roleLabel(role: string | null | undefined): string {
  const labels: Record<string, string> = {
    PURCHASING: 'Purchasing',
    WAREHOUSE: 'Warehouse',
    PRODUCTION: 'Production',
    MANAGEMENT: 'Management',
  };
  if (!role) return '—';
  return labels[role] ?? humanize(role);
}
