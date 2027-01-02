<script setup lang="ts">
import { apiMessage } from '../shared/display/messages';
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import AuditLineagePanel from '../components/patterns/AuditLineagePanel.vue';
import { AlertCircle, LoaderCircle, RefreshCw } from 'lucide-vue-next';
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
  actor_kind?: string;
  association_status?: string;
  batch_ids?: string[];
  run_id?: string | null;
  evidence_id?: string | null;
  case_id?: string | null;
  correction_id?: string | null;
  recommendation_id?: string | null;
  rules_version?: string | null;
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
const route = useRoute();
const linkedWarehouse = route?.query.warehouse_id;
const validLinkScope = !linkedWarehouse || linkedWarehouse === warehouseId.value;
const events = ref<AuditEvent[]>([]);
const action = ref(validLinkScope && (route.query.action === 'kpi.propose' || route.query.action === 'kpi.decide') ? route.query.action : '');
const outcome = ref('');
const from = ref('');
const to = ref('');
const linkedEntity = validLinkScope && typeof route?.query.entity_type === 'string' &&
  ['RUN', 'EVIDENCE', 'CASE', 'CORRECTION', 'RECOMMENDATION'].includes(route.query.entity_type) && typeof route.query.entity_id === 'string';
const entityType = ref(linkedEntity ? String(route.query.entity_type) : '');
const entityId = ref(linkedEntity ? String(route.query.entity_id) : '');
type Target = { key: 'batch_id' | 'run_id' | 'evidence_id'; id: string };
const target = ref<Target | null>(null);
const period = ref<{ from?: string; to?: string; outcome?: string }>({});
let trigger: HTMLElement | null = null;
function inspect(next: Target, event?: MouseEvent) {
  if (event?.currentTarget instanceof HTMLElement) trigger = event.currentTarget;
  target.value = next;
}
function close() {
  target.value = null;
  void nextTick(() => trigger?.focus());
}
const batchId = ref(validLinkScope && typeof route?.query.batch_id === 'string' ? route.query.batch_id : '');
const actorId = ref('');
const correlationId = ref('');
const loading = ref(false);
const error = ref('');
const hasMore = ref(false);
const nextCursor = ref<string | null>(null);
let appliedFilters: Record<string, string | number | undefined> = {};

function messageFor(errorValue: unknown) {
  if (errorValue instanceof ApiClientError && ['SOURCE_NOT_AVAILABLE', 'MODE_NOT_ENABLED'].includes(errorValue.code)) return apiMessage(errorValue);
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 403) return 'Akses riwayat aktivitas sistem ditolak untuk peran atau gudang sesi ini.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat riwayat aktivitas sistem.';
  if (errorValue instanceof ApiClientError && errorValue.code === 'INVALID_CURSOR') return 'Halaman sudah berubah. Muat ulang dari halaman pertama.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 400) return 'Periksa urutan tanggal dan nomor identitas yang dimasukkan.';
  return 'Riwayat aktivitas sistem simulasi tidak dapat dimuat. Periksa koneksi dan coba kembali.';
}

const scoped = useScopeRequests(() => {
  events.value = [];
  nextCursor.value = null;
  appliedFilters = {};
  hasMore.value = false;
  batchId.value = '';
  actorId.value = '';
  from.value = '';
  to.value = '';
  action.value = '';
  outcome.value = '';
  entityId.value = '';
  entityType.value = '';
  target.value = null;
  trigger = null;
  correlationId.value = '';
  loading.value = false;
  void loadEvents();
});

