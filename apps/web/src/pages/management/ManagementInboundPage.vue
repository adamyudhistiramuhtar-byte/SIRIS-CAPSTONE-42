<script setup lang="ts">
import { onMounted, ref } from 'vue';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import InboundEvaluationFacts from '../../components/management/InboundEvaluationFacts.vue';
import { apiClient } from '../../shared/api/client';
import type { ManagementReport } from '../../shared/api/management-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { formatDate, readBusinessDate } from '../../shared/display/format';

const { route, warehouse, allowed } = useManagementContext();
const linkScope = route.query.warehouse_id === warehouse.value;
const asOf = ref(linkScope ? readBusinessDate(route.query.as_of) : '');
const filter = ref(asOf.value);
const factsKey = ref('');
const from = ref(linkScope ? readBusinessDate(route.query.from) : '');
const to = ref(linkScope ? readBusinessDate(route.query.to) : '');
const supplier = ref(linkScope && typeof route.query.supplier_code === 'string' ? route.query.supplier_code : '');
const orderId = ref(linkScope && typeof route.query.inbound_id === 'string' ? route.query.inbound_id : '');
const material = ref('');
const po = ref('');
const status = ref('');
const statuses = { OPEN: 'Masih berjalan', FINAL: 'Sudah ditutup', OVERDUE: 'Terbuka lewat kebutuhan', LATE: 'Terlambat', SHORT: 'Jumlah kurang', OVER: 'Jumlah lebih' };
type InboundSummary = { warehouse_id: string; mode: 'UJI'; as_of: string; total: number; final: number; open: number;
  open_overdue_count: number; time_exception_count: number; quantity_exception_count: number; not_comparable_count: number };
const summary = useScopedResource(['MANAGEMENT'], () => allowed('supplier.metrics.read') ? filter.value || 'current' : null,
  async (key, scope, signal) => {
    const { data } = await apiClient.get<InboundSummary>('/inbound/exceptions/summary', { signal, responseFormat: 'envelope',
      params: { ...scope, as_of: key === 'current' ? undefined : key } });
    if (data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode) throw new Error('Cakupan ringkasan berubah.');
    return data;
  }, 'ringkasan penyimpangan pesanan masuk');
