<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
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
  shortId,
} from '../../shared/display/format';

interface StockLine { id: string; material_code: string; material_name: string | null; uom: string; system_quantity: string }
interface Snapshot { id: string; cutoff_id: string; created_at: string; lines: StockLine[] }
interface EvidenceMeta {
  evidence_id: string; stock_line_id: string; file_name: string;
  size_bytes: number; media_type: string;
}
interface EvidenceListItem {
  evidence_id: string;
  file_name: string;
  media_type: string;
  size_bytes: number;
  created_at: string;
  uploaded_by: string | null;
  material_code: string | null;
  material_name: string | null;
  uom: string | null;
  stock_line_id: string;
  warehouse_id: string;
  warehouse_code: string;
}
interface EvidenceListResponse {
  items: EvidenceListItem[];
  data_status: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const canUpload = computed(() => canPerformAction(sessionStore.state.role, 'UC-11', 'upload_evidence', sessionStore.state.mode));
const canDownload = computed(() => canPerformAction(sessionStore.state.role, 'UC-11', 'download_evidence', sessionStore.state.mode));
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

const lines = computed(() => snapshots.value.flatMap((snapshot) => snapshot.lines.map((line) => ({
  ...line, snapshotId: snapshot.id,
}))));

const totals = computed(() => ({
  files: evidenceItems.value.length,
  size: evidenceItems.value.reduce((sum, item) => sum + item.size_bytes, 0),
}));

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

async function loadEvidence() {
  if (!warehouseId.value) return;
  listLoading.value = true;
  try {
    const response = await apiClient.get<EvidenceListResponse>('/evidence', {
      params: { warehouse_id: warehouseId.value, limit: 50 },
      responseFormat: 'envelope',
    });
    evidenceItems.value = response.data.items;
  } catch (cause) {
    evidenceItems.value = [];
    error.value = messageFor(cause);
  } finally {
    listLoading.value = false;
  }
}

async function loadTargets() {
  if (!warehouseId.value || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ items: Snapshot[] }>('/inventory/snapshots', {
      params: { warehouse_id: warehouseId.value, mode: 'UJI' }, responseFormat: 'envelope',
    });
    snapshots.value = response.data.items;
    selectedLineId.value = lines.value[0]?.id ?? '';
  } catch (cause) {
    snapshots.value = [];
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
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
  uploading.value = true;
  error.value = '';
  message.value = '';
  try {
    const form = new FormData();
    form.append('stock_line_id', selectedLineId.value);
    form.append('file', file);
    const response = await apiClient.post<EvidenceMeta>('/evidence', form, {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      responseFormat: 'envelope',
    });
    evidence.value = response.data;
    message.value = `Bukti kartu stok ${shortId('EV', response.data.evidence_id)} tersimpan.`;
    selectedFile.value = null;
    fileError.value = '';
    await loadEvidence();
  } catch (cause) {
    evidence.value = null;
    error.value = messageFor(cause);
  } finally {
    uploading.value = false;
  }
}

async function download(evidenceId: string, fileName: string) {
  if (!canDownload.value) return;
  try {
    const blob = await apiClient.getBlob(`/evidence/${evidenceId}/content`);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  } catch (cause) {
    error.value = messageFor(cause);
  }
}

watch(warehouseId, () => { evidence.value = null; void reloadAll(); });
onMounted(() => { void reloadAll(); });
</script>

<template>
  <div
    class="mx-auto w-full max-w-6xl space-y-6"
    :aria-busy="loading || uploading || listLoading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-11</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">MODE UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Bukti Kartu Stok
          </h2>
          <p class="mt-1 max-w-2xl text-sm text-siris-muted">
            Unggah dan telusuri dokumen pendukung untuk setiap data stok.
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
          :disabled="loading || listLoading"
          @click="reloadAll"
        >
          <LoaderCircle
            v-if="loading || listLoading"
            class="h-4 w-4 animate-spin"
          />
          <RefreshCw
            v-else
            class="h-4 w-4"
          />
          {{ loading || listLoading ? 'Memuat…' : 'Muat ulang' }}
        </button>
      </header>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>

