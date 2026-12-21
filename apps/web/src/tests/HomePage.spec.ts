import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import HomePage from '../pages/HomePage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { DEFAULT_UJI_CONTEXT, sessionStore } from '../shared/session/session-context';

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
});
const first = DEFAULT_UJI_CONTEXT.warehouses[0];
const other = { id: 'WH-OTHER', code: 'OTHER', name: 'Gudang lainnya' };
const inbound = { as_of: '2026-12-12', summary: { total: 4, operational_exception_count: 2, open_overdue: ['a'],
  time_exception_count: 1, quantity_exception_count: 1 } };

function mountHome() {
  return mount(HomePage, { global: { plugins: [router] } });
}

describe('Beranda', () => {
  beforeEach(() => {
    sessionStore.setAccount({ ...DEFAULT_UJI_CONTEXT, warehouses: [first, other] });
    vi.spyOn(apiClient, 'get').mockImplementation(async (path) => {
      if (path === '/inbound/exceptions') return { data: inbound, status: 200 } as never;
      if (path === '/inbound/metrics') return { data: { metrics: { quantity_mismatch_rate: { value: null } } }, status: 200 } as never;
      if (path === '/inventory/metrics') return { data: { summary: { i_exact: { value: null } } }, status: 200 } as never;
      return { data: { items: [] }, status: 200 } as never;
    });
  });
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it.each([
    ['PURCHASING', '/inbound/import-reference', '/inventory/import-stock', ['/inbound/exceptions', '/materials/work-orders', '/inbound/metrics']],
    ['WAREHOUSE', '/inventory/reconcile', '/inbound/import-reference', ['/inbound/exceptions', '/inventory/metrics']],
    ['PRODUCTION', '/materials/work-orders', '/inbound/import-reference', ['/materials/work-orders']],
    ['MANAGEMENT', '/inbound/metrics', '/audit', ['/inventory/metrics', '/inbound/metrics']],
  ] as const)('menampilkan pintasan dan hanya memanggil ringkasan yang diizinkan untuk %s', async (role, shown, hidden, paths) => {
    sessionStore.setRole(role);
    const wrapper = mountHome();
    const links = wrapper.findAll('a').map((link) => link.attributes('href'));
    expect(links).toContain(shown);
    expect(links).not.toContain(hidden);
    expect(vi.mocked(apiClient.get).mock.calls.map(([path]) => path)).toEqual(paths);
    await flushPromises();
  });

  it('menampilkan hasil inbound dan memisahkan sumber inventori yang tidak tersedia', async () => {
    sessionStore.setRole('WAREHOUSE');
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: inbound, status: 200 })
      .mockRejectedValueOnce(new ApiClientError(422, { code: 'SOURCE_NOT_AVAILABLE', message: 'Sumber inventori belum tersedia.', correlation_id: 'uji' }));
    const wrapper = mountHome();
    await flushPromises();
    expect(wrapper.text()).toContain(first.name);
    expect(wrapper.text()).toContain('Mode UJI');
    expect(wrapper.text()).toContain('2 inbound unik');
    expect(wrapper.get('[role=alert]').text()).toBe('Sumber inventori belum tersedia.');
    expect(wrapper.text()).not.toContain('0%');
    expect(wrapper.findAll('a').find((link) => link.text() === 'Tinjau exception inbound')?.attributes('href')).toContain('as_of=2026-12-12');
  });

  it('menampilkan empty state dan membuang respons lama saat gudang berganti', async () => {
    sessionStore.setRole('WAREHOUSE');
    let resolveOld!: (result: unknown) => void;
    const pending = new Promise((resolve) => { resolveOld = resolve; });
    const get = vi.mocked(apiClient.get).mockImplementation(async (path, options) => {
      if (path === '/inbound/exceptions' && options?.params?.warehouse_id === first.id) return pending as never;
      if (path === '/inbound/exceptions') return { data: { ...inbound, summary: { ...inbound.summary, total: 0 } }, status: 200 } as never;
      return { data: { as_of: inbound.as_of, summary: { i_exact: { value: null } }, cutoff_population: {} }, status: 200 } as never;
    });
    const wrapper = mountHome();
    const previous = get.mock.calls[0][1]?.signal;
    sessionStore.setActiveWarehouse(other.id);
    resolveOld({ data: inbound, status: 200 });
    await flushPromises();
    expect(previous?.aborted).toBe(true);
    expect(wrapper.text()).toContain(other.name);
    expect(wrapper.text()).toContain('Belum ada pesanan masuk untuk dievaluasi');
    expect(wrapper.text()).not.toContain('2 inbound unik');
  });
});
