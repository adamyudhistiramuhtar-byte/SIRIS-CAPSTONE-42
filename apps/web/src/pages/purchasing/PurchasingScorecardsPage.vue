<script setup lang="ts">
import { metricLabel, categoryName } from '../../shared/display/management';
import { computed, onMounted, ref, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import type { SupplierScorecardDto } from '@siris/contracts';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { apiClient } from '../../shared/api/client';
import type { SupplierScorecards } from '../../shared/api/purchasing-contracts';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { businessLabel, businessReadError } from '../../shared/display/business';
import { formatDate, formatNumber, formatScore, readBusinessDate } from '../../shared/display/format';

import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const props = defineProps<{ management?: boolean }>();
const scopeMatches = route.query.warehouse_id === sessionStore.state.activeWarehouseId;
const from = ref(scopeMatches ? readBusinessDate(route.query.from) : '');
const to = ref(scopeMatches ? readBusinessDate(route.query.to) : '');
const asOf = ref(scopeMatches ? readBusinessDate(route.query.as_of) : '');
const supplier = ref(scopeMatches && typeof route.query.supplier_code === 'string' ? route.query.supplier_code : '');
const data = shallowRef<SupplierScorecards | null>(null);
const selected = shallowRef<SupplierScorecardDto | null>(null);
const loading = ref(false);
const error = ref('');
const visible = ref(25);
const appliedSupplier = ref('');
const evaluation = ref('');
const policyTargets = shallowRef<Record<string, string | null>>({});
const policyError = ref('');
const noScore: Record<string, string> = {
  NO_APPROVED_POLICY: 'Kebijakan yang disetujui belum tersedia untuk periode ini',
  REQUIRED_COMPONENT_UNAVAILABLE: 'Data komponen yang diwajibkan belum tersedia',
};
const requests = useScopeRequests(() => {
  data.value = null; selected.value = null; loading.value = false; error.value = ''; policyTargets.value = {}; policyError.value = '';
});
const filtered = computed(() => (data.value?.items ?? []).filter((row) => !evaluation.value ||
  (evaluation.value === 'below' ? row.below_target === true : evaluation.value === 'met' ? row.below_target === false : row.score === null)));
const rows = computed(() => filtered.value.slice(0, visible.value));

async function load() {
  const warehouseId = sessionStore.state.activeWarehouseId;
  if (!warehouseId || !sessionStore.hasPermission('supplier.metrics.read') ||
    sessionStore.state.role !== (props.management ? 'MANAGEMENT' : 'PURCHASING') || sessionStore.state.mode !== 'UJI') return;
  const request = requests.start('scorecards');
  data.value = null;
  selected.value = null;
  visible.value = 25;
  error.value = '';
  policyError.value = '';
  policyTargets.value = {};
  loading.value = true;
  appliedSupplier.value = supplier.value.trim();
  try {
    const result = await apiClient.get<SupplierScorecards>('/analytics/scorecards', {
      params: { warehouse_id: warehouseId, mode: 'UJI', as_of: asOf.value || undefined, from: from.value || undefined,
        to: to.value || undefined, supplier_code: appliedSupplier.value || undefined },
      signal: request.signal, responseFormat: 'envelope',
    });
    if (!request.current()) return;
    data.value = result.data;
    if (props.management && result.data.policy) {
      try {
        const { data: policy } = await apiClient.get<{ warehouse_id: string; version: number; components: { metric_code: string; target: string | null }[] }>(
          '/management/kpi-policies/' + encodeURIComponent(result.data.policy.id), {
            params: { warehouse_id: warehouseId, mode: 'UJI' }, signal: request.signal, responseFormat: 'envelope',
          });
        if (request.current() && policy.warehouse_id === warehouseId && policy.version === result.data.policy.version) {
          policyTargets.value = Object.fromEntries(policy.components.map((entry) => [entry.metric_code, entry.target]));
        }
      } catch (cause) {
        if (request.current()) policyError.value = businessReadError(cause, 'target indikator kebijakan');
      }
    }
  } catch (cause) {
    if (request.current()) error.value = businessReadError(cause, 'penilaian kinerja pemasok');
  } finally {
    if (request.current()) loading.value = false;
  }
}
function reset() {
  from.value = ''; to.value = ''; asOf.value = ''; supplier.value = ''; evaluation.value = ''; void load();
}
function scoreBasis(basis: string | null) {
  if (!basis) return 'Belum tersedia';
  if (basis === 'SUPPLIER_POLICY') return 'Kebijakan yang sama';
  try {
    const group: unknown = JSON.parse(basis);
    if (Array.isArray(group) && group.length === 2) return group.join(' · ');
  } catch { /* Readable fallback for an unfamiliar server label. */ }
  return basis;
}
onMounted(load);
</script>

<template>
  <section class="space-y-4">
    <BusinessDateFilters v-model:from="from" v-model:to="to" label="Periode penilaian pemasok (WIB)" :loading="loading" @apply="load" @reset="reset">
      <label class="grid gap-1 font-semibold">Kode pemasok
        <input v-model="supplier" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label class="grid gap-1 font-semibold">Tanggal acuan
        <input v-model="asOf" type="date" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="management" class="grid gap-1 font-semibold">Capaian evaluasi
        <select v-model="evaluation" class="min-h-9 rounded border border-siris-border px-2" @change="selected = null; visible = 25">
          <option value="">Semua capaian</option><option value="below">Di bawah target</option><option value="met">Target tercapai</option>
          <option value="unavailable">Skor belum tersedia</option>
        </select>
      </label>
    </BusinessDateFilters>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <ContentState v-else-if="loading" state="loading" message="Memuat kebijakan dan penilaian kinerja pemasok…" />
    <template v-if="data">
      <p class="text-sm text-siris-muted">{{ formatDate(data.period.from) }} – {{ formatDate(data.period.to) }} WIB · {{ data.population.source_count }} fakta pesanan masuk pada data yang tersedia untuk penilaian.</p>
      <p v-if="data.population.source_coverage === 'UNKNOWN'" class="text-sm text-siris-muted">Kelengkapan sumber pesanan masuk belum diketahui.</p>
      <p v-if="data.policy" class="text-sm">Kebijakan versi {{ data.policy.version }} · berlaku {{ formatDate(data.policy.effective_from) }} – {{ formatDate(data.policy.effective_to) }} WIB.</p>
      <ContentState v-else state="unavailable" message="Kebijakan yang disetujui belum mencakup periode terpilih. Skor, target, dan peringkat belum tersedia." />
      <div v-if="management" class="flex flex-wrap gap-3">
        <RouterLink v-if="data.policy" :to="{ path: '/management/kpi-policies/' + data.policy.id, query: { warehouse_id: sessionStore.state.activeWarehouseId } }"
          class="text-siris-primary underline">Lihat versi aturan penilaian, kategori, dan target</RouterLink>
        <RouterLink to="/management/reports" class="text-siris-primary underline">Buka laporan evaluasi dan temuan untuk penugasan</RouterLink>
      </div>
      <ContentState v-if="policyError" state="error" :message="policyError" />
      <TableSection title="Penilaian kinerja dan Peringkat Pemasok yang Sebanding" :has-next="filtered.length > visible" @next="visible += 25">
        <template #head><tr><th scope="col" class="p-3">Kode pemasok</th><th scope="col" class="p-3">Skor / target (skala 0–1)</th><th scope="col" class="p-3">Kategori</th>
          <th scope="col" class="p-3">Peringkat dan dasar penilaian</th><th scope="col" class="p-3">Alasan atau capaian</th></tr></template>
        <tr v-for="item in rows" :key="item.supplier_code">
          <th scope="row" class="p-3"><button type="button" class="font-semibold text-siris-primary underline" @click="selected = item">{{ item.supplier_code }}</button></th>
          <td class="p-3">{{ formatScore(item.score) }} / {{ formatScore(item.target) }}</td>
          <td class="p-3">{{ categoryName(item.category) }}</td>
          <td class="p-3">{{ appliedSupplier || item.rank === null ? 'Belum tersedia' : item.rank }}<span v-if="!appliedSupplier && item.rank !== null" class="block text-siris-muted">{{ scoreBasis(item.rank_basis) }}</span></td>
          <td class="p-3">{{ item.unavailable_reason ? noScore[item.unavailable_reason] ?? businessLabel(item.unavailable_reason) :
            item.below_target === true ? 'Di bawah target' : item.below_target === false ? 'Target tercapai' : 'Belum dapat dinilai' }}</td>
        </tr>
        <tr v-if="!rows.length"><td colspan="5" class="p-3 text-siris-muted">Tidak ada pemasok untuk periode dan filter tersebut.</td></tr>
      </TableSection>
      <TableSection v-if="selected?.components.length" :title="'Rincian Penilaian Pemasok ' + selected.supplier_code">
        <template #head><tr><th scope="col" class="p-3">Indikator</th><th scope="col" class="p-3">Nilai dan satuan</th>
          <th scope="col" class="p-3">Jumlah yang memenuhi kriteria / jumlah yang dinilai</th><th scope="col" class="p-3">Bobot / sumbangan nilai</th><th scope="col" class="p-3">Pengecualian dan alasan</th></tr></template>
        <tr v-for="component in selected.components" :key="component.metric_code">
          <th scope="row" class="p-3">{{ metricLabel(component.metric_code) }}</th>
          <td class="p-3">{{ component.value == null ? 'Belum tersedia' : formatNumber(component.value) }} {{ component.unit === 'PERCENT' ? '%' : component.unit === 'DAYS' ? 'hari' : component.unit === 'COUNT' ? 'kejadian' : '' }}
            <span v-if="management && policyTargets[component.metric_code] != null" class="block text-siris-muted">
              Target indikator {{ formatScore(policyTargets[component.metric_code]) }} {{ component.unit === 'DAYS' ? 'hari' : 'kejadian' }}
            </span></td>
          <td class="p-3">{{ component.numerator ?? '—' }} / {{ component.denominator ?? '—' }}</td>
          <td class="p-3">{{ formatScore(component.weight) }} / {{ formatScore(component.contribution) }}<span class="block text-siris-muted">Nilai per indikator {{ formatScore(component.normalized) }}</span></td>
          <td class="p-3">{{ component.excluded_count ?? '—' }}<span v-if="component.reason" class="block text-siris-muted">{{ businessLabel(component.reason) }}</span></td>
        </tr>
      </TableSection>
    </template>
  </section>
</template>
