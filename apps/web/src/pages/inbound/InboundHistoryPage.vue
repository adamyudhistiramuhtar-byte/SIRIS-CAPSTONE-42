<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import AlertBanner from '../../components/primitives/AlertBanner.vue';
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
  <div class="mx-auto w-full max-w-7xl space-y-6">
    <header class="space-y-2">
      <p class="text-xs font-bold uppercase tracking-wider text-siris-muted">
        PESANAN MASUK
      </p>
      <h2 class="text-2xl font-semibold tracking-tight text-siris-ink">
        Riwayat Pesanan Masuk
      </h2>
      <p class="max-w-2xl text-sm text-siris-muted">
        Pantau riwayat jadwal kedatangan dan perubahan janji supplier.
      </p>
      <span class="inline-flex items-center rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">
        MODE UJI
      </span>
    </header>

    <AlertBanner
      variant="info"
      title="Simulasi UJI, baca saja"
    >
      Data merupakan simulasi UJI. Halaman bersifat read-only. Aturan keterlambatan dan selisih untuk
      ACTUAL belum disetujui.
    </AlertBanner>

    <p
      v-if="loading"
      class="text-sm text-siris-muted"
      role="status"
    >
      Memuat riwayat pesanan masuk…
    </p>

    <p
      v-if="error"
      class="text-sm text-siris-danger"
      role="alert"
    >
      {{ error }}
    </p>

    <AlertBanner
      v-if="history.orphanEvents.length > 0"
      variant="warning"
      title="Event tanpa referensi inbound"
    >
      {{ history.orphanEvents.length }} event janji merujuk inbound yang tidak ada pada data
      EXPECTED (MISSING_REFERENCE) dan tidak ditampilkan pada riwayat:
      {{ history.orphanEvents.map((event) => event.event_ref).join(', ') }}.
    </AlertBanner>

    <section class="space-y-4">
      <h3 class="text-lg font-semibold text-siris-ink">
        Pilih Pesanan Masuk
      </h3>

      <div class="max-w-sm space-y-2">
        <label
          class="block text-sm font-medium text-siris-ink"
          for="inbound-history-search"
        >
          Cari pesanan masuk
        </label>
        <input
          id="inbound-history-search"
          v-model="search"
          type="text"
          class="min-h-11 w-full rounded border border-siris-border bg-siris-card px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
          placeholder="Contoh: UJI-IN-001"
        >
      </div>

      <BaseSelect
        v-model="selected"
        :options="options"
        placeholder="Pilih pesanan masuk"
      />
    </section>

    <p
      v-if="history.entries.length === 0"
      class="text-sm text-siris-muted"
    >
      Belum ada data pesanan masuk untuk ditampilkan.
    </p>

    <template v-else>
      <section
        v-if="entry"
        class="space-y-4"
        aria-label="Detail pesanan masuk terpilih"
      >
        <div class="rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
          <h4 class="text-lg font-semibold text-siris-ink">
            Detail pesanan masuk {{ compactDisplayId(entry.sourceRef) }}
          </h4>
          <dl class="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Nomor pesanan
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ compactDisplayId(entry.sourceRef) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Supplier
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ compactDisplayId(entry.supplierCode) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Material
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ compactDisplayId(entry.materialCode) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Nama material
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ compactDisplayId(entry.materialCode) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Jumlah kebutuhan
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ formatQuantity(entry.expectedQuantity, entry.uom) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                UOM
              </dt>
              <dd class="mt-0.5 text-sm font-medium text-siris-ink">
                {{ entry.uom }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Tanggal kebutuhan
              </dt>
              <dd
                class="mt-0.5 text-sm font-medium text-siris-ink"
                data-testid="requested-date"
              >
                {{ formatDate(entry.requestedDate) }}
              </dd>
            </div>
            <div>
              <dt class="text-xs font-semibold text-siris-muted">
                Janji kedatangan saat ini
              </dt>
              <dd
                class="mt-0.5 text-sm font-medium text-siris-ink"
                data-testid="current-promise"
              >
                {{ entry.currentPromisedDate ? formatDate(entry.currentPromisedDate) : 'Belum ada janji' }}
              </dd>
            </div>
          </dl>

          <AlertBanner
            v-if="entry.sequenceIssue === 'CHANGE_WITHOUT_INITIAL'"
            variant="warning"
            title="Urutan janji tidak sah"
          >
            Riwayat dimulai dari event CHANGE tanpa INITIAL sebelumnya. Event ditampilkan apa adanya
            dan perlu diperiksa pada sumber.
          </AlertBanner>

          <p
            v-if="entry.events.length === 0"
            class="mt-4 text-sm text-siris-muted"
          >
            Belum ada janji supplier untuk inbound ini.
          </p>
        </div>

        <div
          v-if="entry.events.length"
          class="space-y-4"
          aria-label="Riwayat perubahan jadwal"
        >
          <h4 class="text-lg font-semibold text-siris-ink">
            Riwayat perubahan jadwal
          </h4>

          <ol class="relative space-y-6 border-s border-siris-border ps-6">
            <li
              v-for="event in entry.events"
              :key="event.eventRef"
              class="relative"
            >
              <span
                class="absolute -start-1.5 top-1.5 h-3 w-3 rounded-full border-4 border-siris-card bg-siris-primary"
                aria-hidden="true"
              />
              <div class="rounded-lg border border-siris-border bg-siris-card p-4">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">
                    {{ event.eventType === 'INITIAL' ? 'Janji awal' : 'Perubahan jadwal' }}
                  </span>
                  <span class="font-mono text-xs text-siris-muted">
                    {{ compactDisplayId(event.eventRef) }}
                  </span>
                  <StatusBadge :variant="event.isCurrent ? 'info' : 'neutral'">
                    {{ event.isCurrent ? 'Janji saat ini' : 'Riwayat' }}
                  </StatusBadge>
                </div>
                <dl class="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt class="text-xs font-semibold text-siris-muted">
                      Waktu event
                    </dt>
                    <dd class="mt-0.5 text-siris-ink">
                      {{ formatDateTime(event.eventAt) }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs font-semibold text-siris-muted">
                      Tanggal janji
                    </dt>
                    <dd class="mt-0.5 text-siris-ink">
                      {{ formatDate(event.promisedDate) }}
                    </dd>
                  </div>
                </dl>
                <p class="mt-2 text-sm text-siris-muted">
                  {{ event.isCurrent ? 'Janji saat ini untuk inbound ini.' : 'Perubahan pada riwayat jadwal.' }}
                </p>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </template>
  </div>
</template>
