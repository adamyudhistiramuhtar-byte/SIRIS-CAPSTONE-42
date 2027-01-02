<script setup lang="ts">
import { metricLabel } from '../../shared/display/management';
import { computed } from 'vue';
import type { InboundOrderDto, PaginatedData } from '@siris/contracts';
import BaseButton from '../primitives/BaseButton.vue';
import ContentState from '../patterns/ContentState.vue';
import TableSection from '../patterns/TableSection.vue';
import { apiClient } from '../../shared/api/client';
import type { DashboardDto } from '../../shared/api/phase10-contracts';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { formatDate, formatDateTime, formatNumber, formatSignedQuantity } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

type Operations = Exclude<DashboardDto, { role: 'PRODUCTION' }>;
const props = defineProps<{ dashboard: Operations; supplierCode: string }>();
const groups = [
  { status: 'OVERDUE', title: 'Pesanan Terbuka yang Melewati Batas Waktu Barang Dibutuhkan', basis: 'requested' },
  { status: 'LATE', title: 'Pemasok dengan Pesanan yang Terlambat Ditutup', basis: 'receipt' },
  { status: 'SHORT', title: 'Penerimaan yang Ditutup dengan Jumlah Kurang', basis: 'receipt' },
  { status: 'OVER', title: 'Penerimaan yang Ditutup dengan Jumlah Lebih', basis: 'receipt' },
] as const;
const key = computed(() => sessionStore.state.activeWarehouseId === props.dashboard.warehouse_id ?
  JSON.stringify([props.dashboard.refreshed_at, props.supplierCode]) : null);
const priorities = useScopedResource(['PURCHASING'], () => sessionStore.hasPermission('inbound.read') ? key.value : null,
  async (_, scope, signal) => {
    const { period } = props.dashboard;
    return Promise.all(groups.map(async (group) => {
      const filters = {
        as_of: period.asOf, status: group.status, supplier_code: props.supplierCode || undefined,
        [`${group.basis}_from`]: period.from ?? undefined, [`${group.basis}_to`]: period.to ?? period.asOf,
      };
      const { data } = await apiClient.get<PaginatedData<InboundOrderDto>>('/inbound/orders', {
        params: { ...scope, ...filters, limit: 5 }, signal, responseFormat: 'envelope',
      });
      return { ...group, ...data, filters };
    }));
  }, 'pesanan yang perlu ditinjau');

const comparison = useScopedResource(['PURCHASING'], () => sessionStore.hasPermission('supplier.metrics.read') ? key.value : null,
  async (_, scope, signal) => {
    const { period } = props.dashboard;
    const dayMs = 86_400_000;
    const first = Date.parse(period.from ?? '');
    const last = Date.parse(period.to ?? '');
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return null;
    const from = new Date(first - (last - first + dayMs)).toISOString().slice(0, 10);
    const to = new Date(first - dayMs).toISOString().slice(0, 10);
    const { data } = await apiClient.get<DashboardDto>('/dashboard', {
      params: { ...scope, from, to, as_of: to, supplier_code: props.supplierCode || undefined }, signal, responseFormat: 'envelope',
    });
    if (data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode || data.role !== 'PURCHASING') throw new Error('Cakupan pembanding berubah.');
    return data;
  }, 'kinerja pemasok periode sebelumnya');

const metrics = [
  { id: 'otd_r', label: metricLabel('OTD_R'), unit: '%' },
  { id: 'otd_c', label: metricLabel('OTD_C'), unit: '%' },
  { id: 'quantity_mismatch_rate', label: metricLabel('QUANTITY_MISMATCH_RATE'), unit: '%' },
  { id: 's_lead', label: metricLabel('S_LEAD'), unit: ' hari' },
] as const;
type Metric = NonNullable<Operations['supplier']>['metrics'][typeof metrics[number]['id']];
function reading(metric: Metric | undefined, unit: string) {
  if (metric?.value == null || metric.insufficient_data) return 'Belum dapat dihitung';
  return formatNumber(metric.value) + unit + (metric.denominator == null ? '' : ' · ' + metric.denominator + ' penerimaan memenuhi syarat');
}
</script>

