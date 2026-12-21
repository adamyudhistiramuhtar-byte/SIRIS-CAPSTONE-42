<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { canViewPage } from '../shared/access/access-matrix';
import { apiClient } from '../shared/api/client';
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { businessReadError } from '../shared/display/business';
import { formatDate, formatNumber } from '../shared/display/format';
import { sessionStore } from '../shared/session/session-context';

const allQuickTasks = [
  {
    title: 'Impor Pesanan Masuk',
    path: '/inbound/import-reference',
    badge: 'UC-01',
  },
  {
    title: 'Impor Jadwal Pemasok',
    path: '/inbound/import-commitment',
    badge: 'UC-02',
  },
  {
    title: 'Pemantauan Penerimaan',
    path: '/inbound/exceptions',
    badge: 'UC-04',
  },
  {
    title: 'Notifikasi Pesanan Masuk',
    path: '/inbound/notices',
    badge: 'UC-05',
  },
  {
    title: 'Kebutuhan Material WO',
    path: '/materials/work-orders',
    badge: 'UC-06',
  },
  {
    title: 'Kinerja Pemasok',
    path: '/inbound/metrics',
    badge: 'UC-08',
  },
  {
    title: 'Impor Stok Sistem',
    path: '/inventory/import-stock',
    badge: 'UC-09',
  },
  {
    title: 'Impor Hasil Opname',
    path: '/inventory/import-count',
    badge: 'UC-10',
  },
  {
    title: 'Bukti Kartu Stok',
    path: '/inventory/evidence',
    badge: 'UC-11',
  },
  {
    title: 'Rekonsiliasi Stok',
    path: '/inventory/reconcile',
    badge: 'UC-12',
  },
  {
    title: 'Riwayat Rekonsiliasi',
    path: '/inventory/history',
    badge: 'UC-13',
  },
  {
    title: 'Akurasi Stok',
    path: '/inventory/metrics',
    badge: 'UC-14',
  },
  {
    title: 'Riwayat Aktivitas',
    path: '/audit',
    badge: 'UC-15',
  },
];

// Pintasan hanya tampil untuk halaman yang diizinkan bagi role dan mode saat ini (SRS-36 §6.2).
const quickTasks = computed(() =>
  allQuickTasks.filter((task) =>
    canViewPage(sessionStore.state.role, task.badge, sessionStore.state.mode),
  ),
);

interface InboundSummary {
  as_of: string;
  summary: {
    total: number; operational_exception_count: number; open_overdue: string[];
    time_exception_count: number; quantity_exception_count: number;
  };
}
interface InventorySummary {
  as_of: string;
  summary: { i_exact: { numerator: number; denominator: number; value: number | null; insufficient_data: boolean } };
  cutoff_population: { selected_count: number; considered_count: number };
}
interface SupplierSummary {
  as_of: string;
  physical_delivery_status?: string;
  metrics: { quantity_mismatch_rate: { value: number | null; numerator: number | null; denominator: number | null; insufficient_data: boolean } };
  population?: { backlog: { open_overdue_count: number } };
}
interface DemandSummary { items: unknown[] }

const warehouse = computed(() => sessionStore.state.warehouses.find(({ id }) => id === sessionStore.state.activeWarehouseId));
const asOf = ref('');
const appliedDate = ref('');
const inbound = ref<InboundSummary | null>(null);
const inventory = ref<InventorySummary | null>(null);
const demand = ref<DemandSummary | null>(null);
const supplier = ref<SupplierSummary | null>(null);
type Panel = 'inbound' | 'inventory' | 'demand' | 'supplier';
const loading = reactive<Record<Panel, boolean>>({ inbound: false, inventory: false, demand: false, supplier: false });
const errors = reactive<Record<Panel, string>>({ inbound: '', inventory: '', demand: '', supplier: '' });
const views = computed(() => ({
  inbound: canViewPage(sessionStore.state.role, 'UC-04', sessionStore.state.mode),
  inventory: canViewPage(sessionStore.state.role, 'UC-14', sessionStore.state.mode),
  demand: canViewPage(sessionStore.state.role, 'UC-06', sessionStore.state.mode),
  supplier: canViewPage(sessionStore.state.role, 'UC-08', sessionStore.state.mode),
}));
const isLoading = computed(() => Object.values(loading).some(Boolean));
const scoped = useScopeRequests(() => {
  asOf.value = '';
  load();
});

