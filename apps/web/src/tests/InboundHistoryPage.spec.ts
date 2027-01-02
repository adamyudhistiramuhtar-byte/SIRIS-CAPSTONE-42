import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';
import InboundHistoryPage from '../pages/inbound/InboundHistoryPage.vue';
import { router } from '../router';
import expectedFixture from '../../../../database/fixtures/uji/expected.proposed-0.1.json';
import commitmentFixture from '../../../../database/fixtures/uji/commitment.proposed-0.1.json';
import {
  buildInboundHistory,
  formatDate,
  formatEventAt,
  type CommitmentInput,
  type ExpectedInput,
} from '../shared/inbound/inbound-history';

const expected = (expectedFixture.rows as { normalized: ExpectedInput }[]).map((row) => row.normalized);
const commitments = (commitmentFixture.rows as { normalized: CommitmentInput }[]).map((row) => row.normalized);
const negatives = commitmentFixture.negative_cases as { case_id: string; normalized: CommitmentInput }[];

const EXPECTED_A: ExpectedInput = {
  source_ref: 'A',
  material_code: 'M',
  supplier_code: 'S',
  uom: 'KG',
  requested_date: '2026-11-10',
  expected_quantity: '1.000000',
};

function event(ref: string, type: 'INITIAL' | 'CHANGE', promised: string, at: string, inbound = 'A'): CommitmentInput {
  return { inbound_source_ref: inbound, event_ref: ref, event_type: type, promised_date: promised, event_at: at };
}

describe('buildInboundHistory', () => {
  it('menyusun histori UJI-IN-001 berurutan dan tidak menimpa tanggal kebutuhan', () => {
    const { entries, orphanEvents } = buildInboundHistory(expected, commitments);
    const first = entries.find((item) => item.sourceRef === 'UJI-IN-001');
    expect(first?.requestedDate).toBe('2026-11-10');
    expect(first?.events.map((item) => item.eventRef)).toEqual(['UJI-COM-001', 'UJI-COM-002']);
    expect(first?.events.map((item) => item.promisedDate)).toEqual(['2026-11-11', '2026-11-13']);
    expect(first?.currentPromisedDate).toBe('2026-11-13');
    expect(first?.events.filter((item) => item.isCurrent)).toHaveLength(1);
    expect(first?.sequenceIssue).toBeNull();
    expect(orphanEvents).toEqual([]);
  });

  it('inbound tanpa event tetap tampil dengan histori kosong dan tanpa janji', () => {
    const second = buildInboundHistory(expected, commitments).entries.find((item) => item.sourceRef === 'UJI-IN-002');
    expect(second?.events).toEqual([]);
    expect(second?.currentPromisedDate).toBeNull();
    expect(second?.requestedDate).toBe('2026-11-11');
  });

  it('mengurutkan menurut instan waktu, bukan menurut teks, lintas offset', () => {
    // 10:00+07:00 = 03:00Z lebih awal daripada 05:00Z walaupun teksnya "10..." lebih besar.
    const result = buildInboundHistory(
      [EXPECTED_A],
      [
        event('E2', 'CHANGE', '2026-11-14', '2026-11-10T05:00:00Z'),
        event('E1', 'INITIAL', '2026-11-12', '2026-11-10T10:00:00+07:00'),
      ],
    );
    expect(result.entries[0].events.map((item) => item.eventRef)).toEqual(['E1', 'E2']);
    expect(result.entries[0].currentPromisedDate).toBe('2026-11-14');
  });

  it('menjaga urutan masukan untuk event dengan waktu sama', () => {
    const result = buildInboundHistory(
      [EXPECTED_A],
      [
        event('E1', 'INITIAL', '2026-11-12', '2026-11-10T08:00:00+07:00'),
        event('E2', 'CHANGE', '2026-11-13', '2026-11-10T08:00:00+07:00'),
      ],
    );
    expect(result.entries[0].events.map((item) => item.eventRef)).toEqual(['E1', 'E2']);
  });

  it('menandai CHANGE tanpa INITIAL sebagai urutan tidak sah tanpa membuang event', () => {
    const result = buildInboundHistory(
      [EXPECTED_A],
      [event('E1', 'CHANGE', '2026-11-12', '2026-11-10T08:00:00+07:00')],
    );
    expect(result.entries[0].sequenceIssue).toBe('CHANGE_WITHOUT_INITIAL');
    expect(result.entries[0].events).toHaveLength(1);
  });

  it('melaporkan event tanpa referensi EXPECTED (MISSING_REFERENCE) dan tidak membuangnya diam-diam', () => {
    const orphan = negatives.find((item) => item.case_id === 'UJI-COM-NEG-02')!.normalized;
    const { entries, orphanEvents } = buildInboundHistory(expected, [...commitments, orphan]);
    expect(orphanEvents).toHaveLength(1);
    expect(orphanEvents[0]).toMatchObject({ event_ref: 'UJI-COM-004', issue: 'MISSING_REFERENCE' });
    expect(entries.flatMap((item) => item.events.map((e) => e.eventRef))).not.toContain('UJI-COM-004');
  });

  it('tidak mengubah masukan', () => {
    const before = JSON.stringify([expected, commitments]);
    buildInboundHistory(expected, commitments);
    expect(JSON.stringify([expected, commitments])).toBe(before);
  });
});

