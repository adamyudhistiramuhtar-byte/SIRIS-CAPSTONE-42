<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useAutoRefresh } from '../../shared/composables/useAutoRefresh';
import { AlertCircle, AlertTriangle, History, LoaderCircle, RefreshCw } from 'lucide-vue-next';
import BaseSelect from '../../components/primitives/BaseSelect.vue';
import StatusBadge from '../../components/primitives/StatusBadge.vue';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { compactDisplayId, formatDate, formatDateTime, formatQuantity } from '../../shared/display/format';
import {
  buildInboundHistory,
  type CommitmentInput,
  type ExpectedInput,
  type InboundHistory,
} from '../../shared/inbound/inbound-history';

// SCR-07 /inbound/history (UC-07, SRS-67). Menampilkan histori janji supplier (INITIAL dan CHANGE)
// per inbound, berdampingan dengan tanggal kebutuhan yang tidak pernah tertimpa janji.
// Batas:
// - Data dibaca dari API-09 mode UJI untuk gudang aktif, bukan fixture sisi klien.
// - Halaman hanya baca. Tidak menghitung keterlambatan atau mismatch (OD-06 masih OPEN).
// - Urutan event menurut event_at; aturan urutan resmi (CF-06) masih OPEN.
// `history` dapat diinjeksi agar halaman dapat diuji tanpa layanan nyata.
const props = defineProps<{ history?: InboundHistory }>();

interface HistoryItem {
  source_ref: string;
  event_ref: string | null;
  event_type: string;
  promised_date: string | null;
  occurred_at: string;
  material_code: string;
  supplier_code: string;
  reference_uom: string;
  requested_date: string;
  expected_quantity: string;
}

const remoteHistory = ref<InboundHistory | null>(null);
const loading = ref(false);
const error = ref('');
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);

