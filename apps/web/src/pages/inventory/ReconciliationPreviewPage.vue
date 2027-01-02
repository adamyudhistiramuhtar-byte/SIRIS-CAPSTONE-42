<script setup lang="ts">
import AssessmentNote from '../../components/patterns/AssessmentNote.vue';
import { businessLabel } from '../../shared/display/business';
import { apiMessage } from '../../shared/display/messages';
import { computed, onScopeDispose, ref, toRaw, watch } from 'vue';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { generateIdempotencyKey } from '../../shared/api/idempotency';
import { useAutoRefresh } from '../../shared/composables/useAutoRefresh';
import { AlertCircle, GitCompare, LoaderCircle } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { canPerformAction } from '../../shared/access/access-matrix';
import { confirmDialog, confirmState, settleConfirm, type ConfirmRequest } from '../../shared/ui/confirm';
import {
  formatDate,
  formatDateTime,
  formatQuantity,
  formatSignedQuantity,
  formatStockPeriod,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface ReconciliationLine {
  material_id: string;
  material_code?: string | null;
  material_name?: string | null;
  status: string;
  variance: string | null;
  reason?: string;
  system_quantity: string | null;
  physical_quantity: string | null;
  stock_uom: string | null;
  count_uom: string | null;
}
interface SourceBasis {
  revision: string;
  scenario_ref: string;
  population_ref: string;
  effective_at: string;
}
interface ReconciliationOk {
  ok: true;
  rule_version: string;
  stock_snapshot_id: string;
  count_session_id: string;
  stock_batch_id: string;
  count_batch_id: string;
  pair_fingerprint: string;
  can_commit: boolean;
  cutoff_date?: string;
  cutoff_time?: string;
  stock_basis?: SourceBasis;
  count_basis?: SourceBasis;
  population_status?: string;
  fallback?: boolean;
  next_cursor?: string | null;
  summary?: {
    comparable_material_count: number;
    variance_count: number;
    not_comparable_count: number;
    not_counted_count: number;
    by_uom?: { uom: string; signed_net: string | null; absolute: string | null; variance_count: number }[];
  };
  lines: ReconciliationLine[];
}
interface ReconciliationFail {
  ok: false;
  code: string;
  material_id?: string;
}
interface ReconciliationResponse {
  data_status: 'UJI';
  contract_status: 'PROPOSED';
  source_status: 'UJI_FIXTURE' | 'UJI_DOMAIN';
  warehouse_id: string;
  cutoff_id: string | null;
  latest_cutoff_date?: string | null;
  latest_cutoff_status?: string;
  open_decisions: string[];
}
type Response = (ReconciliationOk | ReconciliationFail) & ReconciliationResponse;

interface SnapshotOption { id: string; cutoff_id: string; cutoff_date?: string; cutoff_time?: string; batch_id?: string; inventory_basis?: SourceBasis | null }
interface CountSessionOption extends SnapshotOption { line_count: number }
interface SourceOptions<T> { items: T[]; next_cursor?: string | null }
interface RunSummary {
  id: string; stock_snapshot_id: string; count_session_id: string;
  rule_version: string; created_at: string;
}
interface RunLine {
  material_id: string;
  material_code?: string | null;
  material_name?: string | null;
  status: string;
  variance: string | null;
}
interface RunDetail extends RunSummary { run_id: string; warehouse_id: string; lines: RunLine[] }

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<Response | null>(null);
const loading = ref(false);
const error = ref('');
const snapshots = ref<SnapshotOption[]>([]);
const countSessions = ref<CountSessionOption[]>([]);
const selectedSnapshotId = ref('');
const selectedCountId = ref('');
const selectedCutoff = ref('');
const savedRunId = ref('');
const pageMessage = ref('');
const pageLoading = ref(false);
const cutoffOptions = computed(() => [...new Map([...snapshots.value, ...countSessions.value]
  .map((item) => [item.cutoff_id, item])).values()]
  .sort((a, b) => (b.cutoff_date ?? '').localeCompare(a.cutoff_date ?? '') ||
    (b.cutoff_time ?? '').localeCompare(a.cutoff_time ?? '')));
const availableSnapshots = computed(() => snapshots.value.filter(({ cutoff_id }) => !selectedCutoff.value || cutoff_id === selectedCutoff.value));
const availableCounts = computed(() => countSessions.value.filter(({ cutoff_id }) => !selectedCutoff.value || cutoff_id === selectedCutoff.value));
const optionsLoading = ref(false);
const stockOptionCursor = ref<string | null>(null);
const countOptionCursor = ref<string | null>(null);
const optionsError = ref('');
const creating = ref(false);
const createMessage = ref('');
const historyLoading = ref(false);
const history = ref<RunSummary[]>([]);
const selectedRun = ref<RunDetail | null>(null);
const historyMessage = ref('');
const canRun = computed(() => canPerformAction(sessionStore.state.role, 'UC-12', 'run_reconciliation', sessionStore.state.mode));
const canHistory = computed(() => canPerformAction(sessionStore.state.role, 'UC-13', 'view', sessionStore.state.mode));

const canSave = computed(() => canRun.value && data.value?.ok === true && data.value.can_commit
  && Boolean(data.value.pair_fingerprint) && !savedRunId.value && !creating.value && !loading.value && !pageLoading.value);
let submission: { fingerprint: string; key: string } | null = null;
let activeConfirmation: ConfirmRequest | null = null;
function closeConfirmation() {
  if (activeConfirmation && toRaw(confirmState.request) === activeConfirmation) settleConfirm(false);
  activeConfirmation = null;
}
onScopeDispose(closeConfirmation);

const scoped = useScopeRequests(() => {
  closeConfirmation();
  data.value = null;
  snapshots.value = [];
  countSessions.value = [];
  selectedSnapshotId.value = '';
  selectedCountId.value = '';
  selectedCutoff.value = '';
  savedRunId.value = '';
  selectedRun.value = null;
  history.value = [];
  loading.value = false;
  creating.value = false;
  historyLoading.value = false;
  optionsLoading.value = false;
  stockOptionCursor.value = null;
  countOptionCursor.value = null;
  optionsError.value = '';
  pageLoading.value = false;
  pageMessage.value = '';
  error.value = '';
  createMessage.value = '';
  historyMessage.value = '';
  submission = null;
});

watch(selectedCutoff, () => {
  selectedSnapshotId.value = '';
  selectedCountId.value = '';
}, { flush: 'sync' });

watch([selectedSnapshotId, selectedCountId, selectedCutoff], () => {
  scoped.cancel('preview');
  savedRunId.value = '';
  pageLoading.value = false;
  pageMessage.value = '';
  data.value = null;
  loading.value = false;
  error.value = '';
  createMessage.value = '';
  submission = null;
}, { flush: 'sync' });

async function loadOptions(append = false) {
  if (!canRun.value || !warehouseId.value || optionsLoading.value) return;
  const request = scoped.start('options');
  optionsLoading.value = true;
  optionsError.value = '';
  const scope = { warehouse_id: warehouseId.value, mode: sessionStore.state.mode };
  try {
    const [snapshotResponse, countResponse] = await Promise.all([
      !append || stockOptionCursor.value ? apiClient.get<SourceOptions<SnapshotOption>>('/inventory/snapshots', {
        params: { ...scope, cursor: append ? stockOptionCursor.value ?? undefined : undefined },
        responseFormat: 'envelope', signal: request.signal,
      }) : null,
      !append || countOptionCursor.value ? apiClient.get<SourceOptions<CountSessionOption>>('/inventory/count-sessions', {
        params: { ...scope, cursor: append ? countOptionCursor.value ?? undefined : undefined },
        responseFormat: 'envelope', signal: request.signal,
      }) : null,
    ]);
    if (!request.current()) return;
    if (snapshotResponse) {
      const page = snapshotResponse.data;
      snapshots.value = append ? [...snapshots.value, ...page.items] : page.items;
      stockOptionCursor.value = page.next_cursor ?? null;
    }
    if (countResponse) {
      const page = countResponse.data;
      countSessions.value = append ? [...countSessions.value, ...page.items] : page.items;
      countOptionCursor.value = page.next_cursor ?? null;
    }
    if (selectedCutoff.value && !cutoffOptions.value.some((item) => item.cutoff_id === selectedCutoff.value)) selectedCutoff.value = '';
    if (selectedSnapshotId.value && !availableSnapshots.value.some(({ id }) => id === selectedSnapshotId.value)) selectedSnapshotId.value = '';
    if (selectedCountId.value && !availableCounts.value.some(({ id }) => id === selectedCountId.value)) selectedCountId.value = '';
  } catch (cause) {
    if (request.current()) optionsError.value = cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR'
      ? 'Posisi halaman sumber berubah. Muat data stok sistem dan sesi hitung dari awal.' : messageFor(cause);
  } finally {
    if (request.current()) optionsLoading.value = false;
  }
}

async function createRun() {
  const pair = data.value;
  if (!canSave.value || !pair?.ok) return;
  if (!submission || submission.fingerprint !== pair.pair_fingerprint) {
    const key = generateIdempotencyKey();
    if (!key) {
      createMessage.value = 'Gunakan koneksi aman, lalu muat ulang halaman untuk melanjutkan.';
      return;
    }
    submission = { fingerprint: pair.pair_fingerprint, key };
  }
  const request = scoped.start('save');
  creating.value = true;
  createMessage.value = '';
  try {
    activeConfirmation = { title: 'Simpan hasil perbandingan stok?',
      message: 'Hasil untuk pasangan saldo sistem dan hitung fisik ini akan dicatat dalam riwayat simulasi.', confirmLabel: 'Simpan hasil' };
    const confirmed = await confirmDialog(activeConfirmation);
    activeConfirmation = null;
    if (!confirmed) return;
    if (!request.current() || !submission || (data.value?.ok !== true || data.value.pair_fingerprint !== pair.pair_fingerprint)) return;
    const response = await apiClient.post<{ run_id: string; replayed?: boolean }>('/inventory/reconciliations', {
      stock_snapshot_id: pair.stock_snapshot_id,
      count_session_id: pair.count_session_id,
      pair_fingerprint: pair.pair_fingerprint,
    }, {
      headers: { 'Idempotency-Key': submission.key }, signal: request.signal,
      responseFormat: 'envelope',
    });
    if (!request.current()) return;
    savedRunId.value = response.data.run_id;
    createMessage.value = response.data.replayed
      ? `Hasil perbandingan stok ${shortId('RUN', response.data.run_id)} sudah tersimpan sebelumnya.`
      : `Hasil perbandingan stok ${shortId('RUN', response.data.run_id)} tersimpan.`;
    await loadHistory();
  } catch (cause) {
    if (!request.current()) return;
    if (cause instanceof ApiClientError && ['PAIR_STALE', 'PAIR_PREVIEW_REQUIRED'].includes(cause.code)) {
      data.value = null;
      submission = null;
      createMessage.value = 'Pasangan atau dasar berubah. Muat pratinjau pasangan ini kembali sebelum menyimpan.';
    } else if (cause instanceof ApiClientError && cause.outcome === 'unknown') {
      createMessage.value = 'Hasil penyimpanan belum terkonfirmasi. Simpan ulang pasangan yang sama untuk memeriksa hasil dengan kunci permintaan yang sama.';
    } else {
      createMessage.value = messageFor(cause);
    }
  } finally {
    if (request.current()) creating.value = false;
  }
}

async function loadHistory() {
  if (!canHistory.value || !warehouseId.value) return;
  const request = scoped.start('history');
  historyLoading.value = true;
  historyMessage.value = '';
  try {
    const response = await apiClient.get<{ items: RunSummary[] }>('/inventory/reconciliations', {
      params: { warehouse_id: warehouseId.value, mode: sessionStore.state.mode, limit: 20 }, responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    history.value = response.data.items;
  } catch (cause) {
    if (request.current()) historyMessage.value = messageFor(cause);
  } finally {
    if (request.current()) historyLoading.value = false;
  }
}

async function openRun(runId: string) {
  if (!canHistory.value || !history.value.some(({ id }) => id === runId)) return;
  const request = scoped.start('detail');
  selectedRun.value = null;
  historyMessage.value = '';
  try {
    const response = await apiClient.get<RunDetail>(`/inventory/reconciliations/${runId}`, {
      params: { limit: 200, mode: sessionStore.state.mode }, responseFormat: 'envelope', signal: request.signal,
    });
    if (request.current() && response.data.warehouse_id === warehouseId.value && response.data.run_id === runId) selectedRun.value = response.data;
  } catch (cause) {
    if (request.current()) historyMessage.value = messageFor(cause);
  }
}

const lines = computed<ReconciliationLine[]>(() => (data.value && data.value.ok ? data.value.lines : []));
const summary = computed(() => {
  if (!data.value?.ok || !data.value.summary) return [];
  const stats = data.value.summary;
  return [
    { label: 'Dapat dibandingkan', count: stats.comparable_material_count },
    { label: reconciliationStatusLabel('DISCREPANCY'), count: stats.variance_count },
    { label: 'Tidak dapat dibandingkan', count: stats.not_comparable_count },
    { label: reconciliationStatusLabel('NOT_COUNTED'), count: stats.not_counted_count },
  ].filter(({ count }) => count > 0);
});

const SOURCE_LABELS: Record<string, string> = {
  UJI_DOMAIN: 'Data simulasi tersimpan',
  UJI_FIXTURE: 'Contoh data simulasi',
};

function sourceLabel(status: string): string {
  return SOURCE_LABELS[status] ?? 'Asal data belum diketahui';
}

function materialLabel(line: { material_id: string; material_code?: string | null; material_name?: string | null }): string {
  return line.material_code ?? shortId('MAT', line.material_id);
}

function materialCaption(line: { material_id: string; material_code?: string | null; material_name?: string | null }): string | null {
  if (!line.material_name) return null;
  return line.material_name;
}

function uomLabel(line: ReconciliationLine): string {
  if (line.stock_uom && line.count_uom && line.stock_uom !== line.count_uom) {
    return `${line.stock_uom} (sistem) / ${line.count_uom} (fisik)`;
  }
  return line.count_uom ?? line.stock_uom ?? '—';
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError) {
    if (errorValue.statusCode === 403) return 'Akses perbandingan stok ditolak untuk peran atau gudang sesi ini.';
    if (errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat pratinjau perbandingan stok.';
    return apiMessage(errorValue);
  }
  return 'Pratinjau perbandingan stok simulasi tidak dapat dimuat. Periksa koneksi dan coba kembali.';
}

const pairMessages: Record<string, string> = {
  AMBIGUOUS_PAIR: 'Ada beberapa pilihan data stok. Pilih waktu acuan, stok sistem, dan hasil hitung fisik yang sesuai.',
  NO_COMPLETE_PAIR: 'Belum ada pasangan lengkap. Periksa apakah data stok sistem dan hasil hitung fisik untuk waktu acuan stok ini sudah disimpan.',
  INELIGIBLE_BASIS: 'Kedua data belum dapat dibandingkan. Periksa kelompok, daftar barang, waktu acuan, dan versi data.',
  CUTOFF_MISMATCH: 'Waktu acuan stok kedua sumber berbeda. Pilih ulang pasangan.',
  AMBIGUOUS_GRAIN: 'Ada beberapa catatan stok untuk barang yang sama. Periksa catatan sebelum membandingkan.',
};

async function loadPreview(append = false) {
  if (!canPerformAction(sessionStore.state.role, 'UC-12', 'view', sessionStore.state.mode)) {
    error.value = 'Peran ini tidak berhak melihat pratinjau perbandingan stok.';
    return;
  }
  if (!warehouseId.value || loading.value || creating.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  const current = data.value?.ok ? data.value : null;
  if (append && (!current?.next_cursor || pageLoading.value)) return;
  const stockId = append ? current?.stock_snapshot_id : selectedSnapshotId.value;
  const countId = append ? current?.count_session_id : selectedCountId.value;
  const explicit = stockId && countId;
  if (Boolean(selectedSnapshotId.value) !== Boolean(selectedCountId.value)) {
    error.value = 'Pilih data stok sistem stok dan sesi hitung sebelum memuat pratinjau.';
    return;
  }
  const request = scoped.start('preview');
  pageMessage.value = '';
  if (append) pageLoading.value = true;
  else {
    data.value = null;
    loading.value = true;
    error.value = '';
    createMessage.value = '';
    savedRunId.value = '';
  }
  try {
    const response = await apiClient.get<Response>('/inventory/reconciliation', {
      params: { warehouse_id: warehouseId.value, mode: sessionStore.state.mode,
        ...(append && current ? { cutoff_id: current.cutoff_id ?? undefined, cursor: current.next_cursor ?? undefined }
          : selectedCutoff.value ? { cutoff_id: selectedCutoff.value } : {}),
        ...(explicit ? { stock_snapshot_id: stockId, count_session_id: countId } : {}) },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    if (response.data.warehouse_id !== warehouseId.value || response.data.data_status !== 'UJI') {
      error.value = 'Pratinjau tidak sesuai dengan gudang aktif. Muat ulang pasangan.';
      return;
    }
    if (explicit && response.data.ok &&
        (response.data.stock_snapshot_id !== stockId || response.data.count_session_id !== countId)) {
      error.value = 'Pasangan pada respons berbeda dari pilihan. Muat pratinjau kembali.';
      return;
    }
    if (append && current) {
      if (!response.data.ok || current.pair_fingerprint !== response.data.pair_fingerprint) {
        data.value = null;
        error.value = 'Stok sistem dan hasil hitung fisik telah berubah. Muat pratinjau kembali.';
        return;
      }
      data.value = { ...current, lines: [...current.lines, ...response.data.lines], next_cursor: response.data.next_cursor };
    } else data.value = response.data;
  } catch (cause) {
    if (!request.current()) return;
    if (append && !(cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR')) {
      pageMessage.value = messageFor(cause);
    } else {
      data.value = null;
      error.value = append ? 'Posisi halaman sudah berubah. Muat pratinjau kembali.' : messageFor(cause);
    }
  } finally {
    if (request.current()) {
      loading.value = false;
      pageLoading.value = false;
    }
  }
}

useAutoRefresh(loadHistory);
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div
        v-if="canRun"
        class="space-y-3"
      >
        <h2 class="text-lg font-semibold text-siris-ink">
          Sumber perbandingan
        </h2>
        <p class="text-sm text-siris-muted">
          Muat pilihan untuk menentukan waktu acuan stok atau pasangan tertentu. Untuk pilihan otomatis, langsung muat pratinjau.
        </p>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="optionsLoading || creating"
          @click="loadOptions()"
        >
          {{ optionsLoading ? 'Memuat opsi…' : 'Muat data stok sistem dan sesi hitung' }}
        </button>
        <button
          v-if="stockOptionCursor || countOptionCursor"
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="optionsLoading || creating"
          @click="loadOptions(true)"
        >
          Muat sumber berikutnya
        </button>
        <p
          v-if="optionsError"
          role="alert"
          class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
        >
          {{ optionsError }}
        </p>
        <div class="grid gap-3 sm:grid-cols-3">
          <label class="text-sm">
            <span class="text-siris-ink">Periode stok</span>
            <select
              v-model="selectedCutoff"
              aria-label="Periode stok"
              :disabled="creating"
              class="mt-1 w-full min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="">Terbaru (pilihan sistem)</option>
              <option
                v-for="cutoff in cutoffOptions"
                :key="cutoff.cutoff_id"
                :value="cutoff.cutoff_id"
              >{{ formatStockPeriod(cutoff.cutoff_date, cutoff.cutoff_time) }}</option>
            </select>
          </label>
          <label class="text-sm">
            <span class="text-siris-ink">Saldo stok</span>
            <select
              v-model="selectedSnapshotId"
              :disabled="creating"
              class="mt-1 min-h-9 w-full rounded-md border border-siris-border bg-siris-card px-3 py-1.5 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="">
                Pilih saldo stok
              </option>
              <option
                v-for="item in availableSnapshots"
                :key="item.id"
                :value="item.id"
                :title="item.id"
              >
                {{ item.inventory_basis?.revision ?? shortId('SNP', item.id) }} · {{ formatStockPeriod(item.cutoff_date, item.cutoff_time) }}
              </option>
            </select>
          </label>
          <label class="text-sm">
            <span class="text-siris-ink">Hasil hitung fisik</span>
            <select
              v-model="selectedCountId"
              :disabled="creating"
              class="mt-1 min-h-9 w-full rounded-md border border-siris-border bg-siris-card px-3 py-1.5 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="">
                Pilih hasil hitung fisik
              </option>
              <option
                v-for="item in availableCounts"
                :key="item.id"
                :value="item.id"
                :title="item.id"
              >
                {{ item.inventory_basis?.revision ?? shortId('SES', item.id) }} · {{ formatStockPeriod(item.cutoff_date, item.cutoff_time) }}
              </option>
            </select>
          </label>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loading || creating || pageLoading"
          @click="loadPreview()"
        >
          <LoaderCircle
            v-if="loading"
            class="h-4 w-4 animate-spin"
            aria-hidden="true"
          />
          <GitCompare
            v-else
            class="h-4 w-4"
            aria-hidden="true"
          />
          {{ loading ? 'Memuat…' : 'Muat pratinjau perbandingan stok' }}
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

      <p
        v-if="!data && !error && !loading"
        role="status"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Belum ada hasil. Muat pratinjau untuk melihat perbandingan pada data simulasi.
      </p>

      <template v-if="data">
        <p
          v-if="data.ok"
          class="text-sm text-siris-muted"
        >
          <span :title="data.stock_batch_id">Unggahan data stok sistem {{ shortId('BAT', data.stock_batch_id) }}</span>
          · <span :title="data.count_batch_id">Unggahan hasil hitung fisik {{ shortId('BAT', data.count_batch_id) }}</span>
        </p>
        <div
          v-if="!data.ok"
          role="alert"
          class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
        >
          {{ pairMessages[data.code] ?? 'Periksa sumber dan muat pratinjau kembali.' }}
          <span v-if="data.material_id"> Barang {{ shortId('MAT', data.material_id) }}.</span>
          <span v-if="data.latest_cutoff_date"> Waktu acuan stok terbaru {{ formatDate(data.latest_cutoff_date) }} ({{ businessLabel(data.latest_cutoff_status) }}).</span>
        </div>

        <template v-else>
          <dl class="grid gap-3 text-sm sm:grid-cols-3">

            <div class="rounded-md bg-siris-canvas p-4">
              <dt class="text-xs text-siris-muted">
                Periode stok
              </dt>
              <dd
                class="mt-1 font-mono text-xs"
                :title="data.cutoff_id ?? undefined"
              >
                {{ formatStockPeriod(data.cutoff_date, data.cutoff_time) }}
              </dd>
            </div>
            <div class="rounded-md bg-siris-canvas p-4">
              <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
                Sumber
              </dt>
              <dd class="mt-1 font-medium">
                {{ sourceLabel(data.source_status) }}
              </dd>
            </div>
          </dl>

          <details class="rounded-xl border border-siris-border p-3 text-sm">
            <summary class="cursor-pointer font-semibold">Detail Teknis</summary>
            <p>Versi metode perhitungan {{ data.rule_version }}</p>
            <p class="mt-2 break-all">Kode pemeriksaan data {{ data.pair_fingerprint }}</p>
          </details>

          <p
            v-if="data.fallback"
            role="status"
            class="rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink"
          >
            Waktu acuan stok terbaru {{ formatDate(data.latest_cutoff_date) }} ({{ businessLabel(data.latest_cutoff_status) }}).
            Pratinjau menggunakan waktu acuan stok sebelumnya {{ formatDate(data.cutoff_date) }}.
          </p>
          <dl
            v-if="data.stock_basis && data.count_basis"
            class="grid gap-3 rounded-lg bg-siris-canvas p-4 text-sm sm:grid-cols-3"
          >
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Versi data</dt><dd class="font-medium">Data stok sistem {{ data.stock_basis.revision }} · hasil hitung fisik {{ data.count_basis.revision }}</dd></div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Dasar pencocokan data simulasi</dt><dd class="font-medium">{{ data.stock_basis.scenario_ref }} · {{ formatDateTime(data.stock_basis.effective_at) }}</dd></div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Cakupan data</dt><dd class="font-medium">{{ data.stock_basis.population_ref }} · {{ businessLabel(data.population_status) }}</dd></div>
          </dl>
          <div
            v-if="data.summary?.by_uom?.length"
            class="overflow-x-auto rounded-lg border border-siris-border"
          >
            <table class="w-full text-left text-sm">
              <caption class="sr-only">
                Ringkasan selisih per satuan
              </caption>
              <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
                <tr>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Satuan
                  </th><th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Selisih akhir
                  </th><th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Total selisih tanpa saling menghapus
                  </th><th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Barang dengan selisih stok
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="unit in data.summary.by_uom"
                  :key="unit.uom"
                  class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
                >
                  <th
                    scope="row"
                    class="px-3 py-3 font-semibold"
                  >
                    {{ unit.uom }}
                  </th><td class="px-3 py-3">{{ formatSignedQuantity(unit.signed_net, unit.uom) }}</td>
                  <td class="px-3 py-3">{{ formatQuantity(unit.absolute, unit.uom) }}</td><td class="px-3 py-3">{{ unit.variance_count }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="flex flex-wrap gap-2">
            <span
              v-for="item in summary"
              :key="item.label"
              class="rounded-md border border-siris-border bg-siris-canvas px-3 py-1 text-xs font-semibold text-siris-ink"
            >{{ item.label }}: {{ item.count }}</span>
          </div>

          <div
            v-if="lines.length === 0"
            role="status"
            class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
          >
            Tidak ada pasangan barang untuk dibandingkan pada data ini.
          </div>
          <div
            v-else
            class="overflow-x-auto rounded-lg border border-siris-border"
          >
            <table class="min-w-full text-left text-sm">
              <caption class="sr-only">
                Baris hasil perbandingan stok simulasi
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
                    Status
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Sistem
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Fisik
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Selisih
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-3 font-semibold"
                  >
                    Satuan
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="line in lines"
                  :key="line.material_id"
                  class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
                >
                  <td class="px-3 py-3">
                    <div
                      class="font-mono text-xs text-siris-ink"
                      :title="line.material_id"
                    >
                      {{ materialLabel(line) }}
                    </div>
                    <div
                      v-if="materialCaption(line)"
                      class="text-xs text-siris-muted"
                    >
                      {{ materialCaption(line) }}
                    </div>
                  </td>
                  <td class="px-3 py-3 font-semibold">
                    {{ reconciliationStatusLabel(line.status) }}
                    <div
                      v-if="line.reason"
                      class="text-xs font-normal text-siris-muted"
                    >
                      {{ businessLabel(line.reason) }}
                    </div>
                  </td>
                  <td class="px-3 py-3">
                    {{ line.system_quantity === null ? '—' : formatQuantity(line.system_quantity, line.stock_uom) }}
                  </td>
                  <td class="px-3 py-3">
                    {{ line.physical_quantity === null ? '—' : formatQuantity(line.physical_quantity, line.count_uom) }}
                  </td>
                  <td class="px-3 py-3 font-semibold">
                    {{ line.variance === null ? '—' : formatSignedQuantity(line.variance, line.stock_uom ?? line.count_uom) }}
                  </td>
                  <td class="px-3 py-3">
                    {{ uomLabel(line) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p
            v-if="pageMessage"
            role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
          >
            {{ pageMessage }}
          </p>
          <button
            v-if="data.next_cursor"
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="pageLoading || creating"
            @click="loadPreview(true)"
          >
            {{ pageLoading ? 'Memuat…' : 'Muat barang berikutnya' }}
          </button>
        </template>

        <section
          v-if="data.open_decisions?.length"
          class="space-y-2"
        >
          <h2 class="text-sm font-semibold text-siris-ink">
            Keputusan yang masih terbuka
          </h2>
          <ul class="list-inside list-disc space-y-1 rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink">
            <li
              v-for="decision in data.open_decisions"
              :key="decision"
            >
              <AssessmentNote :note="decision" />
            </li>
          </ul>
        </section>
      </template>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div>
        <h2 class="text-lg font-semibold text-siris-ink">
          Simpan perbandingan stok
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          Pasangan data stok sistem dan hasil hitung fisik pada pratinjau akan direkam bersama hasilnya.
        </p>
      </div>
      <div
        v-if="!canRun"
        role="status"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Peran ini tidak berhak menjalankan perbandingan stok.
      </div>
      <template v-else>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!canSave"
          @click="createRun"
        >
          {{ creating ? 'Menyimpan…' : 'Jalankan dan simpan perbandingan stok' }}
        </button>
        <p
          v-if="createMessage"
          role="status"
          class="rounded-md border border-siris-border bg-siris-canvas p-3 text-sm text-siris-ink"
        >
          {{ createMessage }}
        </p>
        <RouterLink
          v-if="savedRunId && canHistory"
          :to="{ name: 'inventory-history', query: { run_id: savedRunId, warehouse_id: warehouseId } }"
          class="inline-block text-sm font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
        >
          Buka hasil perbandingan tersimpan
        </RouterLink>
      </template>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div>
        <h2 class="text-lg font-semibold text-siris-ink">
          Riwayat Perbandingan Stok
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          Menampilkan hasil perbandingan stok tersimpan untuk gudang sesi, tanpa menghapus riwayat.
        </p>
      </div>
      <button
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="!canHistory || historyLoading"
        @click="loadHistory"
      >
        {{ historyLoading ? 'Memuat riwayat…' : 'Muat riwayat perbandingan stok' }}
      </button>
      <p
        v-if="historyMessage"
        role="alert"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
      >
        {{ historyMessage }}
      </p>
      <div
        v-if="history.length === 0"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Belum ada hasil perbandingan stok tersimpan pada gudang ini.
      </div>
      <ul
        v-else
        class="divide-y divide-siris-border overflow-hidden rounded-md border border-siris-border"
      >
        <li
          v-for="run in history"
          :key="run.id"
          class="flex flex-wrap items-center justify-between gap-3 p-3 text-sm transition-colors hover:bg-siris-canvas"
        >
          <span
            class="font-mono text-xs"
            :title="run.id"
          >{{ shortId('RUN', run.id) }}</span>
          <span class="text-xs text-siris-muted">{{ formatDateTime(run.created_at) }}</span>
          <details class="text-xs text-siris-muted"><summary class="cursor-pointer">Detail Teknis</summary>{{ run.rule_version }}</details>
          <button
            type="button"
            class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            @click="openRun(run.id)"
          >
            Lihat rincian
          </button>
        </li>
      </ul>
      <div
        v-if="selectedRun"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Lines hasil perbandingan stok tersimpan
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
                Status
              </th>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Selisih
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="line in selectedRun.lines"
              :key="line.material_id"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="px-3 py-3">
                <div
                  class="font-mono text-xs"
                  :title="line.material_id"
                >
                  {{ materialLabel(line) }}
                </div>
                <div
                  v-if="materialCaption(line)"
                  class="text-xs text-siris-muted"
                >
                  {{ materialCaption(line) }}
                </div>
              </td>
              <td class="px-3 py-3 font-semibold">
                {{ reconciliationStatusLabel(line.status) }}
              </td>
              <td class="px-3 py-3">
                {{ line.variance === null ? '—' : formatSignedQuantity(line.variance) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
