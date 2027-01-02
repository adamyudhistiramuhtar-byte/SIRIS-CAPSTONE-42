import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { Permission, UserRole } from '@siris/contracts';
import HomePage from '../pages/HomePage.vue';
import { apiClient } from '../shared/api/client';
import { DEFAULT_UJI_CONTEXT, sessionStore } from '../shared/session/session-context';

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
});
const first = DEFAULT_UJI_CONTEXT.warehouses[0];
const other = { id: 'WH-OTHER', code: 'OTHER', name: 'Gudang lainnya' };
const grants: Record<UserRole, Permission[]> = {
  PURCHASING: ['inbound.plan.write', 'inbound.read'],
  WAREHOUSE: ['reconciliation.write', 'inbound.read'],
  PRODUCTION: ['work_order.read'],
  MANAGEMENT: ['supplier.metrics.read'],
};
const period = { from: '2026-12-01', to: '2026-12-12', asOf: '2026-12-12' };

function response(path: string, warehouse: string, role: UserRole, count = 4) {
  const scope = { warehouse_id: warehouse, mode: 'UJI' };
  if (path === '/auth/permissions') return { data: { ...scope, permissions: [
    ...grants[role], 'dashboard.operational.read',
  ].map((permission) => ({ permission, projection: 'OPERATIONAL' })) } } as never;
  if (path !== '/dashboard') throw new Error('Dashboard requested an endpoint outside the fixture');
  const context = { ...scope, role, period, refreshed_at: '2026-12-12T08:00:00Z' };
  if (role === 'PRODUCTION') return { data: { ...context, work_orders: {
    reference_count: 0, linked_reference_count: 0, latest_recorded_at: null,
    risk: { reason: 'NO_SOURCE', prerequisite: 'WO' },
  } } } as never;
  return { data: { ...context,
    inbound: { source_count: count, open_backlog_count: 0, open_overdue_count: 0,
      final_exception_count: count ? 2 : 0, time_exception_count: 0, quantity_exception_count: 0 },
    charts: { inbound: { unit: 'COUNT', series: [] } },
    inventory: null, supplier: null, cases: { open: 0, overdue: 0, priority_items: [] }, tasks: null,
    freshness: { latest_source_commit_at: null, pending: 0, failed: 0, delivery_basis: 'POLLING' },
  } } as never;
}

function mountHome() {
  return mount(HomePage, { global: { plugins: [router], stubs: ['PurchasingDashboardDetails', 'ManagementDashboardDetails'] } });
}

describe('Beranda', () => {
  beforeEach(() => {
    sessionStore.setAccount({ ...DEFAULT_UJI_CONTEXT, warehouses: [first, other] });
    vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) =>
      response(path, String(options?.params?.warehouse_id), sessionStore.state.role!));
  });
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it.each([
    ['PURCHASING', '/inbound/import-reference', '/inventory/import-stock'],
    ['WAREHOUSE', '/inventory/reconcile', '/inbound/import-reference'],
    ['PRODUCTION', '/materials/work-orders', '/inbound/import-reference'],
    ['MANAGEMENT', '/inbound/metrics', '/audit'],
  ] as const)('menampilkan pintasan dengan izin server untuk %s', async (role, shown, hidden) => {
    sessionStore.setRole(role);
    const wrapper = mountHome();
    await flushPromises();
    const links = wrapper.findAll('a').map((link) => link.attributes('href'));
    expect(links).toContain(shown);
    expect(links).not.toContain(hidden);
    const paths = vi.mocked(apiClient.get).mock.calls.map(([path]) => path);
    expect(new Set(paths)).toEqual(new Set(['/auth/permissions', '/dashboard']));
    wrapper.unmount();
  });

  it.each([
    ['WAREHOUSE', '/inbound/exceptions'],
    ['PURCHASING', '/inbound/exceptions'],
    ['MANAGEMENT', '/management/inbound'],
  ] as const)('membuka prioritas %s dengan gudang dan tanggal aktif', async (role, path) => {
    sessionStore.setRole(role);
    const wrapper = mountHome();
    await flushPromises();
    const link = wrapper.get('[aria-labelledby="priorities"] a');
    expect(link.text()).toContain('2 penerimaan bermasalah');
    const url = new URL(link.attributes('href')!, 'https://uji.invalid');
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get('warehouse_id')).toBe(first.id);
    expect(url.searchParams.get('as_of')).toBe(period.asOf);
    wrapper.unmount();
  });

  it('menampilkan jumlah penyimpangan dan menjelaskan sumber stok yang belum tersedia', async () => {
    sessionStore.setRole('WAREHOUSE');
    const wrapper = mountHome();
    await flushPromises();
    expect(wrapper.text()).toContain('Pesanan ditutup dengan masalah penerimaan2');
    expect(wrapper.text()).toContain('Data stok sistem belum tersedia');
    expect(wrapper.text()).not.toContain('0%');
    expect(wrapper.findAll('a').find((link) => link.text() === 'Tinjau pemantauan penerimaan')?.attributes('href')).toContain('as_of=2026-12-12');
    wrapper.unmount();
  });

  it('menampilkan data gudang baru dan membuang respons lama saat gudang berganti', async () => {
    sessionStore.setRole('WAREHOUSE');
    let resolveOld!: (result: never) => void;
    const pending = new Promise<never>((resolve) => { resolveOld = resolve; });
    const get = vi.mocked(apiClient.get).mockImplementation(async (path, options) => {
      const warehouse = String(options?.params?.warehouse_id);
      if (path === '/dashboard' && warehouse === first.id) return pending;
      return response(path, warehouse, 'WAREHOUSE', 0);
    });
    const wrapper = mountHome();
    await flushPromises();
    const previous = get.mock.calls.find(([path]) => path === '/dashboard')?.[1]?.signal;
    sessionStore.setActiveWarehouse(other.id);
    resolveOld(response('/dashboard', first.id, 'WAREHOUSE'));
    await flushPromises();
    expect(previous?.aborted).toBe(true);
    expect(get).toHaveBeenCalledWith('/dashboard', expect.objectContaining({ params: expect.objectContaining({ warehouse_id: other.id }) }));
    expect(wrapper.text()).toContain('Pesanan pada periode ini0');
    expect(wrapper.text()).not.toContain('Pesanan ditutup dengan masalah penerimaan2');
    wrapper.unmount();
  });
});
