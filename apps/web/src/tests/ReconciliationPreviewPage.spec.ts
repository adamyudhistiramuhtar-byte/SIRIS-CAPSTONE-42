import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { settleConfirm } from '../shared/ui/confirm';
import ReconciliationPreviewPage from '../pages/inventory/ReconciliationPreviewPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';
const snapshotId = '20000000-0000-4000-8000-000000000001';
const countId = '30000000-0000-4000-8000-000000000001';
const runId = '40000000-0000-4000-8000-000000000001';
const alternative = '20000000-0000-4000-8000-000000000002';
const fingerprint = 'a'.repeat(64);
const option = { cutoff_id: 'cutoff-1', created_at: '2026-12-12T00:00:00.000Z' };
const run = { id: runId, stock_snapshot_id: snapshotId, count_session_id: countId, rule_version: 'uji-engine', ...option };
const preview = {
  ok: true, ...run, stock_batch_id: 'stock-batch', count_batch_id: 'count-batch',
  pair_fingerprint: fingerprint, can_commit: true,
  lines: [{ material_id: 'mat-01', status: 'DISCREPANCY', variance: '-10.000000' as string | null,
    system_quantity: '10.000000', physical_quantity: '0.000000', stock_uom: 'KG', count_uom: 'KG' }],
  data_status: 'UJI', contract_status: 'CANDIDATE', source_status: 'UJI_DOMAIN',
  warehouse_id: warehouseId, open_decisions: ['Otoritas revisi ACTUAL terbuka.'],
};
const button = (wrapper: ReturnType<typeof mount<typeof ReconciliationPreviewPage>>, label: string) =>
  wrapper.findAll('button').find((item) => item.text().includes(label))!;
const loadPreview = 'Muat pratinjau perbandingan stok';
const save = 'Jalankan dan simpan perbandingan stok';

function mockReads(nextPreview = preview) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (path) => {
    if (path === '/inventory/snapshots') return { data: { items: [{ id: snapshotId, ...option }, { id: alternative, ...option }] } } as never;
    if (path === '/inventory/count-sessions') return { data: { items: [{ id: countId, line_count: 2, ...option }] } } as never;
    if (path === '/inventory/reconciliations') return { data: { items: [run] } } as never;
    if (path === '/inventory/reconciliation') return { data: nextPreview } as never;
    return { data: { ...run, run_id: runId, lines: preview.lines } } as never;
  });
}

