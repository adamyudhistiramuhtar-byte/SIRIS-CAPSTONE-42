<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Menu, X, LogOut, Warehouse, Search, ChevronDown, Bell } from 'lucide-vue-next';
import { ROLE_LABELS } from '../shared/access/access-matrix';
import { getNavigationFor, isNavItemAvailable } from '../shared/access/navigation';
import { sessionScopeKey, sessionStore } from '../shared/session/session-context';
import { apiClient, ApiClientError } from '../shared/api/client';
import { formatDateTime } from '../shared/display/format';
import { canRenderRoute } from '../router/access-guard';
import ToastHost from '../components/patterns/ToastHost.vue';
import ConfirmDialog from '../components/patterns/ConfirmDialog.vue';
import ContentState from '../components/patterns/ContentState.vue';
import { settleConfirm } from '../shared/ui/confirm';
import { dismissToast, toastState } from '../shared/ui/toast';

const route = useRoute();
const router = useRouter();
const isMobileMenuOpen = ref(false);
const SIDEBAR_STORAGE_KEY = 'siris.sidebar.collapsed';
const isSidebarCollapsed = ref(readSidebarPreference());
const isLoggingOut = ref(false);
const logoutError = ref('');
const menuButton = ref<HTMLButtonElement | null>(null);
const pageHeading = ref<HTMLElement | null>(null);
const drawer = ref<HTMLElement | null>(null);
const drawerCloseButton = ref<HTMLButtonElement | null>(null);
let desktopViewport: MediaQueryList | undefined;

// Menu pengguna (avatar di ujung Shell Bar, mengikuti UXC-016: avatar selalu paling kanan).
const isUserMenuOpen = ref(false);
const userMenuRoot = ref<HTMLElement | null>(null);
const userMenuButton = ref<HTMLButtonElement | null>(null);

// Pencarian menu & grup menu yang bisa dilipat (pola Side Navigation SAP Fiori).
const navSearch = ref('');
const collapsedGroups = ref<Set<string>>(new Set());

const session = sessionStore.state;

const navigationGroups = computed(() => getNavigationFor(session.role, session.mode, sessionStore.hasPermission));
const mayOpenPage = computed(() => canRenderRoute(route, sessionStore));
const accessLoading = computed(() => ['idle', 'loading'].includes(sessionStore.permissionStatus.value));

const visibleNavigationGroups = computed(() => {
  const query = navSearch.value.trim().toLowerCase();
  if (!query) return navigationGroups.value;
  return navigationGroups.value
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.name.toLowerCase().includes(query)),
    }))
    .filter((group) => group.items.length > 0);
});

const roleLabel = computed(() => (session.role ? ROLE_LABELS[session.role] : 'Belum login'));
const warehouseName = computed(
  () => sessionStore.activeWarehouse.value?.name ?? 'Belum ada gudang aktif',
);
const warehouseCode = computed(() => sessionStore.activeWarehouse.value?.code ?? '-');
const modeLabel = computed(() => (session.mode === 'UJI' ? 'UJI (Simulasi)' : session.mode || 'UJI (Simulasi)'));
const warehouseOptions = computed(() => session.warehouses);
const hasMultipleWarehouses = computed(() => session.warehouses.length > 1);
const contextError = ref('');