function apply() {
  if (asOf.value === filter.value) void summary.load();
  else filter.value = asOf.value;
}
const facts = useScopedResource(['MANAGEMENT'], () => allowed('supplier.metrics.read') ? factsKey.value || null : null, async (key, scope, signal) => {
  const filters = JSON.parse(key) as { from?: string; to?: string; as_of?: string; supplier_code?: string; item_code?: string; po_ref?: string; status?: string; inbound_id?: string };
  const { data } = await apiClient.get<{ report: ManagementReport }>('/management/reports/preview', {
    signal, responseFormat: 'envelope', params: { ...scope, ...filters, kind: 'SUPPLIER' },
  });
  if (data.report.kind !== 'SUPPLIER' || data.report.warehouse_id !== scope.warehouse_id || data.report.mode !== scope.mode)
    throw new Error('Data yang termasuk penilaian berubah.');
  return data.report;
}, 'rujukan pesanan masuk pada evaluasi pemasok');
function applyFacts() {
  const key = JSON.stringify({ from: from.value || undefined, to: to.value || undefined, as_of: asOf.value || undefined,
    supplier_code: supplier.value.trim() || undefined, item_code: material.value.trim() || undefined,
    po_ref: po.value.trim() || undefined, status: status.value || undefined, inbound_id: orderId.value.trim() || undefined });
  if (key === factsKey.value) void facts.load();
  else factsKey.value = key;
}
onMounted(() => { if (orderId.value || supplier.value || from.value || to.value) applyFacts(); });
</script>
<template>
  <section class="space-y-4">
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="apply">
      <label class="grid gap-1">Tanggal acuan evaluasi (WIB)<input v-model="asOf" type="date" class="rounded border border-siris-border p-2"></label>
      <BaseButton type="submit" :loading="summary.loading.value">Muat ringkasan</BaseButton>
    </form>
    <ContentState v-if="summary.error.value" state="error" :message="summary.error.value" retry-label="Muat ulang" @retry="summary.load" />
    <ContentState v-else-if="summary.loading.value" state="loading" message="Memuat kondisi pengiriman pada gudang aktif…" />
    <template v-if="summary.data.value">
      <p>Gudang {{ warehouse }} · simulasi · evaluasi per {{ formatDate(summary.data.value.as_of) }} WIB.</p>
      <TableSection title="Kondisi Pengiriman dan Penerimaan pada Gudang Aktif">
        <template #head><tr><th scope="col" class="p-3">Kondisi</th><th scope="col" class="p-3">Jumlah pesanan</th><th scope="col" class="p-3">Fokus tindak lanjut</th></tr></template>
        <tr><th scope="row" class="p-3">Pesanan terbuka</th><td class="p-3">{{ summary.data.value.open }}</td><td class="p-3">Pantau kebutuhan yang masih terbuka</td></tr>
        <tr><th scope="row" class="p-3">Terbuka melewati batas waktu barang dibutuhkan</th><td class="p-3">{{ summary.data.value.open_overdue_count }}</td><td class="p-3">Tinjau keterlambatan yang belum selesai</td></tr>
        <tr><th scope="row" class="p-3">Penerimaan yang ditutup</th><td class="p-3">{{ summary.data.value.final }}</td><td class="p-3">Evaluasi atas penerimaan yang ditutup</td></tr>
        <tr><th scope="row" class="p-3">Pesanan terlambat ditutup</th><td class="p-3">{{ summary.data.value.time_exception_count ?? 'Belum tersedia' }}</td><td class="p-3">Tinjau kasus dan kinerja pemasok</td></tr>
        <tr><th scope="row" class="p-3">Jumlah saat penutupan berbeda</th><td class="p-3">{{ summary.data.value.quantity_exception_count ?? 'Belum tersedia' }}</td><td class="p-3">Tinjau ketidaksesuaian jumlah</td></tr>
        <tr><th scope="row" class="p-3">Data jumlah tidak sebanding</th><td class="p-3">{{ summary.data.value.not_comparable_count ?? 'Belum tersedia' }}</td><td class="p-3">Periksa kualitas dasar pengukuran</td></tr>
      </TableSection>
      <p v-if="summary.data.value.total === 0" role="status">Belum ada pesanan pada cakupan tanggal ini.</p>
      <p class="text-sm text-siris-muted">Keterlambatan pada ringkasan menggunakan penutupan pesanan. Indikator ketepatan fisik memiliki dasar pengukuran tersendiri.</p>
      <div class="flex flex-wrap gap-3">
        <RouterLink :to="{ path: '/inbound/metrics', query: { warehouse_id: warehouse, as_of: summary.data.value.as_of } }" class="text-siris-primary underline">Tinjau indikator pengiriman pemasok</RouterLink>
        <RouterLink to="/management/cases" class="text-siris-primary underline">Pantau tindak lanjut pemasok</RouterLink>
        <RouterLink to="/notifications" class="text-siris-primary underline">Buka notifikasi terkait</RouterLink>
      </div>
      <form class="space-y-3 rounded-xl border border-siris-border p-4" @submit.prevent="applyFacts">
        <h2 class="font-bold">Cari Pesanan pada Sumber Evaluasi Pemasok</h2>
        <div class="grid gap-3 sm:grid-cols-3">
          <label class="grid gap-1">Periode dari<input v-model="from" type="date" class="rounded border p-2"></label>
          <label class="grid gap-1">Periode hingga<input v-model="to" type="date" class="rounded border p-2"></label>
          <label class="grid gap-1">Kode pemasok<input v-model.trim="supplier" maxlength="128" class="rounded border p-2"></label>
          <label class="grid gap-1">Kode barang<input v-model.trim="material" maxlength="128" class="rounded border p-2"></label>
          <label class="grid gap-1">Nomor PO<input v-model.trim="po" maxlength="128" class="rounded border p-2"></label>
          <label class="grid gap-1">Nomor pesanan (opsional)<input v-model.trim="orderId" maxlength="36" class="rounded border p-2"></label>
          <label class="grid gap-1">Status<select v-model="status" class="rounded border p-2"><option value="">Semua status</option>
            <option v-for="(label, value) in statuses" :key="value" :value="value">{{ label }}</option></select></label>
        </div>
        <BaseButton type="submit" :loading="facts.loading.value">Muat rujukan pesanan</BaseButton>
      </form>
      <ContentState v-if="facts.error.value" state="error" :message="facts.error.value" retry-label="Muat ulang" @retry="facts.load" />
      <template v-if="facts.data.value">
        <p class="text-sm text-siris-muted">Periode evaluasi {{ formatDate(facts.data.value.period.from) }} – {{ formatDate(facts.data.value.period.to) }}.
          Rujukan adalah cakupan data sumber per tanggal acuan sesuai filter, termasuk catatan yang mungkin tidak dihitung dari pengukuran periode.</p>
        <InboundEvaluationFacts :items="facts.data.value.inbound_facts" />
      </template>
      <ContentState state="unavailable" message="Rincian jumlah dan tanggal fisik per penerimaan serta riwayat seluruh perubahan janji belum tersedia untuk Manajemen." />
    </template>
  </section>
</template>
