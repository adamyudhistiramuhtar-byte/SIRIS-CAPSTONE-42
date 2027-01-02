<script setup lang="ts">
import { apiMessage } from '../../shared/display/messages';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { AlertCircle, ChevronDown, ChevronUp, History, LoaderCircle, RefreshCw } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import TargetEvidencePanel from '../../components/warehouse/TargetEvidencePanel.vue';
import { sessionStore } from '../../shared/session/session-context';
import {
  formatDateTime,
  formatQuantity,
  formatSignedQuantity,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface RunSource {
  cutoff_date?: string | null;
  cutoff_time?: string | null;
  stock_batch_id?: string;
  count_batch_id?: string;
  source_revision_status?: string;
  ordering_status?: string;
  pair_context?: { stock_basis?: { revision: string }; count_basis?: { revision: string } } | null;
}
interface RunItem extends RunSource {
  id: string;
  stock_snapshot_id: string;
  count_session_id: string;
  rule_version: string;
  created_at: string;
  warehouse_id: string;
  warehouse_code: string;
  material_count: number;
  variance_count: number;
  review_count: number;
  total_variance: string | null;
  status: string;
}

interface RunsResponse {
  items: RunItem[];
  next_cursor: string | null;
  data_status: string;
}

interface RunLine {
  line_id: string;
  material_id: string;
  material_code: string | null;
  material_name: string | null;
  status: string;
  variance: string | null;
  stock_line_id: string | null;
  count_line_id: string | null;
  stock_source_row_id?: string | null;
  count_source_row_id?: string | null;
  system_quantity: string | null;
  physical_quantity: string | null;
  stock_uom: string | null;
  count_uom: string | null;
  case_id: string | null;
}

interface RunDetailResponse extends RunSource {
  warehouse_id: string;
  run_id: string;
  stock_snapshot_id: string;
  count_session_id: string;
  rule_version: string;
  created_at: string;
  created_by: string;
  lines: RunLine[];
  next_cursor: string | null;
  data_status: string;
}

const route = useRoute();
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const linkScopeMatches = computed(() => !route?.query.warehouse_id || route.query.warehouse_id === warehouseId.value);
const linkedRunId = computed(() => linkScopeMatches.value && typeof route?.query.run_id === 'string' ? route.query.run_id : '');
const materialCode = ref(linkScopeMatches.value && typeof route?.query.material_code === 'string' ? route.query.material_code : '');
const appliedMaterial = ref('');
const lineStatus = ref('');
const lineUom = ref('');
let detailFilters: { material_code?: string; status?: string; uom?: string } = {};
const lineStatuses = ['MATCHED', 'DISCREPANCY', 'COUNT_MISSING', 'NOT_COUNTED', 'STOCK_MISSING', 'UOM_MISMATCH', 'OUTSIDE_COUNT_POPULATION'];
const selectedEvidence = ref<RunLine | null>(null);
const canInvestigate = computed(() => sessionStore.state.role === 'WAREHOUSE' && sessionStore.hasPermission('case.investigate') && sessionStore.hasPermission('reconciliation.write'));
const managementCase = computed(() => sessionStore.state.role === 'MANAGEMENT' && sessionStore.hasPermission('reconciliation.summary.read'));
const canReadCase = computed(() => managementCase.value || sessionStore.state.role === 'WAREHOUSE' && sessionStore.hasPermission('case.read'));
const casePath = computed(() => managementCase.value ? '/management/discrepancies' : '/inventory/discrepancy-cases');
const canReadEvidence = computed(() => sessionStore.state.role === 'WAREHOUSE' && sessionStore.hasPermission('inventory.evidence.access'));
const runs = ref<RunItem[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref('');
const fromDate = ref('');
const toDate = ref('');
const appliedFrom = ref('');
const appliedTo = ref('');
const selected = ref<RunDetailResponse | null>(null);
const detailLoadingId = ref<string | null>(null);
const detailError = ref('');

const summary = computed(() => ({
  total: runs.value.length,
  discrepancy: runs.value.filter((run) => run.status === 'DISCREPANCY').length,
  matched: runs.value.filter((run) => run.status === 'MATCHED').length,
}));

function messageFor(cause: unknown): string {
  if (cause instanceof ApiClientError) {
    if (cause.code === 'INVALID_CURSOR') return 'Posisi halaman kedaluwarsa. Muat ulang untuk mulai dari awal.';
    if (cause.statusCode === 404) return 'Hasil perbandingan tidak ditemukan pada gudang aktif.';
    if (cause.statusCode === 403) return 'Akses riwayat perbandingan stok ditolak untuk peran atau gudang sesi ini.';
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat riwayat perbandingan stok.';
    return apiMessage(cause);
  }
  return 'Riwayat perbandingan stok tidak dapat dimuat. Periksa koneksi dan coba kembali.';
}

const sourceLabels: Record<string, string> = {
  SUPERSEDED_SOURCE: 'Hasil sebelumnya. Data asal telah digantikan oleh koreksi.',
  CUTOFF_CHANGED: 'Konteks waktu acuan stok telah berubah sejak hasil perbandingan disimpan.',
  PINNED_UJI_REVISIONS: 'Hasil historis dengan revisi simulasi yang tercatat.',
  LEGACY_UNVERIFIED: 'Versi data hasil perbandingan lama belum terverifikasi.',
};
function statusClass(status: string): string {
  if (status === 'MATCHED') return 'border-siris-success bg-siris-success-bg text-siris-success';
  if (status === 'DISCREPANCY') return 'border-siris-danger bg-siris-danger-bg text-siris-danger';
  return 'border-siris-warning bg-siris-warning-bg text-siris-warning';
}

const scoped = useScopeRequests(() => {
  runs.value = [];
  selected.value = null;
  nextCursor.value = null;
  detailLoadingId.value = null;
  detailError.value = '';
  loading.value = false;
  loadingMore.value = false;
  fromDate.value = '';
  toDate.value = '';
  materialCode.value = '';
  selectedEvidence.value = null;
  void load();
});

async function load() {
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  scoped.cancel('detail');
  detailLoadingId.value = null;
  nextCursor.value = null;
  loadingMore.value = false;
  const request = scoped.start('list');
  loading.value = true;
  error.value = '';
  selected.value = null;
  selectedEvidence.value = null;
  detailError.value = '';
  appliedFrom.value = fromDate.value;
  appliedTo.value = toDate.value;
  appliedMaterial.value = materialCode.value.trim();
  try {
    const response = await apiClient.get<RunsResponse>('/inventory/reconciliations', {
      params: {
        warehouse_id: warehouseId.value,
        mode: sessionStore.state.mode,
        from: appliedFrom.value || undefined,
        to: appliedTo.value || undefined,
        material_code: appliedMaterial.value || undefined,
        limit: 20,
      },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    runs.value = response.data.items;
    nextCursor.value = response.data.next_cursor;
  } catch (cause) {
    if (!request.current()) return;
    runs.value = [];
    nextCursor.value = null;
    error.value = messageFor(cause);
  } finally {
    if (request.current()) loading.value = false;
  }
}

async function loadMore() {
  if (!warehouseId.value || !nextCursor.value || loading.value || loadingMore.value) return;
  const request = scoped.start('list');
  loadingMore.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<RunsResponse>('/inventory/reconciliations', {
      params: {
        warehouse_id: warehouseId.value,
        mode: sessionStore.state.mode,
        from: appliedFrom.value || undefined,
        to: appliedTo.value || undefined,
        material_code: appliedMaterial.value || undefined,
        cursor: nextCursor.value,
        limit: 20,
      },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    runs.value = [...runs.value, ...response.data.items];
    nextCursor.value = response.data.next_cursor;
  } catch (cause) {
    if (!request.current()) return;
    error.value = messageFor(cause);
    if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') nextCursor.value = null;
  } finally {
    if (request.current()) loadingMore.value = false;
  }
}

function toggleDetail(run: RunItem) {
  if (selected.value?.run_id === run.id) {
    closeDetail();
  } else if (run.warehouse_id === warehouseId.value) {
    lineStatus.value = '';
    lineUom.value = '';
    void openDetail(run.id);
  }
}

function closeDetail() {
  scoped.cancel('detail');
  detailLoadingId.value = null;
  selected.value = null;
  selectedEvidence.value = null;
  detailError.value = '';
}

async function openDetail(runId: string, append = false) {
  if (!warehouseId.value || !runId || (append && (!selected.value?.next_cursor || detailLoadingId.value))) return;
  const current = selected.value;
  if (!append) {
    selected.value = null;
    selectedEvidence.value = null;
    detailFilters = { material_code: appliedMaterial.value || undefined, status: lineStatus.value || undefined, uom: lineUom.value.trim() || undefined };
  }
  detailError.value = '';
  const request = scoped.start('detail');
  detailLoadingId.value = runId;
  try {
    const response = await apiClient.get<RunDetailResponse>(`/inventory/reconciliations/${encodeURIComponent(runId)}`, {
      params: { ...detailFilters, limit: 100, mode: sessionStore.state.mode, cursor: append ? current?.next_cursor ?? undefined : undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    const result = response.data;
    if (result.warehouse_id !== warehouseId.value || result.run_id !== runId) {
      selected.value = null;
      detailError.value = 'Hasil perbandingan tidak ditemukan pada gudang aktif.';
      return;
    }
    selected.value = append && current ? { ...result, lines: [...current.lines, ...result.lines] } : result;
  } catch (cause) {
    if (!request.current()) return;
    if (append && current && cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') {
      selected.value = { ...current, next_cursor: null };
    }
    detailError.value = messageFor(cause);
  } finally {
    if (request.current()) detailLoadingId.value = null;
  }
}

watch(linkedRunId, (id) => {
  if (id) void openDetail(id);
  else closeDetail();
});
onMounted(() => {
  void load();
  if (linkedRunId.value) void openDetail(linkedRunId.value);
});
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div class="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loading"
          @click="load"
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
          {{ loading ? 'Memuat…' : 'Muat ulang' }}
        </button>
      </div>

      <div class="flex flex-wrap items-end gap-3 rounded-md border border-siris-border bg-siris-canvas p-3">
        <label class="grid gap-1 text-sm">Kode barang
          <input v-model="materialCode" maxlength="128" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3">
        </label>
        <label class="flex flex-col gap-1 text-sm text-siris-ink">
          <span>Dari tanggal</span>
          <input
            v-model="fromDate"
            type="date"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <label class="flex flex-col gap-1 text-sm text-siris-ink">
          <span>Sampai tanggal</span>
          <input
            v-model="toDate"
            type="date"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loading"
          @click="load"
        >
          Terapkan filter
        </button>
      </div>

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

      <dl class="grid gap-3 text-sm sm:grid-cols-3">
        <div class="rounded-md bg-siris-canvas p-4">
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
            Hasil perbandingan ditampilkan
          </dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums">
            {{ summary.total }}
          </dd>
        </div>
        <div class="rounded-md bg-siris-canvas p-4">
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
            Hasil perbandingan dengan selisih
          </dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums">
            {{ summary.discrepancy }}
          </dd>
        </div>
        <div class="rounded-md bg-siris-canvas p-4">
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
            Hasil perbandingan seluruhnya sesuai
          </dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums">
            {{ summary.matched }}
          </dd>
        </div>
      </dl>

      <div
        v-if="!loading && runs.length === 0 && !error"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        <History
          class="mx-auto mb-2 h-6 w-6 text-siris-muted"
          aria-hidden="true"
        />
        Belum ada riwayat perbandingan stok pada gudang ini.
      </div>

      <div
        v-else-if="runs.length > 0"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Riwayat perbandingan stok simulasi
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                No. hasil perbandingan
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Waktu acuan stok dan waktu simpan
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Gudang
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold text-right"
              >
                Barang
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold text-right"
              >
                Ada selisih
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold text-right"
              >
                Total selisih
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Status
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Tindakan
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="run in runs"
              :key="run.id"
              class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
            >
              <td
                class="px-3 py-3 font-mono text-xs"
                :title="run.id"
              >
                {{ shortId('RUN', run.id) }}
              </td>
              <td class="px-3 py-3">
                {{ run.cutoff_date ?? 'Waktu acuan stok tidak diketahui' }} {{ run.cutoff_time }}
                <div class="text-xs text-siris-muted">
                  {{ formatDateTime(run.created_at) }}
                </div>
              </td>
              <td class="px-3 py-3">
                {{ run.warehouse_code }}
              </td>
              <td class="px-3 py-3 text-right tabular-nums">
                {{ run.material_count }}
              </td>
              <td class="px-3 py-3 text-right tabular-nums">
                {{ run.variance_count }}
              </td>
              <td class="px-3 py-3 text-right tabular-nums">
                {{ formatSignedQuantity(run.total_variance) }}
              </td>
              <td class="px-3 py-3">
                <span :class="['inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold', statusClass(run.status)]">
                  {{ reconciliationStatusLabel(run.status) }}
                </span>
              </td>
              <td class="px-3 py-3">
                <button
                  type="button"
                  class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="detailLoadingId === run.id"
                  :aria-expanded="selected?.run_id === run.id"
                  @click="toggleDetail(run)"
                >
                  <LoaderCircle
                    v-if="detailLoadingId === run.id"
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <ChevronUp
                    v-else-if="selected?.run_id === run.id"
                    class="h-3.5 w-3.5"
                    aria-hidden="true"
                  />
                  <ChevronDown
                    v-else
                    class="h-3.5 w-3.5"
                    aria-hidden="true"
                  />
                  {{ selected?.run_id === run.id ? 'Tutup' : 'Lihat detail' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="nextCursor"
        class="flex justify-center"
      >
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loadingMore"
          @click="loadMore"
        >
          <LoaderCircle
            v-if="loadingMore"
            class="h-4 w-4 animate-spin"
            aria-hidden="true"
          />
          {{ loadingMore ? 'Memuat…' : 'Muat lebih banyak' }}
        </button>
      </div>

      <p
        v-if="detailLoadingId"
        role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
      >
        Memuat baris hasil perbandingan…
      </p>
      <div
        v-if="detailError"
        role="alert"
        class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
      >
        <AlertCircle
          class="mt-0.5 h-4 w-4 shrink-0"
          aria-hidden="true"
        />{{ detailError }}
      </div>

      <div
        v-if="selected"
        class="space-y-3 rounded-md border border-siris-border bg-siris-canvas p-4"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 class="text-base font-semibold text-siris-ink">
              Rincian hasil perbandingan {{ shortId('RUN', selected.run_id) }}
            </h3>
            <p class="mt-0.5 text-xs text-siris-muted">
              {{ formatDateTime(selected.created_at) }} · Data stok sistem {{ shortId('SNP', selected.stock_snapshot_id) }} ·
              Sesi hitung {{ shortId('SES', selected.count_session_id) }} · Versi metode perhitungan {{ selected.rule_version }}
            </p>
          </div>
          <button
            type="button"
            class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            @click="closeDetail"
          >
            Tutup detail
          </button>
        </div>

        <dl class="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Waktu acuan perbandingan</dt><dd class="font-medium">{{ selected.cutoff_date ?? 'Tidak diketahui' }} {{ selected.cutoff_time }}</dd></div>
          <div>
            <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Unggahan data stok sistem</dt><dd
              class="break-all font-medium"
              :title="selected.stock_batch_id"
            >
              {{ selected.stock_batch_id ? shortId('BAT', selected.stock_batch_id) : 'Belum tercatat' }} · Revisi {{ selected.pair_context?.stock_basis?.revision ?? 'belum tercatat' }}
            </dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Unggahan hasil hitung fisik</dt><dd
              class="break-all font-medium"
              :title="selected.count_batch_id"
            >
              {{ selected.count_batch_id ? shortId('BAT', selected.count_batch_id) : 'Belum tercatat' }} · Revisi {{ selected.pair_context?.count_basis?.revision ?? 'belum tercatat' }}
            </dd>
          </div>
        </dl>
        <div v-if="sessionStore.state.role === 'WAREHOUSE' || managementCase" class="flex flex-wrap gap-3 text-sm">
          <RouterLink v-if="canReadCase" :to="{ path: casePath, query: { run_id: selected.run_id, warehouse_id: warehouseId } }"
            class="text-siris-primary underline">Lihat kasus selisih untuk hasil ini</RouterLink>
          <RouterLink v-if="selected.stock_batch_id && sessionStore.hasPermission('correction.request')"
            :to="{ path: '/corrections/new', query: { warehouse_id: warehouseId, kind: 'STOCK', source_batch_id: selected.stock_batch_id } }"
            class="text-siris-primary underline">Tinjau koreksi saldo milik saya</RouterLink>
          <RouterLink v-if="selected.count_batch_id && sessionStore.hasPermission('correction.request')"
            :to="{ path: '/corrections/new', query: { warehouse_id: warehouseId, kind: 'COUNT', source_batch_id: selected.count_batch_id } }"
            class="text-siris-primary underline">Tinjau koreksi hitung fisik milik saya</RouterLink>
        </div>
        <p
          v-if="selected.source_revision_status"
          class="text-sm text-siris-muted"
        >
          {{ sourceLabels[selected.source_revision_status] ?? 'Riwayat versi belum tersedia' }}
        </p>
        <p
          v-if="selected.ordering_status === 'AMBIGUOUS_ORDER'"
          class="text-sm text-siris-muted"
        >
          Urutan penyimpanan historis belum terverifikasi.
        </p>
        <form class="flex flex-wrap items-end gap-3" @submit.prevent="openDetail(selected.run_id)">
          <label class="grid gap-1 text-sm">Status baris
            <select v-model="lineStatus" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
              <option value="">Semua status</option><option v-for="status in lineStatuses" :key="status" :value="status">{{ reconciliationStatusLabel(status) }}</option>
            </select>
          </label>
          <label class="grid gap-1 text-sm">Satuan
            <input v-model="lineUom" maxlength="32" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3">
          </label>
          <button type="submit" class="min-h-9 rounded-lg border border-siris-primary px-3 font-semibold text-siris-primary">Terapkan filter baris</button>
        </form>
        <div class="flex gap-3">
          <button
            v-if="selected.next_cursor"
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="Boolean(detailLoadingId)"
            @click="openDetail(selected.run_id, true)"
          >
            Tampilkan barang lainnya
          </button>
          <button
            v-else-if="detailError"
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            @click="openDetail(selected.run_id)"
          >
            Muat ulang detail
          </button>
        </div>
        <div
          v-if="selected.lines.length === 0"
          class="rounded-md border border-dashed border-siris-border bg-siris-card p-4 text-sm text-siris-muted"
        >
          Tidak ada baris barang yang cocok pada hasil ini.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded-lg border border-siris-border bg-siris-card"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Rincian baris perbandingan stok per barang
            </caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-3 font-semibold"
                >
                  Kode barang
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
                  Status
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
                  Saldo sistem / hitung fisik
                </th>
                <th v-if="canReadCase || canReadEvidence" scope="col" class="px-3 py-3 font-bold">Kasus dan bukti</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="line in selected.lines"
                :key="line.line_id"
                class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
              >
                <td class="px-3 py-3 font-mono text-xs">
                  {{ line.material_code ?? shortId('MAT', line.material_id) }}
                </td>
                <td class="px-3 py-3">
                  {{ line.material_name ?? '—' }}
                </td>
                <td class="px-3 py-3">
                  <span :class="['inline-flex rounded-lg border px-2 py-0.5 text-xs font-semibold', statusClass(line.status)]">
                    {{ reconciliationStatusLabel(line.status) }}
                  </span>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">
                  {{ formatSignedQuantity(line.variance, line.stock_uom ?? line.count_uom) }}
                </td>
                <td class="px-3 py-3">
                  {{ formatQuantity(line.system_quantity, line.stock_uom) }} / {{ formatQuantity(line.physical_quantity, line.count_uom) }}
                  <span class="block text-xs text-siris-muted">{{ shortId('STK', line.stock_line_id) }} / {{ shortId('CNT', line.count_line_id) }}</span>
                </td>
                <td v-if="canReadCase || canReadEvidence" class="space-y-1 px-3 py-3">
                  <RouterLink v-if="canReadCase && line.case_id" :to="{ path: casePath + '/' + line.case_id, query: { warehouse_id: warehouseId } }"
                    class="block text-siris-primary underline">Lihat pemeriksaan masalah</RouterLink>
                  <RouterLink v-else-if="canInvestigate && line.status === 'DISCREPANCY' && selected.created_by === sessionStore.state.accountId"
                    :to="{ path: '/inventory/discrepancy-cases/new', query: { run_id: selected.run_id, line_id: line.line_id, material_code: line.material_code, warehouse_id: warehouseId } }"
                    class="block text-siris-primary underline">Buka pemeriksaan masalah</RouterLink>
                  <button v-if="canReadEvidence && (line.stock_line_id || line.count_line_id)" type="button" class="text-siris-primary underline"
                    @click="selectedEvidence = selectedEvidence?.line_id === line.line_id ? null : line">{{ selectedEvidence?.line_id === line.line_id ? 'Tutup bukti' : 'Buka bukti' }}</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <template v-if="selectedEvidence && canReadEvidence">
          <h4 class="font-bold">Bukti sumber {{ selectedEvidence.material_code }}</h4>
          <TargetEvidencePanel v-if="selectedEvidence.stock_line_id" :key="selectedEvidence.stock_line_id" :target="{ field: 'stock_line_id', id: selectedEvidence.stock_line_id }" :allow-upload="true" />
          <TargetEvidencePanel v-if="selectedEvidence.count_line_id" :key="selectedEvidence.count_line_id" :target="{ field: 'count_line_id', id: selectedEvidence.count_line_id }" :allow-upload="true" />
        </template>
        <p
          v-if="selected.next_cursor"
          class="text-xs text-siris-muted"
        >
          Menampilkan sebagian baris (maksimal 100 baris per tampilan).
        </p>
      </div>
    </section>
  </div>
</template>
