import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ImportWorkflowPanel from '../components/patterns/ImportWorkflowPanel.vue';
import ExpectedImportPage from '../pages/inbound/ExpectedImportPage.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';
import { settleConfirm } from '../shared/ui/confirm';
import { router } from '../router';

const warehouseId = '10000000-0000-4000-8000-000000000001';
const mountPage = (kind?: 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT') =>
  mount(ImportWorkflowPanel, { ...(kind ? { props: { kind } } : {}), global: { plugins: [router] } });

describe('ImportWorkflowPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStore.clearAccount();
  });

  it('memasang halaman UJI pada route UC-01 yang sebenarnya', () => {
    const route = router.getRoutes().find((item) => item.name === 'inbound-import-reference');
    expect(route?.path).toBe('/inbound/import-reference');
    expect(route?.components?.default).toBe(ExpectedImportPage);
  });

  it.each([
    { kind: 'COMMITMENT' as const, source: 'UJI-commitment.csv', reference: 'UJI-SRC-COM-001' },
    { kind: 'RECEIVING' as const, source: 'UJI-receiving.csv', reference: 'UJI-SRC-RCV-001' },
    { kind: 'STOCK' as const, source: 'UJI-stock.csv', reference: 'UJI-SRC-STK-001', cutoff: '20000000-0000-4000-8000-000000000002' },
    { kind: 'COUNT' as const, source: 'UJI-count.csv', reference: 'UJI-SRC-CNT-001', cutoff: '20000000-0000-4000-8000-000000000002' },
  ])('mengirim metadata $kind sesuai fixture ke API staging bersama', async ({ kind, source, reference, cutoff }) => {
    sessionStore.setAccount({
      accountId: 'uji-actor', displayName: 'UJI', role: kind === 'COMMITMENT' ? 'PURCHASING' : 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: { batch_id: 'batch-uji', kind, warehouse_id: warehouseId, mode: 'UJI', status: 'STAGED', source_hash: 'b'.repeat(64), row_count: 1 },
    } as never);
    const wrapper = mountPage(kind);
    const metadata = { kind, mode: 'UJI', contract_version: 'proposed-0.1', source_name: source, source_reference: reference, ...(cutoff ? { cutoff_id: cutoff } : {}) };
    const fixtureText = JSON.stringify({ kind, contract_version: 'proposed-0.1', metadata, rows: [] });
    const fixture = new File([fixtureText], `${kind.toLowerCase()}.proposed-0.1.json`, { type: 'application/json' });
    Object.defineProperty(fixture, 'text', { value: async () => fixtureText });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [fixture] });
    await input.trigger('change');
    await flushPromises();
    await wrapper.findAll('button')[0].trigger('click');
    await flushPromises();
    const form = post.mock.calls[0][1] as FormData;
    expect(JSON.parse(String(form.get('metadata')))).toMatchObject({ kind, warehouse_id: warehouseId, mode: 'UJI', source_name: source, source_reference: reference, ...(cutoff ? { cutoff_id: cutoff } : {}) });
  });

  it('stages an EXPECTED UJI fixture, validates it, then reads the persisted preview', async () => {
    sessionStore.setAccount({
      accountId: 'uji-actor',
      displayName: 'Purchasing UJI',
      role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }],
      activeWarehouseId: warehouseId,
      mode: 'UJI',
    });
    const staged = {
      batch_id: 'batch-uji-001', kind: 'EXPECTED' as const, warehouse_id: warehouseId,
      mode: 'UJI' as const, status: 'STAGED' as const, source_hash: 'a'.repeat(64), row_count: 1,
    };
    const preview = {
      batch_id: staged.batch_id, status: 'INVALID' as const, status_contract_status: 'PROPOSED' as const,
      error_count: 1, warning_count: 0, row_count: 1,
      issues: [{ id: 'DUPE-1', code: 'DUPLICATE_SOURCE', severity: 'ERROR', message: 'Referensi sumber sudah ada.', rowNumbers: [1] }],
      normalized_rows: [{ row_number: 1, normalized: { source_ref: 'UJI-IN-001', expected_quantity: '1.25' } }],
      preview_revision_id: '20000000-0000-4000-8000-000000000001', warning_set_hash: 'b'.repeat(64),
      preview_expires_at: new Date(Date.now() + 60_000).toISOString(), reference_revision_status: 'SOURCE REQUIRED' as const,
      audit_event_status: 'RECORDED' as const, fingerprint: 'f'.repeat(64), commit_enabled: false as const,
    };
    const post = vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: preview } as never);
    const get = vi.spyOn(apiClient, 'get')
      .mockImplementation(async (path) => path.endsWith('/preview') ? { data: preview } as never : { data: { items: [{
        batch_id: 'batch-uji-001', kind: 'EXPECTED', warehouse_id: warehouseId, mode: 'UJI', status: 'STAGED',
        preview_state: null, row_count: 1, source_reference: 'UJI-SRC-EXP-001', created_at: '2026-12-09T00:00:00.000Z',
      }] } } as never);
    const wrapper = mountPage();
    const fixtureText = JSON.stringify({
      contract_version: 'proposed-0.1', kind: 'EXPECTED',
      metadata: { kind: 'EXPECTED', mode: 'UJI', contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001' },
      rows: [],
    });
    const fixture = new File([fixtureText], 'expected.proposed-0.1.json', { type: 'application/json' });
    Object.defineProperty(fixture, 'text', { value: async () => fixtureText });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [fixture] });
    await input.trigger('change');
    await flushPromises();

    await wrapper.findAll('button')[0].trigger('click');
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    const form = post.mock.calls[0][1] as FormData;
    expect(form.get('file')).toMatchObject({ name: fixture.name, type: 'application/json' });
    expect(JSON.parse(String(form.get('metadata')))).toMatchObject({
      kind: 'EXPECTED', warehouse_id: warehouseId, mode: 'UJI', contract_version: 'proposed-0.1',
    });
    expect(wrapper.text()).toContain('Berkas siap diperiksa (1 baris).');

    await wrapper.findAll('button').find((item) => item.text().includes('Periksa data'))!.trigger('click');
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][0]).toBe('/imports/batch-uji-001/validation');
    expect(get).toHaveBeenNthCalledWith(1, '/imports', expect.objectContaining({
      params: { kind: 'EXPECTED', warehouse_id: warehouseId, limit: 20 }, responseFormat: 'envelope',
    }));
    expect(get).toHaveBeenCalledWith('/imports/batch-uji-001/preview', expect.objectContaining({ responseFormat: 'envelope' }));
    expect(wrapper.text()).toContain('Riwayat Unggahan');
    expect(wrapper.text()).toContain('UJI-SRC-EXP-001');
    expect(wrapper.text()).toContain('Hasil Pemeriksaan Data');
    expect(wrapper.text()).toContain('Tercatat');
    expect(wrapper.text()).toContain('Penyimpanan tersedia setelah pratinjau memenuhi syarat.');
    expect(wrapper.text()).toContain('UJI-IN-001');
    expect(wrapper.text()).toContain('Referensi sumber sudah ada.');
    expect(wrapper.findAll('button').some((item) => item.text().includes('Simpan data simulasi'))).toBe(false);
  });

  function stageContext() {
    sessionStore.setAccount({
      accountId: 'uji-actor',
      displayName: 'UJI',
      role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }],
      activeWarehouseId: warehouseId,
      mode: 'UJI',
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [] } } as never);
  }

  async function attachFixture(wrapper: ReturnType<typeof mountPage>) {
    const text = JSON.stringify({
      contract_version: 'proposed-0.1',
      kind: 'EXPECTED',
      metadata: { kind: 'EXPECTED', mode: 'UJI', contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001' },
      rows: [],
    });
    const fixture = new File([text], 'expected.proposed-0.1.json', { type: 'application/json' });
    Object.defineProperty(fixture, 'text', { value: async () => text });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [fixture], configurable: true });
    await input.trigger('change');
    await flushPromises();
  }

  function stageButton(wrapper: ReturnType<typeof mountPage>) {
    const button = wrapper.findAll('button').find((item) => item.text().includes('Unggah untuk diperiksa'));
    expect(button).toBeTruthy();
    return button!;
  }

  function idempotencyKeyOf(post: { mock: { calls: unknown[][] } }, call: number): string | undefined {
    const options = post.mock.calls[call][2] as { headers?: Record<string, string> } | undefined;
    return options?.headers?.['Idempotency-Key'];
  }

  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const staged = {
    batch_id: 'batch-uji-key', kind: 'EXPECTED', warehouse_id: warehouseId,
    mode: 'UJI', status: 'STAGED', source_hash: 'a'.repeat(64), row_count: 1,
  };

  it('memakai crypto.randomUUID dan menghasilkan kunci Idempotency-Key berformat UUID v4', async () => {
    stageContext();
    const randomUUID = vi.fn(() => '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    vi.stubGlobal('crypto', { randomUUID, getRandomValues: vi.fn() });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: staged } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);

    await stageButton(wrapper).trigger('click');
    await flushPromises();

    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(idempotencyKeyOf(post, 0)).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    expect(idempotencyKeyOf(post, 0)).toMatch(uuidV4);
    wrapper.unmount();
  });

  it('fallback getRandomValues menghasilkan UUID v4 berformat 8-4-4-4-12', async () => {
    stageContext();
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.fill(0);
      return bytes;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: staged } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);

    await stageButton(wrapper).trigger('click');
    await flushPromises();

    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(idempotencyKeyOf(post, 0)).toBe('00000000-0000-4000-8000-000000000000');
    expect(idempotencyKeyOf(post, 0)).toMatch(uuidV4);
    wrapper.unmount();
  });

  it.each([false, true])('mengirim fingerprint dan hash warning lalu menangani stale=%s', async (stale) => {
    stageContext();
    const stagedCommit = {
      batch_id: 'batch-uji-commit', kind: 'EXPECTED' as const, warehouse_id: warehouseId,
      mode: 'UJI' as const, status: 'STAGED' as const, source_hash: 'a'.repeat(64), row_count: 1,
    };
    const preview = {
      batch_id: stagedCommit.batch_id, status: 'VALID' as const, status_contract_status: 'PROPOSED' as const,
      error_count: 0, warning_count: 1, row_count: 1,
      issues: [{ id: 'W-1', code: 'WARNING_UJI', severity: 'WARNING' as const, message: 'Periksa nilai.' }],
      normalized_rows: [{ row_number: 1, normalized: { source_ref: 'UJI-IN-001' } }],
      preview_revision_id: '20000000-0000-4000-8000-000000000001', warning_set_hash: 'b'.repeat(64),
      preview_expires_at: new Date(Date.now() + 60_000).toISOString(), reference_revision_status: 'SOURCE REQUIRED' as const,
      audit_event_status: 'RECORDED' as const, fingerprint: 'a'.repeat(64), commit_enabled: true,
    };
    const post = vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: stagedCommit } as never)
      .mockResolvedValueOnce({ data: preview } as never)
      .mockImplementationOnce(async () => {
        if (stale) throw new ApiClientError(409, {
          code: 'PREVIEW_STALE', message: 'Preview stale.', correlation_id: 'uji',
        });
        return { data: { batch_id: stagedCommit.batch_id, state: 'COMMITTED', committed_count: 1 } } as never;
      });
    vi.spyOn(apiClient, 'get')
      .mockImplementation(async (path) => path.endsWith('/preview')
        ? { data: preview } as never : { data: { items: [] } } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);
    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((item) => item.text().includes('Periksa data'))!.trigger('click');
    await flushPromises();

    const commitButton = wrapper.findAll('button').find((item) => item.text().includes('Simpan data simulasi'));
    expect(commitButton).toBeTruthy();
    await commitButton!.trigger('click');
    settleConfirm(true);
    await flushPromises();

    expect(post).toHaveBeenNthCalledWith(3, '/imports/batch-uji-commit/commit', {
      preview_fingerprint: 'a'.repeat(64),
      warning_set_hash: 'b'.repeat(64),
    }, expect.objectContaining({ responseFormat: 'envelope' }));
    expect(idempotencyKeyOf(post, 2)).toMatch(uuidV4);
    if (stale) {
      expect(wrapper.text()).toContain('Data telah berubah. Periksa ulang sebelum menyimpan.');
      expect(wrapper.findAll('button').some((item) => item.text().includes('Simpan data simulasi'))).toBe(false);
      expect(wrapper.text()).not.toContain('Data simulasi tersimpan');
    } else {
      expect(wrapper.text()).toContain('Data simulasi tersimpan');
    }
    wrapper.unmount();
  });

  function validPreview(overrides: Record<string, unknown> = {}) {
    return {
      batch_id: staged.batch_id, status: 'VALID', error_count: 0, warning_count: 0, row_count: 1,
      issues: [], normalized_rows: [{ row_number: 1, normalized: { source_ref: 'UJI-IN-001' } }],
      preview_revision_id: '20000000-0000-4000-8000-000000000001', warning_set_hash: 'b'.repeat(64),
      preview_expires_at: new Date(Date.now() + 60_000).toISOString(), fingerprint: 'f'.repeat(64),
      commit_enabled: true, ...overrides,
    };
  }

  function action(wrapper: ReturnType<typeof mountPage>, label: string) {
    const result = wrapper.findAll('button').find((item) => item.text() === label);
    expect(result, label).toBeDefined();
    return result!;
  }

  it('menerima 120 warning melalui hash API setelah pengguna mengonfirmasi', async () => {
    stageContext();
    const warnings = Array.from({ length: 120 }, (_, index) => ({
      id: `W-${index}`, affectedRowNumbers: [index + 1], code: 'DRIFT', severity: 'WARNING', message: `Peringatan ${index + 1}`,
    }));
    const preview = validPreview({
      warning_count: warnings.length, row_count: warnings.length, issues: warnings,
      warning_groups: [{ code: 'DRIFT', component: 'rows', count: 120, affected_row_numbers: [1, 120] }],
    });
    vi.mocked(apiClient.get).mockImplementation(async (path) => ({
      data: path.endsWith('/preview') ? preview : { items: [] },
    }) as never);
    const post = vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: preview } as never)
      .mockResolvedValueOnce({ data: { batch_id: staged.batch_id, state: 'COMMITTED', committed_count: 120 } } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);
    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await action(wrapper, 'Periksa data').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('120 peringatan');
    await action(wrapper, 'Simpan data simulasi').trigger('click');
    settleConfirm(false);
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(2);
    const commit = action(wrapper, 'Simpan data simulasi');
    (commit.element as HTMLButtonElement).click();
    (commit.element as HTMLButtonElement).click();
    settleConfirm(true);
    await flushPromises();
    expect(post.mock.calls.filter(([path]) => path.endsWith('/commit'))).toHaveLength(1);
    expect(post.mock.calls[2][1]).toEqual({ preview_fingerprint: preview.fingerprint, warning_set_hash: preview.warning_set_hash });
    expect(wrapper.text()).toContain('120 baris');
  });

  it('memulihkan preview stale, mewajibkan konfirmasi baru dan mengirim sidik revisi baru', async () => {
    stageContext();
    const initial = validPreview();
    const recovery = {
      batch_id: staged.batch_id, source_hash: staged.source_hash, outcome: 'CHANGED', reason: 'Dependensi berubah.',
      allowed_actions: ['REVALIDATE'], retry_mutation: true,
    };
    const revision = validPreview({
      preview_revision_id: '20000000-0000-4000-8000-000000000002', warning_set_hash: 'c'.repeat(64),
      fingerprint: 'd'.repeat(64), warning_count: 1,
    });
    vi.mocked(apiClient.get).mockImplementation(async (path) => ({
      data: path.endsWith('/preview') ? initial : path.endsWith('/recovery') ? recovery : { items: [] },
    }) as never);
    const post = vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: initial } as never)
      .mockRejectedValueOnce(new ApiClientError(409, { code: 'PREVIEW_STALE', message: 'Stale.', correlation_id: 'uji' }))
      .mockResolvedValueOnce({ data: { performed: true, preview: revision } } as never)
      .mockResolvedValueOnce({ data: { batch_id: staged.batch_id, state: 'COMMITTED', committed_count: 1 } } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);
    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await action(wrapper, 'Periksa data').trigger('click');
    await flushPromises();
    await action(wrapper, 'Simpan data simulasi').trigger('click');
    await flushPromises();
    await action(wrapper, 'Periksa status unggahan').trigger('click');
    await flushPromises();
    await action(wrapper, 'Periksa ulang unggahan').trigger('click');
    await flushPromises();
    expect(post.mock.calls[3][1]).toEqual({ action: 'REVALIDATE', source_hash: staged.source_hash });
    expect(wrapper.text()).toContain('Pratinjau baru tersedia');
    await action(wrapper, 'Simpan data simulasi').trigger('click');
    expect(post).toHaveBeenCalledTimes(4);
    settleConfirm(true);
    await flushPromises();
    expect(post.mock.calls[4][1]).toEqual({ preview_fingerprint: revision.fingerprint, warning_set_hash: revision.warning_set_hash });
    expect(idempotencyKeyOf(post, 4)).not.toBe(idempotencyKeyOf(post, 2));
  });

  it('hasil commit yang belum diketahui mempertahankan revisi dan kunci sampai retry terkonfirmasi', async () => {
    stageContext();
    const preview = validPreview();
    vi.mocked(apiClient.get).mockImplementation(async (path) => ({
      data: path.endsWith('/preview') ? preview : { items: [] },
    }) as never);
    const post = vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: preview } as never)
      .mockRejectedValueOnce(new ApiClientError(503, { code: 'UNKNOWN_OUTCOME', message: 'Timeout.', correlation_id: 'uji' }, 'unknown'))
      .mockResolvedValueOnce({ data: { batch_id: staged.batch_id, state: 'COMMITTED', committed_count: 1 } } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);
    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await action(wrapper, 'Periksa data').trigger('click');
    await flushPromises();
    await action(wrapper, 'Simpan data simulasi').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Hasil penyimpanan belum diketahui');
    expect(wrapper.text()).not.toContain('Data simulasi tersimpan');
    await action(wrapper, 'Ulangi penyimpanan yang sama').trigger('click');
    await flushPromises();
    expect(post.mock.calls[3][1]).toEqual(post.mock.calls[2][1]);
    expect(idempotencyKeyOf(post, 3)).toBe(idempotencyKeyOf(post, 2));
    expect(wrapper.text()).toContain('Data simulasi tersimpan');
  });

  it('retry memakai ulang kunci yang sama untuk submission logis yang sama', async () => {
    stageContext();
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.fill(0);
      return bytes;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    const post = vi.spyOn(apiClient, 'post')
      .mockRejectedValueOnce(new Error('jaringan'))
      .mockResolvedValueOnce({ data: staged } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);

    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await stageButton(wrapper).trigger('click');
    await flushPromises();

    expect(post).toHaveBeenCalledTimes(2);
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(idempotencyKeyOf(post, 1)).toBe(idempotencyKeyOf(post, 0));
    expect(idempotencyKeyOf(post, 1)).toMatch(uuidV4);
    wrapper.unmount();
  });

  it('submission baru setelah reset mendapat kunci UUID v4 yang berbeda', async () => {
    stageContext();
    const randomUUID = vi.fn()
      .mockReturnValueOnce('3f2504e0-4f89-41d3-9a0c-0305e82c3301')
      .mockReturnValueOnce('8c32f1a4-2b7d-4c9e-b3f6-0a1d5e7c9b42');
    vi.stubGlobal('crypto', { randomUUID });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: staged } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);

    await stageButton(wrapper).trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((item) => item.text().includes('Unggah Data Baru'))!.trigger('click');
    await flushPromises();
    await attachFixture(wrapper);
    await stageButton(wrapper).trigger('click');
    await flushPromises();

    expect(randomUUID).toHaveBeenCalledTimes(2);
    expect(idempotencyKeyOf(post, 0)).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    expect(idempotencyKeyOf(post, 1)).toBe('8c32f1a4-2b7d-4c9e-b3f6-0a1d5e7c9b42');
    expect(idempotencyKeyOf(post, 1)).not.toBe(idempotencyKeyOf(post, 0));
    expect(idempotencyKeyOf(post, 1)).toMatch(uuidV4);
    wrapper.unmount();
  });

  it('membatalkan staging melalui API dan menampilkan hasil tanpa success palsu', async () => {
    sessionStore.setAccount({
      accountId: 'uji-actor', displayName: 'Purchasing UJI', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const staged = {
      batch_id: 'batch-uji-cancel', kind: 'EXPECTED' as const, warehouse_id: warehouseId,
      mode: 'UJI' as const, status: 'STAGED' as const, source_hash: 'c'.repeat(64), row_count: 1,
    };
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { items: [] } } as never);
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: { batch_id: staged.batch_id, state: 'CANCELLED' } } as never);
    const wrapper = mountPage();
    const fixtureText = JSON.stringify({
      contract_version: 'proposed-0.1', kind: 'EXPECTED',
      metadata: { kind: 'EXPECTED', mode: 'UJI', contract_version: 'proposed-0.1', source_name: 'UJI-expected.csv', source_reference: 'UJI-SRC-EXP-001' },
      rows: [],
    });
    const fixture = new File([fixtureText], 'expected.proposed-0.1.json', { type: 'application/json' });
    Object.defineProperty(fixture, 'text', { value: async () => fixtureText });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [fixture] });
    await input.trigger('change');
    await flushPromises();
    await wrapper.findAll('button')[0].trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((button) => button.text().includes('Batalkan unggahan simulasi'))!.trigger('click');
    settleConfirm(true);
    await flushPromises();
    expect(post.mock.calls[1]?.[0]).toBe('/imports/batch-uji-cancel/cancellation');
    expect(wrapper.text()).toContain('Dibatalkan');
    expect(wrapper.text()).toContain('Unggahan simulasi dibatalkan');
    expect(wrapper.findAll('button').find((button) => button.text().includes('Batalkan unggahan simulasi'))).toBeUndefined();
  });

  it('melanjutkan batch tersimpan dari riwayat dan membaca ulang preview', async () => {
    sessionStore.setAccount({
      accountId: 'uji-actor', displayName: 'Purchasing UJI', role: 'PURCHASING',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const preview = {
      batch_id: 'batch-resume', status: 'VALID' as const, status_contract_status: 'PROPOSED' as const,
      error_count: 0, warning_count: 0, row_count: 2, issues: [],
      normalized_rows: [{ row_number: 1, normalized: { source_ref: 'UJI-RESUME-001' } }],

      preview_expires_at: new Date(Date.now() + 60_000).toISOString(), reference_revision_status: 'SOURCE REQUIRED' as const,
      audit_event_status: 'RECORDED' as const, fingerprint: 'f'.repeat(64), commit_enabled: true as const,
    };
    const get = vi.spyOn(apiClient, 'get')
      .mockImplementation(async (path) => path.endsWith('/preview')
        ? { data: preview } as never
        : { data: { items: [{
          batch_id: 'batch-resume', kind: 'EXPECTED', warehouse_id: warehouseId, mode: 'UJI', status: 'PREVIEW_READY',
          preview_state: 'VALID', row_count: 1, source_reference: 'UJI-SRC-RESUME', created_at: '2026-12-09T00:00:00.000Z',
        }] } } as never);
    const wrapper = mountPage();
    await attachFixture(wrapper);
    expect(wrapper.text()).toContain('UJI-SRC-EXP-001');
    const loadHistoryButton = wrapper.findAll('button').find((button) => button.text().includes('Muat riwayat unggahan'));
    expect(loadHistoryButton).toBeDefined();
    await loadHistoryButton?.trigger('click');
    await flushPromises();
    const resumeButton = wrapper.findAll('button').find((button) => button.text().includes('Lihat hasil pemeriksaan'));
    expect(resumeButton).toBeDefined();
    await resumeButton?.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenNthCalledWith(1, '/imports', expect.objectContaining({
      params: { kind: 'EXPECTED', warehouse_id: warehouseId, limit: 20 }, responseFormat: 'envelope',
    }));
    expect(get).toHaveBeenCalledWith('/imports/batch-resume/preview', expect.objectContaining({ responseFormat: 'envelope' }));
    expect(wrapper.text()).toContain('Format data telah berubah. Periksa ulang sebelum menyimpan.');
    expect(wrapper.findAll('button').some((item) => item.text().includes('Simpan data simulasi'))).toBe(false);
    expect(wrapper.text()).toContain('UJI-RESUME-001');
    expect(wrapper.text()).toContain('Rujukan UJI-SRC-RESUME');
    expect(wrapper.text()).not.toContain('UJI-SRC-EXP-001');
  });

  it('menampilkan StockBalancePreview untuk preview STOCK dengan cutoff dari batch', async () => {
    sessionStore.setAccount({
      accountId: 'uji-wh', displayName: 'Warehouse UJI', role: 'WAREHOUSE',
      warehouses: [{ id: warehouseId, code: 'WH-UJI', name: 'Gudang UJI' }], activeWarehouseId: warehouseId, mode: 'UJI',
    });
    const cutoffId = '20000000-0000-4000-8000-000000000002';
    const staged = {
      batch_id: 'batch-stock-001', kind: 'STOCK' as const, warehouse_id: warehouseId,
      mode: 'UJI' as const, status: 'STAGED' as const, source_hash: 'd'.repeat(64), row_count: 1,
    };
    const preview = {
      batch_id: staged.batch_id, kind: 'STOCK' as const, warehouse_id: warehouseId, mode: 'UJI' as const,
      cutoff_id: cutoffId, status: 'VALID' as const, status_contract_status: 'PROPOSED' as const,
      error_count: 0, warning_count: 0, row_count: 1, issues: [],
      normalized_rows: [{ row_number: 1, normalized: { material_code: 'UJI-MAT-01', uom: 'KG', system_quantity: '10.000000' } }],
      preview_revision_id: '20000000-0000-4000-8000-000000000001', warning_set_hash: 'b'.repeat(64),
      preview_expires_at: new Date(Date.now() + 60_000).toISOString(), reference_revision_status: 'SOURCE REQUIRED' as const,
      audit_event_status: 'RECORDED' as const, fingerprint: 'f'.repeat(64), commit_enabled: false as const,
    };
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [] } } as never);
    vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: staged } as never)
      .mockResolvedValueOnce({ data: preview } as never);
    const get = vi.spyOn(apiClient, 'get')
      .mockImplementation(async (path) => path.endsWith('/preview')
        ? { data: preview } as never : { data: { items: [] } } as never);
    const wrapper = mountPage('STOCK');
    const fixtureText = JSON.stringify({
      contract_version: 'proposed-0.1', kind: 'STOCK',
      metadata: { kind: 'STOCK', mode: 'UJI', contract_version: 'proposed-0.1', source_name: 'UJI-stock.csv', source_reference: 'UJI-SRC-STK-001', cutoff_id: cutoffId },
      rows: [],
    });
    const fixture = new File([fixtureText], 'stock.proposed-0.1.json', { type: 'application/json' });
    Object.defineProperty(fixture, 'text', { value: async () => fixtureText });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [fixture] });
    await input.trigger('change');
    await flushPromises();
    await wrapper.findAll('button')[0].trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((item) => item.text().includes('Periksa data'))!.trigger('click');
    await flushPromises();
    expect(get).toHaveBeenCalledWith('/imports/batch-stock-001/preview', expect.objectContaining({ responseFormat: 'envelope' }));
    expect(wrapper.text()).toContain('Pratinjau data stok tersimpan');
    expect(wrapper.text()).toContain('MAT-01');
    expect(wrapper.text()).toContain('10');
    expect(wrapper.text()).toContain('Saldo sistem');
  });
});