describe('format tampilan', () => {
  it('formatDate memakai bulan Indonesia dan membiarkan format tak dikenal', () => {
    expect(formatDate('2026-11-11')).toBe('11 Nov 2026');
    expect(formatDate('2026-05-03')).toBe('3 Mei 2026');
    expect(formatDate('2026-13-01')).toBe('2026-13-01');
    expect(formatDate('kemarin')).toBe('kemarin');
  });

  it('formatEventAt tidak mengonversi zona dan tidak mengarang zona', () => {
    expect(formatEventAt('2026-11-10T08:00:00+07:00')).toBe('10 Nov 2026 08:00 (UTC+07:00)');
    expect(formatEventAt('2026-11-10T08:00:00Z')).toBe('10 Nov 2026 08:00 (UTC)');
    expect(formatEventAt('2026-11-12T08:00:00')).toBe('12 Nov 2026 08:00 (zona waktu tidak tercatat)');
    expect(formatEventAt('bukan waktu')).toBe('bukan waktu');
  });
});

const warehouseId = '10000000-0000-4000-8000-000000000001';
const asOf = '2026-11-13';
const provenance = {
  inbound_id: 'IN-A', source_ref: 'PO-42-LINE-1', material_code: 'MAT-01', supplier_code: 'SUP-01',
  occurred_at_exact: '2026-11-10T01:00:00.123456Z', recorded_at: '2026-11-10T01:00:00Z',
  expected_quantity: '100.000000', reference_uom: 'KG', requested_date: '2026-11-10',
  source_batch_id: 'e-batch', source_row_id: 'e-line', received_quantity: null,
};
const expectedEvent = { ...provenance, event_id: 'E', event_type: 'EXPECTED', event_time_basis: 'REQUESTED_DATE' };
const receipt = {
  ...provenance, event_id: 'R8', event_ref: 'RCPT-8', event_type: 'RECEIVING', receipt_event_kind: 'RECEIPT',
  receipt_status: 'SUPERSEDED', received_quantity: '8.000000', uom: 'KG',
};
const correction = {
  ...receipt, event_id: 'R10', event_ref: 'RCPT-10', receipt_event_kind: 'CORRECTION',
  receipt_status: 'ACTIVE', supersedes_event_ref: 'RCPT-8', received_quantity: '10.000000',
};
const assessment = {
  lifecycle: 'OPEN', requested_date: provenance.requested_date, closing_at: null,
  original_commitment: { promised_date: '2026-11-11', event_ref: 'COM-01' },
  effective_commitment: { promised_date: '2026-11-13', event_ref: 'COM-02' },
  time: { status: 'UNKNOWN', basis: 'UNAVAILABLE', physical_delivery_status: 'UNKNOWN', physical_delivery_at: null },
  quantity: {
    status: 'PENDING', progress: 'PARTIAL', expected_uom: 'KG',
    observed_received_quantity: '40.000000', remaining_quantity: '60.000000', observed_by_uom: [],
  },
  source_coverage: 'UNKNOWN', data_quality: [],
};

async function openHistory() {
  const views = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/inbound/history', name: 'inbound-history', component: InboundHistoryPage },
    { path: '/inbound/import-receiving', name: 'inbound-import-receiving', component: InboundHistoryPage },
  ] });
  await views.push('/inbound/history');
  const wrapper = mount(InboundHistoryPage, { global: { plugins: [views] } });
  await flushPromises();
  return wrapper;
}

function mockHistory(items: unknown[], expectedAssessment: unknown = assessment, cursor: string | null = null) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (path) => ({
    data: path === '/inbound/exceptions'
      ? { items: expectedAssessment ? [{ inbound_id: provenance.inbound_id, assessment: expectedAssessment }] : [], next_cursor: null }
      : { items, next_cursor: cursor, as_of: asOf },
  }) as never);
}