<template>
  <section class="space-y-4">
    <ContentState v-if="priorities.loading.value" state="loading" message="Memuat pesanan dan penerimaan prioritas…" />
    <ContentState v-if="priorities.error.value" state="error" :message="priorities.error.value" retry-label="Muat ulang prioritas" @retry="priorities.load" />
    <div v-if="priorities.data.value" class="grid gap-4 xl:grid-cols-2">
      <TableSection v-for="group in priorities.data.value" :key="group.status" :title="group.title">
        <template #head><tr>
          <th scope="col" class="p-3">Pesanan dan pemasok</th><th scope="col" class="p-3">Batas waktu barang dibutuhkan atau penerimaan</th>
          <th scope="col" class="p-3">Selisih jumlah</th>
        </tr></template>
        <tr v-for="order in group.items" :key="order.inbound_id">
          <th scope="row" class="p-3">
            <RouterLink :to="{ path: '/inbound/orders/' + order.inbound_id, query: { warehouse_id: dashboard.warehouse_id, as_of: dashboard.period.asOf } }"
              class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ order.po_ref ?? order.source_ref }}</RouterLink>
            <span class="block font-normal">{{ order.supplier_name ?? order.supplier_code ?? 'Pemasok belum tersedia' }} · {{ order.material_code ?? 'Kode barang belum tersedia' }}</span>
          </th>
          <td class="p-3">{{ group.basis === 'requested' ? formatDate(order.requested_date) : formatDateTime(order.last_observed_receipt_at) }}</td>
          <td class="p-3">{{ formatSignedQuantity(order.variance, order.uom) }}</td>
        </tr>
        <tr v-if="!group.items.length"><td colspan="3" class="p-3 text-siris-muted">Tidak ada pesanan yang cocok pada periode dan filter ini.</td></tr>
        <tr v-if="group.next_cursor"><td colspan="3" class="p-3">
          <RouterLink :to="{ path: '/inbound/orders', query: { ...group.filters, warehouse_id: dashboard.warehouse_id } }"
            class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka seluruh pesanan pada filter ini</RouterLink>
        </td></tr>
      </TableSection>
    </div>
    <div v-if="dashboard.supplier" class="space-y-2">
      <ContentState v-if="comparison.loading.value" state="loading" message="Memuat periode pembanding kinerja pemasok…" />
      <ContentState v-else-if="comparison.error.value" state="error" :message="comparison.error.value" retry-label="Muat ulang pembanding" @retry="comparison.load" />
      <template v-else-if="comparison.data.value">
        <p class="text-sm text-siris-muted">Pembanding memakai periode sebelumnya dengan jumlah hari yang sama dan filter pemasok yang sama. Setiap kolom menampilkan cakupan data penerimaan yang memenuhi syarat pada periodenya.</p>
        <TableSection title="Perbandingan Kinerja Pemasok Antarperiode">
          <template #head><tr><th scope="col" class="p-3">Indikator</th>
            <th scope="col" class="p-3">{{ formatDate(comparison.data.value.period.from) }} – {{ formatDate(comparison.data.value.period.to) }}</th>
            <th scope="col" class="p-3">{{ formatDate(dashboard.period.from) }} – {{ formatDate(dashboard.period.to) }}</th></tr></template>
          <tr v-for="metric in metrics" :key="metric.id">
            <th scope="row" class="p-3">{{ metric.label }}</th>
            <td class="p-3">{{ reading(comparison.data.value.supplier?.metrics[metric.id], metric.unit) }}</td>
            <td class="p-3">{{ reading(dashboard.supplier.metrics[metric.id], metric.unit) }}</td>
          </tr>
        </TableSection>
      </template>
      <BaseButton v-else-if="sessionStore.hasPermission('supplier.metrics.read')" variant="secondary" @click="comparison.load">Muat kinerja periode sebelumnya</BaseButton>
    </div>
  </section>
</template>