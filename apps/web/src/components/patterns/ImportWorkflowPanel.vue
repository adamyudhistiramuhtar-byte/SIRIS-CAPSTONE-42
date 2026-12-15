<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, CheckCircle2, CircleHelp, LoaderCircle, Upload, TriangleAlert, XCircle } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { confirmDialog } from '../../shared/ui/confirm';
import { pushToast } from '../../shared/ui/toast';
import { useAutoRefresh } from '../../shared/composables/useAutoRefresh';
import StockBalancePreview from '../../components/patterns/StockBalancePreview.vue';
import FileUploadField from '../../components/patterns/FileUploadField.vue';
import { canPerformAction } from '../../shared/access/access-matrix';
import { formatDateTime, shortId, statusLabel } from '../../shared/display/format';
import type { StockPreviewCutoff, StockPreviewRow } from '../../shared/import/stock-preview-types';

type ImportKind = 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT';
const props = withDefaults(defineProps<{ kind?: ImportKind }>(), { kind: 'EXPECTED' });

type FixtureMetadata = {
  kind?: string;
  mode?: string;
  contract_version?: string;
  source_name?: string;
  source_reference?: string;
  source_timezone?: string;
  cutoff_id?: string;
};
type StagedBatch = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  status: 'STAGED' | 'PREVIEW_READY' | 'INVALID' | 'COMMITTED' | 'CANCELLED';
  source_hash: string;
  row_count: number;
};
type PreviewIssue = {
  id: string;
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  rowNumbers?: number[];
  row_numbers?: number[];
  field?: string;
};
type PersistedPreview = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  cutoff_id?: string | null;
  status: 'VALID' | 'INVALID';
  status_contract_status: 'PROPOSED';
  error_count: number;
  warning_count: number;
  row_count: number;
  issues: PreviewIssue[];
  normalized_rows: Array<{ row_number: number; normalized: Record<string, unknown> }>;
  preview_expires_at: string;
  reference_revision_status: 'SOURCE REQUIRED';
  audit_event_status: 'RECORDED' | 'SOURCE REQUIRED';
  fingerprint: string;
  commit_enabled: boolean;
};
type ImportHistoryItem = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  status: 'STAGED' | 'PREVIEW_READY' | 'INVALID' | 'COMMITTED' | 'CANCELLED';
  preview_state: 'VALID' | 'INVALID' | null;
  row_count: number;
  source_reference: string;
  created_at: string;
};