describe('InboundHistoryPage', () => {
  beforeEach(() => sessionStore.setAccount({
    accountId: 'warehouse', role: 'WAREHOUSE', displayName: 'Warehouse',
    warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
  }));
  afterEach(() => { vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('menampilkan kebutuhan dan kedua janji sebagai tanggal terpisah serta progres OPEN', async () => {
    mockHistory([expectedEvent, {
      ...provenance, event_id: 'COM1', event_ref: 'COM-01', event_type: 'INITIAL', promised_date: '2026-11-11',
    }, {
      ...provenance, event_id: 'COM2', event_ref: 'COM-02', event_type: 'CHANGE', promised_date: '2026-11-13',
    }]);
    const wrapper = await openHistory();
    expect(wrapper.text()).toContain('Batas waktu barang dibutuhkan10 Nov 2026');
    expect(wrapper.text()).toContain('Janji awal11 Nov 2026');
    expect(wrapper.text()).toContain('Janji pengiriman yang berlaku13 Nov 2026');
    expect(wrapper.text()).toContain('Perubahan janji pengiriman');
    expect(wrapper.text()).toContain('Masih Berjalan');
    expect(wrapper.text()).toContain('Penerimaan yang berlaku40 KG');
    expect(wrapper.text()).toContain('Sisa jumlah pesanan60 KG');
    expect(wrapper.text()).toContain('Diterima sebagian');
    expect(wrapper.text()).not.toContain('SHORT');
    expect(wrapper.get('a').attributes('href')).toBe('/inbound/import-receiving');
  });

  it('menampilkan kedua receipt serta kuantitas aktif dan hasil FINAL yang diterbitkan API', async () => {
    mockHistory([expectedEvent, receipt, correction, {
      ...receipt, event_id: 'C', event_ref: 'CLOSE-EVENT', receipt_status: 'ACTIVE', is_closing: true,
      received_quantity: '0.000000', closing_reference: 'CLOSE-42',
    }], {
      ...assessment, lifecycle: 'FINAL', closing_at: '2026-11-13T01:00:00Z',
      time: { ...assessment.time, status: 'ON_TIME', basis: 'CLOSING_PROXY' },
      quantity: { ...assessment.quantity, status: 'SHORT', observed_received_quantity: '10.000000', remaining_quantity: '90.000000' },
    });
    const wrapper = await openHistory();
    expect(wrapper.text()).toContain('Sudah Ditutup');
    expect(wrapper.text()).toContain('Jumlah Kurang');
    expect(wrapper.text()).toContain('Penerimaan yang berlaku10 KG');
    expect(wrapper.text()).toContain('Kedatangan fisikBelum terverifikasi');
    expect(wrapper.find('a').exists()).toBe(false);
    const rows = wrapper.findAll('tbody tr');
    expect(rows[1].text()).toContain('RCPT-8');
    expect(rows[1].text()).toContain('Digantikan oleh koreksi');
    expect(rows[2].text()).toContain('Menggantikan RCPT-8');
    expect(rows[2].text()).toContain('Aktif pada tanggal evaluasi');
    expect(rows[3].text()).toContain('CLOSE-42');
    expect(rows[2].get('time').attributes('datetime')).toBe(provenance.occurred_at_exact);
  });

  it('memisahkan dua line pada material yang sama dan mempertahankan janji yang belum tersedia', async () => {
    mockHistory([expectedEvent, {
      ...expectedEvent, event_id: 'E2', inbound_id: 'IN-B', source_ref: 'PO-42-LINE-2',
    }]);
    const wrapper = await openHistory();
    expect(wrapper.findAll('option').map((item) => item.text())).toEqual([
      'Pilih pesanan', 'PO-42-LINE-1 · MAT-01', 'PO-42-LINE-2 · MAT-01',
    ]);
    await wrapper.get('select').setValue('IN-B');
    await flushPromises();
    expect(wrapper.text()).toContain('Detail pesanan PO-42-LINE-2');
    expect(wrapper.text()).toContain('Janji pengiriman yang berlakuTidak tersedia');
    expect(wrapper.text()).not.toContain('40 KG');
  });

  it('mengirim cursor tanpa mengubahnya lalu memulai ulang pada as_of baru', async () => {
    const get = mockHistory([expectedEvent], assessment, 'opaque.cursor/:==');
    const wrapper = await openHistory();
    await wrapper.findAll('button').find((button) => button.text().includes('halaman riwayat berikutnya'))!.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inbound/history', expect.objectContaining({
      params: expect.objectContaining({ cursor: 'opaque.cursor/:==' }),
    }));
    await wrapper.get('input[type=date]').setValue('2026-11-11');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/inbound/history', expect.objectContaining({
      params: expect.objectContaining({ cursor: undefined, as_of: '2026-11-11' }),
    }));
  });

  it('menampilkan langkah pemulihan ketika cursor versi lama ditolak', async () => {
    const get = mockHistory([expectedEvent], assessment, 'old');
    const wrapper = await openHistory();
    get.mockRejectedValueOnce(new ApiClientError(400, { code: 'INVALID_CURSOR', message: 'invalid', correlation_id: 'uji' }));
    await wrapper.findAll('button').find((button) => button.text().includes('halaman riwayat berikutnya'))!.trigger('click');
    await flushPromises();
    expect(wrapper.get('[role=alert]').text()).toContain('Muat ulang riwayat dari awal');
  });

  it('menyediakan keadaan kosong UJI tanpa aksi mutasi', async () => {
    mockHistory([]);
    const wrapper = await openHistory();
    expect(wrapper.text()).toContain('Data simulasi');
    expect(wrapper.text()).toContain('Belum ada data pesanan masuk untuk tanggal ini');
    expect(wrapper.find('input[type="file"]').exists()).toBe(false);
    expect(wrapper.find('select').exists()).toBe(false);
  });

  it('terdaftar pada rute inbound-history', () => {
    const route = router.getRoutes().find((item) => item.name === 'inbound-history');
    expect(route?.components?.default).toBe(InboundHistoryPage);
    expect(route?.meta.ucId).toBe('UC-07');
  });
});
