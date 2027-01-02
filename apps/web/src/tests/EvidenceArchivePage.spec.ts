import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import EvidenceArchivePage from '../pages/inventory/EvidenceArchivePage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

const warehouseId = '10000000-0000-4000-8000-000000000001';
const otherWarehouse = '10000000-0000-4000-8000-000000000002';
const lineId = '20000000-0000-4000-8000-000000000001';
const evidenceId = '30000000-0000-4000-8000-000000000001';
const metadata = { evidence_id: evidenceId, stock_line_id: lineId, file_name: 'bukti.png', size_bytes: 68, media_type: 'image/png' };
const findButton = (wrapper: ReturnType<typeof mount<typeof EvidenceArchivePage>>, text: string) =>
  wrapper.findAll('button').find((button) => button.text().includes(text))!;

function mountWithUpload(status: 'READY' | 'PENDING_FINALIZE' = 'READY', pollingResult = 'READY') {
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) => {
    if (path === '/inventory/snapshots' && options?.params?.warehouse_id === warehouseId) return { data: { items: [{
      id: 'snapshot-1', cutoff_id: 'cutoff-1', created_at: '2026-12-12T00:00:00.000Z',
      lines: [{ id: lineId, material_code: 'UJI-MAT-01', uom: 'KG', system_quantity: '10.000000' }],
    }] } } as never;
    if (path === `/evidence/${evidenceId}`) return { data: { ...metadata, status: pollingResult } } as never;
    return { data: { items: [] } } as never;
  });
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
    data: { ...metadata, status }, status: status === 'READY' ? 201 : 202,
  });
  const wrapper = mount(EvidenceArchivePage);
  return { wrapper, get, post };
}

async function attachAndUpload(wrapper: ReturnType<typeof mount<typeof EvidenceArchivePage>>) {
  await flushPromises();
  const file = new File([new Uint8Array([1, 2, 3])], 'bukti.png', { type: 'image/png' });
  const input = wrapper.get('input[type="file"]');
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
  await findButton(wrapper, 'Unggah Bukti').trigger('click');
  await flushPromises();
}

describe('EvidenceArchivePage', () => {
  beforeEach(() => {
    sessionStore.setAccount({
      accountId: 'uji-warehouse', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [
        { id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' },
        { id: otherWarehouse, code: 'WH-UJI-2', name: 'Gudang UJI 2' },
      ], activeWarehouseId: warehouseId, mode: 'UJI',
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); sessionStore.clearAccount(); });

  it('mengunggah evidence ke baris stok dan menampilkan metadata READY', async () => {
    const { wrapper, post } = mountWithUpload();
    await attachAndUpload(wrapper);
    expect(wrapper.text()).toContain('MAT-01');
    expect(post).toHaveBeenCalledExactlyOnceWith('/evidence', expect.any(FormData), expect.objectContaining({
      headers: { 'Idempotency-Key': expect.stringMatching(/^[\da-f-]{36}$/i) },
      responseFormat: 'envelope',
    }));
    expect((post.mock.calls[0][1] as FormData).get('stock_line_id')).toBe(lineId);
    expect(wrapper.text()).toContain('tersimpan dan siap diunduh');
    expect(findButton(wrapper, 'Unduh').attributes('disabled')).toBeUndefined();
  });

  it.each(['READY', 'FAILED'] as const)('HTTP 202 pending sampai detail menyatakan %s dan polling berhenti', async (terminal) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { wrapper, get } = mountWithUpload('PENDING_FINALIZE', terminal);
    await attachAndUpload(wrapper);
    expect(wrapper.text()).toContain('Bukti sedang diproses');
    expect(wrapper.text()).not.toContain('tersimpan dan siap diunduh');
    expect(wrapper.findAll('button').some((button) => button.text() === 'Unduh' && !(button.element as HTMLButtonElement).disabled)).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    const detailPath = `/evidence/${evidenceId}`;
    expect(get).toHaveBeenCalledWith(detailPath, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    if (terminal === 'READY') {
      expect(findButton(wrapper, 'Unduh').attributes('disabled')).toBeUndefined();
    } else {
      expect(wrapper.text()).toContain('Penyelesaian unggahan bukti');
      expect(wrapper.findAll('button').some((button) => button.text() === 'Unduh' && !(button.element as HTMLButtonElement).disabled)).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(8_000);
    expect(get.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(1);
    wrapper.unmount();
  });

  it('membatasi polling pending pada sepuluh permintaan dan mempertahankan unduhan nonaktif', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { wrapper, get } = mountWithUpload('PENDING_FINALIZE', 'PENDING_FINALIZE');
    await attachAndUpload(wrapper);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(get.mock.calls.filter(([path]) => path === `/evidence/${evidenceId}`)).toHaveLength(10);
    expect(wrapper.findAll('button').some((button) => button.text() === 'Unduh' && !(button.element as HTMLButtonElement).disabled)).toBe(false);
    expect(wrapper.text()).toContain('Finalisasi masih perlu diperiksa');
    wrapper.unmount();
  });

  it('membatalkan polling saat scope berubah dan saat halaman dilepas', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { wrapper, get } = mountWithUpload('PENDING_FINALIZE', 'PENDING_FINALIZE');
    await attachAndUpload(wrapper);
    sessionStore.setActiveWarehouse(otherWarehouse);
    await flushPromises();
    expect(wrapper.text()).not.toContain('bukti.png');
    expect(wrapper.text()).not.toContain('MAT-01');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(get.mock.calls.filter(([path]) => path === `/evidence/${evidenceId}`)).toHaveLength(0);

    sessionStore.setActiveWarehouse(warehouseId);
    await attachAndUpload(wrapper);
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(get.mock.calls.filter(([path]) => path === `/evidence/${evidenceId}`)).toHaveLength(0);
  });

  it('memeriksa ulang status PENDING melalui endpoint detail dan mengakhiri polling', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { wrapper, get } = mountWithUpload('PENDING_FINALIZE');
    await attachAndUpload(wrapper);
    await findButton(wrapper, 'Periksa status').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('tersimpan dan siap diunduh');
    await vi.advanceTimersByTimeAsync(6_000);
    expect(get.mock.calls.filter(([path]) => path === `/evidence/${evidenceId}`)).toHaveLength(1);
  });

  it('menampilkan penolakan unduhan untuk bukti READY yang kehilangan izin', async () => {
    const { wrapper } = mountWithUpload();
    const download = vi.spyOn(apiClient, 'getBlob').mockRejectedValue(new ApiClientError(403, {
      code: 'FORBIDDEN', message: 'Forbidden.', correlation_id: 'uji',
    }));
    await attachAndUpload(wrapper);
    await findButton(wrapper, 'Unduh').trigger('click');
    await flushPromises();
    expect(download).toHaveBeenCalledWith(`/evidence/${evidenceId}/content`, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(wrapper.get('[role=alert]').text()).toContain('Akses bukti kartu stok ditolak');
  });

  it('menonaktifkan unggah untuk role tanpa izin', async () => {
    sessionStore.setRole('PURCHASING');
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [] }, status: 200 });
    const wrapper = mount(EvidenceArchivePage);
    await flushPromises();
    expect(wrapper.text()).toContain('tidak berhak mengunggah');
  });
});
