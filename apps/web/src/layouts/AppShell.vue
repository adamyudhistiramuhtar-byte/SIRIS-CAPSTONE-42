<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Menu, X, LogOut, Warehouse, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next';
import { ROLE_LABELS } from '../shared/access/access-matrix';
import { getNavigationFor, isNavItemAvailable } from '../shared/access/navigation';
import { sessionStore } from '../shared/session/session-context';
import { apiClient, ApiClientError } from '../shared/api/client';
import ToastHost from '../components/patterns/ToastHost.vue';
import ConfirmDialog from '../components/patterns/ConfirmDialog.vue';

const route = useRoute();
const router = useRouter();
const isMobileMenuOpen = ref(false);
const SIDEBAR_STORAGE_KEY = 'siris.sidebar.collapsed';
const isSidebarCollapsed = ref(readSidebarPreference());
const isLoggingOut = ref(false);
const logoutError = ref('');
const menuButton = ref<HTMLButtonElement | null>(null);
const drawer = ref<HTMLElement | null>(null);
const drawerCloseButton = ref<HTMLButtonElement | null>(null);

const session = sessionStore.state;

// Menu mengikuti matriks halaman UJI SRS-36 §6.2; halaman yang tidak diizinkan tidak ditampilkan.
const navigationGroups = computed(() => getNavigationFor(session.role, session.mode));

const roleLabel = computed(() => (session.role ? ROLE_LABELS[session.role] : 'Belum login'));
const warehouseName = computed(
  () => sessionStore.activeWarehouse.value?.name ?? 'Belum ada gudang aktif',
);
const warehouseCode = computed(() => sessionStore.activeWarehouse.value?.code ?? '-');
const modeLabel = computed(() => (session.mode === 'UJI' ? 'UJI (Simulasi)' : session.mode || 'UJI (Simulasi)'));
const warehouseOptions = computed(() => session.warehouses);
const hasMultipleWarehouses = computed(() => session.warehouses.length > 1);
const contextError = ref('');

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

function isNavigationActive(path: string): boolean {
  if (path === '/') return route.path === '/';
  return route.path === path || route.path.startsWith(`${path}/`);
}

