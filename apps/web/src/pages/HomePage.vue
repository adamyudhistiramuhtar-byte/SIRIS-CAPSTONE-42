<script setup lang="ts">
import { metricLabel } from '../shared/display/management';
import { computed, onMounted, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import type { CorrectionListItemDto, DashboardQueueItemDto, Permission } from '@siris/contracts';
import BaseButton from '../components/primitives/BaseButton.vue';
import StatusBadge from '../components/primitives/StatusBadge.vue';
import BusinessDateFilters from '../components/patterns/BusinessDateFilters.vue';
import ContentState from '../components/patterns/ContentState.vue';
import TableSection from '../components/patterns/TableSection.vue';
import ManagementDashboardDetails from '../components/management/ManagementDashboardDetails.vue';
import PurchasingDashboardDetails from '../components/purchasing/PurchasingDashboardDetails.vue';
import { getNavigationFor } from '../shared/access/navigation';
import { ApiClientError, apiClient } from '../shared/api/client';
import type { DashboardDto } from '../shared/api/phase10-contracts';
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { businessLabel, businessReadError } from '../shared/display/business';
import { formatDate, formatDateTime, formatNumber, shortId, workflowStateLabel } from '../shared/display/format';
import { correctionKind } from '../shared/display/warehouse';
import { canRenderRoute } from '../router/access-guard';
import { sessionStore } from '../shared/session/session-context';

const session = sessionStore.state;
const router = useRouter();
const from = ref('');
const to = ref('');
const contextFilter = ref('');
const appliedFilter = ref('');
const data = shallowRef<DashboardDto | null>(null);
const loading = ref(false);
const error = ref('');
const forbidden = ref(false);
const pendingCorrections = shallowRef<CorrectionListItemDto[] | null>(null);
const correctionError = ref('');

const shortcuts = computed(() => getNavigationFor(session.role, session.mode, sessionStore.hasPermission)
  .filter((group) => group.title !== 'Utama' && group.title !== 'Pengelolaan Akun'));
const operations = computed(() => data.value?.role === 'PRODUCTION' ? null : data.value);
const inboundPriority = computed(() => {
  const summary = operations.value;
  if (!summary || !(summary.inbound.open_overdue_count || summary.inbound.final_exception_count)) return null;
  const management = summary.role === 'MANAGEMENT';
  if (!allowed(management ? 'supplier.metrics.read' : 'inbound.read')) return null;
  return {
    path: management ? '/management/inbound' : '/inbound/exceptions',
    query: { warehouse_id: summary.warehouse_id, as_of: summary.period.asOf },
  };
});
const workOrders = computed(() => data.value?.work_orders);
const latestSource = computed(() => data.value?.role === 'PRODUCTION' ? workOrders.value?.latest_recorded_at : operations.value?.freshness.latest_source_commit_at);
const priorityGroups = computed(() => {
  if (!operations.value) return [];
  const { cases, tasks } = operations.value;
  return [
    { title: 'Kasus terbuka', ...cases },
    ...(tasks ? [{ title: 'Tugas terbuka saat ini', ...tasks }] : []),
  ];
});
const series = computed(() => operations.value?.charts.inbound.series ?? []);
const scale = computed(() => Math.max(1, ...series.value.map((row) => Math.max(row.open, row.final))));
const labels: Record<DashboardQueueItemDto['target_type'], string> = {
  DAMAGE_REPORT: 'Barang rusak', DISCREPANCY_CASE: 'Selisih Stok',
  SUPPLIER_CASE: 'Masalah pemasok', RECOMMENDATION: 'Rekomendasi',
};

const requests = useScopeRequests(() => {
  from.value = '';
  to.value = '';
  contextFilter.value = '';
  void load();
});

function allowed(permission: Permission) {
  return sessionStore.hasPermission(permission);
}

function priorityLink(item: DashboardQueueItemDto): string | null {
  // The API supplies entity paths. Only open a route whose UI is installed.
  const managementPaths: Record<DashboardQueueItemDto['target_type'], string> = {
    DAMAGE_REPORT: '/management/cases/', SUPPLIER_CASE: '/management/cases/',
    DISCREPANCY_CASE: '/management/discrepancies/', RECOMMENDATION: '/management/recommendations/',
  };
  const path = session.role === 'MANAGEMENT' ? managementPaths[item.target_type] + item.id
    : session.role === 'PURCHASING' && (['DAMAGE_REPORT', 'SUPPLIER_CASE', 'RECOMMENDATION'] as const)
    .some((type) => type === item.target_type) ? '/purchasing' + item.href : item.href;
  if (!path.startsWith('/') || path.startsWith('//') || !path.endsWith(`/${item.id}`)) return null;
  const target = router.resolve(path);
  if (target.name === 'not-found' || !target.matched.length || !canRenderRoute(target, sessionStore)) return null;
  if (session.role === 'WAREHOUSE' && item.target_type === 'DAMAGE_REPORT' && item.state === 'READY_FOR_REVIEW') {
    return `/damage-reports/verification/${item.id}`;
  }
  return path;
}

function showRatio(metric: { value: number | null; insufficient_data: boolean }) {
  return metric.value === null || metric.insufficient_data ? 'Belum dapat dihitung' : `${formatNumber(metric.value)}%`;
}

async function load() {
  requests.cancel('dashboard');
  const warehouseId = session.activeWarehouseId;
  data.value = null;
  pendingCorrections.value = null;
  correctionError.value = '';
  error.value = '';
  forbidden.value = false;
  if (!warehouseId || session.mode !== 'UJI') {
    loading.value = false;
    return;
  }
  const request = requests.start('dashboard');
  loading.value = true;
  try {
    await sessionStore.ensurePermissions();
    if (!request.current()) return;
    if (!allowed('dashboard.operational.read')) {
      forbidden.value = sessionStore.permissionStatus.value === 'ready';
      error.value = forbidden.value ? 'Beranda tidak tersedia dalam cakupan ini.' : 'Izin gudang belum dapat diperiksa.';
      return;
    }
    // The dashboard accepts inclusive WIB calendar dates. Its SQL computes the next-day exclusive bound.
    appliedFilter.value = contextFilter.value.trim();
    const response = await apiClient.get<DashboardDto>('/dashboard', {
      params: { warehouse_id: warehouseId, mode: 'UJI', from: from.value || undefined, to: to.value || undefined,
        supplier_code: session.role === 'PURCHASING' || session.role === 'MANAGEMENT' ? appliedFilter.value || undefined : undefined,
        item_code: session.role === 'PRODUCTION' ? appliedFilter.value || undefined : undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    if (response.data.warehouse_id !== warehouseId || response.data.mode !== 'UJI' || response.data.role !== session.role) {
      error.value = 'Cakupan beranda berubah. Periksa gudang aktif dan muat ulang.';
      return;
    }
    data.value = response.data;
    if ((session.role === 'WAREHOUSE' || session.role === 'PURCHASING') && allowed('correction.request')) {
      try {
        const corrections = await apiClient.get<{ items: CorrectionListItemDto[] }>('/corrections', {
          params: { warehouse_id: warehouseId, mode: 'UJI', view: 'owner', state: 'REQUESTED', limit: 5 },
          signal: request.signal, responseFormat: 'envelope',
        });
        if (request.current()) pendingCorrections.value = corrections.data.items.filter((row) => row.warehouse_id === warehouseId);
      } catch (cause) {
        if (request.current()) correctionError.value = businessReadError(cause, 'koreksi milik akun');
      }
    }
  } catch (cause) {
    if (!request.current()) return;
    forbidden.value = cause instanceof ApiClientError && cause.statusCode === 403;
    error.value = businessReadError(cause, 'dashboard');
  } finally {
    if (request.current()) loading.value = false;
  }
}

function resetFilters() {
  from.value = '';
  to.value = '';
  contextFilter.value = '';
  void load();
}

onMounted(load);
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6">
    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6" aria-labelledby="dashboard-title">
      <h2 id="dashboard-title" class="text-base font-semibold text-siris-ink">Periode dan Pembaruan Data</h2>
      <BusinessDateFilters
        v-if="session.activeWarehouseId"
        v-model:from="from" v-model:to="to"
        :label="session.role === 'PRODUCTION' ? 'Periode perintah kerja (WIB)' : 'Periode beranda (WIB)'"
        :loading="loading" @apply="load" @reset="resetFilters"
      >
        <label v-if="session.role === 'PURCHASING' || session.role === 'PRODUCTION' || session.role === 'MANAGEMENT'" class="grid gap-1 text-sm font-semibold">
          {{ session.role === 'PRODUCTION' ? 'Kode barang' : 'Kode pemasok' }}
          <input v-model="contextFilter" maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
        </label>
      </BusinessDateFilters>
      <ContentState v-if="!session.activeWarehouseId" state="unavailable" message="Akun ini belum memiliki gudang aktif." />
      <ContentState v-else-if="loading" state="loading" message="Memuat ringkasan untuk gudang aktif…" />
      <ContentState v-else-if="error" :state="forbidden ? 'forbidden' : 'error'" :message="error" retry-label="Coba lagi" @retry="load" />
      <template v-else-if="data">
        <dl class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div><dt class="text-siris-muted">Periode yang ditampilkan</dt><dd>{{ formatDate(data.period.from) }} – {{ formatDate(data.period.to) }}</dd></div>
          <div><dt class="text-siris-muted">Ditinjau per tanggal</dt><dd>{{ formatDate(data.period.asOf) }} WIB</dd></div>
          <div><dt class="text-siris-muted">Terakhir dimuat</dt><dd>{{ formatDateTime(data.refreshed_at) }}</dd></div>
          <div><dt class="text-siris-muted">Sumber terakhir</dt><dd>{{ latestSource ? formatDateTime(latestSource) : 'Belum tercatat' }}</dd></div>
        </dl>
        <BaseButton variant="secondary" @click="load">Perbarui beranda</BaseButton>
        <ContentState
          v-if="operations && (operations.freshness.pending || operations.freshness.failed)"
          state="stale"
          :message="`Pembaruan dari koreksi: ${operations.freshness.pending} tertunda dan ${operations.freshness.failed} gagal. Sebagian hasil mungkin masih memakai versi sebelumnya.`"
        />
      </template>
    </section>

    <section v-if="operations && (inboundPriority || priorityGroups.some(group => group.overdue))"
      class="space-y-3 rounded-lg border border-siris-border border-l-4 border-l-siris-warning bg-siris-card p-5" aria-labelledby="priorities">
      <h2 id="priorities" class="text-base font-semibold">Perlu ditindaklanjuti</h2>
      <div class="flex flex-wrap gap-x-6 gap-y-3 text-sm">
        <RouterLink v-if="inboundPriority" :to="inboundPriority"
          class="font-medium text-siris-primary underline">
          {{ operations.inbound.open_overdue_count }} pesanan lewat batas waktu barang dibutuhkan ·
          {{ operations.inbound.final_exception_count }} penerimaan bermasalah
        </RouterLink>
        <template v-for="(group, index) in priorityGroups" :key="group.title">
          <a v-if="group.overdue" :href="`#priority-${index}`" class="font-medium text-siris-primary underline">
            {{ group.title }} · {{ group.overdue }} lewat target
          </a>
        </template>
      </div>
    </section>
    <div v-if="data" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <section v-if="operations" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5">
        <h3 class="text-base font-semibold">Pesanan masuk</h3>
        <dl class="space-y-2 text-sm">
          <div><dt>Pesanan pada periode ini</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.source_count }}</dd></div>
          <div><dt>Pesanan terbuka</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.open_backlog_count }}</dd></div>
          <div><dt>Pesanan terbuka yang lewat batas waktu barang dibutuhkan</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.open_overdue_count }}</dd></div>
          <div><dt>Pesanan ditutup dengan masalah penerimaan</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.final_exception_count }}</dd></div>
          <template v-if="data.role === 'PURCHASING'">
            <div><dt>Pesanan terlambat ditutup</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.time_exception_count }}</dd></div>
            <div><dt>Pesanan ditutup dengan selisih jumlah</dt><dd class="font-semibold tabular-nums">{{ operations.inbound.quantity_exception_count }}</dd></div>
          </template>
        </dl>
        <RouterLink v-if="allowed('inbound.read')" :to="{ path: '/inbound/exceptions', query: { as_of: data.period.asOf } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">
          Tinjau pemantauan penerimaan
        </RouterLink>
        <RouterLink v-else-if="data.role === 'MANAGEMENT' && allowed('supplier.metrics.read')"
          :to="{ path: '/management/inbound', query: { warehouse_id: data.warehouse_id, as_of: data.period.asOf } }"
          class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Tinjau kondisi penerimaan</RouterLink>
      </section>
      <section v-if="operations?.inventory" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5">
        <h3 class="text-base font-semibold">{{ metricLabel('I_EXACT') }}</h3>
        <p class="text-xl font-semibold">{{ showRatio(operations.inventory.metrics.i_exact) }}</p>
        <p v-if="operations.inventory.metrics.i_exact.denominator" class="text-sm">
          {{ operations.inventory.metrics.i_exact.numerator }} dari {{ operations.inventory.metrics.i_exact.denominator }} data stok dan fisik yang dapat dibandingkan cocok.
        </p>
        <p class="text-sm">{{ operations.inventory.coverage.selected_count }} dari {{ operations.inventory.coverage.considered_count }} waktu acuan stok memiliki hasil perbandingan stok yang dipakai.</p>
        <p v-if="data.role === 'WAREHOUSE'" class="text-sm">
          Cakupan Hitung Fisik {{ showRatio(operations.inventory.metrics.i_cover) }}
          <span v-if="operations.inventory.metrics.i_cover.denominator"> · {{ operations.inventory.metrics.i_cover.numerator }} dari {{ operations.inventory.metrics.i_cover.denominator }} barang pada cakupan data indikator</span>.
        </p>
        <p v-if="operations.inventory.stock.snapshot_count" class="text-sm">{{ operations.inventory.stock.material_count }} jenis barang pada data stok sistem yang tersedia.</p>
        <p v-else class="text-sm text-siris-muted">Belum ada kondisi stok tercatat pada periode ini.</p>
        <RouterLink v-if="allowed('inventory.metrics.read')" :to="{ path: '/inventory/metrics', query: { warehouse_id: data.warehouse_id, as_of: data.period.asOf, from: data.period.from, to: data.period.to } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">
          Tinjau indikator persediaan
        </RouterLink>
      </section>
      <section v-if="data.role === 'WAREHOUSE' && operations" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5">
        <h3 class="text-base font-semibold">Sumber stok dan pergerakan</h3>
        <p v-if="operations.inventory?.stock.snapshot_count" class="text-sm">{{ operations.inventory.stock.movement_count }} baris kartu stok dari {{ operations.inventory.stock.snapshot_count }} data stok sistem pada periode ini.</p>
        <p v-else class="text-sm text-siris-muted">Data stok sistem belum tersedia untuk periode ini.</p>
        <p class="text-sm text-siris-muted">Cakupan kartu stok belum diketahui. Volume fisik ditampilkan per baris dan satuan. Ambang stok minimum belum tersedia.</p>
        <RouterLink v-if="allowed('inventory.sources.write')" :to="{ path: '/inventory/movements', query: { warehouse_id: data.warehouse_id, from: data.period.from, to: data.period.to ?? data.period.asOf } }"
          class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Lihat sumber barang keluar</RouterLink>
        <RouterLink v-if="allowed('inbound.read')" :to="{ path: '/inbound/orders', query: { warehouse_id: data.warehouse_id, receipt_from: data.period.from, receipt_to: data.period.to ?? data.period.asOf } }"
          class="block font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Lihat jumlah penerimaan per pesanan</RouterLink>
      </section>
      <section v-if="operations?.supplier" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5">
        <h3 class="text-base font-semibold">Kinerja pemasok</h3>
        <dl class="space-y-2 text-sm">
          <template v-for="metric in [
            { label: metricLabel('OTD_R'), ratio: operations.supplier.metrics.otd_r, basis: 'Penerimaan yang ditutup dengan bukti waktu kedatangan fisik' },
            { label: metricLabel('OTD_C'), ratio: operations.supplier.metrics.otd_c, basis: 'Penerimaan yang ditutup dengan janji pengiriman yang berlaku dan bukti kedatangan fisik' },
            { label: metricLabel('QUANTITY_MISMATCH_RATE'), ratio: operations.supplier.metrics.quantity_mismatch_rate, basis: 'Penerimaan yang ditutup dengan jumlah dan satuan sebanding' },
          ]" :key="metric.label">
            <div>
              <dt>{{ metric.label }}</dt>
              <dd class="font-semibold tabular-nums">{{ showRatio(metric.ratio) }}</dd>
              <dd v-if="metric.ratio.denominator" class="text-siris-muted">{{ metric.ratio.numerator }} dari {{ metric.ratio.denominator }} pesanan yang memenuhi kriteria</dd>
              <dd v-else class="text-siris-muted">{{ businessLabel(metric.ratio.unavailable_reason ?? 'NO_ELIGIBLE_DATA') }}</dd>
              <dd v-if="data.role === 'PURCHASING'" class="text-siris-muted">{{ metric.basis }}</dd>
            </div>
          </template>
          <template v-if="data.role === 'PURCHASING'">
            <div><dt>{{ metricLabel('S_LEAD') }}</dt>
              <dd class="font-semibold tabular-nums">{{ operations.supplier.metrics.s_lead.value == null ? 'Belum tersedia' : formatNumber(operations.supplier.metrics.s_lead.value) + ' hari' }}</dd>
              <dd class="text-siris-muted">{{ operations.supplier.metrics.s_lead.denominator == null ? businessLabel(operations.supplier.metrics.s_lead.unavailable_reason ?? 'NO_ELIGIBLE_DATA') : operations.supplier.metrics.s_lead.denominator + ' penerimaan yang ditutup memenuhi kriteria' }}</dd>
            </div>
            <div><dt>{{ metricLabel('S_CHANGE') }}</dt><dd class="font-semibold tabular-nums">{{ formatNumber(operations.supplier.metrics.s_change.value) }}</dd>
              <dd v-if="operations.supplier.metrics.s_change.value == null" class="text-siris-muted">{{ businessLabel(operations.supplier.metrics.s_change.unavailable_reason ?? 'NO_ELIGIBLE_DATA') }}</dd>
            </div>
          </template>
        </dl>
        <RouterLink v-if="allowed('supplier.metrics.read')" :to="{ path: '/inbound/metrics', query: { warehouse_id: data.warehouse_id, as_of: data.period.asOf, from: data.period.from, to: data.period.to, supplier_code: appliedFilter || undefined } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">
          Tinjau indikator pemasok dan pemenuhan per satuan
        </RouterLink>
        <RouterLink v-if="data.role === 'PURCHASING' && allowed('supplier.metrics.read')"
          :to="{ path: '/purchasing/scorecards', query: { warehouse_id: data.warehouse_id, as_of: data.period.asOf, from: data.period.from, to: data.period.to, supplier_code: appliedFilter || undefined } }"
          class="block font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ operations.supplier.policy ? 'Lihat penilaian pemasok dengan aturan versi ' + operations.supplier.policy.version : 'Lihat ketersediaan penilaian kinerja' }}</RouterLink>
        <p v-if="data.role === 'PURCHASING'" class="text-sm text-siris-muted">Tingkat cacat memerlukan data inspeksi lengkap. Ketersediaan pemasok memerlukan riwayat pasokan.</p>
      </section>
      <section v-if="workOrders" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5">
        <h3 class="text-base font-semibold">Data Kebutuhan Bahan Produksi</h3>
        <p v-if="workOrders.reference_count" class="text-sm">{{ workOrders.linked_reference_count }} dari {{ workOrders.reference_count }} rujukan terhubung ke pesanan masuk.</p>
        <p v-else class="text-sm text-siris-muted">Rujukan perintah kerja belum tersedia pada periode ini.</p>
        <p class="text-sm text-siris-muted">Penilaian potensi kendala produksi memerlukan data kebutuhan dan ketersediaan barang yang sah.</p>
        <RouterLink v-if="allowed('work_order.read')" :to="{ path: '/materials/work-orders', query: { warehouse_id: data.warehouse_id, material_code: data.role === 'PRODUCTION' ? appliedFilter || undefined : undefined } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">
          Buka kebutuhan bahan produksi
        </RouterLink>
        <RouterLink v-if="data.role === 'PRODUCTION' && allowed('notification.own.read')" to="/notifications" class="block text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Lihat perubahan informasi untuk perintah kerja terkait</RouterLink>
      </section>
    </div>

    <PurchasingDashboardDetails v-if="data?.role === 'PURCHASING' && operations" :dashboard="operations" :supplier-code="appliedFilter" />
    <ManagementDashboardDetails v-if="data?.role === 'MANAGEMENT' && operations" :dashboard="operations" :supplier-code="appliedFilter" />

    <section v-if="series.length" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5" aria-labelledby="inbound-trend">
      <h3 id="inbound-trend" class="text-base font-semibold">Jumlah pesanan per tanggal</h3>
      <p class="text-sm text-siris-muted">Pesanan terbuka dikelompokkan menurut batas waktu barang dibutuhkan. Penerimaan yang ditutup menurut tanggal penutupan.</p>
      <p v-if="data?.role === 'WAREHOUSE' && operations" class="text-sm text-siris-muted">Grafik mencakup {{ operations.inbound.source_count }} pesanan pada periode ini. Satuan grafik adalah jumlah pesanan.</p>
      <ul class="max-h-80 space-y-3 overflow-y-auto">
        <li v-for="day in series" :key="day.date" class="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3 text-sm">
          <time :datetime="day.date">{{ formatDate(day.date) }}</time>
          <div class="grid gap-1">
            <div class="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
              <span>Masih berjalan {{ day.open }}</span>
              <span aria-hidden="true" class="block h-2 rounded bg-siris-primary" :style="{ width: `${day.open / scale * 100}%` }" />
            </div>
            <div class="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
              <span>Sudah ditutup {{ day.final }}</span>
              <span aria-hidden="true" class="block h-2 rounded bg-siris-muted" :style="{ width: `${day.final / scale * 100}%` }" />
            </div>
          </div>
        </li>
      </ul>
    </section>

    <section v-for="(group, index) in priorityGroups" :id="`priority-${index}`" :key="group.title" class="scroll-mt-20 space-y-3">
      <p class="text-sm text-siris-muted">{{ group.open }} terbuka · {{ group.overdue }} lewat target</p>
      <TableSection :title="group.title">
        <template #head>
          <tr><th scope="col" class="p-3">Jenis dan rujukan</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Target tindak lanjut</th></tr>
        </template>
        <tr v-for="item in group.priority_items" :key="item.id">
          <th scope="row" class="p-3">
            <RouterLink v-if="priorityLink(item)" :to="{ path: priorityLink(item) ?? item.href, query: { warehouse_id: data?.warehouse_id,
              type: data?.role === 'MANAGEMENT' && item.target_type === 'DAMAGE_REPORT' ? 'damage-report' : undefined } }"
              class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ labels[item.target_type] }}</RouterLink>
            <span v-else>{{ labels[item.target_type] }}</span>
            <p class="text-xs text-siris-muted">{{ shortId('REF', item.id) }}</p>
          </th>
          <td class="p-3"><StatusBadge :variant="item.overdue ? 'warning' : 'neutral'">{{ item.overdue ? 'Lewat target · ' : '' }}{{ workflowStateLabel(item.state) }}</StatusBadge></td>
          <td class="p-3">{{ item.due_at ? formatDateTime(item.due_at) : 'Belum dijadwalkan' }}</td>
        </tr>
        <tr v-if="!group.priority_items.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada tindakan prioritas.</td></tr>
      </TableSection>
    </section>
    <ContentState v-if="correctionError" state="error" :message="correctionError" retry-label="Perbarui beranda" @retry="load" />
    <TableSection v-if="pendingCorrections" title="Pengajuan Saya yang Menunggu Keputusan Manajemen">
      <template #head><tr><th scope="col" class="p-3">Nomor atau rujukan berkas asal</th><th scope="col" class="p-3">Jenis data</th><th scope="col" class="p-3">Tanggal pengajuan</th></tr></template>
      <tr v-for="item in pendingCorrections" :key="item.id">
        <th scope="row" class="p-3"><RouterLink :to="{ path: (data?.role === 'PURCHASING' ? '/purchasing/corrections/' : '/corrections/') + item.id,
          query: { warehouse_id: item.warehouse_id } }" class="text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ item.source_reference }}</RouterLink></th>
        <td class="p-3">{{ correctionKind(item.kind) }}</td><td class="p-3">{{ formatDateTime(item.created_at) }}</td>
      </tr>
      <tr v-if="!pendingCorrections.length"><td colspan="3" class="p-3 text-siris-muted">Tidak ada koreksi milik akun ini yang menunggu keputusan.</td></tr>
    </TableSection>
    <section v-if="data?.role === 'PURCHASING' && allowed('case.read')" class="space-y-2">
      <h2 class="text-base font-semibold text-siris-ink">Keputusan dan Pengembalian yang Perlu Ditinjau</h2>
      <div class="flex flex-wrap gap-4">
        <RouterLink :to="{ path: '/purchasing/damage-reports', query: { warehouse_id: data.warehouse_id, pending: 'disposition' } }"
          class="text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Laporan yang dapat diputuskan</RouterLink>
        <RouterLink :to="{ path: '/purchasing/returns', query: { warehouse_id: data.warehouse_id, pending: 'returns' } }"
          class="text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Pengembalian yang masih terbuka</RouterLink>
      </div>
    </section>
    <section v-if="shortcuts.length" class="space-y-3" aria-labelledby="quick-tasks-heading">
      <h2 id="quick-tasks-heading" class="text-base font-semibold">Alur kerja utama</h2>
      <div class="grid gap-3 md:grid-cols-2">
        <section v-for="group in shortcuts" :key="group.title" class="space-y-2 rounded-lg border border-siris-border bg-siris-card p-5">
          <h3 class="text-sm font-semibold">{{ group.title }}</h3>
          <ul class="flex flex-wrap gap-x-4 gap-y-2">
            <li v-for="item in group.items" :key="item.path">
              <RouterLink :to="item.path" class="text-sm text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ item.name }}</RouterLink>
            </li>
          </ul>
        </section>
      </div>
    </section>
  </div>
</template>