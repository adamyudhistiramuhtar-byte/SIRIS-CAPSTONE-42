<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertCircle, GitCompare, LoaderCircle } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { canPerformAction } from '../../shared/access/access-matrix';
import {
  formatDateTime,
  formatQuantity,
  formatSignedQuantity,
  reconciliationStatusLabel,
  shortId,
} from '../../shared/display/format';

interface ReconciliationLine {
  material_id: string;
  material_code?: string | null;
  material_name?: string | null;
  status: string;
  variance: string | null;
  system_quantity: string | null;
  physical_quantity: string | null;
  stock_uom: string | null;
  count_uom: string | null;
}
interface ReconciliationOk {
  ok: true;
  rule_version: string;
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
  cutoff_id: string;
  open_decisions: string[];
}
type Response = (ReconciliationOk | ReconciliationFail) & ReconciliationResponse;

interface SnapshotOption { id: string; cutoff_id: string; created_at: string }
interface CountSessionOption { id: string; cutoff_id: string; created_at: string; line_count: number }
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
interface RunDetail extends RunSummary { run_id: string; lines: RunLine[] }

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<Response | null>(null);
const loading = ref(false);
const error = ref('');
const snapshots = ref<SnapshotOption[]>([]);
const countSessions = ref<CountSessionOption[]>([]);
const selectedSnapshotId = ref('');
const selectedCountId = ref('');
const optionsLoading = ref(false);
const creating = ref(false);
const createMessage = ref('');
const historyLoading = ref(false);
const history = ref<RunSummary[]>([]);
const selectedRun = ref<RunDetail | null>(null);
const historyMessage = ref('');
const canRun = computed(() => canPerformAction(sessionStore.state.role, 'UC-12', 'run_reconciliation', sessionStore.state.mode));
const canHistory = computed(() => canPerformAction(sessionStore.state.role, 'UC-13', 'view', sessionStore.state.mode));

async function loadOptions() {
  if (!canRun.value || !warehouseId.value || optionsLoading.value) return;
  optionsLoading.value = true;
  createMessage.value = '';
  try {
    const [snapshotResponse, countResponse] = await Promise.all([
      apiClient.get<{ items: SnapshotOption[] }>('/inventory/snapshots', {
        params: { warehouse_id: warehouseId.value, mode: 'UJI' }, responseFormat: 'envelope',
      }),
      apiClient.get<{ items: CountSessionOption[] }>('/inventory/count-sessions', {
        params: { warehouse_id: warehouseId.value, mode: 'UJI' }, responseFormat: 'envelope',
      }),
    ]);
    snapshots.value = snapshotResponse.data.items;
    countSessions.value = countResponse.data.items;
    selectedSnapshotId.value = snapshots.value[0]?.id ?? '';
    selectedCountId.value = countSessions.value[0]?.id ?? '';
  } catch (cause) {
    createMessage.value = messageFor(cause);
  } finally {
    optionsLoading.value = false;
  }
}

async function createRun() {
  if (!canRun.value || !warehouseId.value || creating.value) return;
  if (!selectedSnapshotId.value || !selectedCountId.value) {
    createMessage.value = 'Pilih satu snapshot stok dan satu sesi hitung pada cutoff yang sama.';
    return;
  }
  creating.value = true;
  createMessage.value = '';
  try {
    const response = await apiClient.post<{ run_id: string; replayed?: boolean }>('/inventory/reconciliations', {
      stock_snapshot_id: selectedSnapshotId.value,
      count_session_id: selectedCountId.value,
    }, {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      responseFormat: 'envelope',
    });
    createMessage.value = response.data.replayed
      ? `Run rekonsiliasi ${shortId('RUN', response.data.run_id)} sudah tersimpan sebelumnya (replay).`
      : `Run rekonsiliasi ${shortId('RUN', response.data.run_id)} tersimpan.`;
    await loadHistory();
  } catch (cause) {
    createMessage.value = messageFor(cause);
  } finally {
    creating.value = false;
  }
}