function load() {
  inbound.value = null;
  inventory.value = null;
  demand.value = null;
  supplier.value = null;
  appliedDate.value = asOf.value;
  const warehouseId = warehouse.value?.id;
  const params = { warehouse_id: warehouseId, mode: sessionStore.state.mode, limit: 1 };
  function read<T>(panel: Panel, path: string, store: (data: T) => void) {
    scoped.cancel(panel);
    errors[panel] = '';
    loading[panel] = false;
    if (!warehouseId || !views.value[panel]) return;
    const request = scoped.start(panel);
    loading[panel] = true;
    void apiClient.get<T>(path, {
      params: panel === 'demand' ? params : { ...params, as_of: appliedDate.value || undefined },
      responseFormat: 'envelope', signal: request.signal,
    }).then(({ data }) => {
      if (request.current()) store(data);
    }).catch((cause: unknown) => {
      if (request.current()) errors[panel] = businessReadError(cause, 'Ringkasan');
    }).finally(() => {
      if (request.current()) loading[panel] = false;
    });
  }
  read<InboundSummary>('inbound', '/inbound/exceptions', (response) => { inbound.value = response; });
  read<InventorySummary>('inventory', '/inventory/metrics', (response) => { inventory.value = response; });
  read<DemandSummary>('demand', '/materials/work-orders', (response) => { demand.value = response; });
  read<SupplierSummary>('supplier', '/inbound/metrics', (response) => { supplier.value = response; });
}

