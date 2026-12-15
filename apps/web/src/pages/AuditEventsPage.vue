<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';
import {
  actionLabel,
  formatDateTime,
  moduleLabel,
  outcomeLabel,
  shortId,
} from '../shared/display/format';

interface AuditEvent {
  id: string;
  actor_id: string | null;
  warehouse_id: string | null;
  batch_id: string | null;
  mode: 'UJI' | null;
  action: string;
  outcome: string;
  correlation_id: string;
  context_safe: Record<string, string | number | boolean | null>;
  created_at: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const events = ref<AuditEvent[]>([]);
const action = ref('');
const outcome = ref<'SUCCESS' | 'FAILURE' | 'CANCELLED' | 'DENIED' | ''>('');
const batchId = ref('');
const correlationId = ref('');
const loading = ref(false);
const error = ref('');
const hasMore = ref(false);
const nextOffset = ref<number | null>(null);

function messageFor(errorValue: unknown) {
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 403) return 'Akses riwayat aktivitas sistem ditolak untuk role atau gudang sesi ini.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat riwayat aktivitas sistem.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 400) return 'Filter riwayat aktivitas tidak valid. Periksa format UUID pada ID batch atau Correlation ID, lalu coba kembali.';
  return 'Riwayat aktivitas sistem UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function loadEvents(append = false) {
  if (!warehouseId.value) {
    events.value = [];
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ events: AuditEvent[]; has_more: boolean; next_offset: number | null }>('/audit/events', {
      params: {
        warehouse_id: warehouseId.value,
        action: action.value || undefined,
        outcome: outcome.value || undefined,
        batch_id: batchId.value.trim() || undefined,
        correlation_id: correlationId.value.trim() || undefined,
        limit: 50,
        offset: append ? nextOffset.value ?? 0 : 0,
      },
      responseFormat: 'envelope',
    });
    events.value = append ? [...events.value, ...response.data.events] : response.data.events;
    hasMore.value = response.data.has_more;
    nextOffset.value = response.data.next_offset;
  } catch (cause) {
    if (!append) events.value = [];
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}

function actorLabel(actorId: string | null): string {
  if (!actorId) return 'Tidak tersedia';
  return shortId('USR', actorId);
}

