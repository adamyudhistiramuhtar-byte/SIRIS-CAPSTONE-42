<script setup lang="ts">
import AssessmentNote from '../../components/patterns/AssessmentNote.vue';
import { modeLabel } from '../../shared/display/navigation';
import { metricLabel } from '../../shared/display/management';
import { computed, inject, onMounted, ref } from 'vue';
import { routeLocationKey } from 'vue-router';
import { apiClient } from '../../shared/api/client';
import { canViewPage } from '../../shared/access/access-matrix';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { businessLabel, businessReadError, inboundHistoryLink } from '../../shared/display/business';
import { compactTechnicalRefs, formatDate, formatNumber, formatQuantity, readBusinessDate } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface MetricResult {
  metric: string; unit: 'PERCENT' | 'DAYS' | 'COUNT'; value: number | null; insufficient_data?: boolean;
  numerator: number | null; denominator: number | null; eligible_count?: number; population_count?: number;
  excluded_count: number; exclusions: { reason: string; count: number }[]; unavailable_reason: string | null;
  eligibility: string; cohort_anchor?: string; time_basis?: string | null; rules_version?: string; data_status?: string;
  period?: { from: string | null; to: string };
}
interface FillResult extends MetricResult {
  group: { supplier_code: string; material_code: string; uom: string };
  numerator_exact?: string; denominator_exact?: string;
}
interface SupplierMetricsResponse {
  metrics: { otd_r: MetricResult; otd_c: MetricResult; quantity_mismatch_rate: MetricResult; s_lead: MetricResult; s_change: MetricResult };
  s_fill: FillResult[]; open_decisions?: string[]; as_of?: string; rules_version?: string; oracle_version?: string;
  source_status: string; completion_time_basis?: string; physical_delivery_status?: string;
  filter?: { date_from?: string | null; date_to?: string | null; supplier_code?: string | null };
  population?: { source_count: number; source_coverage: string; completion: { period_unknown_count: number; known_in_period_count?: number };
    backlog: { due_cohort_count: number; open_count: number; open_overdue_count: number } };
  inbound_facts?: { inbound_id: string; source_ref: string; lifecycle: string; effective_commitment: { promised_date: string } | null }[];
  pagination?: { page: number; limit: number; fill_group_total: number; inbound_fact_total: number };
}

const data = ref<SupplierMetricsResponse | null>(null);
const loading = ref(false);
const error = ref('');
const query = inject(routeLocationKey, null)?.query;
const linkedPeriod = !query?.warehouse_id || query.warehouse_id === sessionStore.state.activeWarehouseId ? query : undefined;
const filters = ref({
  from: readBusinessDate(linkedPeriod?.from), to: readBusinessDate(linkedPeriod?.to),
  asOf: readBusinessDate(linkedPeriod?.as_of), supplier: typeof linkedPeriod?.supplier_code === 'string' ? linkedPeriod.supplier_code : '',
});
let applied: Record<string, string | undefined> = {};
const results = computed(() => {
  if (!data.value) return [];
  const { metrics } = data.value;
  return [
    { label: metricLabel('OTD_R'), value: metrics.otd_r, physical: true },
    { label: metricLabel('OTD_C'), value: metrics.otd_c, physical: true },
    { label: metricLabel('QUANTITY_MISMATCH_RATE'), value: metrics.quantity_mismatch_rate },
    { label: metricLabel('S_LEAD'), value: metrics.s_lead, physical: true },
    { label: metricLabel('S_CHANGE'), value: metrics.s_change },
  ];
});
const canTrace = computed(() => canViewPage(sessionStore.state.role, 'UC-07', sessionStore.state.mode));
const totalPages = computed(() => {
  const p = data.value?.pagination;
  return p ? Math.max(1, Math.ceil(Math.max(p.fill_group_total, p.inbound_fact_total) / p.limit)) : 1;
});

