<script setup lang="ts">
import AssessmentNote from '../../components/patterns/AssessmentNote.vue';
import { modeLabel } from '../../shared/display/navigation';
import { metricLabel } from '../../shared/display/management';
import { apiMessage } from '../../shared/display/messages';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { computed, inject, onMounted, ref } from 'vue';
import { routeLocationKey } from 'vue-router';
import { canViewPage } from '../../shared/access/access-matrix';
import { businessLabel } from '../../shared/display/business';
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
  readBusinessDate,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface RatioMetric {
  numerator: number;
  denominator: number;
  value: number | null;
  percent: number | null;
  unknown_population_cutoff_count?: number;
  unavailable_reason?: string | null;
  insufficient_data: boolean;
  eligible_cutoffs: number;
}
interface RepeatMetric {
  count: number | null;
  items: { material_id: string; cutoff_ids: string[] }[];
  insufficient_data: boolean;
  eligible_cutoffs: number;
  selected_cutoff_ids: string[];
}
interface VarianceGroup {
  uom: string; signed_net: string | null; absolute: string | null; positive: string | null; negative: string | null;
  variance_count: number; comparable_material_count: number;
}
interface MetricsSummary {
  i_var?: { by_uom: VarianceGroup[]; insufficient_data: boolean; eligible_count: number; excluded_count: number };
  i_exact: RatioMetric;
  i_cover: RatioMetric;
  i_repeat: RepeatMetric;
}
interface VarianceItem {
  run_id?: string;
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
  status: string;
  source_revisions?: { stock: string; count: string } | null;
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
  selected_for_metrics?: boolean;
}
interface MetricsResponse {
  data_status: string;
  contract_status: string;
  source_status: string;
  warehouse_id: string;
  mode: string;
  filters: { warehouse_id: string; mode: string; rule_version: string; cutoff_ids: string[] };
  metric_version: string;
  as_of?: string;
  period?: { from: string | null; to: string };
  cutoff_population?: { considered_count: number; selected_count: number; excluded_count: number; exclusion_reasons: Record<string, number> };
  run_history_total?: number;
  summary: MetricsSummary;
  cutoffs: CutoffInfo[];
  cutoff_groups: CutoffGroup[];
  variance_items: VarianceItem[];
  excluded_items: ExcludedItem[];
  run_history: RunHistoryItem[];
  pagination: { page: number; limit: number; total: number; excluded_total?: number };
  open_decisions: string[];
}

const route = inject(routeLocationKey, null);
const query = route?.query;
const linkedPeriod = !query?.warehouse_id || query.warehouse_id === sessionStore.state.activeWarehouseId ? query : undefined;
const asOf = ref(readBusinessDate(linkedPeriod?.as_of));
const from = ref(readBusinessDate(linkedPeriod?.from));
const to = ref(readBusinessDate(linkedPeriod?.to));
const canTraceRun = computed(() => canViewPage(sessionStore.state.role, 'UC-13', sessionStore.state.mode));
let applied: Record<string, string> = {};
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
  return Math.max(1, Math.ceil(Math.max(data.value.pagination.total, data.value.pagination.excluded_total ?? 0) / data.value.pagination.limit));
});

function cutoffDate(cutoffId: string): string {
  const info = cutoffMap.value.get(cutoffId);
  return info ? formatDate(info.cutoff_date) : shortId('CUT', cutoffId);
}

function percentLabel(metric: RatioMetric): string {
  if (metric.insufficient_data || metric.value === null) return 'Data belum cukup dihitung';
  return `${formatNumber(metric.value, 1)}%`;
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError && ['SOURCE_NOT_AVAILABLE', 'MODE_NOT_ENABLED'].includes(errorValue.code)) return apiMessage(errorValue);
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 403) return 'Akses akurasi persediaan ditolak untuk peran atau gudang sesi ini.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat akurasi persediaan.';
  return 'Akurasi persediaan simulasi tidak dapat dimuat. Periksa koneksi dan coba kembali.';
}

const scoped = useScopeRequests(() => {
  data.value = null;
  allCutoffs.value = [];
  selectedCutoff.value = '';
  asOf.value = '';
  from.value = '';
  to.value = '';
  search.value = '';
  statusFilter.value = '';
  excludedOpen.value = false;
  page.value = 1;
  loading.value = false;
  applyFilters();
});

