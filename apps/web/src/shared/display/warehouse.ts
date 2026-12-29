import type { CorrectionState, ImportKind } from '@siris/contracts';
import type { DamageState } from '../api/warehouse-contracts';

export const CORRECTION_KINDS = { RECEIVING: 'Penerimaan', STOCK: 'Saldo stok', COUNT: 'Hasil hitung fisik' } as const;
export type WarehouseImportKind = keyof typeof CORRECTION_KINDS;
export const IMPORT_PAGES: Record<WarehouseImportKind, string> = {
  RECEIVING: '/inbound/import-receiving', STOCK: '/inventory/import-stock', COUNT: '/inventory/import-count',
};
export const CORRECTION_STATES: Record<CorrectionState, string> = {
  REQUESTED: 'Menunggu keputusan Management', APPROVED: 'Disetujui', REJECTED: 'Ditolak', APPLIED: 'Revisi diterapkan', CANCELLED: 'Dibatalkan',
};

export function correctionKind(kind: ImportKind) {
  return kind === 'EXPECTED' ? 'Referensi pesanan masuk' : kind === 'COMMITMENT' ? 'Janji pemasok' : CORRECTION_KINDS[kind];
}

export function recomputeLabel(status: 'PENDING' | 'READY' | 'FAILED' | null) {
  return status === 'PENDING' ? 'Menunggu perhitungan ulang' : status === 'READY' ? 'Perhitungan ulang selesai'
    : status === 'FAILED' ? 'Perhitungan ulang gagal' : 'Belum ada perhitungan ulang';
}

const fieldLabels: Record<string, string> = {
  material_code: 'Kode barang', uom: 'Satuan', system_quantity: 'Saldo sistem', available_quantity: 'Jumlah tersedia',
  physical_quantity: 'Jumlah hasil hitung', is_counted: 'Sudah dihitung', received_quantity: 'Jumlah diterima',
  received_at: 'Waktu terima fisik', inbound_source_ref: 'Referensi inbound', event_ref: 'Referensi penerimaan',
  supersedes_event_ref: 'Penerimaan yang digantikan', correction_event_at: 'Waktu pencatatan koreksi',
  is_closing: 'Penerimaan final', closing_reference: 'Referensi penutupan',
  source_ref: 'Referensi pesanan masuk', requested_date: 'Tanggal kebutuhan', expected_quantity: 'Jumlah rencana',
  supplier_code: 'Kode pemasok', order_date: 'Tanggal pemesanan', release_date: 'Tanggal rilis', po_ref: 'Referensi PO',
  promised_date: 'Tanggal janji pemasok', event_type: 'Jenis kejadian', event_at: 'Waktu kejadian',
};

type ComparisonRow = { position: number; component: string | null; values?: Record<string, unknown> | null };

export function correctionChanges(kind: ImportKind, before: ComparisonRow[], after: ComparisonRow[], singleSource: boolean) {
  function indexed(rows: ComparisonRow[]) {
    const entries = new Map<string, Record<string, unknown> | null>();
    for (const row of rows) {
      const values = row.values ?? null;
      if (!singleSource && kind === 'STOCK' && row.component !== 'file' && row.component !== 'balance') continue;
      const key = singleSource ? correctionKind(kind) : (kind === 'STOCK' || kind === 'COUNT') && typeof values?.material_code === 'string'
        ? `${values.material_code} (${String(values.uom ?? 'satuan belum tersedia')})`
        : `Baris ${row.position}${row.component && row.component !== 'file' ? ` · ${row.component}` : ''}`;
      entries.set(entries.has(key) ? `${key} · baris ${row.position}` : key, values);
    }
    return entries;
  }
  function display(value: unknown) {
    if (value == null) return null;
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  const previous = indexed(before);
  const proposed = indexed(after);
  return [...new Set([...previous.keys(), ...proposed.keys()])].flatMap((key) => {
    const left = previous.get(key) ?? {};
    const right = proposed.get(key) ?? {};
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((field) => {
      const beforeValue = display(left[field]);
      const afterValue = display(right[field]);
      return beforeValue === afterValue ? [] : [{ field: `${key} · ${fieldLabels[field] ?? field.replace(/_/g, ' ')}`, before: beforeValue, after: afterValue }];
    });
  });
}

export function correctionSnapshotRows(snapshot: Record<string, unknown>): ComparisonRow[] {
  if (!Array.isArray(snapshot.rows)) return [];
  return (snapshot.rows as { row_number: number; component: string | null; values?: Record<string, unknown> }[])
    .map((row) => ({ position: row.row_number, component: row.component, values: row.values }));
}

export const DAMAGE_STATES: Record<DamageState, string> = {
  REPORTED: 'Dilaporkan', QUARANTINED: 'Dikarantina', AWAITING_DISPOSITION: 'Menunggu keputusan Purchasing',
  AWAITING_EXECUTION: 'Menunggu pelaksanaan', VERIFIED: 'Fisik terverifikasi', RETURNED: 'Dikembalikan untuk tindak lanjut',
};
export const DISPOSITIONS = {
  RETURN: 'Retur', SEPARATE_STORAGE: 'Simpan terpisah', REPLACEMENT: 'Penggantian', ADDITION: 'Penambahan',
} as const;

export const RETURN_STATES: Record<string, string> = {
  APPROVED: 'Retur disetujui', SENT: 'Terkirim', CONFIRMED: 'Dikonfirmasi Purchasing',
  AWAITING_VERIFICATION: 'Menunggu verifikasi fisik', VERIFIED: 'Fisik terverifikasi', CLOSED: 'Retur ditutup',
};

export function toWibInstant(input: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(input)) return undefined;
  return `${input.length === 16 ? `${input}:00` : input}+07:00`;
}

export function toWibInput(instant: string): string {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (part: string) => parts.find(({ type }) => type === part)?.value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

export function quantityInRange(value: string, maximum: string, allowZero = false, requireExact = false): boolean {
  const scaled = (text: string) => {
    const parts = /^(0|[1-9]\d{0,13})(?:\.(\d{1,6}))?$/.exec(text);
    return parts ? BigInt(parts[1] + (parts[2] ?? '').padEnd(6, '0')) : null;
  };
  const amount = scaled(value);
  const cap = scaled(maximum);
  if (amount === null || cap === null || (!allowZero && amount === 0n)) return false;
  return requireExact ? amount === cap : amount <= cap;
}