async function openMobileMenu() {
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
  if (event.key === 'Escape') {
    event.preventDefault();
    void closeMobileMenu(true);
    return;
  }
  if (event.key !== 'Tab' || !drawer.value) return;
  const focusable = Array.from(
    drawer.value.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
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

watch(
  () => route.path,
  () => void closeMobileMenu(true),
);

watch(
  () => session.role,
  () => void closeMobileMenu(true),
);

onBeforeUnmount(() => {
  menuButton.value = null;
  drawer.value = null;
  drawerCloseButton.value = null;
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
  return (route.meta.title as string) || 'Sistem Informasi Rekonsiliasi & Inbound';
});

const currentDescription = computed(() => {
  return (
    (route.meta.description as string) ||
    'Website pendamping Erasoft Warehouse PT Harina Chemicals Industry'
  );
});

async function handleLogout() {
  if (isLoggingOut.value) return;
  isLoggingOut.value = true;
  logoutError.value = '';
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
  <div class="min-h-screen flex flex-col bg-siris-canvas text-siris-ink">
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-siris-card focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-siris-primary focus:ring-2 focus:ring-siris-primary"
    >
      Lewati ke konten utama
    </a>
    <!-- Top Header (64px desktop / 56px mobile) -->
    <header
      class="h-14 lg:h-16 bg-siris-card border-b border-siris-border px-4 lg:px-6 flex items-center justify-between sticky top-0 z-30"
      :inert="isMobileMenuOpen"
    >
      <div class="flex items-center gap-3">
        <!-- Mobile hamburger toggle -->
        <button
          ref="menuButton"
          type="button"
          class="lg:hidden p-2 text-siris-muted hover:text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary rounded"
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

        <!-- Brand: Teks SIRIS murni tanpa logo per design.md -->
        <router-link
          to="/"
          class="flex items-baseline gap-2"
        >
          <span class="text-xl font-bold tracking-tight text-siris-primary">SIRIS</span>
          <span class="hidden sm:inline whitespace-nowrap text-xs text-siris-muted font-medium">PT Harina Chemicals Industry</span>
        </router-link>
      </div>

      <!-- Right Header context badges & actions -->
      <div class="flex items-center gap-2 sm:gap-3">
        <!-- Active Warehouse Badge / Switcher -->
        <div
          v-if="hasMultipleWarehouses"
          class="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded bg-siris-canvas text-xs font-medium text-siris-ink border border-siris-border"
        >
          <Warehouse
            class="w-3.5 h-3.5 text-siris-muted"
            aria-hidden="true"
          />
          <label
            for="active-warehouse"
            class="sr-only"
          >Gudang aktif</label>
          <select
            id="active-warehouse"
            data-testid="warehouse-switcher"
            class="max-w-40 bg-transparent text-xs font-medium text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary rounded"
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
          class="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded bg-siris-canvas text-xs font-medium text-siris-ink border border-siris-border"
        >
          <Warehouse
            class="w-3.5 h-3.5 text-siris-muted"
            aria-hidden="true"
          />
          <span>{{ warehouseName }}</span>
        </div>

        <!-- Mode Badge (Default UJI) -->
        <span
          class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-siris-warning-bg text-siris-warning border border-siris-warning"
        >
          MODE {{ session.mode || 'UJI' }}
        </span>

        <!-- User role info -->
        <div class="hidden md:flex flex-col text-right">
          <span class="text-xs font-semibold text-siris-ink">{{ session.displayName }}</span>
          <span class="text-xs text-siris-muted">{{ roleLabel }} / Tim 42</span>
        </div>

        <!-- Logout button -->
        <button
          type="button"
          class="p-2 text-siris-muted hover:text-siris-danger hover:bg-siris-danger-bg rounded transition-colors"
          title="Keluar"
          aria-label="Keluar dari sesi"
          @click="handleLogout"
        >
          <LogOut
            class="w-4 h-4"
            aria-hidden="true"
          />
        </button>
      </div>
    </header>

    <div class="flex-1 flex overflow-hidden">
      <!-- Left Sidebar (240px desktop) -->
      <aside
        id="primary-navigation"
        ref="drawer"
        aria-label="Navigasi utama"
        :role="isMobileMenuOpen ? 'dialog' : undefined"
        :aria-modal="isMobileMenuOpen ? 'true' : undefined"
        class="siris-sidebar fixed inset-y-0 left-0 top-14 lg:top-16 z-20 w-60 bg-siris-card border-r border-siris-border transform transition-transform duration-200 lg:translate-x-0 overflow-y-auto"
        :class="[
          isSidebarCollapsed ? 'siris-sidebar--collapsed lg:w-16' : 'lg:w-60',
          isMobileMenuOpen
            ? 'translate-x-0 visible'
            : '-translate-x-full lg:translate-x-0 invisible lg:visible',
        ]"
        @keydown="handleDrawerKeydown"
      >
        <div class="flex items-center justify-between px-4 pt-4 lg:hidden">
          <span class="text-sm font-semibold text-siris-ink">Navigasi</span>
          <button
            ref="drawerCloseButton"
            type="button"
            class="rounded p-2 text-siris-muted hover:bg-siris-canvas hover:text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            aria-label="Tutup navigasi"
            @click="closeMobileMenu(true)"
          >
            <X
              class="h-5 w-5"
              aria-hidden="true"
            />
          </button>
        </div>
        <div class="hidden items-center px-3 pt-3 lg:flex">
          <button
            type="button"
            class="inline-flex h-9 w-full items-center gap-2 rounded px-2 text-xs font-semibold text-siris-muted transition-colors hover:bg-siris-canvas hover:text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            :class="isSidebarCollapsed ? 'justify-center' : 'justify-start'"
            :aria-label="isSidebarCollapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'"
            :aria-expanded="!isSidebarCollapsed"
            :title="isSidebarCollapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'"
            @click="toggleSidebar"
          >
            <PanelLeftOpen
              v-if="isSidebarCollapsed"
              class="h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <PanelLeftClose
              v-else
              class="h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span class="nav-label">Ciutkan</span>
          </button>
        </div>
        <nav class="p-3 space-y-4">
          <div
            v-for="group in navigationGroups"
            :key="group.title"
            class="space-y-1"
          >
            <h2 class="nav-group-title px-3 text-xs font-bold uppercase tracking-wider text-siris-muted">
              {{ group.title }}
            </h2>
            <div class="mt-1 space-y-0.5">
              <template
                v-for="item in group.items"
                :key="item.path"
              >
                <router-link
                  v-if="isNavItemAvailable(item)"
                  :to="item.path"
                  class="flex items-center gap-2.5 px-3 py-2 rounded text-sm font-medium transition-colors"
                  :class="
                    isNavigationActive(item.path)
                      ? 'bg-siris-primary-light text-[var(--navigation-selected-fg)] font-semibold border-l-4 border-siris-primary'
                      : 'text-siris-ink hover:bg-siris-canvas hover:text-siris-primary'
                  "
                  :aria-current="isNavigationActive(item.path) ? 'page' : undefined"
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
                  class="flex cursor-not-allowed items-center gap-2.5 rounded px-3 py-2 text-sm font-medium text-siris-muted"
                  aria-disabled="true"
                  :title="isSidebarCollapsed ? `${item.name}: belum tersedia` : 'Belum tersedia: sumber atau keputusan masih diperlukan'"
                >
                  <component
                    :is="item.icon"
                    class="w-4 h-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="nav-label min-w-0 leading-snug">{{ item.name }}</span>
                  <span class="nav-badge ml-auto shrink-0 rounded border border-siris-border px-1.5 py-0.5 text-xs font-semibold uppercase">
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
        <!-- Page Header & Context Strip (design.md signature) -->
        <div class="bg-siris-card border-b border-siris-border px-4 sm:px-6 lg:px-8 py-4">
          <div class="max-w-7xl mx-auto">
            <h1 class="text-xl sm:text-2xl font-semibold text-siris-ink tracking-tight">
              {{ currentTitle }}
            </h1>
            <p class="mt-1 text-xs sm:text-sm text-siris-muted">
              {{ currentDescription }}
            </p>

            <!-- Context Strip: design.md §2 signature element -->
            <div
              class="mt-3 py-1.5 px-3 bg-siris-canvas rounded border border-siris-border flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-siris-muted"
            >
              <span class="font-medium text-siris-ink">Konteks:</span>
              <span>Peran: <strong class="text-siris-ink font-semibold">{{ roleLabel }}</strong></span>
              <span
                class="text-siris-border-strong"
                aria-hidden="true"
              >|</span>
              <span>Gudang:
                <strong class="text-siris-ink font-semibold">{{ warehouseName }} ({{ warehouseCode }})</strong></span>
              <label
                v-if="hasMultipleWarehouses"
                class="flex items-center gap-1 sm:hidden"
              >
                <span class="sr-only">Gudang aktif</span>
                <select
                  id="active-warehouse-mobile"
                  data-testid="warehouse-switcher-mobile"
                  class="max-w-40 rounded border border-siris-border bg-siris-card px-1 py-0.5 text-xs font-medium text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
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
              <span
                class="text-siris-border-strong"
                aria-hidden="true"
              >|</span>
              <span>Mode: <strong class="text-siris-warning font-semibold">{{ modeLabel }}</strong></span>
              <span
                class="text-siris-border-strong"
                aria-hidden="true"
              >|</span>
              <span>Sesi: <strong class="text-siris-ink font-semibold">server-side</strong></span>
            </div>
            <p
              v-if="logoutError"
              class="mt-2 text-xs text-siris-danger"
              role="alert"
            >
              {{ logoutError }}
            </p>
            <p
              v-if="contextError"
              class="mt-2 text-xs text-siris-danger"
              role="alert"
            >
              {{ contextError }}
            </p>
          </div>
        </div>

        <!-- Main Content View -->
        <div class="flex-1 p-4 sm:p-6 lg:p-8">
          <div class="max-w-7xl mx-auto">
            <router-view :key="session.activeWarehouseId ?? 'no-active-warehouse'" />
          </div>
        </div>
      </main>
    </div>
    <ToastHost />
    <ConfirmDialog />
  </div>
</template>

<style scoped>
@media (min-width: 1024px) {
  .siris-sidebar--collapsed .nav-label,
  .siris-sidebar--collapsed .nav-group-title {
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

  .siris-sidebar--collapsed .nav-badge {
    display: none;
  }

  .siris-sidebar--collapsed nav a,
  .siris-sidebar--collapsed nav [aria-disabled='true'] {
    justify-content: center;
    padding-inline: 0.5rem;
  }
}
</style>
