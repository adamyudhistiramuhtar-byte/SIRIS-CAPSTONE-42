import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import ReconciliationHistoryPage from '../pages/inventory/ReconciliationHistoryPage.vue';
import { apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const firstWarehouse = '10000000-0000-4000-8000-000000000001';
const otherWarehouse = '10000000-0000-4000-8000-000000000002';
const runId = '40000000-0000-4000-8000-000000000001';
const runPath = `/inventory/reconciliations/${runId}`;
const run = {
  run_id: runId, warehouse_id: firstWarehouse, rule_version: 'uji-reconcile-v2', created_at: '2026-12-14T01:00:00Z',
  stock_snapshot_id: 'snapshot-1', count_session_id: 'session-1', cutoff_date: '2026-12-13', cutoff_time: '23:00:00',
  stock_batch_id: 'stock-old', count_batch_id: 'count-old', source_revision_status: 'SUPERSEDED_SOURCE',
  pair_context: { stock_basis: { revision: 'stock-v1' }, count_basis: { revision: 'count-v1' } },
};
const savedLine = {
  material_id: 'mat-01', material_code: 'HISTORY-01', material_name: null, status: 'COUNT_MISSING',
  variance: null, stock_line_id: 'stock-old-1', count_line_id: null,
};

async function setupPage() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/inventory/history', component: ReconciliationHistoryPage }],
  });
  await router.push({ path: '/inventory/history', query: { run_id: runId } });
  const wrapper = mount(ReconciliationHistoryPage, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}

describe('ReconciliationHistoryPage', () => {
  beforeEach(() => sessionStore.setAccount({
    accountId: 'warehouse', role: 'WAREHOUSE', displayName: 'Warehouse',
    warehouses: [{ id: firstWarehouse, code: 'WH-A', name: 'A' }, { id: otherWarehouse, code: 'WH-B', name: 'B' }],
    activeWarehouseId: firstWarehouse, mode: 'UJI',
  }));
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('membuka run superseded dari ID dan mengambil halaman baris berikutnya tanpa resolusi pasangan', async () => {
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) => {
      if (path !== runPath) return { data: { items: [] } } as never;
      const more = Boolean(options?.params?.cursor);
      return { data: {
        ...run, next_cursor: more ? null : 'saved.opaque.cursor',
        lines: [more ? { ...savedLine, material_id: 'mat-02', material_code: 'HISTORY-02' } : savedLine],
      } } as never;
    });
    const wrapper = await setupPage();
    expect(wrapper.text()).toContain('Hasil sebelumnya. Data asal telah digantikan oleh koreksi.');
    expect(wrapper.text()).toContain('Revisi stock-v1');
    expect(wrapper.text()).toContain('Revisi count-v1');
    expect(wrapper.text()).toContain('2026-12-13');
    expect(wrapper.get('tbody tr').text()).toContain('Hasil hitung belum tersedia');
    expect(wrapper.get('tbody tr').text()).toContain('—');
    await wrapper.findAll('button').find((button) => button.text() === 'Tampilkan barang lainnya')!.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith(runPath, expect.objectContaining({
      params: { mode: 'UJI', limit: 100, cursor: 'saved.opaque.cursor' },
    }));
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(get.mock.calls.some(([path]) => path === '/inventory/reconciliation')).toBe(false);
  });

  it('menyembunyikan detail dari warehouse lain walaupun akun memiliki kedua warehouse', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (path) => ({
      data: path === runPath ? { ...run, warehouse_id: otherWarehouse, lines: [savedLine] } : { items: [] },
    }) as never);
    const wrapper = await setupPage();
    expect(wrapper.get('[role=alert]').text()).toContain('Hasil perbandingan tidak ditemukan pada gudang aktif');
    expect(wrapper.text()).not.toContain('HISTORY-01');
    expect(wrapper.text()).not.toContain('stock-v1');
  });

  it('membuang respons detail lama setelah scope berganti', async () => {
    let resolveDetail: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => { resolveDetail = resolve; });
    vi.spyOn(apiClient, 'get').mockImplementation(async (path) => (
      path === runPath ? pending : { data: { items: [] } }
    ) as never);
    const wrapper = await setupPage();
    sessionStore.setActiveWarehouse(otherWarehouse);
    resolveDetail({ data: { ...run, lines: [savedLine] } });
    await flushPromises();
    expect(wrapper.text()).not.toContain('HISTORY-01');
    expect(wrapper.text()).not.toContain('stock-v1');
  });
});