describe('ReconciliationPreviewPage', () => {
  beforeEach(() => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
  });
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('menjalankan rekonsiliasi on-demand dan membedakan counted zero dari variance', async () => {
    const get = mockReads();
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    expect(get).not.toHaveBeenCalled();
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inventory/reconciliation', expect.objectContaining({
      params: { warehouse_id: warehouseId, mode: 'UJI' }, responseFormat: 'envelope',
    }));
    expect(wrapper.get('tbody').text()).toContain('Ada selisih');
    expect(wrapper.get('tbody').text()).toContain('−10 KG');
    expect(wrapper.get('tbody').text()).toContain('0 KG');
    expect(wrapper.text()).toContain('Otoritas revisi ACTUAL terbuka.');
  });

  it('menampilkan satuan tidak sebanding dengan variance kosong', async () => {
    mockReads({ ...preview, lines: [{ ...preview.lines[0], status: 'UOM_MISMATCH', variance: null, count_uom: 'PCS' }] });
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    const cells = wrapper.get('tbody').findAll('td');
    expect(cells[1].text()).toBe('Satuan berbeda');
    expect(cells[4].text()).toBe('—');
  });

  it('menampilkan penolakan engine dan mempertahankan save disabled', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      ok: false, warehouse_id: warehouseId, data_status: 'UJI', code: 'AMBIGUOUS_PAIR', material_id: 'mat-01', open_decisions: [],
    } } as never);
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toContain('Ada beberapa pilihan data stok.');
    expect(wrapper.text()).toContain('Pilih waktu acuan, stok sistem, dan hasil hitung fisik yang sesuai');
    expect(wrapper.find('tbody').exists()).toBe(false);
    expect(button(wrapper, save).attributes('disabled')).toBeDefined();
  });

  it('menunjukkan cutoff fallback, revisi sumber dan ringkasan per UOM tanpa menjumlahkannya', async () => {
    const stock_basis = { revision: 'stock-v2', scenario_ref: 'SIM-1', population_ref: 'P1', effective_at: '2026-12-12T00:00:00Z' };
    mockReads({
      ...preview, stock_basis, count_basis: { ...stock_basis, revision: 'count-v2' },
      cutoff_date: '2026-12-12', latest_cutoff_date: '2026-12-13', latest_cutoff_status: 'INCOMPLETE', fallback: true,
      summary: { comparable_material_count: 3, variance_count: 3, not_comparable_count: 0, not_counted_count: 0,
        by_uom: [{ uom: 'KG', signed_net: '0', absolute: '10', variance_count: 2 },
          { uom: 'PCS', signed_net: '-5', absolute: '5', variance_count: 1 }] },
    } as typeof preview);
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    expect(wrapper.get('[role=status]').text()).toContain('Waktu acuan stok terbaru 13 Des 2026');
    expect(wrapper.get('[role=status]').text()).toContain('waktu acuan stok sebelumnya 12 Des 2026');
    expect(wrapper.text()).toContain('Data stok sistem stock-v2 · hasil hitung fisik count-v2');
    const summaryRows = wrapper.findAll('table')[0].get('tbody').findAll('tr');
    expect(summaryRows.map((row) => row.findAll('td').map((cell) => cell.text()))).toEqual([
      ['0 KG', '10 KG', '2'], ['−5 PCS', '5 PCS', '1'],
    ]);
  });

  it('tidak menganggap cutoff eksplisit tanpa pasangan sebagai hasil kosong yang bisa disimpan', async () => {
    const get = mockReads({ ok: false, warehouse_id: warehouseId, data_status: 'UJI', code: 'NO_COMPLETE_PAIR', open_decisions: [] } as unknown as typeof preview);
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, 'Muat data stok sistem dan sesi hitung').trigger('click');
    await flushPromises();
    await wrapper.findAll('select')[0].setValue('cutoff-1');
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inventory/reconciliation', expect.objectContaining({
      params: { warehouse_id: warehouseId, mode: 'UJI', cutoff_id: 'cutoff-1' },
    }));
    expect(wrapper.get('[role=alert]').text()).toContain('Belum ada pasangan lengkap');
    expect(button(wrapper, save).attributes('disabled')).toBeDefined();
  });

  it('meneruskan cursor daftar sumber tanpa memuat ulang sumber yang sudah habis', async () => {
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) => {
      if (path === '/inventory/snapshots') return { data: options?.params?.cursor
        ? { items: [{ id: alternative, ...option }], next_cursor: null }
        : { items: [{ id: snapshotId, ...option }], next_cursor: 'stock.opaque.cursor' },
      } as never;
      return { data: { items: [{ id: countId, line_count: 1, ...option }], next_cursor: null } } as never;
    });
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, 'Muat data stok sistem dan sesi hitung').trigger('click');
    await flushPromises();
    await button(wrapper, 'Muat sumber berikutnya').trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inventory/snapshots', expect.objectContaining({
      params: expect.objectContaining({ cursor: 'stock.opaque.cursor' }),
    }));
    expect(get.mock.calls.filter(([path]) => path === '/inventory/count-sessions')).toHaveLength(1);
    expect(wrapper.findAll('select')[1].findAll('option').map((item) => item.attributes('value'))).toEqual(['', snapshotId, alternative]);
  });

  it('mengirim pasangan eksplisit dan fingerprint preview satu kali, lalu menampilkan run tersimpan', async () => {
    const get = mockReads();
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { run_id: runId } } as never);
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, 'Muat data stok sistem dan sesi hitung').trigger('click');
    await flushPromises();
    expect(button(wrapper, save).attributes('disabled')).toBeDefined();
    await wrapper.findAll('select')[1].setValue(snapshotId);
    await wrapper.findAll('select')[2].setValue(countId);
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inventory/reconciliation', expect.objectContaining({
      params: { warehouse_id: warehouseId, mode: 'UJI', stock_snapshot_id: snapshotId, count_session_id: countId },
    }));
    const element = button(wrapper, save).element as HTMLButtonElement;
    element.click();
    element.click();
    settleConfirm(true);
    await flushPromises();
    expect(post).toHaveBeenCalledExactlyOnceWith('/inventory/reconciliations', {
      stock_snapshot_id: snapshotId, count_session_id: countId, pair_fingerprint: fingerprint,
    }, expect.objectContaining({
      headers: { 'Idempotency-Key': expect.stringMatching(/^[\da-f-]{36}$/i) }, responseFormat: 'envelope',
    }));
    expect(wrapper.text()).toContain('RUN-000001 tersimpan');
    expect(wrapper.find(`[title="${runId}"]`).exists()).toBe(true);
  });

  it('perubahan pasangan membatalkan preview dan PAIR_STALE mewajibkan preview ulang', async () => {
    mockReads();
    const post = vi.spyOn(apiClient, 'post').mockRejectedValue(new ApiClientError(409, {
      code: 'PAIR_STALE', message: 'Basis berubah.', correlation_id: 'uji',
    }));
    const wrapper = mount(ReconciliationPreviewPage, { global: { stubs: ['RouterLink'] } });
    await button(wrapper, 'Muat data stok sistem dan sesi hitung').trigger('click');
    await flushPromises();
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    await wrapper.findAll('select')[1].setValue(alternative);
    expect(button(wrapper, save).attributes('disabled')).toBeDefined();
    expect(wrapper.find('tbody').exists()).toBe(false);
    await wrapper.findAll('select')[1].setValue(snapshotId);
    await wrapper.findAll('select')[2].setValue(countId);
    await button(wrapper, loadPreview).trigger('click');
    await flushPromises();
    await button(wrapper, save).trigger('click');
    settleConfirm(true);
    await flushPromises();
    expect(wrapper.text()).toContain('Muat pratinjau pasangan ini kembali');
    expect(button(wrapper, save).attributes('disabled')).toBeDefined();
    expect(post).toHaveBeenCalledTimes(1);
  });
});