const userInitials = computed(() => {
  const parts = String(session.displayName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return (first + last).toUpperCase();
});

function readSidebarPreference(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value;
  try {
    globalThis.localStorage?.setItem(SIDEBAR_STORAGE_KEY, String(isSidebarCollapsed.value));
  } catch {
    // Preferensi hanya kenyamanan tampilan; abaikan bila storage tidak tersedia.
  }
}

const activeNavigation = computed(() => {
  const pagePath = route.name === 'warehouse-supplier-case' ? '/inbound/exceptions' : route.path;
  return navigationGroups.value.flatMap((group) => group.items)
    .filter((item) => isNavItemAvailable(item) && (pagePath === item.path || (item.path !== '/' && pagePath.startsWith(`${item.path}/`))))
    .sort((first, second) => second.path.length - first.path.length)[0]?.path;
});

function isNavigationActive(path: string): boolean {
  return activeNavigation.value === path;
}

// Grup selalu terbuka saat pencarian aktif supaya hasil tidak tersembunyi.
function isGroupOpen(title: string): boolean {
  return navSearch.value.trim() !== '' || !collapsedGroups.value.has(title);
}

function toggleGroup(title: string) {
  const next = new Set(collapsedGroups.value);
  if (next.has(title)) next.delete(title);
  else next.add(title);
  collapsedGroups.value = next;
}

async function openMobileMenu() {
  isUserMenuOpen.value = false;
  isMobileMenuOpen.value = true;
  await nextTick();
  drawerCloseButton.value?.focus();
}

async function closeMobileMenu(restoreFocus = false) {
  if (!isMobileMenuOpen.value) return;
  isMobileMenuOpen.value = false;
  await nextTick();
  if (restoreFocus) menuButton.value?.focus();
}

function toggleMobileMenu() {
  if (isMobileMenuOpen.value) {
    void closeMobileMenu(true);
  } else {
    void openMobileMenu();
  }
}

function handleDrawerKeydown(event: KeyboardEvent) {
  // Focus trap & Escape hanya berlaku saat drawer mobile terbuka; di desktop sidebar
  // adalah navigasi biasa dan tidak boleh mengunci fokus keyboard.
  if (!isMobileMenuOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    void closeMobileMenu(true);
    return;
  }
  if (event.key !== 'Tab' || !drawer.value) return;
  const focusable = Array.from(
    drawer.value.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function toggleUserMenu() {
  isUserMenuOpen.value = !isUserMenuOpen.value;
}

async function closeUserMenu(restoreFocus = false) {
  if (!isUserMenuOpen.value) return;
  isUserMenuOpen.value = false;
  await nextTick();
  if (restoreFocus) userMenuButton.value?.focus();
}

function handleDocumentPointerDown(event: PointerEvent) {
  if (!isUserMenuOpen.value) return;
  const target = event.target as Node | null;
  if (target && userMenuRoot.value?.contains(target)) return;
  isUserMenuOpen.value = false;
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isUserMenuOpen.value) {
    event.preventDefault();
    void closeUserMenu(true);
  }
}

function handleViewportChange(event: MediaQueryListEvent) {
  if (event.matches && isMobileMenuOpen.value) {
    void closeMobileMenu().then(() => pageHeading.value?.focus());
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown);
  document.addEventListener('keydown', handleDocumentKeydown);
  desktopViewport = window.matchMedia?.('(min-width: 1024px)');
  desktopViewport?.addEventListener('change', handleViewportChange);
});

watch(activeNavigation, (path) => {
  const group = navigationGroups.value.find(({ items }) => items.some((item) => item.path === path));
  if (group && collapsedGroups.value.has(group.title)) toggleGroup(group.title);
});

watch(
  () => route.path,
  async () => {
    await closeMobileMenu();
    isUserMenuOpen.value = false;
    await nextTick();
    pageHeading.value?.focus();
  },
);

watch(
  sessionScopeKey,
  () => {
    navSearch.value = '';
    collapsedGroups.value = new Set();
    isUserMenuOpen.value = false;
    settleConfirm(false);
    for (const toast of [...toastState.items]) dismissToast(toast.id);
    void closeMobileMenu(true);
  },
);

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown);
  document.removeEventListener('keydown', handleDocumentKeydown);
  desktopViewport?.removeEventListener('change', handleViewportChange);
  menuButton.value = null;
  drawer.value = null;
  drawerCloseButton.value = null;
  userMenuRoot.value = null;
  userMenuButton.value = null;
});

function changeWarehouse(event: Event) {
  contextError.value = '';
  const value = (event.target as HTMLSelectElement).value;
  if (!value || value === sessionStore.state.activeWarehouseId) return;
  const result = sessionStore.setActiveWarehouse(value);
  if (!result.ok) {
    contextError.value = 'Gudang yang dipilih tidak termasuk assignment sesi ini.';
  }
}

const currentTitle = computed(() => {
  if (route.name === 'home' && session.role) return session.role === 'PRODUCTION' ? 'Beranda Production' : `Dashboard ${roleLabel.value}`;
  return (route.meta.title as string) || 'Sistem Informasi Rekonsiliasi & Inbound';
});

const currentDescription = computed(() => {
  return (route.meta.description as string | undefined) ?? '';
});