function physicalUnavailable(physical?: boolean) {
  return physical && data.value?.source_status === 'DB_DOMAIN' && data.value.physical_delivery_status === 'UNKNOWN';
}
function formatValue(result: MetricResult, physical?: boolean) {
  if (physicalUnavailable(physical) || result.value == null || result.insufficient_data) return 'Belum tersedia';
  if (result.unit === 'PERCENT') return `${formatNumber(result.value)}%`;
  if (result.unit === 'DAYS') return `${formatNumber(result.value)} hari`;
  return formatNumber(result.value);
}
function ratio(result: MetricResult) {
  return result.numerator == null || result.denominator == null ? '—' : `${result.numerator} / ${result.denominator}`;
}
function fillRatio(result: FillResult) {
  if (result.numerator_exact != null && result.denominator_exact != null) {
    return `${formatQuantity(result.numerator_exact, result.group.uom)} / ${formatQuantity(result.denominator_exact, result.group.uom)}`;
  }
  return ratio(result);
}

const scoped = useScopeRequests(() => {
  filters.value = { from: '', to: '', asOf: '', supplier: '' };
  void apply();
});
async function load(page: number) {
  const request = scoped.start('metrics');
  const warehouseId = sessionStore.state.activeWarehouseId;
  data.value = null;
  error.value = '';
  if (!warehouseId) {
    loading.value = false;
    error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  try {
    const result = await apiClient.get<SupplierMetricsResponse>('/inbound/metrics', {
      params: { warehouse_id: warehouseId, mode: sessionStore.state.mode, ...applied, page, limit: 20 },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (request.current()) {
      data.value = result.data;
      if (!applied.as_of && result.data.as_of) applied.as_of = result.data.as_of;
    }
  } catch (cause) {
    if (request.current()) error.value = businessReadError(cause, 'kinerja pemasok');
  } finally {
    if (request.current()) loading.value = false;
  }
}
function apply() {
  applied = {
    date_from: filters.value.from || undefined, date_to: filters.value.to || undefined,
    as_of: filters.value.asOf || undefined, supplier_code: filters.value.supplier.trim() || undefined,
  };
  return load(1);
}

onMounted(() => { void apply(); });
</script>

<template>
  <section
    class="mx-auto w-full max-w-7xl space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
    :aria-busy="loading"
  >
    <RouterLink v-if="sessionStore.hasPermission('supplier.metrics.read') && (sessionStore.state.role === 'PURCHASING' || sessionStore.state.role === 'MANAGEMENT')"
      :to="{ path: sessionStore.state.role === 'MANAGEMENT' ? '/management/scorecards' : '/purchasing/scorecards',
        query: { warehouse_id: sessionStore.state.activeWarehouseId, from: applied.date_from, to: applied.date_to, as_of: applied.as_of, supplier_code: applied.supplier_code } }"
      class="font-semibold text-siris-primary underline">Buka penilaian kinerja untuk periode dan pemasok ini</RouterLink>
    <p
      data-testid="metrics-filter-status"
      class="text-sm text-siris-muted"
    >
      Gudang aktif: {{ sessionStore.activeWarehouse.value?.name ?? 'Belum dipilih' }} · {{ modeLabel(sessionStore.state.mode) }}
    </p>
    <form
      class="flex flex-wrap items-end gap-3 text-sm"
      @submit.prevent="apply"
    >
      <label class="grid gap-1">Kode pemasok<input
        v-model="filters.supplier"
        maxlength="128"
        class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
      ></label>
      <label class="grid gap-1">Dari tanggal<input
        v-model="filters.from"
        type="date"
        class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
      ></label>
      <label class="grid gap-1">Sampai tanggal<input
        v-model="filters.to"
        type="date"
        class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
      ></label>
      <label class="grid gap-1">Evaluasi per tanggal (WIB)<input
        v-model="filters.asOf"
        type="date"
        class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
      ></label>
      <button
        type="submit"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
      >
        Terapkan filter
      </button>
    </form>
    <p
      v-if="loading"
      role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
    >
      Memuat indikator pemasok…
    </p>
    <p
      v-if="error"
      role="alert"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      {{ error }}
    </p>
    <template v-if="data">
      <p class="text-sm text-siris-muted">
        {{ data.source_status === 'UJI_FIXTURE' ? 'Data simulasi' : 'Hasil perhitungan data simulasi' }}
        <span v-if="data.as_of"> · Evaluasi {{ formatDate(data.as_of) }} WIB</span>
        <span v-if="data.filter?.date_from || data.filter?.date_to"> · Periode {{ formatDate(data.filter.date_from) }} s.d. {{ formatDate(data.filter.date_to ?? data.as_of) }}</span>
      </p>
      <details class="text-sm text-siris-muted">
        <summary class="cursor-pointer">Detail Teknis</summary>
        Versi perhitungan {{ data.rules_version ?? data.oracle_version ?? '—' }}
      </details>
      <section
        v-if="data.population"
        class="rounded-lg bg-siris-canvas p-4 text-sm"
      >
        <h2 class="font-semibold text-siris-ink">
          Pesanan Belum Selesai
        </h2>
        <p>{{ data.population.backlog.open_overdue_count }} pesanan terlambat · {{ data.population.backlog.open_count }} masih berjalan dari {{ data.population.backlog.due_cohort_count }} pesanan dengan batas kebutuhan pada periode ini.</p>
        <p
          v-if="data.population.completion.known_in_period_count"
          class="font-medium"
        >
          {{ data.population.completion.known_in_period_count }} penerimaan yang ditutup memiliki bukti kedatangan fisik pada periode ini.
        </p>
        <p
          v-if="data.population.completion.period_unknown_count"
          class="mt-1 text-siris-muted"
        >
          {{ data.population.completion.period_unknown_count }} penerimaan yang ditutup belum memiliki bukti kedatangan fisik. Indikator waktu tidak mencakup penerimaan tersebut.
        </p>
        <p
          v-if="data.population.source_coverage === 'UNKNOWN'"
          class="text-siris-muted"
        >
          Kelengkapan sumber belum diketahui.
        </p>
      </section>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <article
          v-for="item in results"
          :key="item.value.metric"
          class="space-y-2 rounded-lg border border-siris-border bg-siris-card p-4"
        >
          <h2 class="font-semibold text-siris-ink">
            {{ item.label }}
          </h2>
          <p class="text-2xl font-semibold tabular-nums">
            {{ formatValue(item.value, item.physical) }}
          </p>
          <p
            v-if="physicalUnavailable(item.physical) || item.value.value == null || item.value.insufficient_data"
            class="text-sm text-siris-muted"
          >
            {{ item.physical && data.physical_delivery_status === 'UNKNOWN' ? 'Data waktu pengiriman fisik belum terverifikasi.' : businessLabel(item.value.unavailable_reason) }}
          </p>
          <p class="text-sm">
            {{ item.value.eligible_count ?? '—' }} data dihitung · {{ item.value.excluded_count }} tidak dihitung
          </p>
          <details class="text-sm">
            <summary class="cursor-pointer font-semibold text-siris-primary">
              Cakupan dan cara baca
            </summary>
            <dl class="mt-2 space-y-1 text-siris-muted">
              <div v-if="item.value.numerator != null && item.value.denominator != null">
                <dt class="inline">
                  Jumlah yang memenuhi kriteria / jumlah yang dinilai
                </dt><dd class="inline">
                  {{ ratio(item.value) }}
                </dd>
              </div>
              <div v-if="item.value.population_count != null">
                <dt class="inline">
                  Jumlah data yang diperiksa
                </dt><dd class="inline">
                  {{ item.value.population_count }}
                </dd>
              </div>
              <div v-if="item.value.cohort_anchor">
                <dt class="inline">
                  Dasar periode
                </dt><dd class="inline">
                  {{ businessLabel(item.value.cohort_anchor) }}
                </dd>
              </div>
              <div v-if="item.value.period">
                <dt class="inline">
                  Periode
                </dt><dd class="inline">
                  {{ item.value.period.from ? formatDate(item.value.period.from) : 'Awal data tersedia' }} s.d. {{ formatDate(item.value.period.to) }} WIB
                </dd>
              </div>
              <div v-if="item.value.time_basis">
                <dt class="inline">
                  Tanggal yang digunakan dalam penilaian
                </dt><dd class="inline">
                  {{ businessLabel(item.value.time_basis) }}
                </dd>
              </div>
              <div v-if="item.value.rules_version">
                <dt class="inline">
                  Versi aturan
                </dt><dd class="inline">
                  <details><summary>Detail Teknis</summary>{{ item.value.rules_version }}</details>
                </dd>
              </div>
            </dl>
            <ul
              v-if="item.value.exclusions.length"
              class="mt-2 list-inside list-disc text-siris-muted"
            >
              <li
                v-for="reason in item.value.exclusions"
                :key="reason.reason"
              >
                {{ businessLabel(reason.reason) }} · {{ reason.count }}
              </li>
            </ul>
          </details>
        </article>
      </div>
      <section class="space-y-2">
        <h2 class="font-bold text-siris-ink">
          Pemenuhan Jumlah per Pemasok, Barang, dan Satuan
        </h2>
        <p
          v-if="!data.s_fill.length"
          class="text-sm text-siris-muted"
        >
          Belum ada kelompok pemenuhan jumlah untuk halaman dan periode ini.
        </p>
        <div
          v-else
          class="overflow-x-auto rounded-lg border border-siris-border"
        >
          <table class="w-full min-w-[39rem] text-left text-sm">
            <caption class="sr-only">Persentase dan jumlah pemenuhan per pemasok, barang, dan satuan</caption>
            <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Pemasok
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Barang
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Satuan
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Persentase pemenuhan
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Jumlah terpenuhi / kebutuhan
                </th><th
                  scope="col"
                  class="p-3 font-semibold text-siris-ink"
                >
                  Cakupan
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="fill in data.s_fill"
                :key="JSON.stringify(fill.group)"
                class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
              >
                <th scope="row" class="p-3">
                  {{ fill.group.supplier_code }}
                </th><td class="p-3">
                  {{ fill.group.material_code }}
                </td><td class="p-3">
                  {{ fill.group.uom }}
                </td>
                <td class="p-3 font-semibold">
                  {{ formatValue(fill) }}
                </td><td class="p-3">
                  {{ fillRatio(fill) }}
                </td>
                <td class="p-3">
                  {{ fill.eligible_count ?? '—' }} data dihitung · {{ fill.excluded_count }} tidak dihitung
                  <details v-if="fill.exclusions.length">
                    <summary class="cursor-pointer">
                      Alasan
                    </summary><p
                      v-for="reason in fill.exclusions"
                      :key="reason.reason"
                    >
                      {{ businessLabel(reason.reason) }} · {{ reason.count }}
                    </p>
                  </details>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <details
        v-if="data.inbound_facts?.length"
        class="rounded-md border border-siris-border p-3 text-sm"
      >
        <summary class="cursor-pointer font-semibold text-siris-primary">
          Nomor pesanan masuk pada halaman ini
        </summary>
        <ul class="mt-2 divide-y divide-siris-border">
          <li
            v-for="fact in data.inbound_facts"
            :key="fact.inbound_id"
            class="py-2"
          >
            <RouterLink
              v-if="canTrace"
              :to="inboundHistoryLink(fact, sessionStore.state.activeWarehouseId, data.as_of)"
              class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
            >
              {{ compactTechnicalRefs(fact.source_ref) }}
            </RouterLink>
            <strong v-else>{{ compactTechnicalRefs(fact.source_ref) }}</strong> · {{ businessLabel(fact.lifecycle) }} · Janji pengiriman yang berlaku {{ fact.effective_commitment ? formatDate(fact.effective_commitment.promised_date) : 'Belum tersedia' }}
          </li>
        </ul>
      </details>
      <nav
        v-if="data.pagination && totalPages > 1"
        aria-label="Halaman rincian pemasok"
        class="flex flex-wrap items-center gap-3 text-sm"
      >
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="data.pagination.page <= 1"
          @click="load(data.pagination.page - 1)"
        >
          Sebelumnya
        </button>
        <span>Halaman {{ data.pagination.page }} dari {{ totalPages }}</span>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="data.pagination.page >= totalPages"
          @click="load(data.pagination.page + 1)"
        >
          Berikutnya
        </button>
      </nav>
      <details
        v-if="data.open_decisions?.length"
        class="text-sm text-siris-muted"
      >
        <summary class="cursor-pointer">Detail Teknis</summary><ul class="mt-2 list-inside list-disc">
          <li
            v-for="decision in data.open_decisions"
            :key="decision"
          >
            <AssessmentNote :note="decision" />
          </li>
        </ul>
      </details>
    </template>
  </section>
</template>
