import { fieldLabel, fieldValue, importKinds } from './imports';
import type { CorrectionState, ImportKind } from '@siris/contracts';
import type { DamageState } from '../api/warehouse-contracts';

export const CORRECTION_KINDS = { RECEIVING: 'Penerimaan', STOCK: 'Saldo stok', COUNT: 'Hasil hitung fisik' } as const;
export type WarehouseImportKind = keyof typeof CORRECTION_KINDS;
export const IMPORT_PAGES: Record<WarehouseImportKind, string> = {
  RECEIVING: '/inbound/import-receiving', STOCK: '/inventory/import-stock', COUNT: '/inventory/import-count',
};
export const CORRECTION_STATES: Record<CorrectionState, string> = {
  REQUESTED: 'Menunggu keputusan Manajemen', APPROVED: 'Disetujui', REJECTED: 'Ditolak', APPLIED: 'Revisi diterapkan', CANCELLED: 'Dibatalkan',
};

export function correctionKind(kind: ImportKind) {
  return importKinds[kind] ?? 'Unggahan data';
}

export function recomputeLabel(status: 'PENDING' | 'READY' | 'FAILED' | null) {
  return status === 'PENDING' ? 'Menunggu perhitungan ulang' : status === 'READY' ? 'Perhitungan ulang selesai'
    : status === 'FAILED' ? 'Perhitungan ulang gagal' : 'Belum ada perhitungan ulang';
}

type ComparisonRow = { position: number; component: string | null; values?: Record<string, unknown> | null };

export function correctionChanges(kind: ImportKind, before: ComparisonRow[], after: ComparisonRow[], singleSource: boolean) {
  function indexed(rows: ComparisonRow[]) {
    const entries = new Map<string, Record<string, unknown> | null>();
    for (const row of rows) {
      const values = row.values ?? null;
      if (!singleSource && kind === 'STOCK' && row.component !== 'file' && row.component !== 'balance') continue;
      const key = singleSource ? correctionKind(kind) : (kind === 'STOCK' || kind === 'COUNT') && typeof values?.material_code === 'string'
        ? `${values.material_code} (${String(values.uom ?? 'satuan belum tersedia')})`
        : `Baris ${row.position}${row.component && row.component !== 'file' ? ` · ${fieldLabel(row.component)}` : ''}`;
      entries.set(entries.has(key) ? `${key} · baris ${row.position}` : key, values);
    }
    return entries;
  }
  const previous = indexed(before);
  const proposed = indexed(after);
  return [...new Set([...previous.keys(), ...proposed.keys()])].flatMap((key) => {
    const left = previous.get(key) ?? {};
    const right = proposed.get(key) ?? {};
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((field) => {
      const beforeValue = left[field] == null ? null : fieldValue(field, left[field]);
      const afterValue = right[field] == null ? null : fieldValue(field, right[field]);
      const raw = (value: unknown) => {
        if (value == null) return null;
        if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
      };
      if (raw(left[field]) === raw(right[field])) return [];
      return [{
        field: `${key} · ${fieldLabel(field)}`, before: beforeValue, after: afterValue,
        technical: { key: field, before: raw(left[field]), after: raw(right[field]) },
      }];
    });
  });
}

export function correctionSnapshotRows(snapshot: Record<string, unknown>): ComparisonRow[] {
  if (!Array.isArray(snapshot.rows)) return [];
  return (snapshot.rows as { row_number: number; component: string | null; values?: Record<string, unknown> }[])
    .map((row) => ({ position: row.row_number, component: row.component, values: row.values }));
}

export const DAMAGE_STATES: Record<DamageState, string> = {
  REPORTED: 'Kerusakan dilaporkan', QUARANTINED: 'Barang disimpan terpisah', AWAITING_DISPOSITION: 'Menunggu keputusan Pembelian',
  AWAITING_EXECUTION: 'Menunggu pelaksanaan', VERIFIED: 'Hasil pemeriksaan diterima', RETURNED: 'Perlu ditindaklanjuti kembali',
};
export const DISPOSITIONS = {
  RETURN: 'Kembalikan ke Pemasok', SEPARATE_STORAGE: 'Simpan Terpisah', REPLACEMENT: 'Minta Barang Pengganti', ADDITION: 'Minta Tambahan Barang',
} as const;

export const RETURN_STATES: Record<string, string> = {
  APPROVED: 'Pengembalian disetujui', SENT: 'Terkirim', CONFIRMED: 'Dikonfirmasi Pembelian',
  AWAITING_VERIFICATION: 'Menunggu verifikasi fisik', VERIFIED: 'Barang telah diperiksa', CLOSED: 'Proses pengembalian selesai',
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
