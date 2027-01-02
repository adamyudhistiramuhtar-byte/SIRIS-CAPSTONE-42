import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { RouterLinkStub } from '@vue/test-utils';
import InboundNoticesPage from '../pages/inbound/InboundNoticesPage.vue';
import WorkOrdersPage from '../pages/materials/WorkOrdersPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';
async function grantWorkOrderRead() {
  sessionStore.setRole('PRODUCTION');
  vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: {
    warehouse_id: warehouseId, mode: 'UJI', permissions: [{ permission: 'work_order.read', projection: 'OPERATIONAL' }],
  } } as never);
  await sessionStore.ensurePermissions();
}
const date = '2026-11-14';
const context = {
  accountId: 'actor', displayName: 'Purchasing', role: 'PURCHASING' as const, mode: 'UJI' as const,
  warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId,
};
describe('Daftar operasional', () => {
  beforeEach(() => sessionStore.setAccount(context));
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('meneruskan filter notifikasi, menjaga ID unik dan menautkan inbound sesuai as_of dan gudang', async () => {
    const notice = { notification_id: 'NOTIF-1', category: 'delivery_delay', inbound_id: 'IN-01', source_ref: 'PO-UJI-1',
      severity: 'FINAL', message: 'Penutupan melewati tanggal komitmen.', quantity: { status: 'NOT_COMPARABLE' } };
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (_path, request) => {
      const append = Boolean(request?.params?.cursor);
      return { data: { items: [notice], total: 1, as_of: date, next_cursor: append ? null : 'opaque.notice.cursor' }, status: 200 } as never;
    });
    const wrapper = mount(InboundNoticesPage, { global: { stubs: { RouterLink: RouterLinkStub } } });
    await flushPromises();
    await wrapper.get('select').setValue('delivery_delay');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await wrapper.findAll('button').find((item) => item.text().includes('berikutnya'))!.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/inbound/notifications', expect.objectContaining({
      params: expect.objectContaining({ category: 'delivery_delay', as_of: date, cursor: 'opaque.notice.cursor' }),
    }));
    expect(wrapper.findAll('li')).toHaveLength(1);
    expect(wrapper.text()).toContain('Jumlah tidak dapat dibandingkan');
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      path: '/inbound/history', query: { inbound_id: 'IN-01', source_ref: 'PO-UJI-1', warehouse_id: warehouseId, as_of: date },
    });
  });

  it('menampilkan kebutuhan 30 PCS dan memaginasi dengan kedua filter yang diterapkan', async () => {
    await grantWorkOrderRead();
    const row = { work_order_ref: 'WO-UJI-1', material_code: 'MAT-UJI-1', material_name: 'Bahan', source_record_id: 'a',
      required_quantity: '30.000000', uom: 'PCS', recorded_at: '2026-11-14T01:00:00Z' };
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (_path, request) => ({
      data: { items: request?.params?.cursor ? [{ ...row, source_record_id: 'b' }] : [row],
        data_status: 'UJI', source_coverage: 'UNKNOWN', source_status: 'DB_DOMAIN', next_cursor: request?.params?.cursor ? null : 'wo.opaque' },
      status: 200,
    }) as never);
    const wrapper = mount(WorkOrdersPage);
    await flushPromises();
    await wrapper.findAll('input')[0].setValue('WO-UJI-1');
    await wrapper.findAll('input')[1].setValue('MAT-UJI-1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await wrapper.findAll('input')[1].setValue('belum-diterapkan');
    expect(wrapper.text()).toContain('Muat lainnya');
    await wrapper.findAll('button').find((item) => item.text().startsWith('Muat lainnya'))!.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/materials/work-orders', expect.objectContaining({
      params: expect.objectContaining({ work_order_ref: 'WO-UJI-1', material_code: 'MAT-UJI-1', cursor: 'wo.opaque' }),
    }));
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td').slice(1, 3).map((cell) => cell.text())))
      .toEqual([['30', 'PCS'], ['30', 'PCS']]);
    expect(wrapper.text()).not.toMatch(/available|shortage|allocated|reserved|siap produksi/i);
  });

  it('membedakan sumber WO ACTUAL unavailable dari hasil kosong', async () => {
    await grantWorkOrderRead();
    vi.spyOn(apiClient, 'get').mockRejectedValue(new ApiClientError(422, {
      code: 'SOURCE_NOT_AVAILABLE', message: 'Sumber kebutuhan work order ACTUAL belum tersedia.', correlation_id: 'uji',
    }));
    const wrapper = mount(WorkOrdersPage);
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toContain('Sumber data belum tersedia.');
    expect(wrapper.text()).not.toContain('Belum ada kebutuhan material untuk gudang');
  });
});