function generateIdempotencyKey(): string {
  const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (!cryptoRef) return '';
  const randomUUID = cryptoRef.randomUUID;
  if (randomUUID) return randomUUID.call(cryptoRef) || '';
  const getRandomValues = cryptoRef.getRandomValues;
  const bytes = new Uint8Array(16);
  if (getRandomValues) {
    getRandomValues.call(cryptoRef, bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return '';
}

const session = computed(() => sessionStore.state);

function previewStateLabel(state: string | null): string {
  if (state === 'VALID') return 'Valid';
  if (state === 'INVALID') return 'Perlu diperbaiki';
  return 'Belum divalidasi';
}

function readinessLabel(value: string | null): string {
  if (!value) return '—';
  if (value === 'SOURCE REQUIRED' || value === 'SOURCE_REQUIRED') return 'Sumber data belum tersedia';
  if (value === 'RECORDED') return 'Tercatat';
  return value;
}

function issueSeverityLabel(severity: string): string {
  if (severity === 'ERROR') return 'Error';
  if (severity === 'WARNING') return 'Peringatan';
  return severity;
}
const ucForKind: Record<ImportKind, 'UC-01' | 'UC-02' | 'UC-03' | 'UC-09' | 'UC-10'> = {
  EXPECTED: 'UC-01',
  COMMITMENT: 'UC-02',
  RECEIVING: 'UC-03',
  STOCK: 'UC-09',
  COUNT: 'UC-10',
};
const file = ref<File | null>(null);
const fileError = ref('');
const fixtureMetadata = ref<FixtureMetadata | null>(null);
const batch = ref<StagedBatch | null>(null);
const idempotencyKey = ref<string>('');
const preview = ref<PersistedPreview | null>(null);
const isLoading = ref(false);
const busyAction = ref<'stage' | 'validate' | 'read' | 'cancel' | 'commit' | null>(null);
const errorMessage = ref('');
const unknownPreparation = ref(false);
const successMessage = ref('');
const historyItems = ref<ImportHistoryItem[]>([]);
const historyLoading = ref(false);
const historyError = ref('');
const historyLoaded = ref(false);

const warehouse = computed(() => session.value.warehouses.find((item) => item.id === session.value.activeWarehouseId) ?? null);
const canStage = computed(() =>
  Boolean(
    file.value &&
      fixtureMetadata.value &&
      warehouse.value &&
      !batch.value &&
      !isLoading.value &&
      !unknownPreparation.value &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'import', session.value.mode),
  ),
);
const canManageBatch = computed(() =>
  Boolean(
    (batch.value?.status === 'STAGED' || batch.value?.status === 'PREVIEW_READY' || batch.value?.status === 'INVALID') &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'validate', session.value.mode),
  ),
);
const canCancelBatch = computed(
  () => canManageBatch.value && canPerformAction(session.value.role, ucForKind[props.kind], 'cancel', session.value.mode),
);
const canCommit = computed(() =>
  Boolean(
    batch.value &&
      preview.value?.status === 'VALID' &&
      preview.value.commit_enabled &&
      preview.value.fingerprint &&
      !isLoading.value &&
      !unknownPreparation.value &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'commit', session.value.mode),
  ),
);
const displayedIssues = computed(() => preview.value?.issues ?? []);
const stockPreviewRows = computed<StockPreviewRow[]>(() => {
  if (props.kind !== 'STOCK' || !preview.value) return [];
  return preview.value.normalized_rows.map((row) => ({
    rowNumber: row.row_number,
    materialCode: String(row.normalized.material_code ?? ''),
    uom: String(row.normalized.uom ?? ''),
    systemQuantity:
      row.normalized.system_quantity === null || row.normalized.system_quantity === undefined
        ? null
        : String(row.normalized.system_quantity),
  }));
});
const stockPreviewCutoff = computed<StockPreviewCutoff | null>(() => {
  const cutoffId = preview.value?.cutoff_id;
  return cutoffId ? { cutoffId } : null;
});
const normalizedColumns = computed(() => {
  const columns = new Set<string>();
  for (const row of preview.value?.normalized_rows ?? []) {
    for (const key of Object.keys(row.normalized)) columns.add(key);
  }
  return [...columns];
});

function resetImport() {
  file.value = null;
  fixtureMetadata.value = null;
  idempotencyKey.value = '';
  resetResult();
}

function resetResult() {
  batch.value = null;
  preview.value = null;
  errorMessage.value = '';
  successMessage.value = '';
  unknownPreparation.value = false;
}

async function parseFixtureFile(file: File): Promise<FixtureMetadata> {
  const parsed: unknown = JSON.parse(await file.text());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Bentuk fixture tidak valid.');
  const metadata = (parsed as { metadata?: unknown }).metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Metadata fixture tidak tersedia.');
  const candidate = metadata as FixtureMetadata;
  if (candidate.kind !== props.kind || candidate.mode !== 'UJI' || candidate.contract_version !== 'proposed-0.1' || !candidate.source_name || !candidate.source_reference) {
    throw new Error(`Pilih fixture ${props.kind} UJI proposed-0.1 yang didukung.`);
  }
  if (['STOCK', 'COUNT'].includes(props.kind) && !candidate.cutoff_id) {
    throw new Error('Fixture STOCK/COUNT harus mencantumkan cutoff UJI sesuai kontrak.');
  }
  return candidate;
}

