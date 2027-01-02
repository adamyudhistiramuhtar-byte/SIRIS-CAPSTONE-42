import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import InventoryMetricsPage from '../pages/inventory/InventoryMetricsPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';
const otherWarehouse = '10000000-0000-4000-8000-000000000002';
const unavailable = { value: null, percent: null, numerator: 0, denominator: 0, insufficient_data: true, eligible_cutoffs: 0 };
const cutoffId = 'cutoff-a';
const data = {
  summary: {
    i_exact: { value: 0, percent: 0, numerator: 0, denominator: 1, insufficient_data: false, eligible_cutoffs: 1 },
    i_cover: unavailable,
    i_repeat: { count: null, value: null, items: [], selected_cutoff_ids: [], insufficient_data: true, eligible_cutoffs: 0 },
  },
  cutoffs: [{ cutoff_id: cutoffId, cutoff_date: '2026-12-12', cutoff_time: '12:00' }],
  cutoff_groups: [],
  variance_items: [{ material_id: 'mat-002', material_code: 'UJI-MAT-02', material_name: 'Bahan Uji',
    cutoff_id: cutoffId, system_quantity: '10.000000', physical_quantity: '5.000000',
    i_var: '-5.000000', uom: 'KG', status: 'DISCREPANCY' }],
  excluded_items: [{ material_id: 'mat-004', material_code: 'UJI-MAT-04', cutoff_id: cutoffId, uom: 'KG', status: 'NOT_COUNTED' }],
  run_history: [],
  pagination: { page: 1, limit: 20, total: 1 },
  data_status: 'UJI', contract_status: 'PROPOSED', source_status: 'DB_DOMAIN',
  warehouse_id: warehouseId, open_decisions: ['D-06: basis ACTUAL terbuka.'],
};

describe('InventoryMetricsPage', () => {
  beforeEach(() => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [
        { id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' },
        { id: otherWarehouse, code: 'WH-UJI-2', name: 'Gudang UJI 2' },
      ], activeWarehouseId: warehouseId, mode: 'UJI',
    });
  });
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('menampilkan variance kanonik dan membedakan 0% dari data tidak cukup', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data, status: 200 });
    const wrapper = mount(InventoryMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inventory/metrics', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: warehouseId, mode: 'UJI' }), responseFormat: 'envelope',
    }));
    expect(wrapper.text()).toContain('−5');
    expect(wrapper.text()).toContain('MAT-02');
    expect(wrapper.text()).toContain('D-06');
    expect(wrapper.findAll('article')[0].text()).toContain('0%');
    expect(wrapper.findAll('article')[1].text()).toContain('Data belum cukup dihitung');
    expect(wrapper.findAll('article')[1].text()).not.toContain('0%');
    await wrapper.findAll('button').find((button) => button.text().includes('Data yang Tidak Dapat Dihitung'))!.trigger('click');
    expect(wrapper.text()).toContain('MAT-04');
    expect(wrapper.text()).toContain('Belum dihitung');
  });

  it('menampilkan net nol, magnitudo, jumlah selisih dan UOM dari API secara terpisah', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { ...data,
      summary: { ...data.summary,
        i_cover: { ...unavailable, unknown_population_cutoff_count: 1 },
        i_var: { eligible_count: 3, excluded_count: 0, insufficient_data: false, by_uom: [
          { uom: 'KG', signed_net: '0', absolute: '10', positive: '5', negative: '5', variance_count: 2, comparable_material_count: 2 },
          { uom: 'PCS', signed_net: '-5', absolute: '5', positive: '0', negative: '5', variance_count: 1, comparable_material_count: 1 },
        ] },
      },
      run_history: [{ run_id: 'run-old', cutoff_id: cutoffId, state: 'COMMITTED', rule_version: 'uji-2', selected_for_metrics: false }],
    }, status: 200 });
    const wrapper = mount(InventoryMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    const rows = wrapper.findAll('table')[0].findAll('tbody tr');
    expect(rows[0].findAll('td').map((cell) => cell.text())).toEqual(['0 KG', '10 KG', '5 KG', '5 KG', '2 dari 2']);
    expect(rows[1].findAll('td').map((cell) => cell.text())).toEqual(['−5 PCS', '5 PCS', '0 PCS', '5 PCS', '1 dari 1']);
    expect(wrapper.text()).toContain('tanpa daftar barang yang dijadwalkan untuk dihitung');
    expect(wrapper.text()).toContain('Hasil perbandingan sebelumnya');
    expect(wrapper.text()).toContain('Penilaian memerlukan data yang dapat dibandingkan dari sedikitnya dua waktu acuan.');
  });

  it('menampilkan sumber yang tidak tersedia tanpa data pengganti', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(new ApiClientError(422, {
      code: 'SOURCE_NOT_AVAILABLE', message: 'Sumber metrik persediaan ACTUAL belum tersedia.', correlation_id: 'uji',
    }));
    const wrapper = mount(InventoryMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Sumber data belum tersedia.');
    expect(wrapper.text()).not.toContain('0%');
    expect(wrapper.find('tbody').exists()).toBe(false);
  });

  it('menghapus scope lama segera dan menolak response lama sesudah gudang berubah', async () => {
    let settle!: (response: unknown) => void;
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (_path, options) => {
      if (options?.params?.warehouse_id === warehouseId) return new Promise((resolve) => { settle = resolve; }) as never;
      return { data: { ...data, variance_items: [], cutoffs: [], warehouse_id: otherWarehouse }, status: 200 } as never;
    });
    const wrapper = mount(InventoryMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    const previous = get.mock.calls[0][1]?.signal;
    sessionStore.setActiveWarehouse(otherWarehouse);
    await flushPromises();
    expect(previous?.aborted).toBe(true);
    settle({ data, status: 200 });
    await flushPromises();
    expect(wrapper.text()).not.toContain('MAT-02');
    expect(wrapper.text()).toContain('Gudang UJI 2');
    expect(get).toHaveBeenCalledWith('/inventory/metrics', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: otherWarehouse, page: 1 }),
    }));
  });
});
