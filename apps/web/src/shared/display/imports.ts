import type { ImportKind } from '@siris/contracts';
import { compactTechnicalRefs, formatDate, formatDateTime, formatQuantity } from './format';
import { businessLabel } from './business';

export const importKinds: Record<ImportKind, string> = {
  EXPECTED: 'Rencana Pesanan', COMMITMENT: 'Janji Pengiriman', RECEIVING: 'Penerimaan Barang',
  STOCK: 'Data Stok Sistem', COUNT: 'Hasil Hitung Stok Fisik',
};

const fieldLabels: Record<string, string> = {
  physical_delivery_ref: 'Nomor bukti kedatangan', inspection_ref: 'Nomor pemeriksaan barang',
  inspection_reference: 'Nomor pemeriksaan barang', inspected_quantity: 'Jumlah diperiksa',
  damaged_quantity: 'Jumlah rusak', defect_quantity: 'Jumlah cacat', inspection_at: 'Waktu pemeriksaan',
  stock: 'Stok sistem', balance: 'Saldo stok', movement: 'Pergerakan barang', movements: 'Pergerakan barang',
  count: 'Hasil hitung fisik', file: 'Berkas', material_name: 'Nama barang', supplier_name: 'Nama pemasok',
  work_order_ref: 'Nomor perintah kerja', movement_ref: 'Nomor pergerakan barang', occurred_at: 'Waktu kejadian',
  quantity: 'Jumlah', row_number: 'Baris', warehouse_id: 'Gudang', cutoff_id: 'Periode stok',
  material_code: 'Kode barang', uom: 'Satuan', system_quantity: 'Saldo sistem', available_quantity: 'Jumlah tersedia',
  physical_quantity: 'Jumlah hasil hitung', is_counted: 'Sudah dihitung', received_quantity: 'Jumlah diterima',
  received_at: 'Waktu terima fisik', inbound_source_ref: 'Nomor pesanan masuk', event_ref: 'Rujukan penerimaan',
  supersedes_event_ref: 'Penerimaan yang digantikan', correction_event_at: 'Waktu pencatatan koreksi',
  is_closing: 'Penerimaan yang ditutup', closing_reference: 'Rujukan penutupan',
  source_ref: 'Rujukan pesanan masuk', requested_date: 'Batas waktu barang dibutuhkan', expected_quantity: 'Jumlah rencana',
  supplier_code: 'Kode pemasok', order_date: 'Tanggal pemesanan', release_date: 'Tanggal pesanan dilepas', po_ref: 'Nomor PO',
  promised_date: 'Tanggal janji pemasok', event_type: 'Jenis kejadian', event_at: 'Waktu kejadian',
};

export function fieldLabel(key: string): string {
  return Object.prototype.hasOwnProperty.call(fieldLabels, key) ? fieldLabels[key] : 'Informasi tambahan';
}

export function fieldValue(key: string, value: unknown): string {
  if (value == null) return 'Belum tersedia';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (typeof value === 'object') return 'Lihat detail teknis';
  const text = String(value);
  if (key === 'event_type') return businessLabel(text);
  if (key.endsWith('_date')) return formatDate(text);
  if (key.endsWith('_at')) return formatDateTime(text);
  if (key.endsWith('_quantity') || key === 'quantity') {
    return formatQuantity(text);
  }
  return compactTechnicalRefs(text);
}