onMounted(load);
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6">
    <section class="space-y-4 rounded-2xl border border-siris-border bg-siris-card p-5 shadow-sm sm:p-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 class="text-lg font-bold text-siris-ink">
            Ringkasan operasional
          </h2>
          <p class="text-sm text-siris-muted">
            {{ warehouse?.name ?? 'Gudang belum dipilih' }} · Mode {{ sessionStore.state.mode }}
          </p>
        </div>
        <form
          v-if="warehouse && (views.inbound || views.inventory || views.supplier)"
          class="flex flex-wrap items-end gap-2 text-sm"
          @submit.prevent="load"
        >
          <label class="grid gap-1 text-siris-ink">Evaluasi per tanggal (WIB)
            <input
              v-model="asOf"
              type="date"
              class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
          </label>
          <button
            type="submit"
            class="inline-flex min-h-9 items-center rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isLoading"
          >
            Terapkan tanggal
          </button>
        </form>
      </div>
      <p
        v-if="sessionStore.state.mode !== 'UJI'"
        role="status"
        class="text-sm text-siris-muted"
      >
        Sumber ACTUAL belum tersedia.
      </p>
      <p
        v-else-if="!warehouse"
        role="status"
        class="text-sm text-siris-muted"
      >
        Pilih gudang untuk memuat data UJI.
      </p>
      <div
        v-else
        class="grid gap-4 lg:grid-cols-2"
      >
        <article
          v-if="views.inbound"
          class="space-y-3 rounded-xl border border-siris-border bg-siris-canvas p-4"
        >
          <h3 class="text-base font-bold text-siris-ink">
            Pesanan masuk perlu perhatian
          </h3>
          <p
            v-if="loading.inbound"
            role="status"
            class="text-sm text-siris-muted"
          >
            Memuat evaluasi inbound…
          </p>
          <p
            v-else-if="errors.inbound"
            role="alert"
            class="rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2 text-sm text-siris-danger"
          >
            {{ errors.inbound }}
          </p>
          <template v-else-if="inbound">
            <p class="text-sm text-siris-muted">
              Evaluasi {{ formatDate(inbound.as_of) }} WIB
            </p>
            <p
              v-if="!inbound.summary.total"
              class="text-sm text-siris-ink"
            >
              Belum ada pesanan masuk untuk dievaluasi.
            </p>
            <template v-else>
              <p
                v-if="inbound.summary.operational_exception_count != null"
                class="text-2xl font-bold tabular-nums text-siris-ink"
              >
                {{ inbound.summary.operational_exception_count }} <span class="text-base font-normal text-siris-muted">inbound unik</span>
              </p>
              <p
                v-else
                class="text-sm text-siris-ink"
              >
                Total inbound unik belum tersedia.
              </p>
              <dl class="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt class="text-xs text-siris-muted">
                    Terbuka melewati kebutuhan
                  </dt><dd class="mt-0.5 font-bold text-siris-ink">
                    {{ inbound.summary.open_overdue.length }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-siris-muted">
                    Terlambat menurut penutupan
                  </dt><dd class="mt-0.5 font-bold text-siris-ink">
                    {{ inbound.summary.time_exception_count ?? '—' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-xs text-siris-muted">
                    Selisih jumlah final
                  </dt><dd class="mt-0.5 font-bold text-siris-ink">
                    {{ inbound.summary.quantity_exception_count ?? '—' }}
                  </dd>
                </div>
              </dl>
            </template>
          </template>
          <RouterLink
            :to="{ path: '/inbound/exceptions', query: { as_of: (inbound?.as_of ?? appliedDate) || undefined } }"
            class="inline-flex min-h-9 items-center rounded-lg text-sm font-semibold text-siris-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Tinjau exception inbound
          </RouterLink>
        </article>
        <article
          v-if="views.inventory"
          class="space-y-3 rounded-xl border border-siris-border bg-siris-canvas p-4"
        >
          <h3 class="text-base font-bold text-siris-ink">
            Kecocokan persediaan
          </h3>
          <p
            v-if="loading.inventory"
            role="status"
            class="text-sm text-siris-muted"
          >
            Memuat evaluasi persediaan…
          </p>
          <p
            v-else-if="errors.inventory"
            role="alert"
            class="rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2 text-sm text-siris-danger"
          >
            {{ errors.inventory }}
          </p>
          <template v-else-if="inventory">
            <p class="text-sm text-siris-muted">
              Cutoff hingga {{ formatDate(inventory.as_of) }} WIB
            </p>
            <p
              v-if="inventory.summary.i_exact.value === null || inventory.summary.i_exact.insufficient_data"
              class="text-sm text-siris-ink"
            >
              Belum ada pasangan material yang dapat dinilai.
            </p>
            <template v-else>
              <p class="text-2xl font-bold tabular-nums text-siris-ink">
                {{ formatNumber(inventory.summary.i_exact.value) }}%
              </p>
              <p class="text-sm text-siris-ink">
                {{ inventory.summary.i_exact.numerator }} dari {{ inventory.summary.i_exact.denominator }} pasangan material sebanding cocok.
              </p>
            </template>
            <p class="text-sm text-siris-muted">
              {{ inventory.cutoff_population?.selected_count ?? '—' }} dari {{ inventory.cutoff_population?.considered_count ?? '—' }} cutoff menggunakan run kanonik.
            </p>
          </template>
          <RouterLink
            :to="{ path: '/inventory/metrics', query: { as_of: (inventory?.as_of ?? appliedDate) || undefined } }"
            class="inline-flex min-h-9 items-center rounded-lg text-sm font-semibold text-siris-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Tinjau metrik persediaan
          </RouterLink>
        </article>
        <article
          v-if="views.demand"
          class="space-y-2 rounded-xl border border-siris-border bg-siris-canvas p-4"
        >
          <h3 class="text-base font-bold text-siris-ink">
            Kebutuhan material work order
          </h3>
          <p
            v-if="loading.demand"
            role="status"
            class="text-sm text-siris-muted"
          >
            Memeriksa sumber kebutuhan…
          </p>
          <p
            v-else-if="errors.demand"
            role="alert"
            class="rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2 text-sm text-siris-danger"
          >
            {{ errors.demand }}
          </p>
          <p
            v-else-if="demand"
            class="text-sm text-siris-ink"
          >
            {{ demand.items.length ? 'Catatan kebutuhan tersedia untuk gudang aktif.' : 'Belum ada catatan kebutuhan untuk gudang aktif.' }}
          </p>
          <RouterLink
            to="/materials/work-orders"
            class="inline-flex min-h-9 items-center rounded-lg text-sm font-semibold text-siris-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Buka kebutuhan material
          </RouterLink>
        </article>
        <article
          v-if="views.supplier"
          class="space-y-2 rounded-xl border border-siris-border bg-siris-canvas p-4"
        >
          <h3 class="text-base font-bold text-siris-ink">
            Selisih jumlah penerimaan supplier
          </h3>
          <p
            v-if="loading.supplier"
            role="status"
            class="text-sm text-siris-muted"
          >
            Memuat ringkasan supplier…
          </p>
          <p
            v-else-if="errors.supplier"
            role="alert"
            class="rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2 text-sm text-siris-danger"
          >
            {{ errors.supplier }}
          </p>
          <template v-else-if="supplier">
            <p class="text-sm text-siris-muted">
              Evaluasi {{ formatDate(supplier.as_of) }} WIB
            </p>
            <p
              v-if="supplier.metrics.quantity_mismatch_rate.value == null || supplier.metrics.quantity_mismatch_rate.insufficient_data"
              class="text-sm text-siris-ink"
            >
              Belum ada penerimaan final yang dapat dinilai.
            </p>
            <template v-else>
              <p class="text-2xl font-bold tabular-nums text-siris-ink">
                {{ formatNumber(supplier.metrics.quantity_mismatch_rate.value) }}%
              </p>
              <p class="text-sm text-siris-ink">
                {{ supplier.metrics.quantity_mismatch_rate.numerator }} dari {{ supplier.metrics.quantity_mismatch_rate.denominator }} inbound final sebanding berselisih.
              </p>
            </template>
            <p
              v-if="supplier.physical_delivery_status === 'UNKNOWN'"
              class="text-sm text-siris-muted"
            >
              Waktu pengiriman fisik belum terverifikasi.
            </p>
          </template>
          <RouterLink
            :to="{ path: '/inbound/metrics', query: { as_of: (supplier?.as_of ?? appliedDate) || undefined } }"
            class="inline-flex min-h-9 items-center rounded-lg text-sm font-semibold text-siris-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Tinjau metrik supplier
          </RouterLink>
        </article>
        <p
          v-if="!views.inbound && !views.inventory && !views.demand && !views.supplier"
          class="text-sm text-siris-muted"
        >
          Ringkasan operasional tidak tersedia untuk peran ini.
        </p>
      </div>
    </section>
    <!-- Grup tile bergaya Launchpad. Hanya judul yang ditampilkan agar nama aksesibel tautan tidak berubah. -->
    <section
      v-if="quickTasks.length"
      aria-labelledby="quick-tasks-heading"
    >
      <h2
        id="quick-tasks-heading"
        class="mb-3 text-base font-bold text-siris-ink"
      >
        Alur Kerja Utama
      </h2>
      <ul class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <li
          v-for="task in quickTasks"
          :key="task.path"
        >
          <RouterLink
            :to="task.path"
            class="flex min-h-20 items-center rounded-2xl border border-siris-border bg-siris-card p-4 text-sm font-bold text-siris-ink shadow-sm transition-shadow hover:border-siris-primary hover:text-siris-primary hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            {{ task.title }}
          </RouterLink>
        </li>
      </ul>
    </section>
  </div>
</template>