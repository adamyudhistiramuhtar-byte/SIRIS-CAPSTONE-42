<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, ChevronDown, ChevronUp, History, LoaderCircle, RefreshCw } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import {
  formatDateTime,
  formatSignedQuantity,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface RunItem {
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
  total_variance: string;
  status: string;
}

interface RunsResponse {
  items: RunItem[];
  next_cursor: string | null;
  data_status: string;
}

interface RunLine {
  material_id: string;
  material_code: string | null;
  material_name: string | null;
  status: string;
  variance: string | null;
  stock_line_id: string | null;
  count_line_id: string | null;
}

interface RunDetailResponse {
  run_id: string;
  stock_snapshot_id: string;
  count_session_id: string;
  rule_version: string;
  created_at: string;
  lines: RunLine[];
  next_cursor: string | null;
  data_status: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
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
    if (cause.statusCode === 403) return 'Akses riwayat rekonsiliasi ditolak untuk role atau gudang sesi ini.';
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat riwayat rekonsiliasi.';
    return `${cause.message} (kode ${cause.code})`;
  }
  return 'Riwayat rekonsiliasi tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

function statusClass(status: string): string {
  if (status === 'MATCHED') return 'border-siris-success bg-siris-success-bg text-siris-success';
  if (status === 'DISCREPANCY') return 'border-siris-danger bg-siris-danger-bg text-siris-danger';
  return 'border-siris-warning bg-siris-warning-bg text-siris-warning';
}

async function load() {
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  selected.value = null;
  detailError.value = '';
  appliedFrom.value = fromDate.value;
  appliedTo.value = toDate.value;
  try {
    const response = await apiClient.get<RunsResponse>('/inventory/reconciliations', {
      params: {
        warehouse_id: warehouseId.value,
        mode: 'UJI',
        from: appliedFrom.value || undefined,
        to: appliedTo.value || undefined,
        limit: 20,
      },
      responseFormat: 'envelope',
    });
    runs.value = response.data.items;
    nextCursor.value = response.data.next_cursor;
  } catch (cause) {
    runs.value = [];
    nextCursor.value = null;
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}

async function loadMore() {
  if (!warehouseId.value || !nextCursor.value || loadingMore.value) return;
  loadingMore.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<RunsResponse>('/inventory/reconciliations', {
      params: {
        warehouse_id: warehouseId.value,
        mode: 'UJI',
        from: appliedFrom.value || undefined,
        to: appliedTo.value || undefined,
        cursor: nextCursor.value,
        limit: 20,
      },
      responseFormat: 'envelope',
    });
    runs.value = [...runs.value, ...response.data.items];
    nextCursor.value = response.data.next_cursor;
  } catch (cause) {
    error.value = messageFor(cause);
  } finally {
    loadingMore.value = false;
  }
}

async function toggleDetail(run: RunItem) {
  detailError.value = '';
  if (selected.value?.run_id === run.id) {
    selected.value = null;
    return;
  }
  if (detailLoadingId.value) return;
  detailLoadingId.value = run.id;
  try {
    const response = await apiClient.get<RunDetailResponse>(`/inventory/reconciliations/${run.id}`, {
      params: { limit: 100 },
      responseFormat: 'envelope',
    });
    selected.value = response.data;
  } catch (cause) {
    selected.value = null;
    detailError.value = messageFor(cause);
  } finally {
    detailLoadingId.value = null;
  }
}

watch(warehouseId, () => { void load(); });
onMounted(() => { void load(); });
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-13</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">DATA UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Riwayat Rekonsiliasi
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Penelusuran run rekonsiliasi stok yang pernah dijalankan beserta jumlah material,
            banyak selisih, dan total selisihnya. Pilih baris untuk melihat rincian per material.
          </p>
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
          {{ loading ? 'Memuat…' : 'Muat ulang' }}
        </button>
      </header>

      <div class="flex flex-wrap items-end gap-3 rounded border border-siris-border bg-siris-canvas p-3">
        <label class="flex flex-col gap-1 text-xs text-siris-muted">
          <span>Dari tanggal</span>
          <input
            v-model="fromDate"
            type="date"
            class="min-h-11 rounded border border-siris-border bg-siris-card px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <label class="flex flex-col gap-1 text-xs text-siris-muted">
          <span>Sampai tanggal</span>
          <input
            v-model="toDate"
            type="date"
            class="min-h-11 rounded border border-siris-border bg-siris-card px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <button
          type="button"
          class="inline-flex min-h-11 items-center rounded bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] disabled:opacity-50"
          :disabled="loading"
          @click="load"
        >
          Terapkan filter
        </button>
      </div>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>

      <dl class="grid gap-3 text-sm sm:grid-cols-3">
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Run ditampilkan
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ summary.total }}
          </dd>
        </div>
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Run dengan selisih
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ summary.discrepancy }}
          </dd>
        </div>
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Run seluruhnya sesuai
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ summary.matched }}
          </dd>
        </div>
      </dl>

      <div
        v-if="!loading && runs.length === 0 && !error"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        <History class="mx-auto mb-2 h-6 w-6 text-siris-muted" />
        Belum ada riwayat rekonsiliasi pada gudang ini.
      </div>

      <div
        v-else-if="runs.length > 0"
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Riwayat rekonsiliasi stok UJI
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-3 py-2"
              >
                No. run
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Waktu
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Gudang
              </th>
              <th
                scope="col"
                class="px-3 py-2 text-right"
              >
                Material
              </th>
              <th
                scope="col"
                class="px-3 py-2 text-right"
              >
                Ada selisih
              </th>
              <th
                scope="col"
                class="px-3 py-2 text-right"
              >
                Total selisih
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Status
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Aksi
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="run in runs"
              :key="run.id"
              class="border-t border-siris-border align-top"
            >
              <td
                class="px-3 py-2 font-mono text-xs"
                :title="run.id"
              >
                {{ shortId('RUN', run.id) }}
              </td>
              <td class="px-3 py-2">
                {{ formatDateTime(run.created_at) }}
              </td>
              <td class="px-3 py-2">
                {{ run.warehouse_code }}
              </td>
              <td class="px-3 py-2 text-right tabular-nums">
                {{ run.material_count }}
              </td>
              <td class="px-3 py-2 text-right tabular-nums">
                {{ run.variance_count }}
              </td>
              <td class="px-3 py-2 text-right tabular-nums">
                {{ formatSignedQuantity(run.total_variance) }}
              </td>
              <td class="px-3 py-2">
                <span :class="['inline-flex rounded border px-2 py-0.5 text-xs font-semibold', statusClass(run.status)]">
                  {{ reconciliationStatusLabel(run.status) }}
                </span>
              </td>
              <td class="px-3 py-2">
                <button
                  type="button"
                  class="inline-flex min-h-9 items-center gap-1 rounded border border-siris-border px-3 text-xs font-semibold text-siris-primary disabled:opacity-50"
                  :disabled="detailLoadingId === run.id"
                  :aria-expanded="selected?.run_id === run.id"
                  @click="toggleDetail(run)"
                >
                  <LoaderCircle
                    v-if="detailLoadingId === run.id"
                    class="h-3.5 w-3.5 animate-spin"
                  />
                  <ChevronUp
                    v-else-if="selected?.run_id === run.id"
                    class="h-3.5 w-3.5"
                  />
                  <ChevronDown
                    v-else
                    class="h-3.5 w-3.5"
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
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
          :disabled="loadingMore"
          @click="loadMore"
        >
          <LoaderCircle
            v-if="loadingMore"
            class="h-4 w-4 animate-spin"
          />
          {{ loadingMore ? 'Memuat…' : 'Muat lebih banyak' }}
        </button>
      </div>

      <div
        v-if="detailError"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ detailError }}
      </div>

      <div
        v-if="selected"
        class="space-y-3 rounded border border-siris-border bg-siris-canvas p-4"
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 class="text-base font-semibold text-siris-ink">
              Rincian run {{ shortId('RUN', selected.run_id) }}
            </h3>
            <p class="mt-0.5 text-xs text-siris-muted">
              {{ formatDateTime(selected.created_at) }} · Snapshot {{ shortId('SNP', selected.stock_snapshot_id) }} ·
              Sesi hitung {{ shortId('SES', selected.count_session_id) }} · Versi aturan {{ selected.rule_version }}
            </p>
          </div>
          <button
            type="button"
            class="inline-flex min-h-9 items-center rounded border border-siris-border px-3 text-xs font-semibold"
            @click="selected = null"
          >
            Tutup detail
          </button>
        </div>

        <div
          v-if="selected.lines.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-card p-4 text-sm text-siris-muted"
        >
          Run ini tidak memiliki baris material.
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border bg-siris-card"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Rincian baris rekonsiliasi per material
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Kode material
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
                  Status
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
                  Baris stok / hitung
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="line in selected.lines"
                :key="line.material_id"
                class="border-t border-siris-border"
              >
                <td class="px-3 py-2 font-mono text-xs">
                  {{ line.material_code ?? shortId('MAT', line.material_id) }}
                </td>
                <td class="px-3 py-2">
                  {{ line.material_name ?? '—' }}
                </td>
                <td class="px-3 py-2">
                  <span :class="['inline-flex rounded border px-2 py-0.5 text-xs font-semibold', statusClass(line.status)]">
                    {{ reconciliationStatusLabel(line.status) }}
                  </span>
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatSignedQuantity(line.variance) }}
                </td>
                <td class="px-3 py-2 font-mono text-xs text-siris-muted">
                  {{ line.stock_line_id ? shortId('STK', line.stock_line_id) : '—' }} /
                  {{ line.count_line_id ? shortId('CNT', line.count_line_id) : '—' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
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
