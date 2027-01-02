import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../shared/api/client';
import { businessLabel, businessReadError } from '../shared/display/business';
import { actionLabel, formatScore, roleLabel, statusLabel } from '../shared/display/format';
import { fieldLabel, fieldValue } from '../shared/display/imports';
import { metricLabel } from '../shared/display/management';
import { assessmentNote, issueMessage } from '../shared/display/messages';
import { modeLabel } from '../shared/display/navigation';
import { DISPOSITIONS } from '../shared/display/warehouse';
import { getNavigationFor } from '../shared/access/navigation';

describe('Bahasa operasional SIRIS', () => {
  it('membedakan jenis data, penutupan pesanan, jumlah dan nilai nol', () => {
    expect(formatScore('0.900000')).toBe('0,9');
    expect(formatScore('0.000001')).toBe('0,000001');
    expect(formatScore(0)).toBe('0');
    expect(formatScore(null)).toBe('Belum tersedia');
    expect(fieldValue('warehouse_id', '00000000-0000-4000-8000-000000000001')).not.toContain('00000000-0000');
    expect(modeLabel('ACTUAL')).toBe('Data Operasional');
    expect(modeLabel('UJI')).toBe('Data Simulasi');
    expect(businessLabel('FINAL')).toBe('Sudah ditutup');
    expect(businessLabel('SHORT')).toBe('Jumlah kurang');
    expect(fieldValue('physical_quantity', '0')).toBe('0');
    expect(fieldValue('physical_quantity', null)).toBe('Belum tersedia');
    expect(fieldValue('received_quantity', '9007199254740993.000001')).toBe('9.007.199.254.740.993,000001');
    expect(fieldValue('received_at', '2026-02-03T17:00:00Z')).toContain('4 Feb 2026');
    expect(fieldLabel('physical_delivery_ref')).toBe('Nomor bukti kedatangan');
  });

  it('menyembunyikan kode baru dan pesan sistem di tampilan utama', () => {
    const code = 'FUTURE_INTERNAL_CODE';
    for (const label of [businessLabel, metricLabel, statusLabel, actionLabel, fieldLabel, issueMessage]) {
      expect(label(code)).not.toMatch(/future|internal|code/i);
    }
    const error = new ApiClientError(409, { code: 'PREVIEW_STALE', message: code, correlation_id: 'trace' });
    expect(businessReadError(error, 'Data')).toBe('Data telah berubah. Periksa ulang sebelum menyimpan.');
    expect(error.message).toBe(code);
    expect(error.code).toBe('PREVIEW_STALE');
    expect(error.correlationId).toBe('trace');
    expect(assessmentNote('Periode baku I-REPEAT dan otoritas pemilihan sumber ACTUAL belum disahkan.')).toContain('selisih berulang');
    expect(assessmentNote(code)).not.toContain(code);
    expect(issueMessage('NOT_COUNTED_VALUE')).toContain('Kosongkan jumlah fisik');
  });

  it('mempertahankan kode keputusan dan menampilkan tindakan yang jelas', () => {
    expect(DISPOSITIONS).toEqual({
      RETURN: 'Kembalikan ke Pemasok', SEPARATE_STORAGE: 'Simpan Terpisah',
      REPLACEMENT: 'Minta Barang Pengganti', ADDITION: 'Minta Tambahan Barang',
    });
    expect(metricLabel('otd_r')).toBe('Tepat Waktu sesuai Kebutuhan');
    expect(metricLabel('OTD_C')).toBe('Tepat Waktu sesuai Janji Pemasok');
    expect(metricLabel('I_COVER')).toBe('Cakupan Hitung Fisik');
  });

  it.each([
    ['WAREHOUSE', 'Gudang', '/inventory/reconcile', 'Bandingkan Stok'],
    ['PURCHASING', 'Pembelian', '/inbound/metrics', 'Statistik Kinerja Pemasok'],
    ['MANAGEMENT', 'Manajemen', '/management/kpi-policies', 'Pengaturan Penilaian Pemasok'],
    ['PRODUCTION', 'Produksi', '/materials/coordination', 'Koordinasi Kebutuhan Bahan'],
  ] as const)('menampilkan menu %s sesuai hak akses', (role, name, path, title) => {
    expect(roleLabel(role)).toBe(name);
    const full = getNavigationFor(role, 'UJI', () => true).flatMap(group => group.items);
    const none = getNavigationFor(role, 'UJI', () => false).flatMap(group => group.items);
    expect(full.find(item => item.path === path)?.name).toBe(title);
    expect(none.some(item => item.path === path)).toBe(false);
    expect(full.some(item => item.path === '/materials/coordination')).toBe(role === 'PRODUCTION');
    expect(full.map(item => item.name).join(' ')).not.toMatch(/Dashboard|KPI|Inbound|Scorecard|Batch|Supplier|\bWO\b/i);
  });
});