async function loadEvents(append = false) {
  if (!warehouseId.value) {
    events.value = [];
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  if (append && (!nextCursor.value || loading.value)) return;
  const request = scoped.start('read');
  loading.value = true;
  error.value = '';
  try {
    if (!append) {
      nextCursor.value = null;
      target.value = null;
      trigger = null;
      events.value = [];
      period.value = { from: from.value || undefined, to: to.value || undefined, outcome: outcome.value || undefined };
      hasMore.value = false;
      appliedFilters = {
        warehouse_id: warehouseId.value,
        mode: sessionStore.state.mode,
        action: action.value || undefined,
        ...period.value,
        entity_type: entityType.value || undefined,
        entity_id: entityType.value ? entityId.value.trim() || undefined : undefined,
        batch_id: batchId.value.trim() || undefined,
        actor_id: actorId.value.trim() || undefined,
        correlation_id: correlationId.value.trim() || undefined,
        limit: 50,
      };
    }
    const response = await apiClient.get<{ events: AuditEvent[]; has_more: boolean; next_cursor: string | null }>('/audit/events', {
      params: { ...appliedFilters, ...(append && nextCursor.value ? { cursor: nextCursor.value } : {}) },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    events.value = append ? [...events.value, ...response.data.events] : response.data.events;
    nextCursor.value = response.data.next_cursor ?? null;
    hasMore.value = response.data.has_more && nextCursor.value !== null;
  } catch (cause) {
    if (!request.current()) return;
    if (!append) events.value = [];
    if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') {
      hasMore.value = false;
      nextCursor.value = null;
    }
    error.value = messageFor(cause);
  } finally {
    if (request.current()) loading.value = false;
  }
}

function actorLabel(event: AuditEvent): string {
  if (event.actor_kind === 'SYSTEM') return 'Sistem';
  return event.actor_id ? shortId('USR', event.actor_id) : 'Pelaku belum diketahui';
}

const CONTEXT_LABELS: Record<string, string> = {
  notification_count: 'Jumlah pemberitahuan', row_count: 'Jumlah baris', line_count: 'Jumlah baris perbandingan stok',
  evidence_count: 'Jumlah bukti', event_count: 'Jumlah kejadian', removed_objects: 'Objek dibersihkan',
};
function safeContext(event: AuditEvent): string {
  return Object.entries(event.context_safe ?? {})
    .filter(([key, value]) => Object.prototype.hasOwnProperty.call(CONTEXT_LABELS, key) && typeof value === 'number')
    .map(([key, value]) => `${CONTEXT_LABELS[key]}: ${value}`)
    .join(' · ');
}
function related(event: AuditEvent): Target[] {
  // The frozen lineage endpoint still requires the Warehouse UC-15 actor.
  if (sessionStore.state.role !== 'WAREHOUSE') return [];
  const targets: Target[] = [...new Set(event.batch_ids ?? (event.batch_id ? [event.batch_id] : []))]
    .map((id) => ({ id, key: 'batch_id' }));
  if (event.evidence_id) targets.unshift({ key: 'evidence_id', id: event.evidence_id });
  if (event.run_id) targets.unshift({ key: 'run_id', id: event.run_id });
  return targets;
}
function purchasingReference(event: AuditEvent) {
  if (sessionStore.state.role !== 'PURCHASING') return null;
  const query = { warehouse_id: event.warehouse_id };
  if (event.correction_id && sessionStore.hasPermission('correction.request')) {
    return { path: '/purchasing/corrections/' + event.correction_id, query };
  }
  if (event.recommendation_id && sessionStore.hasPermission('recommendation.respond')) {
    return { path: '/purchasing/recommendations/' + event.recommendation_id, query };
  }
  if (event.case_id && sessionStore.hasPermission('case.read')) return { path: '/purchasing/supplier-cases/' + event.case_id, query };
  return null;
}
function outcomeClass(outcome: string): string {
  if (outcome === 'SUCCESS') return 'border-siris-success bg-siris-success-bg text-siris-success';
  if (outcome === 'PENDING' || outcome === 'REPLAYED' || outcome === 'CANCELLED') return 'border-siris-info bg-siris-info-bg text-siris-info';
  return 'border-siris-danger bg-siris-danger-bg text-siris-danger';
}

const workflowActions = {
  'correction.request': 'Pengajuan koreksi', 'correction.revise': 'Penggantian draf koreksi',
  'correction.review': 'Keputusan Manajemen atas koreksi', 'correction.apply': 'Penerapan koreksi', 'correction.cancel': 'Pembatalan koreksi',
  'case.create': 'Pembukaan kasus', 'case.action': 'Tindak lanjut kasus',
  'case.damage.report': 'Laporan barang rusak', 'case.damage.revise': 'Revisi laporan kerusakan',
  'case.disposition.decide': 'Keputusan penanganan barang Pembelian', 'case.disposition.execute': 'Pelaksanaan penanganan barang',
  'case.return.track': 'Pembaruan pengembalian', 'case.damage.verify': 'Verifikasi barang rusak',
  'recommendation.assign': 'Penugasan Manajemen', 'recommendation.respond': 'Tindak lanjut penugasan',
  'recommendation.verify': 'Hasil pemeriksaan Manajemen', 'notification.mark_read': 'Notifikasi ditandai dibaca',
  'kpi.propose': 'Usulan pengaturan penilaian', 'kpi.decide': 'Keputusan aturan penilaian',
} as const;

function activityLabel(action: string) {
  return workflowActions[action as keyof typeof workflowActions] ?? actionLabel(action);
}

onMounted(() => { void loadEvents(); });

</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <form
        class="flex flex-wrap items-end gap-3"
        @submit.prevent="loadEvents()"
      >
        <label class="text-sm text-siris-ink">
          Jenis kejadian
          <select
            v-model="action"
            class="mt-1 block min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">Semua aktivitas</option>
            <option value="import.stage">Simpan penyimpanan sementara</option>
            <option value="import.validate">Pemeriksaan unggahan</option>
            <option value="import.commit">Simpan unggahan</option>
            <option value="import.cancel">Batalkan unggahan</option>
            <option value="import.recovery">Pemulihan unggahan</option>
            <option value="notification.read">Buka pemberitahuan pesanan masuk</option>
            <option value="work_order.read">Buka kebutuhan barang perintah kerja produksi</option>
            <option value="evidence.create">Unggah bukti kartu stok</option>
            <option value="evidence.read">Buka daftar bukti kartu stok</option>
            <option value="evidence.cleanup">Bersihkan bukti kartu stok</option>
            <option value="reconciliation.preview">Pratinjau perbandingan stok</option>
            <option value="reconciliation.create">Buat perbandingan stok</option>
            <option value="audit.lineage.read">Telusuri asal data</option>
            <option value="IMPORT_STAGED">Penyimpanan sementara (format lama)</option>
            <option value="IMPORT_VALIDATED">Pemeriksaan unggahan (format lama)</option>
            <option value="IMPORT_COMMITTED">Simpan unggahan (format lama)</option>
            <option value="IMPORT_CANCELLED">Batalkan unggahan (format lama)</option>
            <option v-for="(label, code) in workflowActions" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm text-siris-ink">ID pengguna
          <input v-model="actorId" maxlength="36" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3" placeholder="ID pengguna (opsional)">
        </label>
        <label class="text-sm text-siris-ink">
          Hasil
          <select
            v-model="outcome"
            class="mt-1 block min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">Semua hasil</option>
            <option value="SUCCESS">Berhasil</option>
            <option value="FAILURE">Gagal</option>
            <option value="CANCELLED">Dibatalkan</option>
            <option value="DENIED">Ditolak</option>
            <option value="PENDING">Menunggu</option>
            <option value="REPLAYED">Permintaan telah diproses sebelumnya</option>
          </select>
        </label>
        <label class="min-w-56 flex-1 text-sm text-siris-ink">
          Nomor unggahan
          <input
            v-model="batchId"
            class="mt-1 block min-h-9 w-full rounded-md border border-siris-border bg-siris-card px-3 font-mono text-xs text-siris-ink placeholder:italic placeholder:text-siris-muted hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            placeholder="Nomor lengkap unggahan (opsional)"
          >
        </label>
        <label class="min-w-56 flex-1 text-sm text-siris-ink">
          Kode referensi aktivitas
          <input
            v-model="correlationId"
            class="mt-1 block min-h-9 w-full rounded-md border border-siris-border bg-siris-card px-3 font-mono text-xs text-siris-ink placeholder:italic placeholder:text-siris-muted hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            placeholder="Cari berdasarkan nomor identitas"
          >
        </label>
        <label class="grid gap-1 text-sm text-siris-ink">Dari tanggal (WIB)<input
          v-model="from"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <label class="grid gap-1 text-sm text-siris-ink">Sampai tanggal (WIB)<input
          v-model="to"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <label class="grid gap-1 text-sm text-siris-ink">Jenis data
          <select
            v-model="entityType"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">Semua jenis data</option><option value="RUN">Hasil perbandingan stok</option><option value="EVIDENCE">Bukti</option>
            <option value="CASE">Kasus</option><option value="CORRECTION">Permintaan koreksi</option>
            <option value="RECOMMENDATION">Penugasan Manajemen</option>
          </select>
        </label>
        <label
          v-if="entityType"
          class="grid gap-1 text-sm text-siris-ink"
        >Nomor identitas data<input
          v-model="entityId"
          required
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        ></label>
        <button
          type="submit"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loading"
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
      </form>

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
        v-else-if="loading && events.length === 0"
        role="status"
        class="flex items-center gap-2 rounded-md bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        <LoaderCircle
          class="h-4 w-4 animate-spin"
          aria-hidden="true"
        /> Memuat riwayat aktivitas dari sistem…
      </div>
      <div
        v-else-if="events.length === 0"
        role="status"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-6 text-sm text-siris-muted"
      >
        Belum ada aktivitas sistem simulasi untuk filter dan gudang ini.
      </div>
      <div
        v-else
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Riwayat Aktivitas Operasional Gudang Aktif
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Waktu
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Pengguna
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Aktivitas
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Modul
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Hasil
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Rujukan
              </th><th
                scope="col"
                class="px-3 py-3 font-semibold"
              >
                Detail
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="event in events"
              :key="event.id"
              class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
            >
              <td class="whitespace-nowrap px-3 py-3">
                {{ formatDateTime(event.created_at) }}
              </td>
              <td
                class="px-3 py-3 font-mono text-xs"
              >
                {{ actorLabel(event) }}
              </td>
              <th scope="row" class="px-3 py-3 font-medium">
                {{ activityLabel(event.action) }}
              </th>
              <td class="px-3 py-3">
                {{ moduleLabel(event.action) }}
              </td>
              <td class="px-3 py-3">
                <span :class="['inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold', outcomeClass(event.outcome)]">
                  {{ outcomeLabel(event.outcome) }}
                </span>
              </td>
              <td
                class="px-3 py-3 font-mono text-xs"
              >
                <template v-if="related(event).length">
                  <button
                    v-for="relatedTarget in related(event)"
                    :key="relatedTarget.id"
                    type="button"
                    :title="relatedTarget.id"
                    class="block min-h-7 rounded text-left text-sm font-medium text-siris-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
                    @click="inspect(relatedTarget, $event)"
                  >
                    {{ relatedTarget.key === 'run_id' ? 'Hasil perbandingan' : relatedTarget.key === 'batch_id' ? 'Unggahan' : 'Bukti' }} {{ shortId(relatedTarget.key === 'run_id' ? 'RUN' : relatedTarget.key === 'batch_id' ? 'BAT' : 'EV', relatedTarget.id) }}
                  </button>
                </template>
                <RouterLink v-else-if="purchasingReference(event)" :to="purchasingReference(event)!" class="text-siris-primary underline">Lihat riwayat penanganan</RouterLink>
                <p
                  v-else-if="event.association_status === 'UNKNOWN'"
                  class="text-siris-muted"
                >
                  Hubungan historis belum diketahui
                </p>
                <p v-else>
                  {{ shortId('REF', event.correlation_id) }}
                </p>
              </td>
              <td class="max-w-sm px-3 py-3 text-xs text-siris-muted">
                {{ safeContext(event) || '—' }}
                <details class="break-all text-xs">
                  <summary class="cursor-pointer">Detail Teknis</summary>
                  <p>Kode referensi aktivitas {{ event.correlation_id }}</p>
                  <p v-if="event.actor_id">ID pengguna {{ event.actor_id }}</p>
                  <p v-if="event.batch_id">Nomor unggahan {{ event.batch_id }}</p>
                  <p>Kode tindakan {{ event.action }}</p>
                  <p v-if="event.rules_version">Versi metode perhitungan {{ event.rules_version }}</p>
                </details>
              </td>
            </tr>
          </tbody>
        </table>
        <div
          v-if="hasMore"
          class="flex justify-end border-t border-siris-border px-3 py-3"
        >
          <button
            type="button"
            class="inline-flex min-h-7 items-center gap-1 rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="loading || nextCursor === null"
            @click="loadEvents(true)"
          >
            {{ loading ? 'Memuat…' : 'Muat kejadian berikutnya' }}
          </button>
        </div>
      </div>
    </section>
    <AuditLineagePanel
      v-if="target"
      :key="`${target.key}-${target.id}`"
      :target="target"
      :period="period"
      @inspect="inspect"
      @close="close"
    />
  </div>
</template>
