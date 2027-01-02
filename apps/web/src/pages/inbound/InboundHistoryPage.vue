<script setup lang="ts">
import { businessLabel } from '../../shared/display/business';
import { apiMessage } from '../../shared/display/messages';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { canPerformAction } from '../../shared/access/access-matrix';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { compactTechnicalRefs, formatDate, formatDateTime, formatQuantity, shortId, statusLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface HistoryEvent {
  inbound_id: string;
  source_ref: string;
  event_id: string;
  event_ref: string | null;
  event_type: 'EXPECTED' | 'INITIAL' | 'CHANGE' | 'RECEIVING';
  event_time_basis: 'REQUESTED_DATE' | 'EVENT_TIME';
  receipt_event_kind: 'RECEIPT' | 'CORRECTION' | null;
  receipt_status: 'ACTIVE' | 'SUPERSEDED' | 'OUTSIDE_LIFECYCLE' | null;
  occurred_at_exact: string;
  recorded_at: string;
  physical_occurrence_at: string | null;
  correction_event_at: string | null;
  supersedes_event_ref: string | null;
  source_batch_id: string | null;
  source_row_id: string | null;
  material_code: string | null;
  supplier_code: string | null;
  requested_date: string;
  expected_quantity: string;
  reference_uom: string;
  promised_date: string | null;
  received_quantity: string | null;
  uom: string | null;
  is_closing: boolean | null;
  closing_reference: string | null;
}

interface Assessment {
  lifecycle: 'OPEN' | 'FINAL';
  requested_date: string;
  original_commitment: { promised_date: string; event_ref: string } | null;
  effective_commitment: { promised_date: string; event_ref: string } | null;
  closing_at: string | null;
  closing_reference: string | null;
  time: { status: string; basis: string; physical_delivery_status: string; physical_delivery_at: string | null };
  quantity: {
    status: string; progress: string; expected_uom: string;
    observed_received_quantity: string | null; remaining_quantity: string | null;
    observed_by_uom: { uom: string | null; quantity: string }[];
  };
  source_coverage: string;
  data_quality: string[];
}

const route = useRoute();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const events = ref<HistoryEvent[]>([]);
const asOf = ref('');
const appliedDate = ref('');
const effectiveDate = ref('');
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const error = ref('');
const selected = ref('');
const search = ref('');
const assessment = ref<Assessment | null>(null);
const assessmentLoading = ref(false);
const assessmentError = ref('');
const assessmentCursor = ref<string | null>(null);
const linkScopeMatches = computed(() => !route?.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const linkSource = computed(() => linkScopeMatches.value && typeof route?.query.source_ref === 'string' ? route.query.source_ref : '');
const linkId = computed(() => linkScopeMatches.value && typeof route?.query.inbound_id === 'string' ? route.query.inbound_id : '');
const linkRequested = computed(() => Boolean(linkSource.value || linkId.value));
const linkedDate = computed(() => linkScopeMatches.value && typeof route?.query.as_of === 'string' ? route.query.as_of : '');

function isLinked(event: HistoryEvent) {
  return linkId.value ? event.inbound_id === linkId.value : event.source_ref === linkSource.value;
}

const groups = computed(() => {
  const result = new Map<string, HistoryEvent[]>();
  for (const event of events.value) {
    const timeline = result.get(event.inbound_id) ?? [];
    timeline.push(event);
    result.set(event.inbound_id, timeline);
  }
  return result;
});
const options = computed(() => [...groups.value].flatMap(([id, items]) => {
  const event = items[0];
  const text = `${event.source_ref} · ${event.material_code ?? 'Barang tidak tercatat'}`;
  return [text, event.supplier_code].some((value) => value?.toLowerCase().includes(search.value.trim().toLowerCase()))
    ? [{ id, text }] : [];
}));
const timeline = computed(() => groups.value.get(selected.value) ?? []);
const inbound = computed(() => timeline.value[0]);
const canUploadReceipt = computed(() => canPerformAction(sessionStore.state.role, 'UC-03', 'import', sessionStore.state.mode));

const scoped = useScopeRequests(() => {
  selected.value = '';
  search.value = '';
  asOf.value = '';
  assessment.value = null;
  void load();
});

function message(cause: unknown) {
  if (cause instanceof ApiClientError) {
    if (cause.code === 'INVALID_CURSOR') return 'Posisi halaman kedaluwarsa. Muat ulang riwayat dari awal.';
    if (cause.statusCode === 403) return 'Akses ditolak untuk gudang atau peran ini.';
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melanjutkan.';
    return apiMessage(cause);
  }
  return 'Riwayat belum dapat dimuat. Coba kembali.';
}

async function load(append = false) {
  if (append && (loading.value || !nextCursor.value)) return;
  if (!append) {
    scoped.cancel('assessment');
    assessment.value = null;
    assessmentCursor.value = null;
    assessmentError.value = '';
    assessmentLoading.value = false;
    events.value = [];
    nextCursor.value = null;
    effectiveDate.value = '';
    appliedDate.value = asOf.value;
  }
  const warehouseId = warehouse.value;
  if (!warehouseId) {
    loading.value = false;
    return;
  }
  const request = scoped.start('history');
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ items: HistoryEvent[]; next_cursor: string | null; as_of: string }>('/inbound/history', {
      params: { warehouse_id: warehouseId, mode: sessionStore.state.mode, limit: 50,
        as_of: appliedDate.value || undefined, cursor: append ? nextCursor.value ?? undefined : undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    const linkWasLoaded = linkRequested.value && events.value.some(isLinked);
    events.value = append ? [...events.value, ...response.data.items] : response.data.items;
    nextCursor.value = response.data.next_cursor;
    effectiveDate.value = response.data.as_of;
    const linked = linkRequested.value ? events.value.find(isLinked) : undefined;
    if (!selected.value || !groups.value.has(selected.value)) {
      selected.value = linked?.inbound_id ?? (linkRequested.value || !linkScopeMatches.value ? '' : events.value[0]?.inbound_id ?? '');
    }
    if (append && linked && !linkWasLoaded) {
      selected.value = linked.inbound_id;
    }
  } catch (cause) {
    if (request.current()) {
      error.value = message(cause);
      if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') nextCursor.value = null;
    }
  } finally {
    if (request.current()) loading.value = false;
  }
}

async function readAssessment(append = false) {
  if (!append) {
    assessment.value = null;
    assessmentError.value = '';
    assessmentCursor.value = null;
  }
  const warehouseId = warehouse.value;
  const id = selected.value;
  if (!warehouseId || !id || !effectiveDate.value) return;
  const request = scoped.start('assessment');
  assessmentLoading.value = true;
  assessmentError.value = '';
  try {
    const response = await apiClient.get<{ items: { inbound_id: string; assessment: Assessment }[]; next_cursor: string | null }>('/inbound/exceptions', {
      params: { warehouse_id: warehouseId, mode: sessionStore.state.mode, as_of: effectiveDate.value,
        limit: 100, cursor: append ? assessmentCursor.value ?? undefined : undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    assessment.value = response.data.items.find((item) => item.inbound_id === id)?.assessment ?? null;
    assessmentCursor.value = assessment.value ? null : response.data.next_cursor;
  } catch (cause) {
    if (!request.current()) return;
    assessmentError.value = message(cause);
    if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') assessmentCursor.value = null;
  } finally {
    if (request.current()) assessmentLoading.value = false;
  }
}

watch([selected, effectiveDate], () => { void readAssessment(); });
if (route) watch([() => route.query.source_ref, () => route.query.inbound_id, () => route.query.as_of, () => route.query.warehouse_id], () => {
  selected.value = '';
  asOf.value = linkedDate.value;
  void load();
});
onMounted(() => {
  asOf.value = linkedDate.value;
  void load();
});

function eventLabel(event: HistoryEvent) {
  if (event.event_type === 'EXPECTED') return 'Rencana pesanan';
  if (event.event_type === 'INITIAL') return 'Janji pengiriman awal';
  if (event.event_type === 'CHANGE') return 'Perubahan janji pengiriman';
  if (event.is_closing) return 'Penutupan';
  return event.receipt_event_kind === 'CORRECTION' ? 'Koreksi penerimaan' : 'Penerimaan';
}

const quantityLabels: Record<string, string> = {
  MATCH: 'Jumlah Sesuai',
  SHORT: 'Jumlah Kurang',
  OVER: 'Jumlah Berlebih',
  NOT_COMPARABLE: 'Jumlah Tidak Dapat Dibandingkan',
  UNKNOWN: 'Belum dapat dinilai',
  NONE: 'Belum Ada Penerimaan',
  FULL: 'Kebutuhan Terpenuhi',
};

const receiptLabels: Record<NonNullable<HistoryEvent['receipt_status']>, string> = {
  ACTIVE: 'Aktif pada tanggal evaluasi',
  SUPERSEDED: 'Digantikan oleh koreksi',
  OUTSIDE_LIFECYCLE: 'Tidak Termasuk Penerimaan yang Berlaku',
};
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-5">
    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <form
        class="flex flex-wrap items-end gap-3"
        @submit.prevent="load()"
      >
        <label class="grid gap-1 text-sm">
          Evaluasi per tanggal (WIB)
          <input
            v-model="asOf"
            type="date"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            @change="load()"
          >
        </label>
        <button
          type="submit"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="loading"
        >
          Muat ulang
        </button>
      </form>
      <p class="text-sm text-siris-muted">
        Data simulasi per {{ formatDate(effectiveDate) }} WIB · Riwayat mengikuti waktu kejadian.
      </p>
      <p
        v-if="loading"
        role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
      >
        Memuat riwayat pesanan masuk…
      </p>
      <p
        v-if="error"
        role="alert"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
      >
        {{ error }}
      </p>
      <p
        v-if="!loading && !error && !events.length"
        class="text-sm text-siris-muted"
      >
        Belum ada data pesanan masuk untuk tanggal ini.
      </p>
      <p
        v-if="!linkScopeMatches"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink"
      >
        Tautan pesanan masuk berasal dari gudang lain. Pilih gudang yang sesuai untuk membukanya.
      </p>
      <p
        v-else-if="linkRequested && !events.some(isLinked) && !loading"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
      >
        Pesanan masuk {{ linkSource ? compactTechnicalRefs(linkSource) : shortId('INB', linkId) }} belum ditemukan pada halaman yang dimuat.
      </p>
      <div
        v-if="events.length"
        class="flex flex-wrap gap-3"
      >
        <label class="grid gap-1 text-sm">
          Cari pesanan atau barang pada halaman yang dimuat
          <input
            v-model="search"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <label class="grid gap-1 text-sm">
          Pilih pesanan masuk
          <select
            v-model="selected"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">Pilih pesanan</option>
            <option
              v-for="option in options"
              :key="option.id"
              :value="option.id"
            >{{ option.text }}</option>
          </select>
        </label>
      </div>
      <button
        v-if="nextCursor"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
        @click="load(true)"
      >
        Muat halaman riwayat berikutnya
      </button>
    </section>

    <template v-if="inbound">
      <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
        <h2 class="text-lg font-semibold text-siris-ink">
          Detail pesanan {{ compactTechnicalRefs(inbound.source_ref) }}
        </h2>
        <dl class="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Barang</dt><dd class="font-medium">{{ inbound.material_code ?? 'Tidak tersedia' }}</dd></div>
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Pemasok</dt><dd class="font-medium">{{ inbound.supplier_code ?? 'Tidak tersedia' }}</dd></div>
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Batas waktu barang dibutuhkan</dt><dd class="font-medium">{{ formatDate(assessment?.requested_date ?? inbound.requested_date) }}</dd></div>
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Janji awal</dt><dd class="font-medium">{{ assessment?.original_commitment ? formatDate(assessment.original_commitment.promised_date) : 'Tidak tersedia' }}</dd></div>
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Janji pengiriman yang berlaku</dt><dd class="font-medium">{{ assessment?.effective_commitment ? formatDate(assessment.effective_commitment.promised_date) : 'Tidak tersedia' }}</dd></div>
          <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Jumlah kebutuhan</dt><dd class="font-medium">{{ formatQuantity(inbound.expected_quantity, inbound.reference_uom) }}</dd></div>
        </dl>
        <p
          v-if="assessmentLoading"
          role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
        >
          Memuat assessment pesanan masuk…
        </p>
        <p
          v-if="assessmentError"
          role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
        >
          {{ assessmentError }}
        </p>
        <template v-if="assessment">
          <dl class="grid gap-3 rounded-lg bg-siris-canvas p-4 text-sm sm:grid-cols-3">
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Status pesanan</dt><dd class="font-medium">{{ assessment.lifecycle === 'OPEN' ? 'Masih Berjalan' : 'Sudah Ditutup' }}</dd></div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Penerimaan yang berlaku</dt><dd class="font-medium">{{ formatQuantity(assessment.quantity.observed_received_quantity, assessment.quantity.expected_uom) }}</dd></div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Sisa jumlah pesanan</dt><dd class="font-medium">{{ formatQuantity(assessment.quantity.remaining_quantity, assessment.quantity.expected_uom) }}</dd></div>
            <div>
              <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">{{ assessment.lifecycle === 'FINAL' ? 'Hasil jumlah akhir' : 'Perkembangan penerimaan' }}</dt>
              <dd class="font-medium" v-if="assessment.lifecycle === 'OPEN' && assessment.quantity.progress === 'PARTIAL'">
                Diterima sebagian
              </dd>
              <dd class="font-medium" v-else>
                {{ quantityLabels[assessment.lifecycle === 'FINAL' ? assessment.quantity.status : assessment.quantity.progress] ?? 'Belum dapat dinilai' }}
              </dd>
            </div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Penutupan pesanan</dt><dd class="font-medium">{{ assessment.closing_at ? formatDateTime(assessment.closing_at) : 'Belum ditutup' }}</dd></div>
            <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Kedatangan fisik</dt><dd class="font-medium">{{ assessment.time.physical_delivery_status === 'UNKNOWN' ? 'Belum terverifikasi' : formatDateTime(assessment.time.physical_delivery_at) }}</dd></div>
          </dl>
          <ul
            v-if="assessment.quantity.observed_received_quantity === null && assessment.quantity.observed_by_uom.length"
            class="text-sm text-siris-muted"
          >
            <li
              v-for="unit in assessment.quantity.observed_by_uom"
              :key="unit.uom ?? ''"
            >
              Penerimaan tercatat {{ formatQuantity(unit.quantity, unit.uom) }}<span v-if="!unit.uom"> · Satuan tidak tercatat</span>
            </li>
          </ul>
          <p
            v-if="assessment.time.basis === 'CLOSING_PROXY'"
            class="text-sm text-siris-muted"
          >
            Status waktu {{ statusLabel(assessment.time.status) }} berdasarkan penutupan pesanan.
          </p>
          <p
            v-if="assessment.source_coverage === 'UNKNOWN'"
            class="text-sm text-siris-muted"
          >
            Cakupan catatan sumber belum terverifikasi.
          </p>
          <p
            v-if="assessment.data_quality.length"
            class="text-sm text-siris-muted"
          >
            Keterbatasan data {{ assessment.data_quality.map(businessLabel).join(', ') }}.
          </p>
          <p
            v-if="assessment.lifecycle === 'FINAL'"
            class="text-sm text-siris-muted"
          >
            Pesanan masuk sudah ditutup. Penerimaan biasa untuk rujukan ini ditolak.
          </p>
          <RouterLink
            v-if="assessment.lifecycle === 'OPEN' && canUploadReceipt"
            :to="{ name: 'inbound-import-receiving' }"
            class="text-sm font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Buka unggah data penerimaan
          </RouterLink>
        </template>
        <button
          v-else-if="!assessmentLoading && (assessmentCursor || assessmentError)"
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          @click="readAssessment(Boolean(assessmentCursor))"
        >
          {{ assessmentCursor ? 'Cari assessment pada halaman berikutnya' : 'Coba muat assessment lagi' }}
        </button>
        <p
          v-else-if="!assessmentLoading && !assessment"
          class="text-sm text-siris-muted"
        >
          Assessment belum tersedia untuk rujukan dan tanggal ini.
        </p>
      </section>

      <section
        class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
        aria-label="Riwayat kejadian pesanan masuk"
      >
        <h2 class="text-lg font-semibold text-siris-ink">
          Riwayat Kejadian Pesanan Masuk
        </h2>
        <div class="overflow-x-auto">
          <table class="w-full min-w-max text-left text-sm">
            <caption class="sr-only">Riwayat rujukan pesanan, perubahan janji, dan penerimaan</caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Peristiwa
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Waktu
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Data dan status
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Sumber
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="event in timeline"
                :key="event.event_id"
                class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
              >
                <th scope="row" class="p-3 font-normal">
                  <strong>{{ eventLabel(event) }}</strong>
                  <div>{{ compactTechnicalRefs(event.event_ref ?? event.source_ref) }}</div>
                </th>
                <td class="p-3">
                  <time :datetime="event.occurred_at_exact">{{ event.event_time_basis === 'REQUESTED_DATE' ? formatDate(event.requested_date) : formatDateTime(event.occurred_at_exact) }}</time>
                  <div class="text-xs text-siris-muted">
                    Dicatat {{ formatDateTime(event.recorded_at) }}
                  </div>
                </td>
                <td class="p-3">
                  <div v-if="event.promised_date">
                    Janji {{ formatDate(event.promised_date) }}
                  </div>
                  <div v-if="event.received_quantity !== null">
                    {{ formatQuantity(event.received_quantity, event.uom) }}
                  </div>
                  <div v-if="event.receipt_status">
                    {{ receiptLabels[event.receipt_status] }}
                  </div>
                  <div v-if="event.supersedes_event_ref">
                    Menggantikan {{ compactTechnicalRefs(event.supersedes_event_ref) }}
                  </div>
                  <div v-if="event.closing_reference">
                    Nomor penutupan pesanan {{ compactTechnicalRefs(event.closing_reference) }}
                  </div>
                </td>
                <td class="p-3">
                  <span :title="event.source_batch_id ?? undefined">{{ event.source_batch_id ? shortId('BAT', event.source_batch_id) : 'Unggahan tidak tercatat' }}</span>
                  <div
                    v-if="event.source_row_id"
                    :title="event.source_row_id"
                  >
                    {{ shortId('ROW', event.source_row_id) }}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