function messageFor(cause: unknown): string {
  if (cause instanceof ApiClientError && cause.statusCode === 403) return 'Akses riwayat pesanan masuk ditolak untuk role atau gudang sesi ini.';
  if (cause instanceof ApiClientError && cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat riwayat pesanan masuk.';
  return 'Riwayat pesanan masuk UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function load() {
  if (props.history) return;
  if (!warehouseId.value) {
    remoteHistory.value = null;
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const items: HistoryItem[] = [];
    let cursor: string | null = null;
    do {
      const response: { data: { items: HistoryItem[]; next_cursor: string | null } } = await apiClient.get<{ items: HistoryItem[]; next_cursor: string | null }>('/inbound/history', {
        params: { warehouse_id: warehouseId.value, mode: 'UJI', limit: 100, cursor: cursor ?? undefined },
        responseFormat: 'envelope',
      });
      items.push(...response.data.items);
      cursor = response.data.next_cursor;
    } while (cursor && items.length < 500);

    const expectedByRef = new Map<string, ExpectedInput>();
    for (const item of items) {
      if (expectedByRef.has(item.source_ref)) continue;
      expectedByRef.set(item.source_ref, {
        source_ref: item.source_ref,
        material_code: item.material_code,
        supplier_code: item.supplier_code,
        uom: item.reference_uom,
        requested_date: item.requested_date,
        expected_quantity: item.expected_quantity,
      });
    }
    const commitments: CommitmentInput[] = items
      .filter((item) => (item.event_type === 'INITIAL' || item.event_type === 'CHANGE') && item.event_ref && item.promised_date)
      .map((item) => ({
        inbound_source_ref: item.source_ref,
        event_ref: item.event_ref as string,
        event_type: item.event_type as 'INITIAL' | 'CHANGE',
        promised_date: item.promised_date as string,
        event_at: item.occurred_at,
      }));
    remoteHistory.value = buildInboundHistory([...expectedByRef.values()], commitments);
  } catch (cause) {
    remoteHistory.value = null;
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}

watch(warehouseId, () => { void load(); });
onMounted(() => { void load(); });

useAutoRefresh(() => load());

const history = computed(() => props.history ?? remoteHistory.value ?? { entries: [], orphanEvents: [] });
const selected = ref('');
const search = ref('');

const options = computed(() =>
  history.value.entries
    .filter((entry) => {
      const term = search.value.trim().toLowerCase();
      if (!term) return true;
      return (
        entry.sourceRef.toLowerCase().includes(term) ||
        entry.supplierCode.toLowerCase().includes(term) ||
        entry.materialCode.toLowerCase().includes(term)
      );
    })
    .map((entry) => ({ value: entry.sourceRef, label: `${compactDisplayId(entry.sourceRef)} · ${compactDisplayId(entry.supplierCode)}` })),
);

const entry = computed(() => history.value.entries.find((item) => item.sourceRef === selected.value) ?? null);

watch(
  history,
  (value) => {
    if (!value.entries.some((entry) => entry.sourceRef === selected.value)) {
      selected.value = value.entries[0]?.sourceRef ?? '';
    }
  },
  { immediate: true },
);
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
      </div>

      <p class="text-sm text-siris-muted">
        Data merupakan simulasi UJI dan halaman bersifat baca saja. Aturan keterlambatan dan selisih untuk ACTUAL belum disetujui.
      </p>

      <div class="flex flex-wrap items-end gap-3 rounded border border-siris-border bg-siris-canvas p-3">
        <label class="flex w-full flex-col gap-1 text-xs text-siris-muted sm:w-64">
          <span>Cari pesanan masuk</span>
          <input
            id="inbound-history-search"
            v-model="search"
            type="text"
            class="min-h-11 w-full rounded border border-siris-border bg-siris-card px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            placeholder="Contoh: UJI-IN-001"
          >
        </label>
        <label class="flex w-full flex-col gap-1 text-xs text-siris-muted sm:w-72">
          <span>Pilih pesanan masuk</span>
          <BaseSelect
            v-model="selected"
            :options="options"
            placeholder="Pilih pesanan masuk"
          />
        </label>
      </div>

      <div
        v-if="loading"
        class="flex items-center gap-2 text-sm text-siris-muted"
        role="status"
      >
        <LoaderCircle class="h-4 w-4 animate-spin" /> Memuat riwayat pesanan masuk…
      </div>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>

      <div
        v-if="history.orphanEvents.length > 0"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-warning bg-siris-warning-bg p-3 text-sm text-siris-warning"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {{ history.orphanEvents.length }} event janji merujuk inbound yang tidak ada pada data EXPECTED (MISSING_REFERENCE) dan tidak ditampilkan pada riwayat: {{ history.orphanEvents.map((event) => event.event_ref).join(', ') }}.
        </span>
      </div>

      <div
        v-if="!loading && !error && history.entries.length === 0"
        class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        <History class="mx-auto mb-2 h-6 w-6 text-siris-muted" />
        Belum ada data pesanan masuk untuk ditampilkan.
      </div>
    </section>

    <template v-if="entry">
      <section
        class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
        aria-label="Detail pesanan masuk terpilih"
      >
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Detail pesanan masuk {{ compactDisplayId(entry.sourceRef) }}
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Rincian inbound dan janji kedatangan supplier. Tanggal kebutuhan tidak tertimpa oleh perubahan janji.
          </p>
        </div>

        <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Nomor pesanan
            </dt>
            <dd class="mt-1 text-sm font-semibold text-siris-ink">
              {{ compactDisplayId(entry.sourceRef) }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Supplier
            </dt>
            <dd class="mt-1 text-sm font-semibold text-siris-ink">
              {{ compactDisplayId(entry.supplierCode) }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Material
            </dt>
            <dd class="mt-1 text-sm font-semibold text-siris-ink">
              {{ compactDisplayId(entry.materialCode) }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Jumlah kebutuhan
            </dt>
            <dd class="mt-1 text-sm font-semibold text-siris-ink">
              {{ formatQuantity(entry.expectedQuantity, entry.uom) }}
              <span class="font-normal text-siris-muted">({{ entry.uom }})</span>
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Tanggal kebutuhan
            </dt>
            <dd
              class="mt-1 text-sm font-semibold text-siris-ink"
              data-testid="requested-date"
            >
              {{ formatDate(entry.requestedDate) }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Janji kedatangan saat ini
            </dt>
            <dd
              class="mt-1 text-sm font-semibold text-siris-ink"
              data-testid="current-promise"
            >
              {{ entry.currentPromisedDate ? formatDate(entry.currentPromisedDate) : 'Belum ada janji' }}
            </dd>
          </div>
        </dl>

        <div
          v-if="entry.sequenceIssue === 'CHANGE_WITHOUT_INITIAL'"
          role="alert"
          class="flex items-start gap-2 rounded border border-siris-warning bg-siris-warning-bg p-3 text-sm text-siris-warning"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
          <span>Riwayat dimulai dari event CHANGE tanpa INITIAL sebelumnya. Event ditampilkan apa adanya dan perlu diperiksa pada sumber.</span>
        </div>
      </section>

      <section
        class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
        aria-label="Riwayat perubahan jadwal"
      >
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Riwayat perubahan jadwal
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Urutan event mengikuti waktu kejadian. Aturan urutan resmi (CF-06) masih OPEN.
          </p>
        </div>

        <div
          v-if="entry.events.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          Belum ada janji supplier untuk inbound ini.
        </div>

        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Riwayat perubahan jadwal janji supplier
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Jenis
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Referensi
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Waktu event
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tanggal janji
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-siris-border">
              <tr
                v-for="event in entry.events"
                :key="event.eventRef"
                class="hover:bg-siris-canvas"
              >
                <td class="px-3 py-2">
                  {{ event.eventType === 'INITIAL' ? 'Janji awal' : 'Perubahan jadwal' }}
                </td>
                <td class="px-3 py-2 font-mono text-xs text-siris-muted">
                  {{ compactDisplayId(event.eventRef) }}
                </td>
                <td class="px-3 py-2">
                  {{ formatDateTime(event.eventAt) }}
                </td>
                <td class="px-3 py-2">
                  {{ formatDate(event.promisedDate) }}
                </td>
                <td class="px-3 py-2">
                  <StatusBadge :variant="event.isCurrent ? 'info' : 'neutral'">
                    {{ event.isCurrent ? 'Janji saat ini' : 'Riwayat' }}
                  </StatusBadge>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
