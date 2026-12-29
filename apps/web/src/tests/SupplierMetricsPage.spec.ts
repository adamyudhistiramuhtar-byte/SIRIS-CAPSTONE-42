import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SupplierMetricsPage from '../pages/inbound/SupplierMetricsPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';

function metric(metricName: string, unit: string, value: number | null, numerator: number | null, denominator: number | null) {
  return {
    metric: metricName, unit, value, numerator, denominator, excluded_count: 1,
    exclusions: [], unavailable_reason: value === null ? 'ZERO_DENOMINATOR' : null,
    eligibility: 'FINAL_ONLY', source_refs: [], data_status: 'UJI', decision_status: 'CANDIDATE_UJI',
  };
}

describe('SupplierMetricsPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStore.clearAccount();
  });

  it('memuat metrik supplier UJI dari API dan menandai status kandidat', async () => {
    sessionStore.setAccount({
      accountId: 'uji-purchasing', displayName: 'Purchasing UJI', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      contract_status: 'CANDIDATE', data_status: 'UJI', fixture_version: 'uji-0.1', oracle_version: 'oracle-0.1',
      generated_at: '2026-12-09T00:00:00.000Z',
      metrics: {
        otd_r: metric('OTD_R', 'PERCENT', 75, 3, 4),
        otd_c: metric('OTD_C', 'PERCENT', 66.6667, 2, 3),
        quantity_mismatch_rate: metric('QUANTITY_MISMATCH_RATE', 'PERCENT', 50, 2, 4),
        s_lead: metric('S_LEAD', 'DAYS', 2.5, 10, 4),
        s_change: metric('S_CHANGE', 'COUNT', 2, 2, null),
      },
      s_fill: [{ ...metric('S_FILL', 'PERCENT', 90, 90, 100), group: { supplier_code: 'UJI-SUP-A', material_code: 'UJI-MAT-A', uom: 'KG' } }],
      open_decisions: ['OD-06: eligibility final belum ditutup.'],
      source_status: 'UJI_FIXTURE', fixture_warehouse_id: warehouseId,
    } } as never);

    const wrapper = mount(SupplierMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();

    expect(get).toHaveBeenCalledWith('/inbound/metrics', expect.objectContaining({
      params: expect.objectContaining({ warehouse_id: warehouseId }), responseFormat: 'envelope',
    }));
    expect(wrapper.text()).toContain('75%');
    expect(wrapper.text()).toContain('Tepat waktu terhadap kebutuhan');
    expect(wrapper.text()).toContain('UJI-SUP-A');
    expect(wrapper.text()).toContain('OD-06');
    expect(wrapper.text()).toContain('Gudang aktif:');
    expect(wrapper.find('[data-testid="metrics-filter-status"]').exists()).toBe(true);
  });

  it('membedakan OTD fisik NULL, populasi FINAL yang eligible, backlog, dan S-FILL per satuan', async () => {
    sessionStore.setAccount({
      accountId: 'uji-purchasing', displayName: 'Purchasing', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const unavailable = { ...metric('OTD_R', 'PERCENT', null, 0, 0), available: false, eligible_count: 0,
      insufficient_data: true, exclusions: [{ reason: 'MISSING_PHYSICAL_COMPLETION', count: 2 }] };
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {
      source_status: 'UJI_FIXTURE', physical_delivery_status: 'UNKNOWN', as_of: '2026-12-12',
      metrics: { otd_r: unavailable,
        otd_c: { ...metric('OTD_C', 'PERCENT', 100, 2, 2), eligible_count: 2, exclusions: [{ reason: 'MISSING_COMMITMENT', count: 1 }] },
        quantity_mismatch_rate: unavailable, s_lead: unavailable, s_change: unavailable },
      population: { source_count: 10, source_coverage: 'UNKNOWN', completion: { period_unknown_count: 2 },
        backlog: { due_cohort_count: 10, open_count: 8, open_overdue_count: 8 } },
      s_fill: ['KG', 'PCS'].map((uom) => ({ ...metric('S_FILL', 'PERCENT', 90, 90, 100),
        group: { supplier_code: 'SUP', material_code: 'MAT', uom }, numerator_exact: '9007199254740993.000001', denominator_exact: '9007199254740994.000002' })),
    } } as never);
    const wrapper = mount(SupplierMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    const cards = wrapper.findAll('article');
    expect(cards[0].text()).toContain('Data waktu pengiriman fisik belum terverifikasi');
    expect(cards[0].text()).not.toContain('0%');
    expect(cards[1].text()).toContain('2 memenuhi syarat');
    expect(cards[1].text()).toContain('2 / 2');
    expect(cards[1].text()).toContain('Janji supplier belum tersedia');
    expect(wrapper.text()).toContain('8 inbound terbuka melewati kebutuhan');
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(wrapper.text()).toContain('9.007.199.254.740.993,000001 KG');
    expect(wrapper.text()).toContain('9.007.199.254.740.993,000001 PCS');
  });

  it('menampilkan periode yang ditolak tanpa mempertahankan angka filter sebelumnya', async () => {
    sessionStore.setAccount({
      accountId: 'uji-purchasing', displayName: 'Purchasing', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const get = vi.spyOn(apiClient, 'get').mockRejectedValue(new ApiClientError(400, {
      code: 'INVALID_METRICS_QUERY', message: 'Periode evaluasi supplier tidak valid.', correlation_id: 'uji',
    }));
    const wrapper = mount(SupplierMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    await wrapper.findAll('input[type=date]')[0].setValue('2027-01-01');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith('/inbound/metrics', expect.objectContaining({
      params: expect.objectContaining({ date_from: '2027-01-01', page: 1 }),
    }));
    expect(wrapper.get('[role=alert]').text()).toContain('Periode evaluasi supplier tidak valid');
    expect(wrapper.find('article').exists()).toBe(false);
  });

  it('menampilkan pesan saat sesi tidak memiliki gudang aktif', async () => {
    sessionStore.clearAccount();
    const get = vi.spyOn(apiClient, 'get');
    const wrapper = mount(SupplierMetricsPage, { global: { stubs: ['RouterLink'] } });
    await flushPromises();
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('Sesi tidak memiliki gudang aktif');
  });
});