async function loadHistory() {
  if (!canHistory.value || !warehouseId.value || historyLoading.value) return;
  historyLoading.value = true;
  historyMessage.value = '';
  try {
    const response = await apiClient.get<{ items: RunSummary[] }>('/inventory/reconciliations', {
      params: { warehouse_id: warehouseId.value, mode: 'UJI', limit: 20 }, responseFormat: 'envelope',
    });
    history.value = response.data.items;
    selectedRun.value = null;
  } catch (cause) {
    historyMessage.value = messageFor(cause);
  } finally {
    historyLoading.value = false;
  }
}

async function openRun(runId: string) {
  if (!canHistory.value) return;
  historyMessage.value = '';
  try {
    const response = await apiClient.get<RunDetail>(`/inventory/reconciliations/${runId}`, {
      params: { limit: 200 }, responseFormat: 'envelope',
    });
    selectedRun.value = response.data;
  } catch (cause) {
    historyMessage.value = messageFor(cause);
  }
}

const lines = computed<ReconciliationLine[]>(() => (data.value && data.value.ok ? data.value.lines : []));
const summary = computed(() => {
  const counts: Record<string, number> = {};
  for (const line of lines.value) counts[line.status] = (counts[line.status] ?? 0) + 1;
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => ({ status, count }));
});

const SOURCE_LABELS: Record<string, string> = {
  UJI_DOMAIN: 'Data UJI tersimpan',
  UJI_FIXTURE: 'Fixture UJI',
};

function sourceLabel(status: string): string {
  return SOURCE_LABELS[status] ?? status;
}

function materialLabel(line: { material_id: string; material_code?: string | null; material_name?: string | null }): string {
  return line.material_code ?? shortId('MAT', line.material_id);
}

function materialCaption(line: { material_id: string; material_code?: string | null; material_name?: string | null }): string | null {
  if (!line.material_name) return null;
  return line.material_name;
}

