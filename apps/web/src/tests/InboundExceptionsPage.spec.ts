import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import InboundExceptionsPage from '../pages/inbound/InboundExceptionsPage.vue';
import { apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';

describe('InboundExceptionsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStore.clearAccount();
  });

  it('memuat exception final dan overdue terbuka dari API-06', async () => {
    sessionStore.setAccount({
      accountId: 'uji-purchasing', displayName: 'Purchasing UJI', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      items: [{
        inbound_id: 'in-01', source_ref: 'PO-LINE-01', is_final: true, final_exceptions: ['delivery delay'], open_overdue: false,
        assessment: { lifecycle: 'FINAL', time: { basis: 'CLOSING_PROXY', status: 'LATE' },
          quantity: { status: 'NOT_COMPARABLE' }, data_quality: ['UNSUPPORTED_UOM'], source_coverage: 'UNKNOWN' },
      }, {
        inbound_id: 'in-02', is_final: true, final_exceptions: ['delivery delay', 'quantity mismatch'], open_overdue: false,
      }],
      summary: {
        total: 2, final: 2, open: 0, operational_exception_count: 2,
        delivery_delay: ['in-01', 'in-02'], quantity_mismatch: ['in-02'], open_overdue: [],
      },
      as_of: '2026-12-12', warehouse_id: warehouseId,
      data_status: 'UJI', contract_status: 'PROPOSED', open_decisions: ['OD-06 masih OPEN.'],
    } } as never);

    const wrapper = mount(InboundExceptionsPage, { global: { stubs: { RouterLink: RouterLinkStub } } });
    await flushPromises();

    expect(get).toHaveBeenCalledWith('/inbound/exceptions', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: warehouseId, mode: 'UJI' }), responseFormat: 'envelope',
    }));
    expect(wrapper.findAll('dd').map((cell) => cell.text())).toEqual(['2', '0', '2', '1']);
    const row = wrapper.findAll('tbody tr')[0];
    expect(row.text()).toContain('Terlambat menurut penutupan pesanan');
    expect(row.text()).toContain('Jumlah tidak dapat dibandingkan');
    expect(row.get('a').text()).toBe('PO-LINE-01');
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      path: '/inbound/history', query: { inbound_id: 'in-01', source_ref: 'PO-LINE-01', warehouse_id: warehouseId, as_of: '2026-12-12' },
    });
    expect(wrapper.text()).toContain('OD-06');
  });

  it('menampilkan penolakan akses tanpa angka', async () => {
    sessionStore.setAccount({
      accountId: 'uji-production', displayName: 'Production UJI', role: 'PRODUCTION',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const { ApiClientError } = await import('../shared/api/client');
    vi.spyOn(apiClient, 'get').mockRejectedValue(new ApiClientError(403, {
      code: 'FORBIDDEN', message: 'Operasi ditolak', correlation_id: 'corr-1',
    }));

    const wrapper = mount(InboundExceptionsPage, { global: { stubs: { RouterLink: RouterLinkStub } } });
    await flushPromises();

    expect(wrapper.text()).toContain('Anda tidak memiliki akses ke halaman ini.');
    expect(wrapper.findAll('tbody tr')).toHaveLength(0);
  });
});