async function handleLogout() {
  if (isLoggingOut.value) return;
  isLoggingOut.value = true;
  logoutError.value = '';
  isUserMenuOpen.value = false;
  try {
    let serverLogoutFailed = false;
    try {
      await apiClient.post('/auth/logout');
    } catch (error) {
      if (error instanceof ApiClientError && error.statusCode === 401) {
        logoutError.value = '';
      } else {
        logoutError.value =
          'Logout server gagal. Sesi lokal dipertahankan; periksa koneksi lalu coba lagi.';
        serverLogoutFailed = true;
      }
    }
    if (serverLogoutFailed) return;
    sessionStore.clearAccount();
    await router.replace('/login');
  } finally {
    isLoggingOut.value = false;
  }
}
</script>

<template>
  <div class="siris-shell min-h-screen flex flex-col bg-siris-canvas text-sm text-siris-ink">
    <a
      href="#main-content"
      :inert="isMobileMenuOpen"
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-siris-card focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-siris-primary focus:ring-2 focus:ring-siris-primary"
    >
      Lewati ke konten utama
    </a>

    <!--
      Shell Bar (pola SAP Fiori / UXC-016):
      [tombol side navigation] [logo/produk] ......... [aksi global] [avatar pengguna]
      Tanpa breadcrumb dan tanpa tab navigasi di dalam shell bar.
    -->
    <header
      class="h-12 lg:h-[3.25rem] bg-siris-card border-b border-siris-border px-3 lg:px-4 flex items-center justify-between sticky top-0 z-30"
      :inert="isMobileMenuOpen"
    >
      <div class="flex items-center gap-2 sm:gap-3">
        <!-- Tombol side navigation: mobile = buka drawer overlay -->
        <button
          ref="menuButton"
          type="button"
          class="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-md text-siris-ink hover:bg-siris-canvas focus:outline-none focus:ring-2 focus:ring-siris-primary"
          aria-label="Buka navigasi"
          aria-controls="primary-navigation"
          :aria-expanded="isMobileMenuOpen"
          @click="toggleMobileMenu"
        >
          <Menu
            v-if="!isMobileMenuOpen"
            class="w-5 h-5"
            aria-hidden="true"
          />
          <X
            v-else
            class="w-5 h-5"
            aria-hidden="true"
          />
        </button>

        <!-- Tombol side navigation: desktop = ciutkan/perluas panel (embedded mode) -->
        <button
          type="button"
          class="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-md text-siris-ink hover:bg-siris-canvas focus:outline-none focus:ring-2 focus:ring-siris-primary"
          :aria-label="isSidebarCollapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'"
          :title="isSidebarCollapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'"
          aria-controls="primary-navigation"
          :aria-expanded="!isSidebarCollapsed"
          @click="toggleSidebar"
        >
          <Menu
            class="w-5 h-5"
            aria-hidden="true"
          />
        </button>

        <!-- Brand: Teks SIRIS murni tanpa logo per design.md -->
        <router-link
          to="/"
          class="flex items-center gap-3 rounded-md focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
          <span class="text-lg font-semibold tracking-[0.08em] text-siris-ink">SIRIS</span>
          <span
            class="hidden sm:inline-block h-5 w-px bg-siris-border"
            aria-hidden="true"
          />
          <span class="hidden sm:inline whitespace-nowrap text-sm text-siris-muted">PT Harina Chemicals Industry</span>
        </router-link>
      </div>

      <!-- Aksi global (kiri) dan avatar pengguna (paling kanan) -->
      <div class="flex items-center gap-2 sm:gap-3">
        <!-- Gudang aktif: pemilih bila lebih dari satu assignment, label biasa bila satu -->
        <div
          v-if="hasMultipleWarehouses"
          class="hidden sm:flex h-8 items-center gap-1.5 px-2.5 rounded-md bg-siris-card text-sm text-siris-ink border border-siris-border hover:bg-siris-canvas"
        >
          <Warehouse
            class="w-4 h-4 text-siris-muted"
            aria-hidden="true"
          />
          <label
            for="active-warehouse"
            class="sr-only"
          >Gudang aktif</label>
          <select
            id="active-warehouse"
            data-testid="warehouse-switcher"
            class="max-w-44 bg-transparent text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary rounded"
            :value="session.activeWarehouseId ?? ''"
            @change="changeWarehouse"
          >
            <option
              v-for="option in warehouseOptions"
              :key="option.id"
              :value="option.id"
            >
              {{ option.name }}
            </option>
          </select>
        </div>
        <div
          v-else
          class="hidden sm:flex h-8 items-center gap-1.5 px-2.5 rounded-md bg-siris-canvas text-sm text-siris-ink border border-siris-border"
        >
          <Warehouse
            class="w-4 h-4 text-siris-muted"
            aria-hidden="true"
          />
          <span>{{ warehouseName }}</span>
        </div>

        <!-- Mode Badge (Default UJI) — gaya Tag/ObjectStatus SAP -->
        <span
          class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-warning-bg text-siris-warning before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
        >
          MODE {{ session.mode || 'UJI' }}
        </span>

        <RouterLink
          v-if="sessionStore.hasPermission('notification.own.read')"
          to="/notifications"
          aria-label="Notifikasi"
          title="Notifikasi"
          class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-siris-ink hover:bg-siris-canvas focus-visible:ring-2 focus-visible:ring-siris-primary"
        >
          <Bell class="h-5 w-5" aria-hidden="true" />
        </RouterLink>

        <!-- Menu pengguna: avatar inisial + nama/peran + Keluar -->
        <div
          ref="userMenuRoot"
          class="relative"
        >
          <button
            ref="userMenuButton"
            type="button"
            class="inline-flex h-9 items-center gap-2 rounded-full pl-0.5 pr-1 sm:pr-2 hover:bg-siris-canvas focus:outline-none focus:ring-2 focus:ring-siris-primary"
            aria-label="Menu pengguna"
            aria-controls="user-menu"
            :aria-expanded="isUserMenuOpen"
            @click="toggleUserMenu"
          >
            <span
              class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-siris-primary text-xs font-semibold text-white"
              aria-hidden="true"
            >{{ userInitials }}</span>
            <ChevronDown
              class="hidden sm:block w-4 h-4 text-siris-muted transition-transform"
              :class="isUserMenuOpen ? 'rotate-180' : ''"
              aria-hidden="true"
            />
          </button>

          <div
            v-if="isUserMenuOpen"
            id="user-menu"
            class="absolute right-0 top-full mt-2 w-64 rounded-md border border-siris-border bg-siris-card p-1 shadow-lg"
          >
            <div class="px-3 py-2">
              <p class="text-sm font-semibold text-siris-ink">
                {{ session.displayName }}
              </p>
              <p class="text-xs text-siris-muted">
                {{ roleLabel }}
              </p>
            </div>
            <div
              class="my-1 border-t border-siris-border"
              aria-hidden="true"
            />
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm text-siris-ink transition-colors hover:bg-siris-danger-bg hover:text-siris-danger focus:outline-none focus:ring-2 focus:ring-siris-primary disabled:cursor-not-allowed disabled:opacity-60"
              aria-label="Keluar dari sesi"
              :disabled="isLoggingOut"
              @click="handleLogout"
            >
              <LogOut
                class="w-4 h-4"
                aria-hidden="true"
              />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </div>
    </header>

    <div class="flex-1 flex overflow-hidden">
      <!-- Side Navigation: embedded (desktop), overlay/full-screen dialog (mobile) -->
      <aside
        id="primary-navigation"
        ref="drawer"
        aria-label="Navigasi utama"
        :role="isMobileMenuOpen ? 'dialog' : undefined"
        :aria-modal="isMobileMenuOpen ? 'true' : undefined"
        class="siris-sidebar fixed inset-y-0 left-0 top-12 lg:top-[3.25rem] z-20 w-full sm:w-60 bg-siris-card border-r border-siris-border transform transition-transform duration-200 lg:translate-x-0 overflow-y-auto"
        :class="[
          isSidebarCollapsed ? 'siris-sidebar--collapsed lg:w-16' : 'lg:w-60',
          isMobileMenuOpen
            ? 'translate-x-0 visible'
            : '-translate-x-full lg:translate-x-0 invisible lg:visible',
        ]"
        @keydown="handleDrawerKeydown"
      >
        <div class="flex items-center justify-between px-4 pt-3 lg:hidden">
          <span class="text-sm font-semibold text-siris-ink">Navigasi</span>
          <button
            ref="drawerCloseButton"
            type="button"
            class="rounded-md p-2 text-siris-muted hover:bg-siris-canvas hover:text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            aria-label="Tutup navigasi"
            @click="closeMobileMenu(true)"
          >
            <X
              class="h-5 w-5"
              aria-hidden="true"
            />
          </button>
        </div>

        <!-- Pencarian menu (sticky, disembunyikan saat sidebar diciutkan) -->
        <div class="nav-search sticky top-0 z-10 bg-siris-card px-3 pt-3 pb-2">
          <div class="relative">
            <Search
              class="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-siris-muted"
              aria-hidden="true"
            />
            <input
              v-model="navSearch"
              type="search"
              placeholder="Cari menu"
              aria-label="Cari menu"
              autocomplete="off"
              class="h-9 w-full rounded-md border border-siris-border bg-siris-card pl-8 pr-2 text-sm text-siris-ink placeholder:text-siris-muted focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
          </div>
        </div>

        <nav class="px-2 pb-3 pt-1 space-y-1">
          <p
            v-if="visibleNavigationGroups.length === 0"
            class="px-3 py-2 text-sm text-siris-muted"
            role="status"
          >
            Menu tidak ditemukan.
          </p>
          <div
            v-for="(group, groupIndex) in visibleNavigationGroups"
            :key="group.title"
            role="group"
            :aria-label="group.title"
            :class="groupIndex > 0 ? 'border-t border-siris-border pt-1' : ''"
          >
            <h2 class="nav-group-header">
              <button
                type="button"
                class="flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-semibold text-siris-ink transition-colors hover:bg-siris-canvas focus:outline-none focus:ring-2 focus:ring-siris-primary"
                :aria-expanded="isGroupOpen(group.title)"
                :aria-controls="`nav-group-${groupIndex}`"
                @click="toggleGroup(group.title)"
              >
                <span class="min-w-0 text-left leading-snug">{{ group.title }}</span>
                <ChevronDown
                  class="h-4 w-4 shrink-0 text-siris-muted transition-transform"
                  :class="isGroupOpen(group.title) ? '' : '-rotate-90'"
                  aria-hidden="true"
                />
              </button>
            </h2>
            <div
              :id="`nav-group-${groupIndex}`"
              class="nav-group-items space-y-0.5"
              :class="isGroupOpen(group.title) ? '' : 'hidden'"
            >
              <template
                v-for="item in group.items"
                :key="item.path"
              >
                <router-link
                  v-if="isNavItemAvailable(item)"
                  :to="item.path"
                  class="nav-item flex items-center gap-2.5 px-3 py-2 min-h-9 rounded-md text-sm transition-colors"
                  :class="
                    isNavigationActive(item.path)
                      ? 'bg-siris-primary-light text-[var(--navigation-selected-fg)] font-semibold'
                      : 'text-siris-ink hover:bg-siris-canvas hover:text-siris-primary'
                  "
                  :aria-current="isNavigationActive(item.path) ? (route.path === item.path ? 'page' : 'location') : undefined"
                  :title="isSidebarCollapsed ? item.name : undefined"
                  @click="closeMobileMenu(true)"
                >
                  <component
                    :is="item.icon"
                    class="w-4 h-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="nav-label min-w-0 leading-snug">{{ item.name }}</span>
                </router-link>
                <span
                  v-else
                  class="nav-item flex cursor-not-allowed items-center gap-2.5 rounded-md px-3 py-2 min-h-9 text-sm text-siris-muted"
                  aria-disabled="true"
                  :title="isSidebarCollapsed ? `${item.name}: belum tersedia` : 'Belum tersedia: sumber atau keputusan masih diperlukan'"
                >
                  <component
                    :is="item.icon"
                    class="w-4 h-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="nav-label min-w-0 leading-snug">{{ item.name }}</span>
                  <span class="nav-badge ml-auto shrink-0 rounded-md border border-siris-border px-1.5 py-0.5 text-xs font-semibold">
                    Belum siap
                  </span>
                </span>
              </template>
            </div>
          </div>
        </nav>
      </aside>

      <!-- Backdrop for mobile drawer -->
      <div
        v-if="isMobileMenuOpen"
        aria-hidden="true"
        class="fixed inset-0 bg-siris-ink opacity-30 z-10 lg:hidden"
        @click="closeMobileMenu(true)"
      />

      <!-- Main Workspace -->
      <main
        id="main-content"
        tabindex="-1"
        class="flex-1 flex flex-col min-w-0 overflow-y-auto transition-[padding] duration-200"
        :class="isSidebarCollapsed ? 'lg:pl-16' : 'lg:pl-60'"
        :inert="isMobileMenuOpen"
      >
        <!-- Page Header (gaya Dynamic Page Header SAP): judul, deskripsi, atribut konteks -->
        <div class="bg-siris-card border-b border-siris-border px-4 sm:px-6 lg:px-8 py-4">
          <div class="max-w-7xl mx-auto">
            <h1 ref="pageHeading" tabindex="-1" class="text-xl font-semibold text-siris-ink tracking-tight">
              {{ currentTitle }}
            </h1>
            <p v-if="currentDescription" class="mt-1 text-sm text-siris-muted">
              {{ currentDescription }}
            </p>

            <!-- Context Strip (design.md §2) dalam format pasangan label–nilai ala header objek SAP -->
            <dl class="mt-4 flex flex-wrap items-start gap-x-8 gap-y-3">
              <div>
                <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
                  Peran
                </dt>
                <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                  {{ roleLabel }}
                </dd>
              </div>
              <div>
                <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
                  Gudang
                </dt>
                <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                  {{ warehouseName }} ({{ warehouseCode }})
                </dd>
                <label
                  v-if="hasMultipleWarehouses"
                  class="mt-1 flex items-center gap-1 sm:hidden"
                >
                  <span class="sr-only">Gudang aktif</span>
                  <select
                    id="active-warehouse-mobile"
                    data-testid="warehouse-switcher-mobile"
                    class="max-w-48 rounded-md border border-siris-border bg-siris-card px-2 py-1 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
                    :value="session.activeWarehouseId ?? ''"
                    @change="changeWarehouse"
                  >
                    <option
                      v-for="option in warehouseOptions"
                      :key="option.id"
                      :value="option.id"
                    >
                      {{ option.name }}
                    </option>
                  </select>
                </label>
              </div>
              <div>
                <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
                  Mode
                </dt>
                <dd class="mt-0.5">
                  <span
                    class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-warning-bg text-siris-warning before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
                  >{{ modeLabel }}</span>
                </dd>
              </div>
              <div>
                <dt class="text-xs text-siris-muted">
                  Sesi berlaku hingga
                </dt>
                <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                  {{ session.expiresAt ? formatDateTime(session.expiresAt) : 'Belum tercatat' }}
                </dd>
              </div>
            </dl>

            <!-- Message Strip -->
            <p
              v-if="logoutError"
              class="mt-3 rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
              role="alert"
            >
              {{ logoutError }}
            </p>
            <p
              v-if="contextError"
              class="mt-3 rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
              role="alert"
            >
              {{ contextError }}
            </p>
          </div>
        </div>

        <!-- Main Content View -->
        <div class="flex-1 p-4 sm:p-6 lg:p-8">
          <div class="max-w-7xl mx-auto">
            <router-view v-if="mayOpenPage" :key="(session.role === 'MANAGEMENT' ? String(route.name) : route.fullPath) + sessionScopeKey" />
            <ContentState v-else-if="!session.activeWarehouseId" state="unavailable" message="Akun ini belum memiliki gudang aktif." />
            <ContentState v-else-if="accessLoading" state="loading" message="Memeriksa izin untuk gudang aktif…" />
            <ContentState v-else-if="sessionStore.permissionStatus.value === 'error'" state="error"
              message="Izin untuk gudang aktif belum dapat diperiksa." retry-label="Coba lagi" @retry="sessionStore.ensurePermissions(true)" />
            <ContentState v-else state="forbidden" message="Halaman ini tidak tersedia untuk izin pada gudang aktif." />
          </div>
        </div>
      </main>
    </div>
    <ToastHost />
    <ConfirmDialog />
  </div>
</template>

<style scoped>
/* Font korporat SAP "72" dengan fallback sistem (sapFontFamily pada tema Horizon).
   Berkas font 72 perlu dimuat terpisah (@font-face); tanpa itu otomatis memakai Arial/Helvetica. */
.siris-shell {
  font-family: '72', '72full', Arial, Helvetica, sans-serif;
}

@media (min-width: 1024px) {
  /* Mode ciut: hanya ikon. Semua item tampil walau grupnya dilipat, header grup & pencarian disembunyikan. */
  .siris-sidebar--collapsed .nav-label {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }

  .siris-sidebar--collapsed .nav-group-header,
  .siris-sidebar--collapsed .nav-search,
  .siris-sidebar--collapsed .nav-badge {
    display: none;
  }

  .siris-sidebar--collapsed .nav-group-items {
    display: block;
  }

  .siris-sidebar--collapsed .nav-item {
    justify-content: center;
    padding-inline: 0.5rem;
  }
}
</style>
