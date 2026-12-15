<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, ChevronLeft, ChevronRight, ChevronDown, LoaderCircle, RefreshCw, Search } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import {
  compactDisplayId,
  formatDate,
  formatDateTime,
  formatNumber,
  formatQuantity,
  formatSignedQuantity,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface RatioMetric {
  numerator: number;
  denominator: number;
  percent: number | null;
  insufficient_data: boolean;
  eligible_cutoffs: number;
}
interface RepeatMetric {
  count: number;
  items: { material_id: string; cutoff_ids: string[] }[];
  insufficient_data: boolean;
  eligible_cutoffs: number;
  selected_cutoff_ids: string[];
}
interface MetricsSummary {
  i_exact: RatioMetric;
  i_cover: RatioMetric;
  i_repeat: RepeatMetric;
}
interface VarianceItem {
  material_id: string;
  material_code: string;
  material_name: string | null;
  cutoff_id: string;
  system_quantity: string | null;
  physical_quantity: string | null;
  i_var: string;
  uom: string | null;
  status: string;
}
interface ExcludedItem {
  material_id: string;
  material_code: string;
  material_name: string | null;
  cutoff_id: string;
  uom: string | null;
  status: string;
}
interface ExactCoverCounts {
  matched: number;
  discrepancy: number;
  valid: number;
  nonvalid: number;
  snapshot_items: number;
}
interface CutoffGroup {
  cutoff_id: string;
  rule_version: string;
  status: 'OK' | 'AMBIGUOUS_ORDER';
  latest_run_id: string | null;
  history_run_ids: string[];
  exact_cover?: { i_exact: RatioMetric; i_cover: RatioMetric; counts: ExactCoverCounts } | null;
}
interface CutoffInfo {
  cutoff_id: string;
  cutoff_date: string;
  cutoff_time: string;
}
interface RunHistoryItem {
  run_id: string;
  created_at: string | null;
  cutoff_id: string;
  rule_version: string;
  state: string;
  commit_order: string | null;
  valid_pairs: number | null;
}
interface MetricsResponse {
  data_status: string;
  contract_status: string;
  source_status: string;
  warehouse_id: string;
  mode: string;
  filters: { warehouse_id: string; mode: string; rule_version: string; cutoff_ids: string[] };
  metric_version: string;
  summary: MetricsSummary;
  cutoffs: CutoffInfo[];
  cutoff_groups: CutoffGroup[];
  variance_items: VarianceItem[];
  excluded_items: ExcludedItem[];
  run_history: RunHistoryItem[];
  pagination: { page: number; limit: number; total: number };
  open_decisions: string[];
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<MetricsResponse | null>(null);
const loading = ref(false);
const error = ref('');
const page = ref(1);
const limit = ref(20);
const search = ref('');
const statusFilter = ref<'' | 'MATCHED' | 'DISCREPANCY'>('');
const selectedCutoff = ref('');
const allCutoffs = ref<CutoffInfo[]>([]);
const excludedOpen = ref(false);

const cutoffMap = computed(() => {
  const map = new Map<string, CutoffInfo>();
  for (const cutoff of allCutoffs.value) map.set(cutoff.cutoff_id, cutoff);
  for (const cutoff of data.value?.cutoffs ?? []) map.set(cutoff.cutoff_id, cutoff);
  return map;
});

const totalPages = computed(() => {
  if (!data.value) return 1;
  return Math.max(1, Math.ceil(data.value.pagination.total / data.value.pagination.limit));
});

function cutoffDate(cutoffId: string): string {
  const info = cutoffMap.value.get(cutoffId);
  return info ? formatDate(info.cutoff_date) : shortId('CUT', cutoffId);
}

function percentLabel(metric: RatioMetric): string {
  if (metric.insufficient_data || metric.percent === null) return 'Data belum cukup dihitung';
  return `${formatNumber(metric.percent, 1)}%`;
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 403) return 'Akses akurasi persediaan ditolak untuk role atau gudang sesi ini.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat akurasi persediaan.';
  return 'Akurasi persediaan UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function load() {
  if (!warehouseId.value) {
    data.value = null;
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const params: Record<string, string | number> = {
      warehouse_id: warehouseId.value,
      mode: 'UJI',
      page: page.value,
      limit: limit.value,
    };
    if (selectedCutoff.value) params.cutoff_ids = selectedCutoff.value;
    if (search.value.trim()) params.search = search.value.trim();
    if (statusFilter.value) params.status = statusFilter.value;
    const response = await apiClient.get<MetricsResponse>('/inventory/metrics', {
      params,
      responseFormat: 'envelope',
    });
    data.value = response.data;
    if (!selectedCutoff.value && response.data.cutoffs.length > 0) {
      allCutoffs.value = response.data.cutoffs;
    }
  } catch (cause) {
    data.value = null;
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}

function applyFilters() {
  page.value = 1;
  void load();
}

function resetFilters() {
  search.value = '';
  statusFilter.value = '';
  selectedCutoff.value = '';
  page.value = 1;
  void load();
}

function changePage(delta: number) {
  const next = page.value + delta;
  if (next < 1 || next > totalPages.value) return;
  page.value = next;
  void load();
}

watch(warehouseId, () => {
  allCutoffs.value = [];
  selectedCutoff.value = '';
  page.value = 1;
  void load();
});
onMounted(() => { void load(); });
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="text-xs font-semibold uppercase tracking-wide text-siris-muted">
          Persediaan
        </p>
        <h1 class="mt-1 text-2xl font-semibold text-siris-ink">
          Akurasi Persediaan
        </h1>
        <p class="mt-1 max-w-2xl text-sm text-siris-muted">
          Pantau kecocokan stok, cakupan data, dan selisih persediaan.
        </p>
        <span class="mt-2 inline-flex rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">
          Data UJI
        </span>
      </div>
      <button
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
        :disabled="loading"
        @click="load"
      >
        <LoaderCircle
          v-if="loading"
          class="h-4 w-4 animate-spin"
        />
        <RefreshCw
          v-else
          class="h-4 w-4"
        />
        Muat ulang
      </button>
    </header>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-4 sm:p-5">
      <div class="flex flex-wrap items-end gap-3">
        <label class="block text-sm">
          <span class="font-medium text-siris-ink">Gudang aktif</span>
          <p class="mt-1 min-h-11 rounded border border-siris-border bg-siris-canvas px-3 py-2 text-sm text-siris-muted">
            {{ sessionStore.activeWarehouse.value?.name ?? sessionStore.activeWarehouse.value?.code ?? '—' }}
          </p>
        </label>
        <label class="block text-sm">
          <span class="font-medium text-siris-ink">Tanggal acuan</span>
          <select
            v-model="selectedCutoff"
            class="mt-1 min-h-11 rounded border border-siris-border bg-siris-canvas px-3 text-sm"
            @change="applyFilters"
          >
            <option value="">
              Semua tanggal
            </option>
            <option
              v-for="cutoff in allCutoffs"
              :key="cutoff.cutoff_id"
              :value="cutoff.cutoff_id"
            >
              {{ formatDate(cutoff.cutoff_date) }}
            </option>
          </select>
        </label>
        <label class="block text-sm">
          <span class="font-medium text-siris-ink">Status</span>
          <select
            v-model="statusFilter"
            class="mt-1 min-h-11 rounded border border-siris-border bg-siris-canvas px-3 text-sm"
            @change="applyFilters"
          >
            <option value="">
              Semua status
            </option>
            <option value="MATCHED">
              Sesuai
            </option>
            <option value="DISCREPANCY">
              Ada selisih
            </option>
          </select>
        </label>
        <label class="block text-sm">
          <span class="font-medium text-siris-ink">Cari material</span>
          <div class="relative mt-1">
            <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-siris-muted" />
            <input
              v-model="search"
              type="search"
              placeholder="Kode atau nama material"
              class="min-h-11 w-56 rounded border border-siris-border bg-siris-canvas pl-9 pr-3 text-sm"
              @keyup.enter="applyFilters"
            >
          </div>
        </label>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="inline-flex min-h-11 items-center rounded bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)]"
            @click="applyFilters"
          >
            Terapkan
          </button>
          <button
            type="button"
            class="inline-flex min-h-11 items-center rounded border border-siris-border px-4 text-sm font-semibold"
            @click="resetFilters"
          >
            Reset
          </button>
        </div>
      </div>
    </section>

    <div
      v-if="error"
      role="alert"
      class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
    >
      <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
    </div>
    <div
      v-else-if="loading && !data"
      role="status"
      class="flex items-center gap-2 rounded bg-siris-canvas p-4 text-sm text-siris-muted"
    >
      <LoaderCircle class="h-4 w-4 animate-spin" /> Menghitung akurasi persediaan UJI di server…
    </div>

    <template v-else-if="data">
      <div class="grid gap-4 lg:grid-cols-3">
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            Kecocokan Stok
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Pasangan yang jumlah fisik dan sistemnya sama dari seluruh pasangan valid.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ percentLabel(data.summary.i_exact) }}
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            {{ data.summary.i_exact.numerator }} dari {{ data.summary.i_exact.denominator }} pasangan
            <span v-if="data.summary.i_exact.eligible_cutoffs"> · {{ data.summary.i_exact.eligible_cutoffs }} tanggal acuan</span>
          </p>
          <p
            v-if="data.summary.i_exact.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            Belum ada pasangan valid untuk dihitung.
          </p>
        </article>
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            Cakupan Data
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Pasangan valid terhadap seluruh item yang memiliki data stok.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ percentLabel(data.summary.i_cover) }}
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            {{ data.summary.i_cover.numerator }} dari {{ data.summary.i_cover.denominator }} item
            <span v-if="data.summary.i_cover.eligible_cutoffs"> · {{ data.summary.i_cover.eligible_cutoffs }} tanggal acuan</span>
          </p>
          <p
            v-if="data.summary.i_cover.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            Belum ada item dalam cakupan untuk dihitung.
          </p>
        </article>
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            Selisih Berulang
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Material dengan selisih pada sedikitnya dua tanggal acuan berbeda.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ data.summary.i_repeat.count }}
            <span class="text-base font-normal text-siris-muted">material</span>
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            Diperiksa {{ data.summary.i_repeat.eligible_cutoffs }} tanggal acuan
          </p>
          <p
            v-if="data.summary.i_repeat.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            Hanya satu tanggal acuan tersedia; pengulangan selisih belum dapat dinilai.
          </p>
        </article>
      </div>

      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold text-siris-ink">
            Selisih Stok per Material
          </h2>
          <p class="text-xs text-siris-muted">
            {{ data.pagination.total }} baris
          </p>
        </div>
        <div
          v-if="data.variance_items.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          Belum ada pasangan valid yang sesuai filter.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Selisih stok per material dan tanggal acuan
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Material
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Nama material
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Stok sistem
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Hasil hitung
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Selisih
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Satuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in data.variance_items"
                :key="`${item.cutoff_id}-${item.material_id}`"
                class="border-t border-siris-border align-top"
              >
                <td class="px-3 py-2 font-mono text-xs">
                  {{ compactDisplayId(item.material_code) }}
                </td>
                <td class="px-3 py-2">
                  {{ item.material_name ?? '—' }}
                </td>
                <td class="px-3 py-2 whitespace-nowrap">
                  {{ cutoffDate(item.cutoff_id) }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatQuantity(item.system_quantity) }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatQuantity(item.physical_quantity) }}
                </td>
                <td
                  class="px-3 py-2 text-right font-semibold tabular-nums"
                  :class="Number(item.i_var) === 0 ? 'text-siris-ink' : 'text-siris-danger'"
                >
                  {{ formatSignedQuantity(item.i_var) }}
                </td>
                <td class="px-3 py-2">
                  {{ item.uom ?? '—' }}
                </td>
                <td class="px-3 py-2">
                  <span
                    class="inline-flex rounded border px-2 py-0.5 text-xs font-semibold"
                    :class="item.status === 'MATCHED' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-danger bg-siris-danger-bg text-siris-danger'"
                  >
                    {{ reconciliationStatusLabel(item.status) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          v-if="data.pagination.total > data.pagination.limit"
          class="flex items-center justify-between gap-2 text-sm"
        >
          <span class="text-xs text-siris-muted">
            Halaman {{ data.pagination.page }} dari {{ totalPages }}
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="inline-flex min-h-9 items-center gap-1 rounded border border-siris-border px-3 text-xs font-semibold disabled:opacity-50"
              :disabled="data.pagination.page <= 1 || loading"
              @click="changePage(-1)"
            >
              <ChevronLeft class="h-4 w-4" /> Sebelumnya
            </button>
            <button
              type="button"
              class="inline-flex min-h-9 items-center gap-1 rounded border border-siris-border px-3 text-xs font-semibold disabled:opacity-50"
              :disabled="data.pagination.page >= totalPages || loading"
              @click="changePage(1)"
            >
              Berikutnya <ChevronRight class="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      <section class="rounded-lg border border-siris-border bg-siris-card">
        <button
          type="button"
          class="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
          :aria-expanded="excludedOpen"
          @click="excludedOpen = !excludedOpen"
        >
          <span class="text-sm font-semibold text-siris-ink">
            Data yang Tidak Dapat Dihitung ({{ data.excluded_items.length }})
          </span>
          <ChevronDown
            class="h-4 w-4 text-siris-muted transition-transform"
            :class="excludedOpen ? 'rotate-180' : ''"
          />
        </button>
        <div
          v-if="excludedOpen"
          class="border-t border-siris-border p-4"
        >
          <div
            v-if="data.excluded_items.length === 0"
            class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
          >
            Tidak ada data yang dikecualikan.
          </div>
          <div
            v-else
            class="overflow-x-auto"
          >
            <table class="min-w-full text-left text-sm">
              <caption class="sr-only">
                Data yang tidak dapat dihitung
              </caption>
              <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
                <tr>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Material
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Nama material
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Tanggal acuan
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Alasan
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="item in data.excluded_items"
                  :key="`${item.cutoff_id}-${item.material_id}`"
                  class="border-t border-siris-border"
                >
                  <td class="px-3 py-2 font-mono text-xs">
                    {{ compactDisplayId(item.material_code) }}
                  </td>
                  <td class="px-3 py-2">
                    {{ item.material_name ?? '—' }}
                  </td>
                  <td class="px-3 py-2 whitespace-nowrap">
                    {{ cutoffDate(item.cutoff_id) }}
                  </td>
                  <td class="px-3 py-2">
                    <span class="inline-flex rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">
                      {{ reconciliationStatusLabel(item.status) }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="space-y-3">
        <h2 class="text-lg font-semibold text-siris-ink">
          Ringkasan per Tanggal Acuan
        </h2>
        <div class="overflow-x-auto rounded border border-siris-border">
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Ringkasan akurasi per tanggal acuan
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Proses terbaru
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Pasangan valid
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Kecocokan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Cakupan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="group in data.cutoff_groups"
                :key="group.cutoff_id"
                class="border-t border-siris-border"
              >
                <td class="px-3 py-2 whitespace-nowrap">
                  {{ cutoffDate(group.cutoff_id) }}
                </td>
                <td class="px-3 py-2 font-mono text-xs">
                  {{ group.latest_run_id ? shortId('RUN', group.latest_run_id) : '—' }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ group.exact_cover?.counts.valid ?? '—' }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ group.exact_cover ? percentLabel(group.exact_cover.i_exact) : '—' }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ group.exact_cover ? percentLabel(group.exact_cover.i_cover) : '—' }}
                </td>
                <td class="px-3 py-2">
                  <span
                    class="inline-flex rounded border px-2 py-0.5 text-xs font-semibold"
                    :class="group.status === 'OK' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-warning bg-siris-warning-bg text-siris-warning'"
                  >
                    {{ group.status === 'OK' ? 'Siap' : 'Urutan ambigu' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="space-y-3">
        <h2 class="text-lg font-semibold text-siris-ink">
          Riwayat Proses
        </h2>
        <div
          v-if="data.run_history.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
        >
          Belum ada proses rekonsiliasi pada data UJI ini.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Riwayat proses rekonsiliasi
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  ID proses
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tanggal
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Versi perhitungan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Pasangan valid
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="run in data.run_history"
                :key="run.run_id"
                class="border-t border-siris-border"
              >
                <td class="px-3 py-2 font-mono text-xs">
                  {{ shortId('RUN', run.run_id) }}
                </td>
                <td class="px-3 py-2 whitespace-nowrap">
                  {{ run.created_at ? formatDateTime(run.created_at) : '—' }}
                </td>
                <td class="px-3 py-2 whitespace-nowrap">
                  {{ cutoffDate(run.cutoff_id) }}
                </td>
                <td class="px-3 py-2 text-xs text-siris-muted">
                  {{ run.rule_version }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ run.valid_pairs ?? '—' }}
                </td>
                <td class="px-3 py-2">
                  <span
                    class="inline-flex rounded border px-2 py-0.5 text-xs font-semibold"
                    :class="run.state === 'COMMITTED' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-warning bg-siris-warning-bg text-siris-warning'"
                  >
                    {{ run.state === 'COMMITTED' ? 'Tersimpan' : 'Menunggu' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section
        v-if="data.open_decisions.length > 0"
        class="rounded border border-siris-border bg-siris-canvas p-3 text-xs text-siris-muted"
      >
        <p class="font-semibold text-siris-ink">
          Catatan
        </p>
        <ul class="mt-1 list-inside list-disc space-y-0.5">
          <li
            v-for="decision in data.open_decisions"
            :key="decision"
          >
            {{ decision }}
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