function uomLabel(line: ReconciliationLine): string {
  return line.count_uom ?? line.stock_uom ?? '—';
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError) {
    if (errorValue.statusCode === 403) return 'Akses rekonsiliasi ditolak untuk role atau gudang sesi ini.';
    if (errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat pratinjau rekonsiliasi.';
    if (errorValue.code === 'SOURCE_REQUIRED') return `${errorValue.message} Lengkapi master material UJI terlebih dahulu.`;
    return `${errorValue.message} (kode ${errorValue.code})`;
  }
  return 'Pratinjau rekonsiliasi UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function loadPreview() {
  if (!canPerformAction(sessionStore.state.role, 'UC-12', 'view', sessionStore.state.mode)) {
    error.value = 'Role ini tidak berhak melihat pratinjau rekonsiliasi.';
    return;
  }
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<Response>('/inventory/reconciliation', {
      params: { warehouse_id: warehouseId.value },
      responseFormat: 'envelope',
    });
    data.value = response.data;
  } catch (cause) {
    data.value = null;
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div
    class="mx-auto w-full max-w-6xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-12</span>
            <span class="rounded border border-siris-border-strong bg-siris-canvas px-2 py-0.5 text-xs font-semibold text-siris-ink">Pratinjau (UJI)</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">MODE UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Rekonsiliasi Stok
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Membandingkan satu snapshot stok sistem dengan satu sesi hitung fisik pada cutoff yang sama.
            Pratinjau ini dimuat on-demand dari data UJI dan tidak memilih run terbaru secara otomatis.
            Untuk menyimpan hasil sebagai run, gunakan bagian <em>Buat Rekonsiliasi Tersimpan</em> di bawah.
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded bg-siris-primary px-4 py-2 text-sm font-semibold text-[var(--button-primary-fg)] disabled:opacity-50"
          :disabled="loading"
          @click="loadPreview"
        >
          <LoaderCircle
            v-if="loading"
            class="h-4 w-4 animate-spin"
          />
          <GitCompare
            v-else
            class="h-4 w-4"
          />
          {{ loading ? 'Memuat…' : 'Muat pratinjau rekonsiliasi' }}
        </button>
      </header>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>

      <p
        v-if="!data && !error && !loading"
        role="status"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Belum ada hasil. Muat pratinjau untuk melihat perbandingan pada data UJI.
      </p>

      <template v-if="data">
        <div
          v-if="!data.ok"
          role="alert"
          class="rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
        >
          Rekonsiliasi ditolak engine dengan kode <strong>{{ data.code }}</strong>
          <span v-if="data.material_id"> pada material <span class="font-mono">{{ shortId('MAT', data.material_id) }}</span></span>. Tidak ada angka yang ditampilkan.
        </div>

        <template v-else>
          <dl class="grid gap-3 text-sm sm:grid-cols-3">
            <div class="rounded bg-siris-canvas p-3">
              <dt class="text-xs text-siris-muted">
                Versi aturan
              </dt>
              <dd class="mt-1 font-medium">
                {{ data.rule_version }}
              </dd>
            </div>
            <div class="rounded bg-siris-canvas p-3">
              <dt class="text-xs text-siris-muted">
                Cutoff
              </dt>
              <dd
                class="mt-1 font-mono text-xs"
                :title="data.cutoff_id"
              >
                {{ shortId('CUT', data.cutoff_id) }}
              </dd>
            </div>
            <div class="rounded bg-siris-canvas p-3">
              <dt class="text-xs text-siris-muted">
                Sumber
              </dt>
              <dd class="mt-1 font-medium">
                {{ sourceLabel(data.source_status) }}
              </dd>
            </div>
          </dl>

          <div class="flex flex-wrap gap-2">
            <span
              v-for="item in summary"
              :key="item.status"
              class="rounded border border-siris-border bg-siris-canvas px-3 py-1 text-xs font-semibold text-siris-ink"
            >{{ reconciliationStatusLabel(item.status) }}: {{ item.count }}</span>
          </div>

          <div
            v-if="lines.length === 0"
            role="status"
            class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
          >
            Tidak ada pasangan material untuk dibandingkan pada data ini.
          </div>
          <div
            v-else
            class="overflow-x-auto rounded border border-siris-border"
          >
            <table class="min-w-full text-left text-sm">
              <caption class="sr-only">
                Baris hasil rekonsiliasi UJI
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
                    Status
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Sistem
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Fisik
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Selisih
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Satuan
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="line in lines"
                  :key="line.material_id"
                  class="border-t border-siris-border"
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
        </template>

        <section class="space-y-2">
          <h2 class="text-sm font-semibold text-siris-ink">
            Keputusan yang masih terbuka
          </h2>
          <ul class="list-inside list-disc space-y-1 rounded border border-siris-warning bg-siris-warning-bg p-3 text-xs text-siris-warning">
            <li
              v-for="decision in data.open_decisions"
              :key="decision"
            >
              {{ decision }}
            </li>
          </ul>
        </section>
      </template>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header>
        <div class="flex items-center gap-2">
          <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-12</span>
          <span class="rounded border border-siris-border-strong bg-siris-canvas px-2 py-0.5 text-xs font-semibold text-siris-ink">Eksekusi tersimpan (UJI)</span>
        </div>
        <h2 class="mt-3 text-xl font-semibold text-siris-ink">
          Buat Rekonsiliasi Tersimpan
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          Menjalankan rekonsiliasi atas satu snapshot stok dan satu sesi hitung pada cutoff yang sama,
          lalu menyimpan run, lines, dan jejak audit. Gunakan Idempotency-Key baru untuk setiap eksekusi.
        </p>
      </header>
      <div
        v-if="!canRun"
        role="status"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Role ini tidak berhak menjalankan rekonsiliasi.
      </div>
      <template v-else>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
          :disabled="optionsLoading"
          @click="loadOptions"
        >
          {{ optionsLoading ? 'Memuat opsi…' : 'Muat snapshot dan sesi hitung' }}
        </button>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="text-sm">
            <span class="font-medium text-siris-ink">Snapshot stok</span>
            <select
              v-model="selectedSnapshotId"
              class="mt-1 w-full rounded border border-siris-border bg-siris-canvas px-3 py-2"
            >
              <option value="">
                Pilih snapshot
              </option>
              <option
                v-for="item in snapshots"
                :key="item.id"
                :value="item.id"
                :title="item.id"
              >
                {{ shortId('SNP', item.id) }} · cutoff {{ shortId('CUT', item.cutoff_id) }}
              </option>
            </select>
          </label>
          <label class="text-sm">
            <span class="font-medium text-siris-ink">Sesi hitung</span>
            <select
              v-model="selectedCountId"
              class="mt-1 w-full rounded border border-siris-border bg-siris-canvas px-3 py-2"
            >
              <option value="">
                Pilih sesi hitung
              </option>
              <option
                v-for="item in countSessions"
                :key="item.id"
                :value="item.id"
                :title="item.id"
              >
                {{ shortId('SES', item.id) }} · {{ item.line_count }} baris · cutoff {{ shortId('CUT', item.cutoff_id) }}
              </option>
            </select>
          </label>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded bg-siris-primary px-4 py-2 text-sm font-semibold text-[var(--button-primary-fg)] disabled:opacity-50"
          :disabled="creating"
          @click="createRun"
        >
          {{ creating ? 'Menyimpan…' : 'Jalankan dan simpan rekonsiliasi' }}
        </button>
        <p
          v-if="createMessage"
          role="status"
          class="rounded border border-siris-border bg-siris-canvas p-3 text-sm text-siris-ink"
        >
          {{ createMessage }}
        </p>
      </template>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header>
        <div class="flex items-center gap-2">
          <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-13</span>
          <span class="rounded border border-siris-border-strong bg-siris-canvas px-2 py-0.5 text-xs font-semibold text-siris-ink">Riwayat (UJI)</span>
        </div>
        <h2 class="mt-3 text-xl font-semibold text-siris-ink">
          Riwayat Rekonsiliasi
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          Menampilkan run rekonsiliasi tersimpan untuk gudang sesi, tanpa menghapus histori.
        </p>
      </header>
      <button
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
        :disabled="!canHistory || historyLoading"
        @click="loadHistory"
      >
        {{ historyLoading ? 'Memuat riwayat…' : 'Muat riwayat rekonsiliasi' }}
      </button>
      <p
        v-if="historyMessage"
        role="alert"
        class="rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        {{ historyMessage }}
      </p>
      <div
        v-if="history.length === 0"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Belum ada run rekonsiliasi tersimpan pada gudang ini.
      </div>
      <ul
        v-else
        class="divide-y divide-siris-border rounded border border-siris-border"
      >
        <li
          v-for="run in history"
          :key="run.id"
          class="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
        >
          <span
            class="font-mono text-xs"
            :title="run.id"
          >{{ shortId('RUN', run.id) }}</span>
          <span class="text-xs text-siris-muted">{{ formatDateTime(run.created_at) }}</span>
          <span class="text-xs text-siris-muted">{{ run.rule_version }}</span>
          <button
            type="button"
            class="rounded border border-siris-border px-3 py-1 text-xs font-semibold"
            @click="openRun(run.id)"
          >
            Lihat rincian
          </button>
        </li>
      </ul>
      <div
        v-if="selectedRun"
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Lines run rekonsiliasi tersimpan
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
                Status
              </th>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Selisih
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="line in selectedRun.lines"
              :key="line.material_id"
              class="border-t border-siris-border"
            >
              <td class="px-3 py-2">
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
              <td class="px-3 py-2 font-semibold">
                {{ reconciliationStatusLabel(line.status) }}
              </td>
              <td class="px-3 py-2">
                {{ line.variance === null ? '—' : formatSignedQuantity(line.variance) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