const CONTEXT_LABELS: Record<string, string> = {
  warehouse_id: 'Gudang',
  batch_id: 'Batch',
  run_id: 'Run rekonsiliasi',
  evidence_id: 'Bukti',
  stock_line_id: 'Baris stok',
  stock_snapshot_id: 'Snapshot stok',
  count_session_id: 'Sesi hitung',
  notification_count: 'Jumlah pemberitahuan',
  row_count: 'Jumlah baris',
  line_count: 'Jumlah baris rekonsiliasi',
  evidence_count: 'Jumlah bukti',
  event_count: 'Jumlah event',
  removed_objects: 'Objek dibersihkan',
  failure_code: 'Kode kegagalan',
  source_status: 'Status sumber',
  mode: 'Mode',
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function contextValueLabel(key: string, value: string | number | boolean | null): string {
  if (value === null) return '—';
  const text = String(value);
  if (UUID_PATTERN.test(text)) {
    if (key === 'batch_id') return shortId('BAT', text);
    if (key === 'run_id') return shortId('RUN', text);
    if (key === 'evidence_id') return shortId('EV', text);
    if (key === 'warehouse_id') return shortId('WHS', text);
    if (key === 'stock_line_id') return shortId('STK', text);
    return shortId('ID', text);
  }
  return text;
}

function safeContext(event: AuditEvent): string {
  return Object.entries(event.context_safe)
    .map(([key, value]) => `${CONTEXT_LABELS[key] ?? key}: ${contextValueLabel(key, value)}`)
    .join(' · ');
}

function referenceLabel(event: AuditEvent): string {
  if (event.batch_id) return shortId('BAT', event.batch_id);
  const runId = event.context_safe.run_id;
  if (typeof runId === 'string') return shortId('RUN', runId);
  const evidenceId = event.context_safe.evidence_id;
  if (typeof evidenceId === 'string') return shortId('EV', evidenceId);
  return shortId('REF', event.correlation_id);
}

function outcomeClass(outcome: string): string {
  if (outcome === 'SUCCESS') return 'border-siris-success bg-siris-success-bg text-siris-success';
  if (outcome === 'CANCELLED') return 'border-siris-info bg-siris-info-bg text-siris-info';
  return 'border-siris-danger bg-siris-danger-bg text-siris-danger';
}

watch(warehouseId, () => { void loadEvents(); });
onMounted(() => { void loadEvents(); });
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
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-15</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">MODE UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Riwayat Aktivitas Sistem
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Catatan aktivitas impor, rekonsiliasi, bukti kartu stok, dan pembacaan data UJI yang
            tersimpan. Tampilan ini hanya membaca event untuk gudang aktif dan tidak menampilkan
            berkas sumber.
          </p>
        </div>
        <ShieldCheck
          class="h-6 w-6 text-siris-primary"
          aria-hidden="true"
        />
      </header>

      <div class="flex flex-wrap items-end gap-3">
        <label class="text-sm font-medium text-siris-ink">
          Jenis event
          <select
            v-model="action"
            class="mt-1 block min-h-11 rounded border border-siris-border bg-siris-card px-3"
          >
            <option value="">Semua aktivitas</option>
            <option value="import.stage">Simpan staging impor</option>
            <option value="import.validate">Validasi impor</option>
            <option value="import.commit">Simpan data impor</option>
            <option value="import.cancel">Batalkan impor</option>
            <option value="import.recovery">Pemulihan impor</option>
            <option value="notification.read">Buka pemberitahuan pesanan masuk</option>
            <option value="work_order.read">Buka kebutuhan material work order</option>
            <option value="evidence.create">Unggah bukti kartu stok</option>
            <option value="evidence.read">Buka daftar bukti kartu stok</option>
            <option value="evidence.cleanup">Bersihkan bukti kartu stok</option>
            <option value="reconciliation.preview">Pratinjau rekonsiliasi</option>
            <option value="reconciliation.create">Buat rekonsiliasi</option>
            <option value="audit.lineage.read">Buka lineage audit</option>
            <option value="IMPORT_STAGED">Staging impor (format lama)</option>
            <option value="IMPORT_VALIDATED">Validasi impor (format lama)</option>
            <option value="IMPORT_COMMITTED">Simpan data impor (format lama)</option>
            <option value="IMPORT_CANCELLED">Batalkan impor (format lama)</option>
          </select>
        </label>
        <label class="text-sm font-medium text-siris-ink">
          Hasil
          <select
            v-model="outcome"
            class="mt-1 block min-h-11 rounded border border-siris-border bg-siris-card px-3"
          >
            <option value="">Semua hasil</option>
            <option value="SUCCESS">Berhasil</option>
            <option value="FAILURE">Gagal</option>
            <option value="CANCELLED">Dibatalkan</option>
            <option value="DENIED">Ditolak</option>
          </select>
        </label>
        <label class="min-w-56 flex-1 text-sm font-medium text-siris-ink">
          ID batch
          <input
            v-model="batchId"
            class="mt-1 block min-h-11 w-full rounded border border-siris-border px-3 font-mono text-xs"
            placeholder="UUID batch (opsional)"
          >
        </label>
        <label class="min-w-56 flex-1 text-sm font-medium text-siris-ink">
          Correlation ID
          <input
            v-model="correlationId"
            class="mt-1 block min-h-11 w-full rounded border border-siris-border px-3 font-mono text-xs"
            placeholder="Filter menggunakan UUID"
          >
        </label>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
          :disabled="loading"
          @click="loadEvents()"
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
      </div>

      <p class="text-xs text-siris-muted">
        Filter yang didukung API audit UJI: aktivitas, hasil, ID batch, dan Correlation ID.
        Filter periode dan aktor belum tersedia pada kontrak API ini; aktor ditampilkan sebagai
        ID ringkas dengan ID lengkap pada atribut title.
      </p>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>
      <div
        v-else-if="loading && events.length === 0"
        role="status"
        class="flex items-center gap-2 rounded bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        <LoaderCircle class="h-4 w-4 animate-spin" /> Memuat riwayat aktivitas dari API…
      </div>
      <div
        v-else-if="events.length === 0"
        role="status"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-sm text-siris-muted"
      >
        Belum ada aktivitas sistem UJI untuk filter dan gudang ini.
      </div>
      <div
        v-else
        class="overflow-x-auto rounded border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Event audit UJI pada gudang aktif
          </caption>
          <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-3 py-2"
              >
                Waktu
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Pengguna
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Aktivitas
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Modul
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Hasil
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Referensi
              </th><th
                scope="col"
                class="px-3 py-2"
              >
                Detail
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="event in events"
              :key="event.id"
              class="border-t border-siris-border align-top"
            >
              <td class="whitespace-nowrap px-3 py-3">
                {{ formatDateTime(event.created_at) }}
              </td>
              <td
                class="px-3 py-3 font-mono text-xs"
                :title="event.actor_id ?? 'Pengguna tidak tercatat'"
              >
                {{ actorLabel(event.actor_id) }}
              </td>
              <td class="px-3 py-3 font-medium">
                {{ actionLabel(event.action) }}
              </td>
              <td class="px-3 py-3">
                {{ moduleLabel(event.action) }}
              </td>
              <td class="px-3 py-3">
                <span :class="['inline-flex rounded border px-2 py-0.5 text-xs font-semibold', outcomeClass(event.outcome)]">
                  {{ outcomeLabel(event.outcome) }}
                </span>
              </td>
              <td
                class="px-3 py-3 font-mono text-xs"
                :title="event.batch_id ?? event.correlation_id"
              >
                {{ referenceLabel(event) }}
              </td>
              <td class="max-w-sm px-3 py-3 text-xs text-siris-muted">
                {{ safeContext(event) || '—' }}
              </td>
            </tr>
          </tbody>
        </table>
        <div
          v-if="hasMore"
          class="flex justify-end border-t border-siris-border px-3 py-2"
        >
          <button
            type="button"
            class="min-h-10 rounded border border-siris-border px-3 text-sm font-semibold disabled:opacity-50"
            :disabled="loading || nextOffset === null"
            @click="loadEvents(true)"
          >
            {{ loading ? 'Memuat…' : 'Muat event berikutnya' }}
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