function onFileSelected(selectedFile: File | null) {
  file.value = selectedFile;
  fixtureMetadata.value = null;
  resetResult();
  idempotencyKey.value = '';
  errorMessage.value = '';
  fileError.value = '';
  if (!selectedFile) return;
  parseFixtureFile(selectedFile)
    .then((candidate) => { fixtureMetadata.value = candidate; })
    .catch((error: unknown) => {
      file.value = null;
      const message = error instanceof Error ? error.message : 'Fixture JSON tidak dapat dibaca.';
      errorMessage.value = message;
      fileError.value = message;
    });
}

function requestError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.outcome === 'unknown') return 'Hasil unggah belum dapat dipastikan. Jangan unggah ulang otomatis; batch STAGED mungkin sudah tersimpan. Catat waktu dan hubungi pengelola UJI untuk pemeriksaan.';
    if (error.statusCode === 401) return 'Sesi berakhir. Masuk kembali sebelum melanjutkan.';
    if (error.statusCode === 403) return 'Akses ditolak untuk peran atau gudang pada sesi ini.';
    if (error.statusCode === 404) return 'Batch tidak ditemukan atau bukan milik sesi ini.';
    if (error.statusCode === 409 && error.code === 'BATCH_STATE_INVALID') return 'Batch tidak dapat dibatalkan pada state saat ini.';
    if (error.statusCode === 409 || error.statusCode === 410) return 'Preview berubah atau kedaluwarsa. Jalankan validasi ulang jika batch masih tersedia.';
    return `${error.message} (kode ${error.code})`;
  }
  return 'Permintaan gagal. Periksa koneksi ke backend UJI.';
}

async function stageFixture() {
  if (!canStage.value || !file.value || !fixtureMetadata.value || !warehouse.value) return;
  isLoading.value = true;
  busyAction.value = 'stage';
  errorMessage.value = '';
  successMessage.value = '';
  batch.value = null;
  preview.value = null;
  const metadata = {
    kind: props.kind,
    warehouse_id: warehouse.value.id,
    mode: 'UJI',
    contract_version: 'proposed-0.1',
    source_name: fixtureMetadata.value.source_name,
    source_reference: fixtureMetadata.value.source_reference,
    ...(fixtureMetadata.value.source_timezone ? { source_timezone: fixtureMetadata.value.source_timezone } : {}),
    ...(fixtureMetadata.value.cutoff_id ? { cutoff_id: fixtureMetadata.value.cutoff_id } : {}),
  };
  const body = new FormData();
  body.set('metadata', JSON.stringify(metadata));
  body.set('file', file.value, file.value.name);
  try {
    if (!idempotencyKey.value) idempotencyKey.value = generateIdempotencyKey();
    if (!idempotencyKey.value) {
      unknownPreparation.value = true;
      errorMessage.value = 'Idempotency key tidak dapat dibuat dengan secure random; unggahan dibatalkan.';
      return;
    }
    const response = await apiClient.post<StagedBatch>('/imports', body, {
      responseFormat: 'envelope',
      headers: { 'Idempotency-Key': idempotencyKey.value },
    });
    batch.value = response.data;
    successMessage.value = `Batch UJI ${shortId('BAT', batch.value.batch_id)} tersimpan di staging (${batch.value.row_count} baris).`;
    pushToast({ variant: 'success', title: 'Berkas masuk staging', message: `Batch ${shortId('BAT', batch.value.batch_id)} siap divalidasi.` });
    void loadHistory();
  } catch (error) {
    errorMessage.value = error instanceof ApiClientError && error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT'
      ? 'Idempotency conflict: key ini sudah dipakai untuk payload berbeda pada upaya upload yang sama.'
      : requestError(error);
    unknownPreparation.value = error instanceof ApiClientError && error.outcome === 'unknown';
    pushToast({ variant: 'error', title: 'Gagal menyimpan staging', message: errorMessage.value });
  } finally {
    isLoading.value = false;
    busyAction.value = null;
  }
}

