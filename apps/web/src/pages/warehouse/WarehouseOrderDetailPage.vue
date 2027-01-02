<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import type { PaginatedData } from '@siris/contracts';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import TargetEvidencePanel from '../../components/warehouse/TargetEvidencePanel.vue';
import { apiClient } from '../../shared/api/client';
import type { OrderDetail, ReceiptEvent } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { businessLabel, businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, formatQuantity, formatSignedQuantity, readBusinessDate, shortId, workflowStateLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';
import { INBOUND_ORDER_FILTER_KEYS } from '../../shared/inbound/inbound-history';

const route = useRoute();
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const purchasing = computed(() => sessionStore.state.role === 'PURCHASING');
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouseId.value);
const orderId = computed(() => inScope.value && typeof route.params.id === 'string' ? route.params.id : null);
const asOf = computed(() => readBusinessDate(route.query.as_of) || undefined);
const backToOrders = computed(() => {
  const query: Record<string, string> = {};
  if (warehouseId.value && route.query.warehouse_id === warehouseId.value) {
    query.warehouse_id = warehouseId.value;
    for (const key of INBOUND_ORDER_FILTER_KEYS) {
      const value = route.query[key];
      if (typeof value === 'string' && value) query[key] = value;
    }
  }
  return { path: '/inbound/orders', query };
});
const evidenceReceipt = ref<string | null>(null);
const { data: order, error, loading, load } = useScopedResource(
  ['WAREHOUSE', 'PURCHASING'],
  () => orderId.value ? `${orderId.value}|${asOf.value ?? ''}` : null,
  async (key, scope, signal) => {
    const [id, date] = key.split('|');
    const { data } = await apiClient.get<OrderDetail>(`/inbound/orders/${encodeURIComponent(id)}`, {
      params: { ...scope, as_of: date || undefined }, signal, responseFormat: 'envelope',
    });
    if (data.inbound_id !== id || data.warehouse_id !== scope.warehouse_id) throw new Error('Cakupan pesanan berubah.');
    return data;
  }, 'detail pesanan masuk',
);
const events = useScopedCursorList<ReceiptEvent, PaginatedData<ReceiptEvent>>({
  path: '/inbound/history',
  filters: () => ({ inbound_id: orderId.value ?? undefined, as_of: asOf.value, limit: 50 }),
  reset: () => { evidenceReceipt.value = null; },
  error: (cause) => businessReadError(cause, 'penerimaan'),
  key: (event) => event.event_id,
  canRead: () => !!orderId.value && sessionStore.hasPermission('inbound.read'),
});
const receipts = computed(() => events.data.value?.items.filter(({ event_type }) => event_type === 'RECEIVING') ?? []);
function eligible(event: ReceiptEvent) {
  return event.receipt_status === 'ACTIVE' && !!event.received_quantity && !/^-|^0+(?:\.0+)?$/.test(event.received_quantity);
}
</script>

