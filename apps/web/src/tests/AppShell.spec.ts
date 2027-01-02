import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import AppShell from '../layouts/AppShell.vue';
import type { Permission } from '@siris/contracts';
import { apiClient, ApiClientError } from '../shared/api/client';
import { DEFAULT_UJI_CONTEXT, restoreAuthenticatedSession, sessionStore } from '../shared/session/session-context';

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    {
      path: '/',
      component: { template: '<div>Beranda</div>' },
      meta: {
        title: 'Beranda',
        description: 'Halaman beranda aplikasi',
      },
    },
    {
      path: '/:pathMatch(.*)*',
      component: { template: '<div>Placeholder</div>' },
    },
  ],
});

describe('AppShell Component Smoke Test', () => {
  beforeEach(() => {
    sessionStore.setAccount(DEFAULT_UJI_CONTEXT);
    vi.spyOn(apiClient, 'get').mockImplementation(async (path, options) => {
      if (path !== '/auth/permissions') return { data: { items: [] } } as never;
      const grants: Record<string, Permission[]> = {
        WAREHOUSE: ['inbound.receipt.write', 'inbound.read', 'inventory.sources.write', 'audit.operational.read'],
        PURCHASING: ['inbound.plan.write', 'inbound.read', 'work_order.read', 'audit.operational.read'],
        PRODUCTION: ['work_order.read', 'audit.operational.read'],
      };
      return { data: { warehouse_id: options?.params?.warehouse_id, mode: 'UJI',
        permissions: (grants[sessionStore.state.role ?? ''] ?? []).map((permission) => ({ permission, projection: 'OPERATIONAL' })),
      } } as never;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStore.setAccount(DEFAULT_UJI_CONTEXT);
  });

  it('Harus merender identitas SIRIS, Context Strip, dan grup navigasi', async () => {
    router.push('/');
    await router.isReady();
    await sessionStore.ensurePermissions();

    const wrapper = mount(AppShell, {
      global: {
        plugins: [router],
        stubs: {
          'router-view': {
            template: '<div class="test-router-view">Main Content</div>',
          },
        },
      },
    });

    await flushPromises();
    const text = wrapper.text();

    // Verifikasi identitas brand
    expect(text).toContain('SIRIS');
    expect(text).toContain('PT Harina Chemicals Industry');

    // Verifikasi Context Strip (design.md signature)
    expect(text).toContain('Sesi');
    expect(text).toContain('Data Simulasi');
    expect(text).toContain('Gudang Bahan Baku');

    // Verifikasi Grup Navigasi
    expect(text).toContain('Utama');
    expect(text).toContain('Pengiriman');
    expect(text).toContain('Data Pendukung');

    // Konteks bawaan UJI adalah PURCHASING: grup yang bukan miliknya tidak tampil (SRS-36 §6.2)
    expect(text).not.toContain('Bandingkan Stok');
    expect(text).toContain('Riwayat Aktivitas');
  });

  function mountShell(attachToBody = false) {
    return mount(AppShell, {
      ...(attachToBody ? { attachTo: document.body } : {}),
      global: {
        plugins: [router],
        stubs: { 'router-view': { template: '<div />' } },
      },
    });
  }

  it('menu WAREHOUSE memuat Persediaan dan Audit, tanpa impor Purchasing', async () => {
    sessionStore.setRole('WAREHOUSE');
    await sessionStore.ensurePermissions();
    const wrapper = mountShell();
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain('Persediaan');
    expect(text).not.toContain('Bandingkan Stok');
    expect(text).toContain('Riwayat Aktivitas');
    expect(text).toContain('Unggah Penerimaan Barang');
    expect(text).not.toContain('Unggah Jadwal Pemasok');
    expect(text).not.toContain('Statistik Kinerja Pemasok');
  });

  it('PRODUCTION melihat Beranda dan Referensi Material WO sebagai tautan aktif', async () => {
    sessionStore.setRole('PRODUCTION');
    await sessionStore.ensurePermissions();
    const wrapper = mountShell();
    await flushPromises();
    const links = wrapper.findAll('nav a').map((a) => a.text());
    expect(links).toEqual(['Beranda', 'Kebutuhan Bahan Produksi', 'Koordinasi Kebutuhan Bahan', 'Riwayat Aktivitas']);
    expect(wrapper.findAll('nav [aria-disabled="true"]')).toHaveLength(0);
  });

  it('tidak pernah menampilkan menu UC-16', async () => {
    for (const role of ['PURCHASING', 'WAREHOUSE', 'PRODUCTION', 'MANAGEMENT'] as const) {
      sessionStore.setRole(role);
      expect(mountShell().text()).not.toContain('UC-16');
    }
  });

  it('Context Strip selalu menampilkan peran, gudang, dan mode', async () => {
    sessionStore.setRole('MANAGEMENT');
    const text = mountShell().text();
    expect(text).toContain('Peran');
    expect(text).toContain('Manajemen');
    expect(text).toContain('Gudang Bahan Baku (WH-01)');
    expect(text).toContain('Data Simulasi');
  });

  it('menampilkan pemilih gudang dan mengganti konteks saat sesi punya beberapa gudang', async () => {
    sessionStore.setAccount({
      ...DEFAULT_UJI_CONTEXT,
      warehouses: [
        { id: 'WH-01', code: 'WH-01', name: 'Gudang Bahan Baku' },
        { id: 'WH-02', code: 'WH-02', name: 'Gudang Produk Jadi' },
      ],
      activeWarehouseId: 'WH-01',
    });
    const wrapper = mountShell();
    const select = wrapper.find('[data-testid="warehouse-switcher"]');
    expect(select.exists()).toBe(true);
    expect(select.findAll('option')).toHaveLength(2);

    await select.setValue('WH-02');
    expect(sessionStore.state.activeWarehouseId).toBe('WH-02');
    expect(sessionStore.activeWarehouse.value?.name).toBe('Gudang Produk Jadi');
    expect(wrapper.text()).toContain('Gudang Produk Jadi (WH-02)');
  });

  it('tidak menampilkan pemilih gudang bila sesi hanya punya satu gudang', async () => {
    sessionStore.setAccount(DEFAULT_UJI_CONTEXT);
    expect(mountShell().find('[data-testid="warehouse-switcher"]').exists()).toBe(false);
  });

  it('drawer mobile memindahkan fokus, menutup dengan Escape, dan mengembalikan fokus', async () => {
    sessionStore.setRole('WAREHOUSE');
    const wrapper = mountShell(true);
    const trigger = wrapper.get('[aria-label="Buka navigasi"]');
    await trigger.trigger('click');
    await flushPromises();

    const drawer = wrapper.get('#primary-navigation');
    expect(drawer.attributes('role')).toBe('dialog');
    expect(drawer.attributes('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(wrapper.get('[aria-label="Tutup navigasi"]').element);

    await drawer.trigger('keydown', { key: 'Escape' });
    await flushPromises();

    expect(drawer.attributes('role')).toBeUndefined();
    expect(wrapper.get('[aria-label="Buka navigasi"]').attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger.element);
    wrapper.unmount();
  });

  function sessionWithTwoWarehouses() {
    sessionStore.setAccount({
      ...DEFAULT_UJI_CONTEXT,
      accountId: 'uji-logout',
      displayName: 'Logout UJI',
      warehouses: [
        { id: 'WH-01', code: 'WH-01', name: 'Gudang Bahan Baku' },
        { id: 'WH-02', code: 'WH-02', name: 'Gudang Umum' },
      ],
      activeWarehouseId: 'WH-02',
    });
  }

  function expiredSessionError() {
    return new ApiClientError(401, {
      code: 'UNAUTHORIZED',
      message: 'Sesi tidak sah atau tidak ditemukan.',
      correlation_id: 'phase9-test',
    });
  }

  function expectLocalSessionCleared() {
    expect(sessionStore.state.accountId).toBe('');
    expect(sessionStore.state.displayName).toBe('');
    expect(sessionStore.state.role).toBeNull();
    expect(sessionStore.state.activeWarehouseId).toBeNull();
    expect(sessionStore.state.warehouses).toHaveLength(0);
  }

  it('logout dengan sesi aktif membersihkan sesi lokal dan mengarahkan ke login', async () => {
    sessionWithTwoWarehouses();
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: {} } as never);
    const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined as never);
    const wrapper = mountShell();

    await wrapper.get('button[aria-label="Menu pengguna"]').trigger('click');
    await wrapper.get('button[aria-label="Keluar dari sesi"]').trigger('click');
    await flushPromises();

    expect(post).toHaveBeenCalledWith('/auth/logout');
    expect(replace).toHaveBeenCalledWith('/login');
    expectLocalSessionCleared();
    expect(wrapper.text()).not.toContain('Belum berhasil keluar');
    wrapper.unmount();
  });

  it('logout dengan sesi kedaluwarsa (401) tetap menyelesaikan logout lokal', async () => {
    sessionWithTwoWarehouses();
    const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce(expiredSessionError());
    const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined as never);
    const wrapper = mountShell();

    await wrapper.get('button[aria-label="Menu pengguna"]').trigger('click');
    await wrapper.get('button[aria-label="Keluar dari sesi"]').trigger('click');
    await flushPromises();

    expect(post).toHaveBeenCalledWith('/auth/logout');
    expect(replace).toHaveBeenCalledWith('/login');
    expectLocalSessionCleared();
    expect(wrapper.text()).not.toContain('Belum berhasil keluar');
    wrapper.unmount();
  });

  it('logout setelah endpoint sesi mengembalikan 401 tidak menyisakan state pengguna', async () => {
    sessionWithTwoWarehouses();
    const get = vi.spyOn(apiClient, 'get').mockRejectedValueOnce(expiredSessionError());
    expect(await restoreAuthenticatedSession()).toBe(false);
    expectLocalSessionCleared();

    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: {} } as never);
    const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined as never);
    const wrapper = mountShell();
    await wrapper.get('button[aria-label="Menu pengguna"]').trigger('click');
    await wrapper.get('button[aria-label="Keluar dari sesi"]').trigger('click');
    await flushPromises();

    expect(get).toHaveBeenCalledWith('/auth/session', expect.objectContaining({ responseFormat: 'envelope' }));
    expect(post).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/login');
    expectLocalSessionCleared();
    wrapper.unmount();
  });

  it('tidak mengulang permintaan logout saat tombol ditekan dua kali bersamaan', async () => {
    sessionWithTwoWarehouses();
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never);
    vi.spyOn(router, 'replace').mockResolvedValue(undefined as never);
    const wrapper = mountShell();
    await wrapper.get('button[aria-label="Menu pengguna"]').trigger('click');
    const button = wrapper.get('button[aria-label="Keluar dari sesi"]').element as HTMLButtonElement;

    button.click();
    button.click();
    await flushPromises();

    expect(post).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('kegagalan logout selain 401 mempertahankan sesi lokal', async () => {
    sessionWithTwoWarehouses();
    const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      new ApiClientError(500, { code: 'INTERNAL_ERROR', message: 'Gagal', correlation_id: 'phase9-test' }),
    );
    const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined as never);
    const wrapper = mountShell();

    await wrapper.get('button[aria-label="Menu pengguna"]').trigger('click');
    await wrapper.get('button[aria-label="Keluar dari sesi"]').trigger('click');
    await flushPromises();

    expect(post).toHaveBeenCalledWith('/auth/logout');
    expect(replace).not.toHaveBeenCalled();
    expect(sessionStore.state.accountId).toBe('uji-logout');
    expect(sessionStore.state.activeWarehouseId).toBe('WH-02');
    expect(wrapper.text()).toContain('Belum berhasil keluar');
    wrapper.unmount();
  });
});