async function validateAndReadPreview() {
  if (!batch.value || !canManageBatch.value || isLoading.value) return;
  isLoading.value = true;
  busyAction.value = 'validate';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await apiClient.post<PersistedPreview>(`/imports/${encodeURIComponent(batch.value.batch_id)}/validation`, undefined, { responseFormat: 'envelope' });
    busyAction.value = 'read';
    const response = await apiClient.get<PersistedPreview>(`/imports/${encodeURIComponent(batch.value.batch_id)}/preview`, { responseFormat: 'envelope' });
    preview.value = response.data;
    successMessage.value = 'Hasil preview dibaca kembali dari penyimpanan PostgreSQL UJI.';
    pushToast({ variant: 'info', title: 'Preview diperbarui', message: 'Hasil validasi dibaca kembali dari penyimpanan UJI.' });
  } catch (error) {
    errorMessage.value = requestError(error);
    pushToast({ variant: 'error', title: 'Validasi gagal', message: errorMessage.value });
  } finally {
    isLoading.value = false;
    busyAction.value = null;
  }
}

/** Lanjutkan batch tersimpan dari riwayat agar pengguna tidak kehilangan konteks setelah muat ulang. */
async function openStagedBatch(item: ImportHistoryItem) {
  if (isLoading.value || !['STAGED', 'PREVIEW_READY', 'INVALID'].includes(item.status)) return;
  resetResult();
  batch.value = {
    batch_id: item.batch_id,
    kind: item.kind,
    warehouse_id: item.warehouse_id,
    mode: item.mode,
    status: item.status as StagedBatch['status'],
    source_hash: '',
    row_count: item.row_count,
  };
  successMessage.value = `Melanjutkan batch ${shortId('BAT', item.batch_id)} (${item.row_count} baris).`;
  if (!item.preview_state) return;
  isLoading.value = true;
  busyAction.value = 'read';
  try {
    const response = await apiClient.get<PersistedPreview>(
      `/imports/${encodeURIComponent(item.batch_id)}/preview`,
      { responseFormat: 'envelope' },
    );
    preview.value = response.data;
    successMessage.value = `Preview tersimpan batch ${shortId('BAT', item.batch_id)} dibaca kembali.`;
  } catch (error) {
    errorMessage.value = requestError(error);
  } finally {
    isLoading.value = false;
    busyAction.value = null;
  }
}

async function commitBatch() {
  if (!batch.value || !preview.value || !canCommit.value) return;
  const warnings = preview.value.warning_count;
  if (
    warnings > 0 &&
    !(await confirmDialog({
      title: 'Commit batch UJI?',
      message: `Preview memiliki ${warnings} peringatan. Lanjutkan commit batch UJI ${shortId('BAT', batch.value.batch_id)}?`,
      confirmLabel: 'Commit batch',
      cancelLabel: 'Periksa lagi',
    }))
  ) return;
  const key = generateIdempotencyKey();
  if (!key) {
    errorMessage.value = 'Idempotency key tidak dapat dibuat dengan secure random; commit dibatalkan.';
    return;
  }
  isLoading.value = true;
  busyAction.value = 'commit';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const response = await apiClient.post<{ batch_id: string; state: 'COMMITTED'; committed_count: number }>(
      `/imports/${encodeURIComponent(batch.value.batch_id)}/commit`,
      {
        preview_fingerprint: preview.value.fingerprint,
        acknowledged_warnings: preview.value.issues
          .filter((issue) => issue.severity === 'WARNING')
          .map((issue) => issue.id),
      },
      { responseFormat: 'envelope', headers: { 'Idempotency-Key': key } },
    );
    batch.value = { ...batch.value, status: 'COMMITTED' };
    successMessage.value = `Batch UJI ${shortId('BAT', response.data.batch_id)} tercatat COMMITTED (${response.data.committed_count} baris domain).`;
    pushToast({ variant: 'success', title: 'Batch berhasil di-commit', message: `${response.data.committed_count} baris masuk ke domain UJI.` });
    void loadHistory();
  } catch (error) {
    errorMessage.value = requestError(error);
    pushToast({ variant: 'error', title: 'Commit gagal', message: errorMessage.value });
  } finally {
    isLoading.value = false;
    busyAction.value = null;
  }
}

