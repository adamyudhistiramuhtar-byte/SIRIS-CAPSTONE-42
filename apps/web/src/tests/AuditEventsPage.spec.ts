import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { START_LOCATION, routeLocationKey } from 'vue-router';
import AuditEventsPage from '../pages/AuditEventsPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';

describe('AuditEventsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStore.clearAccount();
  });

  it('membaca event audit UJI dari API dengan gudang aktif', async () => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      events: [{
        id: 'audit-1', actor_id: 'actor-1', warehouse_id: warehouseId, batch_id: 'batch-1', mode: 'UJI',
        action: 'import.stage', outcome: 'SUCCESS', correlation_id: 'correlation-1',
        context_safe: { kind: 'EXPECTED', row_count: 2 }, created_at: '2026-12-09T00:00:00.000Z',
      }], has_more: false, next_cursor: null,
    } } as never);
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/audit/events', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: warehouseId, limit: 50, mode: 'UJI' }), responseFormat: 'envelope',
    }));
    expect(wrapper.get('tbody').text()).toContain('Simpan penyimpanan sementara');
    expect(wrapper.get('tbody').text()).toContain('Jumlah baris: 2');
    expect(wrapper.text()).not.toContain('raw');
  });

  it('dapat memfilter dan menampilkan histori aksi IMPORT_* lama', async () => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      events: [{
        id: 'audit-legacy', actor_id: 'actor-1', warehouse_id: warehouseId, batch_id: 'batch-1', mode: 'UJI',
        action: 'IMPORT_STAGED', outcome: 'SUCCESS', correlation_id: 'correlation-1',
        context_safe: { kind: 'EXPECTED' }, created_at: '2026-12-09T00:00:00.000Z',
      }], has_more: false, next_cursor: null,
    } } as never);
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    await wrapper.findAll('select')[0]!.setValue('IMPORT_STAGED');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/audit/events', expect.objectContaining({
      params: expect.objectContaining({ action: 'IMPORT_STAGED' }), responseFormat: 'envelope',
    }));
    expect(wrapper.get('tbody').text()).toContain('Penyimpanan sementara (format lama)');
  });

  it('mengirim filter ID batch yang didukung kontrak audit', async () => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const batch = '20000000-0000-4000-8000-000000000002';
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { events: [], has_more: false, next_cursor: null } } as never);
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    await wrapper.get('input[placeholder="Nomor lengkap unggahan (opsional)"]').setValue(batch);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/audit/events', expect.objectContaining({
      params: expect.objectContaining({ batch_id: batch }), responseFormat: 'envelope',
    }));
  });

  it('menampilkan empty state saat API tidak memiliki event', async () => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { events: [], has_more: false, next_cursor: null } } as never);
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    expect(wrapper.text()).toContain('Belum ada aktivitas sistem simulasi untuk filter dan gudang ini.');
  });
  it('applies WIB and entity filters and traces both source batches without displaying private metadata', async () => {
    sessionStore.setAccount({
      accountId: 'warehouse', displayName: 'Warehouse', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH', name: 'Gudang' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const runId = '90000000-0000-4000-8000-000000000001';
    const stock = '20000000-0000-4000-8000-000000000002';
    const count = '20000000-0000-4000-8000-000000000003';
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) => {
      if (path === '/audit/lineage' && options?.params?.batch_id) return { data: {
        batch: { kind: 'STOCK', source_reference: 'SOURCE-UJI', contract_version: 'uji' },
        rows: [{ row_id: 'src1', row_number: 1, association_status: 'UNKNOWN', normalized: { private_blob: 'must-not-display' } }],
        events: [], evidence: [], next_cursor: null,
      } } as never;
      if (path === '/audit/lineage') return { data: {
        run: { run_id: runId, stock_batch_id: stock, count_batch_id: count, rule_version: 'uji-v2', source_revision_status: 'SUPERSEDED_SOURCE' },
        rows: [{ row_id: 'line', stock_source_row_id: 'stock-row', count_source_row_id: 'count-row' }], events: [], next_cursor: null,
      } } as never;
      return { data: { events: [{
        id: 'event', actor_kind: 'SYSTEM', actor_id: null, warehouse_id: warehouseId, batch_ids: [stock, count], run_id: runId,
        mode: 'UJI', action: 'reconciliation.create', outcome: 'REPLAYED', rules_version: 'uji-v2',
        association_status: 'LINKED', context_safe: { storage_path: 'must-not-display', row_count: 2 }, created_at: '2026-12-12T01:00:00Z',
      }], has_more: false, next_cursor: null } } as never;
    });
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    await wrapper.get('input[type=date]').setValue('2026-12-12');
    await wrapper.findAll('select')[2].setValue('RUN');
    await wrapper.findAll('input').at(-1)!.setValue(runId);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/audit/events', expect.objectContaining({
      params: expect.objectContaining({ from: '2026-12-12', entity_type: 'RUN', entity_id: runId }),
    }));
    await wrapper.findAll('tbody button')[0].trigger('click');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/audit/lineage', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: warehouseId, run_id: runId, from: '2026-12-12' }),
    }));
    expect(wrapper.text()).toContain('Unggahan data stok sistem BAT-000002');
    expect(wrapper.text()).toContain('Unggahan hasil hitung fisik BAT-000003');
    expect(wrapper.text()).toContain('Versi data sebelumnya');
    expect(wrapper.text()).toContain('Permintaan diulang');
    expect(wrapper.text()).not.toContain('must-not-display');
    await wrapper.findAll('button').find((button) => button.text().includes('Unggahan data stok sistem'))!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Hubungan historis belum diketahui');
    expect(wrapper.text()).not.toContain('must-not-display');
  });

  it('menampilkan penolakan detail tanpa memunculkan sumber dari luar scope', async () => {
    sessionStore.setAccount({
      accountId: 'warehouse', displayName: 'Warehouse', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH', name: 'Gudang' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    vi.spyOn(apiClient, 'get').mockImplementation(async (path) => {
      if (path === '/audit/lineage') throw new ApiClientError(404, {
        code: 'NOT_FOUND', message: 'individu private', correlation_id: 'uji',
      });
      return { data: { events: [{ id: 'event', batch_id: 'batch-id', action: 'import.stage', outcome: 'SUCCESS',
        created_at: '2026-12-12T01:00:00Z', context_safe: {} }], has_more: false } } as never;
    });
    const wrapper = mount(AuditEventsPage, { global: { provide: { [routeLocationKey]: START_LOCATION }, stubs: ['RouterLink'] } });
    await flushPromises();
    await wrapper.get('tbody button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toBe('Data atau halaman tidak ditemukan.');
    expect(wrapper.text()).not.toContain('individu private');
  });

});
