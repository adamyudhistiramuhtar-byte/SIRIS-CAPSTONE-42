<script setup lang="ts">
import { computed, inject, onMounted, onScopeDispose, ref, watch } from 'vue';
import { routeLocationKey } from 'vue-router';
import { generateIdempotencyKey } from '../../shared/api/idempotency';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useAutoRefresh } from '../../shared/composables/useAutoRefresh';
import { AlertCircle, FileText, LoaderCircle, RefreshCw, Upload } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { canPerformAction } from '../../shared/access/access-matrix';
import FileUploadField from '../../components/patterns/FileUploadField.vue';
import { sessionStore } from '../../shared/session/session-context';
import {
  compactDisplayId,
  formatBytes,
  formatDateTime,
  formatQuantity,
  formatStockPeriod,
  shortId,
} from '../../shared/display/format';

interface StockLine { id: string; material_code: string; material_name: string | null; uom: string; system_quantity: string }
interface Snapshot { id: string; batch_id: string; cutoff_id: string; cutoff_date?: string; cutoff_time?: string; created_at: string; lines: StockLine[] }
type EvidenceStatus = 'PENDING_FINALIZE' | 'READY' | 'FAILED' | 'LEGACY_UNVERIFIED';
interface EvidenceMeta {
  evidence_id: string; stock_line_id: string; file_name: string;
  size_bytes: number; media_type: string; status: EvidenceStatus;
  warehouse_id?: string; stock_batch_id?: string; snapshot_id?: string; verified_at?: string | null;
}
interface EvidenceListItem {
  evidence_id: string;
  status: EvidenceStatus;
  file_name: string;
  media_type: string;
  size_bytes: number;
  created_at: string;
  uploaded_by: string | null;
  material_code: string | null;
  material_name: string | null;
  uom: string | null;
  stock_line_id: string;
  stock_batch_id?: string;
  warehouse_id: string;
  warehouse_code: string;
}
interface EvidenceListResponse {
  items: EvidenceListItem[];
  next_cursor?: string | null;
  data_status: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const canUpload = computed(() => canPerformAction(sessionStore.state.role, 'UC-11', 'upload_evidence', sessionStore.state.mode));
const canDownload = computed(() => canPerformAction(sessionStore.state.role, 'UC-11', 'download_evidence', sessionStore.state.mode));
const route = inject(routeLocationKey, null);
const linkedEvidence = computed(() => typeof route?.query.evidence_id === 'string' ? route.query.evidence_id : '');
const validLinkedScope = computed(() => !route?.query.warehouse_id || route.query.warehouse_id === warehouseId.value);
const snapshots = ref<Snapshot[]>([]);
const selectedLineId = ref('');
const loading = ref(false);
const listLoading = ref(false);
const uploading = ref(false);
const error = ref('');
const message = ref('');
const evidence = ref<EvidenceMeta | null>(null);
const evidenceItems = ref<EvidenceListItem[]>([]);
const selectedFile = ref<File | null>(null);
const fileError = ref('');
const nextCursor = ref<string | null>(null);
const checking = ref(false);
const uploadOutcomeUnknown = ref(false);

const lines = computed(() => snapshots.value.flatMap((snapshot) => snapshot.lines.map((line) => ({
  ...line, snapshotId: snapshot.id, batchId: snapshot.batch_id, period: formatStockPeriod(snapshot.cutoff_date, snapshot.cutoff_time),
}))));

const targetLine = computed(() => lines.value.find(({ id }) => id === selectedLineId.value));

const totals = computed(() => {
  const ready = evidenceItems.value.filter(({ status }) => status === 'READY');
  return { files: ready.length, size: ready.reduce((sum, item) => sum + item.size_bytes, 0) };
});

const labels: Record<EvidenceStatus, string> = {
  PENDING_FINALIZE: 'Menunggu finalisasi',
  READY: 'Siap diunduh',
  FAILED: 'Finalisasi gagal',
  LEGACY_UNVERIFIED: 'Bukti lama belum diverifikasi',
};

let pollTimer: ReturnType<typeof setTimeout> | undefined;
let submission: { target: string; file: File; key: string } | null = null;

const scoped = useScopeRequests(() => {
  stopPolling();
  snapshots.value = [];
  evidenceItems.value = [];
  nextCursor.value = null;
  checking.value = false;
  uploadOutcomeUnknown.value = false;
  selectedLineId.value = '';
  selectedFile.value = null;
  evidence.value = null;
  submission = null;
  error.value = '';
  message.value = '';
  fileError.value = '';
  loading.value = false;
  listLoading.value = false;
  uploading.value = false;
  void reloadAll();
});
onScopeDispose(stopPolling);

function stopPolling() {
  clearTimeout(pollTimer);
  scoped.cancel('poll');
  checking.value = false;
}

function showStatus(result: EvidenceMeta) {
  evidence.value = result;
  evidenceItems.value = evidenceItems.value.map((item) =>
    item.evidence_id === result.evidence_id ? { ...item, status: result.status } : item);
  const id = shortId('EV', result.evidence_id);
  message.value = result.status === 'READY' ? `Bukti kartu stok ${id} tersimpan dan siap diunduh.`
    : result.status === 'FAILED' ? `Finalisasi bukti ${id} gagal. Catat nomor bukti untuk ditindaklanjuti oleh pengelola.`
      : `Bukti ${id} diterima. ${labels[result.status]}.`;
}

function pollStatus(evidenceId: string, manual = false) {
  stopPolling();
  const request = scoped.start('poll');
  let attempts = 0;

  async function check() {
    if (!request.current()) return;
    attempts++;
    checking.value = true;
    try {
      const response = await apiClient.get<EvidenceMeta>(`/evidence/${encodeURIComponent(evidenceId)}`, {
        responseFormat: 'envelope', signal: request.signal,
      });
      if (!request.current()) return;
      if (response.data.warehouse_id && response.data.warehouse_id !== warehouseId.value) {
        error.value = 'Bukti tidak ditemukan pada gudang aktif.';
        return;
      }
      showStatus(response.data);
      if (response.data.status !== 'PENDING_FINALIZE') {
        void loadEvidence();
        return;
      }
    } catch (cause) {
      if (!request.current()) return;
      if (cause instanceof ApiClientError && [401, 403, 404].includes(cause.statusCode)) {
        error.value = messageFor(cause);
        return;
      }
      if (manual) error.value = messageFor(cause);
    } finally {
      if (request.current()) checking.value = false;
    }
    if (manual) return;
    if (attempts < 10) pollTimer = setTimeout(() => { void check(); }, 2_000);
    else message.value = 'Finalisasi masih perlu diperiksa. Gunakan Periksa status untuk melihat hasil terbaru.';
  }

  if (manual) {
    error.value = '';
    void check();
  } else {
    pollTimer = setTimeout(() => { void check(); }, 2_000);
  }
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError) {
    if (errorValue.statusCode === 403) return 'Akses bukti kartu stok ditolak untuk role atau gudang sesi ini.';
    if (errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk mengelola bukti kartu stok.';
    if (errorValue.statusCode === 413) return 'File melebihi batas 5 MB.';
    if (errorValue.code === 'INVALID_FILE') return 'File harus PDF, JPEG, atau PNG yang valid.';
    return `${errorValue.message} (kode ${errorValue.code})`;
  }
  return 'Bukti kartu stok UJI tidak dapat diproses. Periksa koneksi API dan coba kembali.';
}

async function loadEvidence(append = false) {
  if (!canDownload.value || !warehouseId.value || listLoading.value || (append && !nextCursor.value)) return;
  const request = scoped.start('list');
  listLoading.value = true;
  try {
    const response = await apiClient.get<EvidenceListResponse>('/evidence', {
      params: { warehouse_id: warehouseId.value, mode: sessionStore.state.mode, limit: 50, cursor: append ? nextCursor.value ?? undefined : undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    const current = evidence.value;
    const page = response.data.items.map((item) => item.evidence_id === current?.evidence_id
      && item.status === 'PENDING_FINALIZE' && (current.status === 'READY' || current.status === 'FAILED')
      ? { ...item, status: current.status } : item);
    evidenceItems.value = append ? [...evidenceItems.value, ...page] : page;
    nextCursor.value = response.data.next_cursor ?? null;
    const latest = evidenceItems.value.find(({ evidence_id }) => evidence_id === evidence.value?.evidence_id);
    if (latest && evidence.value && latest.status !== evidence.value.status) {
      showStatus({ ...evidence.value, status: latest.status });
      if (latest.status !== 'PENDING_FINALIZE') stopPolling();
    }
  } catch (cause) {
    if (request.current()) {
      if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') {
        nextCursor.value = null;
        error.value = 'Posisi daftar bukti sudah berubah. Muat ulang daftar dari awal.';
      } else error.value = messageFor(cause);
    }
  } finally {
    if (request.current()) listLoading.value = false;
  }
}

async function loadTargets() {
  if (!canUpload.value || !warehouseId.value || loading.value) return;
  const request = scoped.start('targets');
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ items: Snapshot[] }>('/inventory/snapshots', {
      params: { warehouse_id: warehouseId.value, mode: sessionStore.state.mode }, responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    snapshots.value = response.data.items;
    if (!lines.value.some(({ id }) => id === selectedLineId.value)) selectedLineId.value = lines.value[0]?.id ?? '';
  } catch (cause) {
    if (request.current()) error.value = messageFor(cause);
  } finally {
    if (request.current()) loading.value = false;
  }
}

async function reloadAll() {
  await Promise.all([loadTargets(), loadEvidence()]);
}

async function upload() {
  if (!canUpload.value || uploading.value) return;
  const file = selectedFile.value;
  if (!selectedLineId.value || !file) {
    error.value = 'Pilih baris stok dan file bukti terlebih dahulu.';
    return;
  }
  const target = selectedLineId.value;
  if (!submission || submission.file !== file || submission.target !== target) {
    const key = generateIdempotencyKey();
    if (!key) {
      error.value = 'Kunci permintaan aman tidak tersedia.';
      return;
    }
    submission = { target, file, key };
  }
  stopPolling();
  evidence.value = null;
  const request = scoped.start('upload');
  uploading.value = true;
  error.value = '';
  message.value = '';
  try {
    const form = new FormData();
    form.append('stock_line_id', target);
    form.append('file', file);
    const response = await apiClient.post<EvidenceMeta>('/evidence', form, {
      headers: { 'Idempotency-Key': submission.key }, signal: request.signal,
      responseFormat: 'envelope',
    });
    if (!request.current()) return;
    const accepted: EvidenceMeta = response.status === 202
      ? { ...response.data, status: 'PENDING_FINALIZE' }
      : response.data;
    showStatus(accepted);
    if (accepted.status === 'PENDING_FINALIZE') pollStatus(accepted.evidence_id);
    submission = null;
    uploadOutcomeUnknown.value = false;
    selectedFile.value = null;
    fileError.value = '';
    await loadEvidence();
  } catch (cause) {
    if (!request.current()) return;
    error.value = messageFor(cause);
    uploadOutcomeUnknown.value = cause instanceof ApiClientError
      && (cause.outcome === 'unknown' || cause.code === 'EVIDENCE_IN_PROGRESS');
    if (uploadOutcomeUnknown.value) {
      error.value += ' Ulangi permintaan dengan file dan target yang sama untuk memeriksa hasil.';
    }
  } finally {
    if (request.current()) uploading.value = false;
  }
}

async function download(evidenceId: string, fileName: string, status: EvidenceStatus) {
  if (!canDownload.value || status !== 'READY') return;
  const request = scoped.start('download');
  try {
    const blob = await apiClient.getBlob(`/evidence/${encodeURIComponent(evidenceId)}/content`, { signal: request.signal });
    if (!request.current()) return;
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  } catch (cause) {
    if (request.current()) error.value = messageFor(cause);
  }
}
function readLinkedEvidence() {
  if (!linkedEvidence.value) return;
  if (!validLinkedScope.value) {
    error.value = 'Bukti tidak ditemukan pada gudang aktif.';
    return;
  }
  if (canDownload.value && warehouseId.value) pollStatus(linkedEvidence.value, true);
}
watch([linkedEvidence, validLinkedScope], () => {
  stopPolling();
  evidence.value = null;
  readLinkedEvidence();
});
onMounted(() => { void reloadAll(); readLinkedEvidence(); });

useAutoRefresh(() => reloadAll());
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading || uploading || listLoading || checking"
  >
    <div class="flex flex-wrap items-center justify-end gap-3">
      <button
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading || listLoading"
        @click="reloadAll"
      >
        <LoaderCircle
          v-if="loading || listLoading"
          class="h-4 w-4 animate-spin"
          aria-hidden="true"
        />
        <RefreshCw
          v-else
          class="h-4 w-4"
          aria-hidden="true"
        />
        {{ loading || listLoading ? 'Memuat…' : 'Muat ulang' }}
      </button>
    </div>

    <dl class="grid gap-4 sm:grid-cols-3">
      <div class="rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5">
        <dt class="text-sm text-siris-muted">
          Bukti tersimpan
        </dt>
        <dd class="mt-2 text-3xl font-bold text-siris-ink">
          {{ totals.files }}
        </dd>
        <p class="mt-1 text-xs text-siris-muted">
          Dokumen pada gudang aktif
        </p>
      </div>
      <div class="rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5">
        <dt class="text-sm text-siris-muted">
          Total ukuran
        </dt>
        <dd class="mt-2 text-3xl font-bold text-siris-ink">
          {{ formatBytes(totals.size) }}
        </dd>
        <p class="mt-1 text-xs text-siris-muted">
          Akumulasi berkas tersimpan
        </p>
      </div>
      <div class="rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5">
        <dt class="text-sm text-siris-muted">
          Gudang sesi
        </dt>
        <dd class="mt-2 text-3xl font-bold text-siris-ink">
          {{ sessionStore.activeWarehouse.value?.code ?? '—' }}
        </dd>
        <p class="mt-1 text-xs text-siris-muted">
          {{ sessionStore.activeWarehouse.value?.name ?? 'Gudang aktif sesi ini' }}
        </p>
      </div>
    </dl>

    <div
      v-if="error"
      role="alert"
      class="flex items-start gap-2 rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2.5 text-sm text-siris-danger"
    >
      <AlertCircle
        class="mt-0.5 h-4 w-4 shrink-0"
        aria-hidden="true"
      />{{ error }}
    </div>

    <section
      v-if="canUpload"
      class="space-y-4 rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5 sm:p-6"
    >
      <div>
        <h2 class="text-lg font-bold text-siris-ink">
          Unggah Bukti
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          Pilih baris stok lalu lampirkan dokumen pendukungnya.
        </p>
      </div>

      <div
        v-if="lines.length === 0"
        class="rounded-lg border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        Belum ada baris stok tersimpan. Impor dan commit saldo stok terlebih dahulu.
      </div>
      <template v-else>
        <div class="grid gap-4 md:grid-cols-2">
          <label class="block text-sm">
            <span class="text-siris-ink">Pilih Data Stok</span>
            <select
              v-model="selectedLineId"
              :disabled="uploading || uploadOutcomeUnknown"
              class="mt-1 min-h-9 w-full rounded-lg border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option
                v-for="line in lines"
                :key="line.id"
                :value="line.id"
              >
                {{ compactDisplayId(line.material_code) }} · {{ line.material_name ?? '—' }} · {{ line.period }}
              </option>
            </select>
            <span
              v-if="targetLine"
              class="mt-1 block text-xs text-siris-muted"
            >
              Saldo sistem {{ formatQuantity(targetLine.system_quantity, targetLine.uom) }} · {{ targetLine.period }}
              <span
                v-if="targetLine.batchId"
                :title="targetLine.batchId"
              > · Batch {{ shortId('BAT', targetLine.batchId) }}</span>
            </span>
          </label>
          <FileUploadField
            :model-value="selectedFile"
            :label="'Berkas sumber'"
            accept="application/pdf,image/jpeg,image/png"
            :max-bytes="5 * 1024 * 1024"
            format-note="PDF, JPEG, atau PNG. Maksimal 5 MB."
            hint="Tarik berkas ke sini atau pilih dari perangkat."
            :error="fileError"
            :disabled="uploading || uploadOutcomeUnknown"
            @update:model-value="(selected: File | null) => { selectedFile = selected; fileError = ''; }"
          />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-siris-border pt-4">
          <p class="text-xs text-siris-muted">
            Dokumen pendukung untuk baris stok UJI terpilih.
          </p>
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-2xl bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="uploading"
            @click="upload"
          >
            <LoaderCircle
              v-if="uploading"
              class="h-4 w-4 animate-spin"
              aria-hidden="true"
            />
            <Upload
              v-else
              class="h-4 w-4"
              aria-hidden="true"
            />
            {{ uploading ? 'Mengunggah…' : uploadOutcomeUnknown ? 'Coba ulang unggahan yang sama' : 'Unggah Bukti' }}
          </button>
        </div>
      </template>
    </section>

    <div
      v-else
      role="status"
      class="rounded-lg border border-dashed border-siris-border bg-siris-canvas p-5 text-sm text-siris-muted"
    >
      Role ini tidak berhak mengunggah bukti kartu stok. Daftar bukti tetap dapat ditelusuri.
    </div>

    <p
      v-if="message"
      role="status"
      class="rounded-lg border px-3 py-2.5 text-sm"
      :class="evidence?.status === 'READY' ? 'border-siris-success bg-siris-success-bg text-siris-success'
        : evidence?.status === 'FAILED' ? 'border-siris-danger bg-siris-danger-bg text-siris-danger'
          : 'border-siris-info bg-siris-info-bg text-siris-ink'"
    >
      {{ message }}
    </p>

    <section
      v-if="evidence"
      class="space-y-4 rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5 sm:p-6"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p class="text-sm text-siris-muted">
            Bukti terakhir diunggah
          </p>
          <p class="mt-2 font-mono text-sm text-siris-ink">
            {{ shortId('EV', evidence.evidence_id) }}
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!canDownload || evidence.status !== 'READY'"
          @click="download(evidence.evidence_id, evidence.file_name, evidence.status)"
        >
          <FileText
            class="h-4 w-4"
            aria-hidden="true"
          />Unduh bukti
        </button>
        <button
          v-if="evidence.status === 'PENDING_FINALIZE' && canDownload"
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="checking"
          @click="pollStatus(evidence.evidence_id, true)"
        >
          Periksa status
        </button>
      </div>
      <dl class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-xs text-siris-muted">
            Baris stok
          </dt>
          <dd class="mt-1 font-mono text-sm text-siris-ink">
            {{ shortId('STK', evidence.stock_line_id) }}
            <span
              v-if="evidence.stock_batch_id"
              class="block text-xs"
              :title="evidence.stock_batch_id"
            >Batch {{ shortId('BAT', evidence.stock_batch_id) }}</span>
            <span
              v-if="evidence.snapshot_id"
              class="block text-xs"
              :title="evidence.snapshot_id"
            >Snapshot {{ shortId('SNP', evidence.snapshot_id) }}</span>
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-xs text-siris-muted">
            Nama file
          </dt>
          <dd class="mt-1 break-all text-sm text-siris-ink">
            {{ evidence.file_name }}
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-xs text-siris-muted">
            Ukuran
          </dt>
          <dd class="mt-1 text-sm text-siris-ink">
            {{ formatBytes(evidence.size_bytes) }}
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-xs text-siris-muted">
            Tipe berkas
          </dt>
          <dd class="mt-1 text-sm text-siris-ink">
            {{ evidence.media_type }}
          </dd>
        </div>
      </dl>
    </section>

    <section class="space-y-4 rounded-2xl border border-siris-border bg-siris-card shadow-sm p-5 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-siris-ink">
            Daftar Bukti
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Riwayat dokumen pendukung yang tersimpan pada gudang aktif.
          </p>
        </div>
        <span class="inline-flex rounded-lg border border-siris-border px-3 py-1 text-xs font-semibold text-siris-muted">
          {{ totals.files }} berkas
        </span>
      </div>

      <div
        v-if="listLoading && evidenceItems.length === 0"
        role="status"
        class="flex items-center gap-2 rounded-lg border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        <LoaderCircle
          class="h-4 w-4 animate-spin"
          aria-hidden="true"
        /> Memuat daftar bukti kartu stok…
      </div>
      <div
        v-else-if="evidenceItems.length === 0"
        class="rounded-lg border border-dashed border-siris-border bg-siris-canvas p-8 text-center text-sm text-siris-muted"
      >
        <FileText
          class="mx-auto mb-2 h-6 w-6 text-siris-muted"
          aria-hidden="true"
        />
        Belum ada bukti kartu stok tersimpan pada gudang ini.
      </div>
      <div
        v-else
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Daftar bukti kartu stok UJI
          </caption>
          <thead class="bg-siris-canvas text-sm text-siris-ink">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-bold"
              >
                Nomor bukti
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-bold"
              >
                Waktu unggah
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-bold"
              >
                Pengguna
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-bold"
              >
                Material
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-bold"
              >
                Nama file
              </th>
              <th
                scope="col"
                class="px-4 py-3 text-right font-bold"
              >
                Ukuran
              </th>
              <th
                scope="col"
                class="px-4 py-3 text-right font-bold"
              >
                Aksi
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in evidenceItems"
              :key="item.evidence_id"
              class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
            >
              <td
                class="px-4 py-3 font-mono text-xs"
                :title="item.evidence_id"
              >
                {{ shortId('EV', item.evidence_id) }}
              </td>
              <td class="whitespace-nowrap px-4 py-3 text-siris-ink">
                {{ formatDateTime(item.created_at) }}
              </td>
              <td class="px-4 py-3 text-siris-muted">
                {{ item.uploaded_by ?? 'Tidak tercatat' }}
              </td>
              <td class="px-4 py-3">
                <div class="font-medium text-siris-ink">
                  {{ item.material_code ? compactDisplayId(item.material_code) : '—' }}
                </div>
                <div class="text-xs text-siris-muted">
                  {{ item.material_name ?? '—' }}<span v-if="item.uom"> · {{ item.uom }}</span>
                  <div
                    v-if="item.stock_batch_id"
                    :title="item.stock_batch_id"
                  >
                    Batch {{ shortId('BAT', item.stock_batch_id) }}
                  </div>
                </div>
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ item.file_name }}
                <span class="block text-xs text-siris-muted">{{ labels[item.status] }}</span>
              </td>
              <td class="px-4 py-3 text-right tabular-nums text-siris-ink">
                {{ formatBytes(item.size_bytes) }}
              </td>
              <td class="px-4 py-3 text-right">
                <button
                  type="button"
                  class="inline-flex min-h-7 items-center gap-1 rounded-2xl border border-siris-primary bg-siris-card px-3 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="!canDownload || item.status !== 'READY'"
                  @click="download(item.evidence_id, item.file_name, item.status)"
                >
                  Unduh
                </button>
                <button
                  v-if="item.status === 'PENDING_FINALIZE' && canDownload"
                  type="button"
                  class="ml-2 inline-flex min-h-7 items-center gap-1 rounded-2xl border border-siris-primary bg-siris-card px-3 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="checking"
                  @click="pollStatus(item.evidence_id, true)"
                >
                  Periksa status
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="nextCursor"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="listLoading"
        @click="loadEvidence(true)"
      >
        Muat bukti berikutnya
      </button>
    </section>
  </div>
</template>