      <div
        v-if="!canUpload"
        role="status"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Role ini tidak berhak mengunggah bukti kartu stok. Daftar bukti tetap dapat ditelusuri.
      </div>
      <template v-else>
        <div
          v-if="lines.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
        >
          Belum ada baris stok tersimpan. Impor dan commit saldo stok terlebih dahulu.
        </div>
        <div
          v-else
          class="grid gap-4 md:grid-cols-2"
        >
          <label class="block text-sm">
            <span class="font-medium text-siris-ink">Pilih Data Stok</span>
            <select
              v-model="selectedLineId"
              class="mt-1 min-h-11 w-full rounded border border-siris-border bg-siris-canvas px-3"
            >
              <option
                v-for="line in lines"
                :key="line.id"
                :value="line.id"
              >
                {{ compactDisplayId(line.material_code) }} · {{ line.material_name ?? '—' }} · {{ formatQuantity(line.system_quantity, line.uom) }}
              </option>
            </select>
          </label>
          <FileUploadField
            :model-value="selectedFile"
            :label="'Berkas sumber'"
            accept="application/pdf,image/jpeg,image/png"
            :max-bytes="5 * 1024 * 1024"
            format-note="PDF, JPEG, atau PNG. Maksimal 5 MB."
            hint="Tarik berkas ke sini atau pilih dari perangkat."
            :error="fileError"
            :disabled="uploading"
            @update:model-value="(selected: File | null) => { selectedFile = selected; fileError = ''; }"
          />
        </div>
        <button
          v-if="lines.length > 0"
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded bg-siris-primary px-4 py-2 text-sm font-semibold text-[var(--button-primary-fg)] disabled:opacity-50"
          :disabled="uploading"
          @click="upload"
        >
          <LoaderCircle
            v-if="uploading"
            class="h-4 w-4 animate-spin"
          />
          <Upload
            v-else
            class="h-4 w-4"
          />
          {{ uploading ? 'Mengunggah…' : 'Unggah Bukti' }}
        </button>
      </template>

      <p
        v-if="message"
        role="status"
        class="rounded border border-siris-success bg-siris-success-bg p-3 text-sm text-siris-success"
      >
        {{ message }}
      </p>

      <div
        v-if="evidence"
        class="space-y-2 rounded border border-siris-border bg-siris-canvas p-3 text-sm"
      >
        <h3 class="font-semibold text-siris-ink">
          Bukti terakhir diunggah
        </h3>
        <p>Nomor bukti: <span class="font-mono text-xs">{{ shortId('EV', evidence.evidence_id) }}</span></p>
        <p>Baris stok: <span class="font-mono text-xs">{{ shortId('STK', evidence.stock_line_id) }}</span></p>
        <p>Nama file: {{ evidence.file_name }}</p>
        <p>Ukuran: {{ formatBytes(evidence.size_bytes) }} · Tipe: {{ evidence.media_type }}</p>
        <button
          type="button"
          class="min-h-9 rounded border border-siris-border px-3 text-xs font-semibold disabled:opacity-50"
          :disabled="!canDownload"
          @click="download(evidence.evidence_id, evidence.file_name)"
        >
          Unduh bukti
        </button>
      </div>

      <dl class="grid gap-3 text-sm sm:grid-cols-3">
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Bukti tersimpan
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ totals.files }}
          </dd>
        </div>
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Total ukuran
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ formatBytes(totals.size) }}
          </dd>
        </div>
        <div class="rounded bg-siris-canvas p-3">
          <dt class="text-xs text-siris-muted">
            Gudang sesi
          </dt>
          <dd class="mt-1 text-lg font-semibold">
            {{ sessionStore.activeWarehouse.value?.code ?? '—' }}
          </dd>
        </div>
      </dl>

      <div
        v-if="listLoading && evidenceItems.length === 0"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Memuat daftar bukti kartu stok…
      </div>
      <div
        v-else-if="evidenceItems.length === 0"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        <FileText class="mx-auto mb-2 h-6 w-6 text-siris-muted" />
        Belum ada bukti kartu stok tersimpan pada gudang ini.
      </div>
      <div
        v-else
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Daftar bukti kartu stok UJI
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Nomor bukti
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Waktu unggah
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Pengguna
              </th>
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
                Nama file
              </th>
              <th
                scope="col"
                class="px-3 py-2 text-right"
              >
                Ukuran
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
              v-for="item in evidenceItems"
              :key="item.evidence_id"
              class="border-t border-siris-border align-top"
            >
              <td
                class="px-3 py-2 font-mono text-xs"
                :title="item.evidence_id"
              >
                {{ shortId('EV', item.evidence_id) }}
              </td>
              <td class="px-3 py-2 whitespace-nowrap">
                {{ formatDateTime(item.created_at) }}
              </td>
              <td class="px-3 py-2">
                {{ item.uploaded_by ?? 'Tidak tercatat' }}
              </td>
              <td class="px-3 py-2">
                <div class="font-medium">
                  {{ item.material_code ?? '—' }}
                </div>
                <div class="text-xs text-siris-muted">
                  {{ item.material_name ?? '—' }}<span v-if="item.uom"> · {{ item.uom }}</span>
                </div>
              </td>
              <td class="px-3 py-2">
                {{ item.file_name }}
              </td>
              <td class="px-3 py-2 text-right tabular-nums">
                {{ formatBytes(item.size_bytes) }}
              </td>
              <td class="px-3 py-2">
                <button
                  type="button"
                  class="min-h-9 rounded border border-siris-border px-3 text-xs font-semibold disabled:opacity-50"
                  :disabled="!canDownload"
                  @click="download(item.evidence_id, item.file_name)"
                >
                  Unduh
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