<template>
  <div class="space-y-5">
    <RouterLink :to="backToOrders" class="font-semibold text-siris-primary underline">Kembali ke pesanan masuk</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan berasal dari gudang lain. Pilih gudang yang sesuai untuk membukanya." />
    <ContentState v-else-if="loading" state="loading" message="Memuat detail dan inspeksi penerimaan…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <template v-if="order">
      <section class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="text-base font-bold">{{ order.source_ref }} · {{ order.material_code ?? 'Kode belum tersedia' }} {{ order.material_name }}</h2>
        <p>{{ order.supplier_name ?? order.supplier_code ?? 'Pemasok belum tersedia' }} · {{ order.po_ref ?? 'PO belum tersedia' }}</p>
        <dl class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><dt class="text-siris-muted">Tanggal pemesanan</dt><dd>{{ order.order_date ? formatDate(order.order_date) : 'Sumber belum memuat tanggal' }}</dd></div>
          <div><dt class="text-siris-muted">Batas waktu barang dibutuhkan</dt><dd>{{ formatDate(order.requested_date) }}</dd></div>
          <div><dt class="text-siris-muted">Jadwal awal / jadwal berlaku</dt><dd>{{ formatDate(order.initial_promised_date) }} / {{ formatDate(order.effective_promised_date) }}</dd></div>
          <div><dt class="text-siris-muted">Rencana / diterima</dt><dd>{{ formatQuantity(order.expected_quantity, order.uom) }} / {{ formatQuantity(order.observed_received_quantity, order.uom) }}</dd></div>
          <div><dt class="text-siris-muted">Selisih jumlah</dt><dd>{{ formatSignedQuantity(order.variance, order.uom) }}</dd></div>
          <div><dt class="text-siris-muted">Siklus penerimaan</dt><dd>{{ order.lifecycle === 'FINAL' ? 'Sudah ditutup' : 'Masih berjalan' }}</dd></div>
        </dl>
        <p v-if="order.open_overdue" class="text-siris-warning">Pesanan masih terbuka dan melewati batas waktu barang dibutuhkan.</p>
        <ul v-if="order.final_issues.length" class="list-inside list-disc">
          <li v-for="issue in order.final_issues" :key="issue.issue">
            {{ issue.issue === 'DELIVERY_DELAY' ? 'Keterlambatan berdasarkan tanggal penutupan' : 'Selisih jumlah saat pesanan ditutup' }} ·
            <RouterLink v-if="issue.case_id && sessionStore.hasPermission('case.read')"
              :to="{ path: purchasing ? '/purchasing/supplier-cases/' + issue.case_id : '/supplier-cases/' + issue.case_id, query: { warehouse_id: warehouseId } }" class="text-siris-primary underline">
              Lihat tindak lanjut pemasok
            </RouterLink>
            <span v-if="issue.case_state"> · {{ workflowStateLabel(issue.case_state) }}</span>
            <RouterLink v-else-if="!issue.case_id && purchasing && sessionStore.hasPermission('case.supplier_follow_up')"
              :to="{ path: '/purchasing/supplier-cases/new', query: { warehouse_id: warehouseId, inbound_id: order.inbound_id, issue: issue.issue } }"
              class="text-siris-primary underline">Buka masalah pemasok</RouterLink>
            <span v-else>Kasus tindak lanjut belum tersedia</span>
          </li>
        </ul>
        <RouterLink :to="{ path: '/inbound/history', query: { inbound_id: order.inbound_id, warehouse_id: warehouseId, as_of: order.as_of } }"
          class="text-siris-primary underline">Buka riwayat sumber dan kejadian</RouterLink>
        <RouterLink v-if="purchasing && sessionStore.hasPermission('correction.request')" to="/purchasing/corrections"
          class="ml-3 text-siris-primary underline">Lihat status koreksi Pembelian</RouterLink>
        <RouterLink v-if="purchasing && sessionStore.hasPermission('correction.request')"
          :to="{ path: '/purchasing/corrections/new', query: { warehouse_id: warehouseId, inbound_id: order.inbound_id,
            as_of: order.requested_date > order.as_of ? order.requested_date : order.as_of } }"
          class="ml-3 text-siris-primary underline">Periksa sumber pesanan untuk koreksi</RouterLink>
      </section>

      <ContentState v-if="events.error.value" state="error" :message="events.error.value" retry-label="Muat ulang" @retry="events.load()" />
      <ContentState v-else-if="events.loading.value && !events.data.value" state="loading" message="Memuat riwayat penerimaan…" />
      <TableSection v-if="events.data.value" title="Penerimaan Sebagian dan Penerimaan yang Ditutup" :loading="events.loading.value" :has-next="!!events.cursor.value" @next="events.load(true)">
        <template #head><tr><th scope="col" class="p-3">Rujukan</th><th scope="col" class="p-3">Waktu fisik</th><th scope="col" class="p-3">Jumlah</th><th scope="col" class="p-3">Riwayat dan tindakan</th></tr></template>
        <tr v-for="receipt in receipts" :key="receipt.event_id">
          <th scope="row" class="p-3">{{ receipt.event_ref }}</th>
          <td class="p-3">{{ formatDateTime(receipt.physical_occurrence_at) }}</td>
          <td class="p-3">{{ formatQuantity(receipt.received_quantity, receipt.uom) }}</td>
          <td class="space-y-1 p-3">
            <p>{{ receipt.is_closing ? 'Sudah ditutup' : 'Diterima sebagian' }} · {{ receipt.receipt_status === 'ACTIVE' ? 'Aktif' : receipt.receipt_status === 'SUPERSEDED' ? 'Direvisi' : 'Di luar urutan penerimaan' }}</p>
            <div class="flex flex-wrap gap-3">
              <RouterLink v-if="eligible(receipt) && sessionStore.hasPermission('damage.report')"
                :to="{ path: '/damage-reports/new', query: { inbound_id: order.inbound_id, receipt_id: receipt.event_id, warehouse_id: warehouseId } }"
                class="text-siris-primary underline">Laporkan barang rusak</RouterLink>
              <button v-if="sessionStore.hasPermission('inventory.evidence.access')" type="button" class="text-siris-primary underline"
                @click="evidenceReceipt = evidenceReceipt === receipt.event_id ? null : receipt.event_id">
                {{ evidenceReceipt === receipt.event_id ? 'Tutup bukti' : 'Lihat bukti' }}
              </button>
              <RouterLink v-if="!purchasing && receipt.receipt_status === 'ACTIVE' && receipt.is_closing === false && receipt.source_actor_id === sessionStore.state.accountId && receipt.source_batch_id && receipt.source_row_id && sessionStore.hasPermission('correction.request')"
                :to="{ path: '/corrections/new', query: { kind: 'RECEIVING', source_batch_id: receipt.source_batch_id, source_row_id: receipt.source_row_id, warehouse_id: warehouseId } }"
                class="text-siris-primary underline">Ajukan koreksi sumber</RouterLink>
            </div>
          </td>
        </tr>
        <tr v-if="!receipts.length"><td colspan="4" class="p-3 text-siris-muted">{{ events.cursor.value ? 'Belum ada penerimaan pada halaman yang dimuat.' : 'Penerimaan belum tercatat.' }}</td></tr>
      </TableSection>
      <TargetEvidencePanel v-if="evidenceReceipt" :key="evidenceReceipt" :target="{ field: 'receipt_id', id: evidenceReceipt }"
        :allow-upload="receipts.some((receipt) => receipt.event_id === evidenceReceipt && eligible(receipt))" />

      <ContentState v-if="!order.inspections.length" state="unavailable" message="Data inspeksi penerimaan belum tersedia pada sumber ini." />
      <TableSection v-else title="Inspeksi kondisi penerimaan">
        <template #head><tr><th scope="col" class="p-3">Nomor pemeriksaan barang</th><th scope="col" class="p-3">Diperiksa</th><th scope="col" class="p-3">Baik</th><th scope="col" class="p-3">Rusak</th><th scope="col" class="p-3">Bukti sumber</th></tr></template>
        <tr v-for="item in order.inspections" :key="item.id">
          <th scope="row" class="p-3">{{ item.inspection_ref }}<span v-if="!item.receipt_active" class="block font-normal text-siris-muted">Riwayat penerimaan sebelumnya</span></th>
          <td class="p-3">{{ formatQuantity(item.inspected_quantity, item.uom) }}</td><td class="p-3">{{ formatQuantity(item.good_quantity, item.uom) }}</td>
          <td class="p-3">{{ formatQuantity(item.damaged_quantity, item.uom) }}</td><td class="p-3">{{ item.evidence_ref }} · {{ formatDateTime(item.inspected_at) }}</td>
        </tr>
      </TableSection>
      <TableSection v-if="order.corrections.length" title="Versi koreksi penerimaan">
        <template #head><tr><th scope="col" class="p-3">Koreksi</th><th scope="col" class="p-3">Versi</th><th scope="col" class="p-3">Waktu efektif</th><th scope="col" class="p-3">Perhitungan ulang</th></tr></template>
        <tr v-for="entry in order.corrections" :key="entry.correction_id">
          <th scope="row" class="p-3">{{ shortId('REV', entry.correction_id) }}</th><td class="p-3">{{ entry.version }}</td><td class="p-3">{{ formatDateTime(entry.effective_at) }}</td>
          <td class="p-3">{{ entry.recompute_status === 'READY' ? 'Selesai' : businessLabel(entry.recompute_status) }}</td>
        </tr>
      </TableSection>
      <TableSection v-if="order.commitment_changes.length" title="Perubahan Jadwal Pengiriman">
        <template #head><tr><th scope="col" class="p-3">Rujukan</th><th scope="col" class="p-3">Waktu perubahan</th><th scope="col" class="p-3">Janji sebelumnya</th><th scope="col" class="p-3">Janji baru</th></tr></template>
        <tr v-for="change in order.commitment_changes" :key="change.event_ref">
          <th scope="row" class="p-3">{{ change.event_ref }}</th><td class="p-3">{{ formatDateTime(change.event_at) }}</td>
          <td class="p-3">{{ formatDate(change.previous_promised_date) }}</td><td class="p-3">{{ formatDate(change.promised_date) }}</td>
        </tr>
      </TableSection>
    </template>
  </div>
</template>