async function cancelBatch() {
  if (!batch.value || !canManageBatch.value || isLoading.value) return;
  const approved = await confirmDialog({
    title: 'Batalkan batch UJI?',
    message: `Batch UJI ${shortId('BAT', batch.value.batch_id)} akan dibatalkan. Preview batch ini tidak dapat digunakan lagi.`,
    confirmLabel: 'Batalkan batch',
    cancelLabel: 'Pertahankan',
    variant: 'danger',
  });
  if (!approved) return;
  isLoading.value = true;
  busyAction.value = 'cancel';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const response = await apiClient.post<{ batch_id: string; state: 'CANCELLED' }>(
      `/imports/${encodeURIComponent(batch.value.batch_id)}/cancellation`,
      { reason: 'Dibatalkan oleh pengguna melalui layar impor UJI.' },
      { responseFormat: 'envelope' },
    );
    batch.value = { ...batch.value, status: response.data.state };
    preview.value = null;
    successMessage.value = 'Batch UJI dibatalkan. Staging tidak dapat divalidasi atau dibaca sebagai preview.';
    pushToast({ variant: 'warning', title: 'Batch UJI dibatalkan', message: 'Staging tidak dapat divalidasi atau dibaca sebagai preview.' });
  } catch (error) {
    errorMessage.value = requestError(error);
    pushToast({ variant: 'error', title: 'Gagal membatalkan batch', message: errorMessage.value });
  } finally {
    isLoading.value = false;
    busyAction.value = null;
  }
}

