<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, BarChart3, LoaderCircle, RefreshCw } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { formatDateTime } from '../../shared/display/format';

type MetricUnit = 'PERCENT' | 'DAYS' | 'COUNT';
interface ExclusionSummary {
  reason: string;
  count: number;
  source_refs: string[];
}
interface MetricResult {
  metric: string;
  unit: MetricUnit;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  excluded_count: number;
  exclusions: ExclusionSummary[];
  unavailable_reason: string | null;
  eligibility: string;
  source_refs: string[];
  data_status: 'UJI' | 'ACTUAL';
  decision_status: 'CANDIDATE_UJI';
}
interface SupplierFillResult extends MetricResult {
  group: { supplier_code: string; material_code: string; uom: string };
}
interface SupplierMetricsResponse {
  contract_status: 'CANDIDATE';
  data_status: 'UJI';
  fixture_version: string;
  oracle_version: string;
  generated_at: string;
  metrics: {
    otd_r: MetricResult;
    otd_c: MetricResult;
    quantity_mismatch_rate: MetricResult;
    s_lead: MetricResult;
    s_change: MetricResult;
  };
  s_fill: SupplierFillResult[];
  open_decisions: string[];
  source_status: 'UJI_FIXTURE' | 'DB_DOMAIN';
  fixture_warehouse_id?: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<SupplierMetricsResponse | null>(null);
const loading = ref(false);
const error = ref('');

const primaryMetrics = computed(() => {
  if (!data.value) return [];
  const metrics = data.value.metrics;
  return [
    { key: 'otd_r', label: 'OTD-R — Tepat waktu terhadap tanggal kebutuhan', result: metrics.otd_r },
    { key: 'otd_c', label: 'OTD-C — Tepat waktu terhadap janji terakhir', result: metrics.otd_c },
    { key: 'quantity_mismatch_rate', label: 'Tingkat selisih jumlah penerimaan', result: metrics.quantity_mismatch_rate },
    { key: 's_lead', label: 'S-LEAD — Rata-rata hari siklus', result: metrics.s_lead },
    { key: 's_change', label: 'S-CHANGE — Jumlah perubahan jadwal', result: metrics.s_change },
  ];
});

function sourceStatusLabel(status: string): string {
  if (status === 'DB_DOMAIN') return 'Domain UJI tersimpan';
  if (status === 'UJI_FIXTURE') return 'Fixture UJI';
  return status;
}

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 403) return 'Akses kinerja supplier ditolak untuk role atau gudang sesi ini.';
  if (errorValue instanceof ApiClientError && errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk melihat kinerja supplier.';
  return 'Kinerja supplier UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

function formatValue(result: MetricResult): string {
  if (result.value === null) return result.unavailable_reason ?? 'Tidak tersedia';
  if (result.unit === 'PERCENT') return `${result.value.toFixed(2)}%`;
  if (result.unit === 'DAYS') return `${result.value.toFixed(2)} hari`;
  return String(result.value);
}

function fraction(result: MetricResult): string {
  if (result.numerator === null || result.denominator === null) return '—';
  return `${result.numerator} / ${result.denominator}`;
}

async function load() {
  if (!warehouseId.value) {
    data.value = null;
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<SupplierMetricsResponse>('/inbound/metrics', {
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

watch(warehouseId, () => { void load(); });
onMounted(() => { void load(); });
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
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-08</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">DATA UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Kinerja Supplier
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Indikator keandalan pesanan masuk dihitung di server dari tabel domain UJI tersimpan.
            Nilai masih berupa kandidat karena keputusan kelayakan (OD-06/CF-06) belum ditutup dan
            bukan data ACTUAL.
          </p>
        </div>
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
          Muat ulang
        </button>
      </header>

      <div
        class="rounded border border-siris-border bg-siris-canvas p-3 text-xs text-siris-muted"
        data-testid="metrics-filter-status"
      >
        <span class="font-semibold text-siris-ink">Filter:</span>
        gudang aktif dari konteks sesi. Filter periode belum tersedia pada API metrik
        (sumber data belum tersedia) sehingga tidak ditampilkan sebagai kontrol yang dapat dipakai.
      </div>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>
      <div
        v-else-if="loading && !data"
        role="status"
        class="flex items-center gap-2 rounded bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        <LoaderCircle class="h-4 w-4 animate-spin" /> Menghitung metrik supplier UJI di server…
      </div>

      <template v-else-if="data">
        <dl class="grid gap-3 text-sm sm:grid-cols-3">
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Sumber data
            </dt>
            <dd class="mt-1 font-medium">
              {{ sourceStatusLabel(data.source_status) }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Versi perhitungan
            </dt>
            <dd class="mt-1 font-medium">
              {{ data.oracle_version }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Dihitung pada
            </dt>
            <dd class="mt-1 font-medium">
              {{ formatDateTime(data.generated_at) }}
            </dd>
          </div>
        </dl>

        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <article
            v-for="item in primaryMetrics"
            :key="item.key"
            class="rounded-lg border border-siris-border p-4"
          >
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-semibold text-siris-ink">
                {{ item.label }}
              </h2>
              <BarChart3
                class="h-4 w-4 text-siris-muted"
                aria-hidden="true"
              />
            </div>
            <p class="mt-2 text-2xl font-bold text-siris-ink">
              {{ formatValue(item.result) }}
            </p>
            <p class="mt-1 text-xs text-siris-muted">
              {{ fraction(item.result) }} · dikecualikan {{ item.result.excluded_count }}
            </p>
            <p class="mt-2 text-xs text-siris-muted">
              {{ item.result.eligibility }}
            </p>
            <ul
              v-if="item.result.exclusions.length"
              class="mt-2 space-y-1 text-xs text-siris-muted"
            >
              <li
                v-for="exclusion in item.result.exclusions"
                :key="exclusion.reason"
              >
                {{ exclusion.reason }}: {{ exclusion.count }}
              </li>
            </ul>
          </article>
          <article class="rounded-lg border border-siris-border p-4">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-semibold text-siris-ink">
                S-FILL — Keterisian jumlah
              </h2>
              <BarChart3
                class="h-4 w-4 text-siris-muted"
                aria-hidden="true"
              />
            </div>
            <p class="mt-2 text-2xl font-bold text-siris-ink">
              {{ data.s_fill.length }}
            </p>
            <p class="mt-1 text-xs text-siris-muted">
              grup supplier / material / UOM
            </p>
            <p class="mt-2 text-xs text-siris-muted">
              Nilai S-FILL per grup ditampilkan pada tabel di bawah.
            </p>
          </article>
        </div>

        <section class="space-y-3">
          <h2 class="text-lg font-semibold text-siris-ink">
            S-FILL per supplier, material, dan satuan
          </h2>
          <div
            v-if="data.s_fill.length === 0"
            role="status"
            class="rounded border border-dashed border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
          >
            Tidak ada grup S-FILL yang dapat dihitung dari data UJI ini.
          </div>
          <div
            v-else
            class="overflow-x-auto rounded border border-siris-border"
          >
            <table class="min-w-full text-left text-sm">
              <caption class="sr-only">
                Nilai S-FILL per grup
              </caption>
              <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
                <tr>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Supplier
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
                    UOM
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Nilai
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Terisi / Diharapkan
                  </th>
                  <th
                    scope="col"
                    class="px-3 py-2"
                  >
                    Dikecualikan
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="fill in data.s_fill"
                  :key="`${fill.group.supplier_code}|${fill.group.material_code}|${fill.group.uom}`"
                  class="border-t border-siris-border"
                >
                  <td class="px-3 py-3">
                    {{ fill.group.supplier_code }}
                  </td>
                  <td class="px-3 py-3">
                    {{ fill.group.material_code }}
                  </td>
                  <td class="px-3 py-3">
                    {{ fill.group.uom }}
                  </td>
                  <td class="px-3 py-3 font-semibold">
                    {{ formatValue(fill) }}
                  </td>
                  <td class="px-3 py-3">
                    {{ fraction(fill) }}
                  </td>
                  <td class="px-3 py-3">
                    {{ fill.excluded_count }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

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
  </div>
</template>