async function load() {
  if (!warehouseId.value) {
    data.value = null;
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  const request = scoped.start('read');
  loading.value = true;
  error.value = '';
  try {
    const params: Record<string, string | number> = {
      warehouse_id: warehouseId.value,
      mode: sessionStore.state.mode,
      page: page.value,
      limit: limit.value,
      ...applied,
    };
    const response = await apiClient.get<MetricsResponse>('/inventory/metrics', {
      params,
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    data.value = response.data;
    if (!applied.as_of && response.data.as_of) applied.as_of = response.data.as_of;
    if (!applied.cutoff_ids) {
      allCutoffs.value = response.data.cutoffs;
    }
  } catch (cause) {
    if (!request.current()) return;
    data.value = null;
    error.value = messageFor(cause);
  } finally {
    if (request.current()) loading.value = false;
  }
}

function applyFilters() {
  page.value = 1;
  applied = {};
  if (selectedCutoff.value) applied.cutoff_ids = selectedCutoff.value;
  if (search.value.trim()) applied.search = search.value.trim();
  if (statusFilter.value) applied.status = statusFilter.value;
  if (asOf.value) applied.as_of = asOf.value;
  if (from.value) applied.date_from = from.value;
  if (to.value) applied.date_to = to.value;
  void load();
}

function resetFilters() {
  search.value = '';
  statusFilter.value = '';
  selectedCutoff.value = '';
  asOf.value = '';
  from.value = '';
  to.value = '';
  applyFilters();
}

function changePage(delta: number) {
  const next = page.value + delta;
  if (next < 1 || next > totalPages.value) return;
  page.value = next;
  void load();
}

function runLink(runId: string) {
  return { path: '/inventory/history', query: { run_id: runId, warehouse_id: warehouseId.value ?? undefined } };
}
onMounted(applyFilters);
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm text-siris-muted">
        {{ modeLabel(sessionStore.state.mode) }}
      </p>
      <button
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
        @click="applyFilters"
      >
        <LoaderCircle
          v-if="loading"
          class="h-4 w-4 animate-spin"
          aria-hidden="true"
        />
        <RefreshCw
          v-else
          class="h-4 w-4"
          aria-hidden="true"
        />
        Muat ulang
      </button>
    </div>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-4 sm:p-5">
      <form
        class="flex flex-wrap items-end gap-3"
        @submit.prevent="applyFilters"
      >
        <label class="block text-sm">
          <span class="text-siris-ink">Gudang aktif</span>
          <p class="mt-1 min-h-9 rounded-md border border-siris-border bg-siris-canvas px-3 py-1.5 text-sm text-siris-muted">
            {{ sessionStore.activeWarehouse.value?.name ?? sessionStore.activeWarehouse.value?.code ?? '—' }}
          </p>
        </label>
        <label class="block text-sm">
          <span class="text-siris-ink">Tanggal acuan</span>
          <select
            v-model="selectedCutoff"
            class="mt-1 min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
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
          <span class="text-siris-ink">Status</span>
          <select
            v-model="statusFilter"
            class="mt-1 min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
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
          <span class="text-siris-ink">Cari barang</span>
          <div class="relative mt-1">
            <Search
              class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-siris-muted"
              aria-hidden="true"
            />
            <input
              v-model="search"
              type="search"
              placeholder="Kode atau nama barang"
              class="min-h-9 w-56 rounded-md border border-siris-border bg-siris-card pl-9 pr-3 text-sm text-siris-ink placeholder:italic placeholder:text-siris-muted hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
          </div>
        </label>
        <label class="grid gap-1 text-sm">Dari tanggal acuan<input
          v-model="from"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <label class="grid gap-1 text-sm">Sampai tanggal acuan<input
          v-model="to"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <label class="grid gap-1 text-sm">Evaluasi per tanggal (WIB)<input
          v-model="asOf"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <div class="flex items-center gap-2">
          <button
            type="submit"
            class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Terapkan
          </button>
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            @click="resetFilters"
          >
            Atur ulang
          </button>
        </div>
      </form>
    </section>

    <div
      v-if="error"
      role="alert"
      class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      <AlertCircle
        class="mt-0.5 h-4 w-4 shrink-0"
        aria-hidden="true"
      />{{ error }}
    </div>
    <div
      v-else-if="loading && !data"
      role="status"
      class="flex items-center gap-2 rounded-md bg-siris-canvas p-4 text-sm text-siris-muted"
    >
      <LoaderCircle
        class="h-4 w-4 animate-spin"
        aria-hidden="true"
      /> Menghitung akurasi persediaan simulasi di sistem…
    </div>

    <template v-else-if="data">
      <p
        v-if="data.period"
        class="text-sm text-siris-muted"
      >
        Waktu acuan stok {{ data.period.from ? formatDate(data.period.from) : 'sejak awal data' }} s.d. {{ formatDate(data.period.to) }} WIB
      </p>
      <details v-if="data.metric_version" class="text-sm text-siris-muted">
        <summary class="cursor-pointer">Detail Teknis</summary>Versi perhitungan {{ data.metric_version }}
      </details>
      <details
        v-if="data.cutoff_population"
        class="rounded-md border border-siris-border p-3 text-sm"
      >
        <summary class="cursor-pointer">
          {{ data.cutoff_population.selected_count }} dari {{ data.cutoff_population.considered_count }} waktu acuan stok digunakan dalam penilaian
        </summary>
        <ul class="mt-2 list-inside list-disc">
          <li
            v-for="(count, reason) in data.cutoff_population.exclusion_reasons"
            :key="reason"
          >
            {{ businessLabel(reason) }} · {{ count }}
          </li>
        </ul>
      </details>
      <div class="grid gap-4 lg:grid-cols-3">
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            {{ metricLabel('I_EXACT') }}
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Persentase barang dengan jumlah fisik yang sama dengan stok sistem.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ percentLabel(data.summary.i_exact) }}
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            <span v-if="data.summary.i_exact.denominator > 0">{{ data.summary.i_exact.numerator }} dari {{ data.summary.i_exact.denominator }} barang memiliki jumlah stok yang sesuai.</span>
            <span v-if="data.summary.i_exact.eligible_cutoffs"> · {{ data.summary.i_exact.eligible_cutoffs }} tanggal acuan</span>
          </p>
          <p
            v-if="data.summary.i_exact.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            Belum ada barang dengan data yang dapat dibandingkan untuk dihitung.
          </p>
        </article>
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            {{ metricLabel('I_COVER') }}
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Persentase barang stok dalam rencana hitung yang dapat dibandingkan dengan hasil fisik.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ percentLabel(data.summary.i_cover) }}
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            <template v-if="data.summary.i_cover.denominator > 0">
              {{ data.summary.i_cover.numerator }} dari {{ data.summary.i_cover.denominator }} barang memiliki data yang dapat dibandingkan.
            </template>
            <span v-if="data.summary.i_cover.unknown_population_cutoff_count"> · {{ data.summary.i_cover.unknown_population_cutoff_count }} waktu acuan stok tanpa daftar barang yang dijadwalkan untuk dihitung.</span>
            <span v-if="data.summary.i_cover.eligible_cutoffs"> · {{ data.summary.i_cover.eligible_cutoffs }} tanggal acuan</span>
          </p>
          <p
            v-if="data.summary.i_cover.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            {{ data.summary.i_cover.unavailable_reason ? businessLabel(data.summary.i_cover.unavailable_reason) : 'Belum ada barang dalam cakupan untuk dihitung.' }}
            <RouterLink v-if="sessionStore.hasPermission('reconciliation.write')" class="block underline" to="/inventory/reconcile">
              Periksa stok sistem dan hasil hitung fisik
            </RouterLink>
          </p>
        </article>
        <article class="flex h-full flex-col rounded-lg border border-siris-border bg-siris-card p-5">
          <h2 class="text-sm font-semibold text-siris-ink">
            {{ metricLabel('I_REPEAT') }}
          </h2>
          <p class="mt-1 text-xs text-siris-muted">
            Barang dengan selisih pada sedikitnya dua tanggal acuan berbeda.
          </p>
          <p class="mt-4 text-3xl font-semibold text-siris-ink">
            {{ data.summary.i_repeat.count ?? 'Belum tersedia' }}
            <span
              v-if="data.summary.i_repeat.count !== null"
              class="text-base font-normal text-siris-muted"
            >barang</span>
          </p>
          <p class="mt-2 text-xs text-siris-muted">
            Diperiksa {{ data.summary.i_repeat.eligible_cutoffs }} tanggal acuan
          </p>
          <p
            v-if="data.summary.i_repeat.insufficient_data"
            class="mt-auto pt-3 text-xs text-siris-warning"
          >
            Penilaian memerlukan data yang dapat dibandingkan dari sedikitnya dua waktu acuan.
          </p>
        </article>
      </div>

      <section
        v-if="data.summary.i_var"
        class="space-y-3"
      >
        <h2 class="text-lg font-semibold text-siris-ink">
          Ringkasan Selisih Stok per Satuan
        </h2>
        <p class="text-sm text-siris-muted">
          {{ data.summary.i_var.eligible_count }} data stok dan fisik yang dapat dibandingkan · {{ data.summary.i_var.excluded_count }} tanpa jumlah selisih
        </p>
        <p
          v-if="data.summary.i_var.insufficient_data"
          class="rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink"
        >
          Jumlah selisih belum tersedia.
        </p>
        <div
          v-if="data.summary.i_var.by_uom.length"
          class="overflow-x-auto rounded-lg border border-siris-border"
        >
          <table class="w-full min-w-[40rem] text-left text-sm">
            <caption class="sr-only">
              Ringkasan selisih stok berdasarkan satuan
            </caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Satuan
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Selisih akhir
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Total selisih tanpa saling menghapus
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Total kelebihan stok fisik
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Total kekurangan stok fisik
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Barang dengan selisih stok
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="unit in data.summary.i_var.by_uom"
                :key="unit.uom"
                class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
              >
                <th
                  scope="row"
                  class="p-3 font-semibold"
                >
                  {{ unit.uom }}
                </th><td class="p-3">
                  {{ formatSignedQuantity(unit.signed_net, unit.uom) }}
                </td>
                <td class="p-3">
                  {{ formatQuantity(unit.absolute, unit.uom) }}
                </td><td class="p-3">
                  {{ formatQuantity(unit.positive, unit.uom) }}
                </td><td class="p-3">
                  {{ formatQuantity(unit.negative, unit.uom) }}
                </td><td class="p-3">
                  {{ unit.variance_count }} dari {{ unit.comparable_material_count }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold text-siris-ink">
            Selisih Stok per Barang
          </h2>
          <p class="text-xs text-siris-muted">
            {{ data.pagination.total }} baris
          </p>
        </div>
        <div
          v-if="data.variance_items.length === 0"
          class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          Belum ada barang dengan data yang dapat dibandingkan yang sesuai filter.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded-lg border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Selisih stok per barang dan tanggal acuan
            </caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Barang
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Nama barang
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Stok sistem
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Hasil hitung
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Selisih
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Satuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in data.variance_items"
                :key="`${item.cutoff_id}-${item.material_id}`"
                class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
              >
                <td class="px-3 py-3 font-mono text-xs">
                  {{ compactDisplayId(item.material_code) }}
                </td>
                <td class="px-3 py-3">
                  {{ item.material_name ?? '—' }}
                </td>
                <td class="px-3 py-3 whitespace-nowrap">
                  {{ cutoffDate(item.cutoff_id) }}
                  <RouterLink
                    v-if="item.run_id && canTraceRun"
                    :to="runLink(item.run_id)"
                    class="block font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
                  >
                    Lihat hasil perbandingan
                  </RouterLink>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ formatQuantity(item.system_quantity) }}
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ formatQuantity(item.physical_quantity) }}
                </td>
                <td
                  class="px-3 py-3 text-right font-semibold tabular-nums"
                  :class="item.status === 'MATCHED' ? 'text-siris-ink' : 'text-siris-danger'"
                >
                  {{ formatSignedQuantity(item.i_var) }}
                </td>
                <td class="px-3 py-3">
                  {{ item.uom ?? '—' }}
                </td>
                <td class="px-3 py-3">
                  <span
                    class="inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold"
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
          v-if="totalPages > 1"
          class="flex items-center justify-between gap-2 text-sm"
        >
          <span class="text-xs text-siris-muted">
            Halaman {{ data.pagination.page }} dari {{ totalPages }}
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="data.pagination.page <= 1 || loading"
              @click="changePage(-1)"
            >
              <ChevronLeft
                class="h-4 w-4"
                aria-hidden="true"
              /> Sebelumnya
            </button>
            <button
              type="button"
              class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="data.pagination.page >= totalPages || loading"
              @click="changePage(1)"
            >
              Berikutnya <ChevronRight
                class="h-4 w-4"
                aria-hidden="true"
              />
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
            Data yang Tidak Dapat Dihitung ({{ data.pagination.excluded_total ?? data.excluded_items.length }})
          </span>
          <ChevronDown
            class="h-4 w-4 text-siris-muted transition-transform"
            :class="excludedOpen ? 'rotate-180' : ''"
            aria-hidden="true"
          />
        </button>
        <div
          v-if="excludedOpen"
          class="border-t border-siris-border p-4"
        >
          <div
            v-if="data.excluded_items.length === 0"
            class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
          >
            Tidak ada data yang tidak dihitung.
          </div>
          <div
            v-else
            class="overflow-x-auto"
          >
            <table class="min-w-full text-left text-sm">
              <caption class="sr-only">
                Data yang tidak dapat dihitung
              </caption>
              <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
                <tr>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Barang
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Nama barang
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Tanggal acuan
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Alasan
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="item in data.excluded_items"
                  :key="`${item.cutoff_id}-${item.material_id}`"
                  class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
                >
                  <td class="px-3 py-3 font-mono text-xs">
                    {{ compactDisplayId(item.material_code) }}
                  </td>
                  <td class="px-3 py-3">
                    {{ item.material_name ?? '—' }}
                  </td>
                  <td class="px-3 py-3 whitespace-nowrap">
                    {{ cutoffDate(item.cutoff_id) }}
                  </td>
                  <td class="px-3 py-3">
                    <span class="inline-flex rounded bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">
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
        <div class="overflow-x-auto rounded-lg border border-siris-border">
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Ringkasan akurasi per tanggal acuan
            </caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Hasil perbandingan yang digunakan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Barang dengan data yang dapat dibandingkan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Kecocokan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Cakupan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="group in data.cutoff_groups"
                :key="group.cutoff_id"
                class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
              >
                <td class="px-3 py-3 whitespace-nowrap">
                  {{ cutoffDate(group.cutoff_id) }}
                </td>
                <td class="px-3 py-3 font-mono text-xs">
                  <RouterLink
                    v-if="group.latest_run_id && canTraceRun"
                    :to="runLink(group.latest_run_id)"
                    class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
                  >
                    {{ shortId('RUN', group.latest_run_id) }}
                  </RouterLink>
                  <span v-else>{{ group.latest_run_id ? shortId('RUN', group.latest_run_id) : '—' }}</span>
                  <p
                    v-if="group.source_revisions"
                    class="text-xs text-siris-muted"
                  >
                    Data stok sistem {{ group.source_revisions.stock }} · hasil hitung fisik {{ group.source_revisions.count }}
                  </p>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ group.exact_cover?.counts.valid ?? '—' }}
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ group.exact_cover ? percentLabel(group.exact_cover.i_exact) : '—' }}
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ group.exact_cover ? percentLabel(group.exact_cover.i_cover) : '—' }}
                </td>
                <td class="px-3 py-3">
                  <span
                    class="inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold"
                    :class="group.status === 'OK' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-warning bg-siris-warning-bg text-siris-warning'"
                  >
                    {{ group.status === 'OK' ? 'Digunakan untuk penilaian' : businessLabel(group.status) }}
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
          class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
        >
          Belum ada proses perbandingan stok pada data simulasi ini.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded-lg border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Riwayat proses perbandingan stok
            </caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  ID proses
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Tanggal
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Tanggal acuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Versi perhitungan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold text-right"
                >
                  Barang dengan data yang dapat dibandingkan
                </th>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="run in data.run_history"
                :key="run.run_id"
                class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
              >
                <td class="px-3 py-3 font-mono text-xs">
                  <RouterLink
                    v-if="canTraceRun"
                    :to="runLink(run.run_id)"
                    class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
                  >
                    {{ shortId('RUN', run.run_id) }}
                  </RouterLink>
                  <span v-else>{{ shortId('RUN', run.run_id) }}</span>
                  <p
                    v-if="run.selected_for_metrics !== undefined"
                    class="text-xs text-siris-muted"
                  >
                    {{ run.selected_for_metrics ? 'Dipakai pada periode ini' : 'Hasil perbandingan sebelumnya' }}
                  </p>
                </td>
                <td class="px-3 py-3 whitespace-nowrap">
                  {{ run.created_at ? formatDateTime(run.created_at) : '—' }}
                </td>
                <td class="px-3 py-3 whitespace-nowrap">
                  {{ cutoffDate(run.cutoff_id) }}
                </td>
                <td class="px-3 py-3 text-xs text-siris-muted">
                  <details><summary>Detail Teknis</summary>{{ run.rule_version }}</details>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ run.valid_pairs ?? '—' }}
                </td>
                <td class="px-3 py-3">
                  <span
                    class="inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold"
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
        class="rounded-md border border-siris-border bg-siris-canvas p-3 text-sm text-siris-muted"
      >
        <p class="font-semibold text-siris-ink">
          Catatan
        </p>
        <ul class="mt-1 list-inside list-disc space-y-0.5">
          <li
            v-for="decision in data.open_decisions"
            :key="decision"
          >
            <AssessmentNote :note="decision" />
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