async function loadHistory() {
  if (!warehouse.value) {
    historyError.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  historyLoading.value = true;
  historyError.value = '';
  try {
    const response = await apiClient.get<{ items: ImportHistoryItem[] }>('/imports', {
      params: { kind: props.kind, warehouse_id: warehouse.value.id, limit: 20 },
      responseFormat: 'envelope',
    });
    historyItems.value = Array.isArray(response.data.items) ? response.data.items : [];
    historyLoaded.value = true;
  } catch (error) {
    historyError.value = requestError(error);
    historyLoaded.value = false;
  } finally {
    historyLoading.value = false;
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'Tidak tersedia';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const kindCopy: Record<ImportKind, { title: string; description: string; fileLabel: string; formatNote: string }> = {
  EXPECTED: {
    title: 'Unggah referensi pesanan masuk',
    description: 'Berkas EXPECTED berisi referensi pesanan masuk dari Erasoft untuk dipakai sebagai dasar penerimaan.',
    fileLabel: 'Berkas JSON referensi pesanan',
    formatNote: 'JSON dengan metadata kind EXPECTED, mode UJI, dan contract proposed-0.1.',
  },
  COMMITMENT: {
    title: 'Unggah jadwal kedatangan supplier',
    description: 'Berkas COMMITMENT berisi janji kedatangan dan komitmen jumlah supplier (INITIAL / CHANGE).',
    fileLabel: 'Berkas JSON jadwal kedatangan',
    formatNote: 'JSON dengan metadata kind COMMITMENT, mode UJI, dan contract proposed-0.1.',
  },
  RECEIVING: {
    title: 'Unggah penerimaan barang',
    description: 'Berkas RECEIVING berisi data penerimaan barang fisik dari gudang.',
    fileLabel: 'Berkas JSON penerimaan barang',
    formatNote: 'JSON dengan metadata kind RECEIVING, mode UJI, dan contract proposed-0.1.',
  },
  STOCK: {
    title: 'Unggah saldo stok',
    description: 'Berkas STOCK berisi snapshot saldo akhir stok (QTY AKHIR) gudang pada cutoff yang sama.',
    fileLabel: 'Berkas JSON saldo stok',
    formatNote: 'JSON dengan metadata kind STOCK, mode UJI, contract proposed-0.1, dan cutoff_id.',
  },
  COUNT: {
    title: 'Unggah hasil stok opname',
    description: 'Berkas COUNT berisi hasil stok opname fisik gudang pada cutoff yang sama.',
    fileLabel: 'Berkas JSON hasil stok opname',
    formatNote: 'JSON dengan metadata kind COUNT, mode UJI, contract proposed-0.1, dan cutoff_id.',
  },
};
const copy = computed(() => kindCopy[props.kind]);

watch(
  () => props.kind,
  () => {
    resetImport();
    fileError.value = '';
    historyItems.value = [];
    historyLoaded.value = false;
    historyError.value = '';
    void loadHistory();
  },
);

watch(
  () => warehouse.value?.id,
  () => {
    void loadHistory();
  },
);

onMounted(() => {
  void loadHistory();
});

useAutoRefresh(() => loadHistory());

</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="isLoading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div>
        <h2 class="text-lg font-semibold text-siris-ink">
          {{ copy.title }}
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          {{ copy.description }}
        </p>
      </div>

      <FileUploadField
        :id="`berkas-${props.kind.toLowerCase()}`"
        :model-value="file"
        :label="copy.fileLabel"
        accept=".json,application/json"
        :format-note="copy.formatNote"
        :error="fileError"
        :disabled="isLoading || unknownPreparation"
        @update:model-value="onFileSelected"
      />

      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-siris-border pt-4">
        <p class="text-xs text-siris-muted">
          Data tetap berada di staging sampai Anda memvalidasi dan melakukan commit.
        </p>
        <button
          type="button"
          class="inline-flex min-h-11 items-center justify-center gap-2 rounded bg-siris-primary px-4 py-2 text-sm font-semibold text-[var(--button-primary-fg)] disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!canStage"
          @click="stageFixture"
        >
          <LoaderCircle
            v-if="busyAction === 'stage'"
            class="h-4 w-4 animate-spin"
          />
          <Upload
            v-else
            class="h-4 w-4"
          />
          {{ busyAction === 'stage' ? 'Menyimpan staging…' : 'Simpan ke staging UJI' }}
        </button>
      </div>

      <dl
        v-if="fixtureMetadata"
        class="grid gap-3 rounded border border-siris-border bg-siris-canvas p-4 text-sm sm:grid-cols-3"
      >
        <div>
          <dt class="text-xs text-siris-muted">
            Sumber data
          </dt>
          <dd class="mt-1 font-medium text-siris-ink">
            {{ fixtureMetadata.source_name }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-siris-muted">
            Referensi sintetis
          </dt>
          <dd class="mt-1 font-medium text-siris-ink">
            {{ fixtureMetadata.source_reference }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-siris-muted">
            Kontrak
          </dt>
          <dd class="mt-1 font-medium text-siris-ink">
            {{ fixtureMetadata.contract_version }}
          </dd>
        </div>
      </dl>
    </section>

    <div
      v-if="errorMessage"
      role="alert"
      class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
    >
      <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" /><span>{{ errorMessage }}</span>
    </div>
    <div
      v-if="successMessage"
      role="status"
      class="flex items-start gap-2 rounded border border-siris-success bg-siris-success-bg p-3 text-sm text-siris-success"
    >
      <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0" /><span>{{ successMessage }}</span>
    </div>
    <div
      v-if="unknownPreparation"
      role="alert"
      class="rounded border border-siris-warning bg-siris-warning-bg p-3 text-sm text-siris-warning"
    >
      Unggah tidak diulang otomatis. Batch STAGED mungkin tertinggal; periksa dengan pengelola sebelum memulai ulang.
    </div>

    <section
      v-if="batch"
      class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wide text-siris-muted">
            Batch aktif
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <span class="font-mono text-sm font-semibold text-siris-ink">{{ shortId('BAT', batch.batch_id) }}</span>
            <span class="rounded border border-siris-info bg-siris-info-bg px-2 py-0.5 text-xs font-semibold text-siris-info">{{ statusLabel(batch.status) }}</span>
          </div>
          <p class="mt-1 text-xs text-siris-muted">
            {{ batch.row_count }} baris<span v-if="batch.source_hash"> · {{ batch.source_hash }}</span>
          </p>
        </div>
      </div>

      <div class="flex flex-col gap-3 border-t border-siris-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-2 rounded bg-siris-primary px-4 py-2 text-sm font-semibold text-[var(--button-primary-fg)] disabled:opacity-50"
            :disabled="isLoading || !canManageBatch"
            @click="validateAndReadPreview"
          >
            <LoaderCircle
              v-if="busyAction === 'validate' || busyAction === 'read'"
              class="h-4 w-4 animate-spin"
            />
            <span v-if="busyAction === 'validate'">Memvalidasi…</span><span v-else-if="busyAction === 'read'">Membaca preview…</span><span v-else>Validasi dan baca preview</span>
          </button>
          <button
            type="button"
            class="min-h-11 rounded border border-siris-border px-4 py-2 text-sm font-semibold text-siris-ink disabled:opacity-50"
            :disabled="isLoading"
            @click="resetImport"
          >
            Impor batch baru
          </button>
        </div>
        <button
          v-if="canCancelBatch"
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-danger px-4 py-2 text-sm font-semibold text-siris-danger disabled:opacity-50 sm:justify-self-end"
          :disabled="isLoading"
          @click="cancelBatch"
        >
          <LoaderCircle
            v-if="busyAction === 'cancel'"
            class="h-4 w-4 animate-spin"
          />
          <XCircle
            v-else
            class="h-4 w-4"
          />
          {{ busyAction === 'cancel' ? 'Membatalkan…' : 'Batalkan batch UJI' }}
        </button>
      </div>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Riwayat batch impor UJI
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Batch yang dibuat oleh akun ini untuk jenis impor dan gudang aktif. Ini bukan riwayat domain inbound atau stok.
          </p>
        </div>
        <button
          type="button"
          class="min-h-11 rounded border border-siris-border px-4 text-sm font-semibold text-siris-ink disabled:opacity-50"
          :disabled="historyLoading"
          @click="loadHistory"
        >
          {{ historyLoading ? 'Memuat…' : 'Muat riwayat batch' }}
        </button>
      </header>
      <div
        v-if="historyError"
        role="alert"
        class="rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        {{ historyError }}
      </div>
      <div
        v-else-if="historyLoading && !historyLoaded"
        role="status"
        class="flex items-center gap-2 text-sm text-siris-muted"
      >
        <LoaderCircle class="h-4 w-4 animate-spin" /> Memuat riwayat dari PostgreSQL UJI…
      </div>
      <div
        v-else-if="historyLoaded && historyItems.length === 0"
        role="status"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        Belum ada batch impor untuk filter ini.
      </div>
      <div
        v-else-if="historyItems.length"
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Riwayat batch impor tersimpan
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase tracking-wide text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Dibuat
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Referensi UJI
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Status batch
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Validasi
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                ID batch
              </th>
              <th
                scope="col"
                class="px-4 py-3 text-right font-semibold"
              >
                Aksi
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in historyItems"
              :key="item.batch_id"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="whitespace-nowrap px-4 py-3 text-siris-ink">
                {{ formatDateTime(item.created_at) }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ item.source_reference }}
              </td>
              <td class="px-4 py-3 tabular-nums text-siris-ink">
                {{ item.row_count }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ statusLabel(item.status) }}
              </td>
              <td class="px-4 py-3 text-siris-muted">
                {{ previewStateLabel(item.preview_state) }}
              </td>
              <td
                class="px-4 py-3 font-mono text-xs text-siris-ink"
                :title="item.batch_id"
              >
                {{ shortId('BAT', item.batch_id) }}
              </td>
              <td class="px-4 py-3 text-right">
                <button
                  type="button"
                  class="inline-flex min-h-9 items-center rounded border border-siris-border px-3 text-xs font-semibold text-siris-ink transition-colors hover:bg-siris-card disabled:opacity-50"
                  :disabled="isLoading || !['STAGED', 'PREVIEW_READY', 'INVALID'].includes(item.status)"
                  @click="openStagedBatch(item)"
                >
                  {{ item.preview_state ? 'Buka preview' : 'Lanjutkan' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section
      v-if="preview"
      class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
      aria-live="polite"
    >
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Preview tersimpan
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Status kontrak masih belum final; preview bukan persetujuan untuk commit.
          </p>
        </div>
        <span
          class="rounded border px-3 py-1 text-sm font-bold"
          :class="preview.status === 'VALID' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-danger bg-siris-danger-bg text-siris-danger'"
        >{{ statusLabel(preview.status) }}</span>
      </header>
      <div class="grid gap-3 sm:grid-cols-4">
        <div class="rounded bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Baris
          </div>
          <strong class="mt-1 block text-lg text-siris-ink">{{ preview.row_count }}</strong>
        </div>
        <div class="rounded bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Error
          </div>
          <strong class="mt-1 block text-lg text-siris-ink">{{ preview.error_count }}</strong>
        </div>
        <div class="rounded bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Warning
          </div>
          <strong class="mt-1 block text-lg text-siris-ink">{{ preview.warning_count }}</strong>
        </div>
        <div class="rounded bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Kedaluwarsa
          </div>
          <strong class="mt-1 block text-sm text-siris-ink">{{ formatDateTime(preview.preview_expires_at) }}</strong>
        </div>
      </div>
      <div class="grid gap-2 sm:grid-cols-2">
        <p class="flex items-start gap-2 rounded border border-siris-warning bg-siris-warning-bg p-3 text-xs text-siris-warning">
          <TriangleAlert class="h-4 w-4 shrink-0" />Revisi referensi: {{ readinessLabel(preview.reference_revision_status) }}.
        </p>
        <p class="flex items-start gap-2 rounded border border-siris-warning bg-siris-warning-bg p-3 text-xs text-siris-warning">
          <CircleHelp class="h-4 w-4 shrink-0" />Audit event: {{ readinessLabel(preview.audit_event_status) }}.
        </p>
      </div>
      <div
        v-if="displayedIssues.length"
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Daftar error dan warning validasi
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase tracking-wide text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Tingkat
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Kode
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Pesan
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="issue in displayedIssues"
              :key="issue.id"
              class="border-t border-siris-border"
            >
              <td class="px-4 py-3 font-semibold text-siris-ink">
                {{ issueSeverityLabel(issue.severity) }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ (issue.rowNumbers ?? issue.row_numbers ?? []).join(', ') || '—' }}
              </td>
              <td class="px-4 py-3 font-mono text-xs text-siris-ink">
                {{ issue.code }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ issue.message }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-else
        class="rounded border border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Tidak ada diagnostic pada preview ini.
      </p>
      <StockBalancePreview
        v-if="props.kind === 'STOCK'"
        :rows="stockPreviewRows"
        :cutoff="stockPreviewCutoff"
        mode="UJI"
        :row-count="preview.row_count"
        title="Preview saldo stok tersimpan"
      />
      <div
        v-if="preview.normalized_rows.length && props.kind !== 'STOCK'"
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Baris data ternormalisasi
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase tracking-wide text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                v-for="key in normalizedColumns"
                :key="key"
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                {{ key }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in preview.normalized_rows"
              :key="row.row_number"
              class="border-t border-siris-border"
            >
              <td class="px-4 py-3 text-siris-ink">
                {{ row.row_number }}
              </td>
              <td
                v-for="key in normalizedColumns"
                :key="key"
                class="px-4 py-3 text-siris-ink"
              >
                {{ formatValue(row.normalized[key]) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-siris-border pt-4">
        <p class="max-w-xl text-xs text-siris-muted">
          Commit: {{ preview.commit_enabled ? 'tersedia' : 'dinonaktifkan' }}. Commit menulis domain UJI,
          mengubah status batch menjadi COMMITTED, dan mencatat audit append-only.
        </p>
        <button
          v-if="canCommit"
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded bg-siris-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
          :disabled="isLoading"
          @click="commitBatch"
        >
          <LoaderCircle
            v-if="busyAction === 'commit'"
            class="h-4 w-4 animate-spin"
          />
          <CheckCircle2
            v-else
            class="h-4 w-4"
          />
          Commit batch UJI
        </button>
      </div>
    </section>
  </div>
</template>
