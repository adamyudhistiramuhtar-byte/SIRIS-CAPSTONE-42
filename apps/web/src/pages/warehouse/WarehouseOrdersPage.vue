<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { InboundOrderDto, PaginatedData } from '@siris/contracts';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, formatQuantity, formatSignedQuantity, readBusinessDate } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const router = useRouter();
const hasRouteScope = route.query.warehouse_id === sessionStore.state.activeWarehouseId;
const labels = {
  receipt: 'Tanggal penerimaan', order: 'Tanggal pemesanan', requested: 'Batas waktu barang dibutuhkan', promise: 'Tanggal janji pengiriman yang berlaku',
} as const;
const dateFields = Object.keys(labels) as (keyof typeof labels)[];
const initialField = hasRouteScope
  ? dateFields.find((key) => readBusinessDate(route.query[`${key}_from`]) || readBusinessDate(route.query[`${key}_to`]))
    ?? dateFields.find((key) => route.query.date_field === key) ?? 'receipt'
  : 'receipt';
const field = ref<keyof typeof labels>(initialField);
const item = ref(route.query.warehouse_id === sessionStore.state.activeWarehouseId && typeof route.query.item_code === 'string' ? route.query.item_code : '');
const po = ref(hasRouteScope && typeof route.query.po_ref === 'string' ? route.query.po_ref : '');
const reference = ref(hasRouteScope && typeof route.query.source_ref === 'string' ? route.query.source_ref : '');
const supplier = ref(hasRouteScope && typeof route.query.supplier_code === 'string' ? route.query.supplier_code : '');
const from = ref(hasRouteScope ? readBusinessDate(route.query[`${initialField}_from`]) : '');
const to = ref(hasRouteScope ? readBusinessDate(route.query[`${initialField}_to`]) : '');
const asOf = ref(hasRouteScope ? readBusinessDate(route.query.as_of) : '');
const appliedField = ref('receipt');
const appliedRange = ref(false);
const appliedFilters = ref<Record<string, string | undefined>>({});
const dateLabel = computed(() => `${labels[field.value]} (WIB)`);
const statuses = {
  OPEN: 'Masih berjalan', FINAL: 'Sudah ditutup', OVERDUE: 'Terbuka lewat kebutuhan', LATE: 'Terlambat', SHORT: 'Jumlah kurang',
  OVER: 'Jumlah lebih', MATCH: 'Jumlah sesuai', PENDING: 'Menunggu penerimaan', NOT_COMPARABLE: 'Tidak sebanding', UNKNOWN: 'Belum diketahui',
};
const status = ref(hasRouteScope && typeof route.query.status === 'string' && Object.prototype.hasOwnProperty.call(statuses, route.query.status) ? route.query.status : '');

function clear() {
  item.value = ''; po.value = ''; reference.value = ''; supplier.value = ''; status.value = '';
  from.value = ''; to.value = ''; asOf.value = ''; field.value = 'receipt';
}

function orderFilters() {
  return { item_code: item.value.trim() || undefined, po_ref: po.value.trim() || undefined, source_ref: reference.value.trim() || undefined,
    supplier_code: supplier.value.trim() || undefined, status: status.value || undefined, as_of: asOf.value || undefined,
    [`${field.value}_from`]: from.value || undefined, [`${field.value}_to`]: to.value || undefined };
}

const { data, loading, error, cursor, load } = useScopedCursorList<InboundOrderDto, PaginatedData<InboundOrderDto> & { as_of: string }>({
  path: '/inbound/orders',
  filters: () => {
    appliedField.value = field.value;
    appliedRange.value = !!(from.value || to.value);
    const query = orderFilters();
    appliedFilters.value = { ...query, date_field: field.value };
    return query;
  },
  reset: clear,
  key: (row) => row.inbound_id,
  error: (cause) => businessReadError(cause, 'daftar pesanan masuk'),
  canRead: () => sessionStore.hasPermission('inbound.read'),
});

function applyFilters() {
  const query = { ...orderFilters(), date_field: field.value, warehouse_id: sessionStore.state.activeWarehouseId };
  const destination = { path: '/inbound/orders', query };
  if (router.resolve(destination).fullPath === route.fullPath) void load();
  else void router.replace(destination);
}
</script>

<template>
  <section class="space-y-4">
    <BusinessDateFilters v-model:from="from" v-model:to="to" :label="dateLabel" :loading="loading" @apply="applyFilters" @reset="clear(); applyFilters()">
      <label class="grid gap-1 font-semibold">Jenis tanggal
        <select v-model="field" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
          <option value="receipt">Tanggal penerimaan</option><option value="order">Tanggal pemesanan</option>
          <option value="requested">Batas waktu barang dibutuhkan</option><option value="promise">Tanggal janji pengiriman yang berlaku</option>
        </select>
      </label>
      <label class="grid gap-1 font-semibold">Kode barang <input v-model="item" maxlength="128" class="min-h-9 w-36 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      <label class="grid gap-1 font-semibold">Nomor PO <input v-model="po" maxlength="128" class="min-h-9 w-36 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      <label class="grid gap-1 font-semibold">Nomor pesanan masuk <input v-model="reference" maxlength="128" class="min-h-9 w-36 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      <label class="grid gap-1 font-semibold">Kode pemasok <input v-model="supplier" maxlength="128" class="min-h-9 w-36 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      <label class="grid gap-1 font-semibold">Status
        <select v-model="status" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option><option v-for="(label, code) in statuses" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
    </BusinessDateFilters>
    <div class="flex flex-wrap gap-3">
      <RouterLink v-if="sessionStore.hasPermission('inbound.receipt.write')" to="/inbound/import-receiving" class="font-semibold text-siris-primary underline">Unggah data penerimaan</RouterLink>
      <template v-if="sessionStore.state.role === 'PURCHASING' && sessionStore.hasPermission('inbound.plan.write')">
        <RouterLink to="/inbound/import-reference" class="font-semibold text-siris-primary underline">Unggah data rujukan pesanan</RouterLink>
        <RouterLink to="/inbound/import-commitment" class="font-semibold text-siris-primary underline">Unggah data janji pemasok</RouterLink>
      </template>
      <RouterLink to="/inbound/exceptions" class="text-siris-primary underline">Pemantauan penyimpangan</RouterLink>
      <RouterLink to="/inbound/history" class="text-siris-primary underline">Riwayat kejadian pesanan masuk</RouterLink>
    </div>
    <p v-if="appliedField === 'order' && appliedRange" class="text-sm text-siris-muted">Filter pemesanan hanya mencakup catatan yang memiliki tanggal pemesanan dari sumber.</p>
    <p v-if="data" class="text-sm text-siris-muted">Evaluasi sampai {{ formatDate(data.as_of) }} WIB · {{ sessionStore.activeWarehouse.value?.name }}</p>
    <ContentState v-if="error" state="error" :message="error" retry-label="Coba lagi" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat pesanan masuk…" />
    <TableSection v-if="data" title="Daftar Pesanan Masuk dan Penerimaan" :loading="loading" :has-next="!!cursor" @next="load(true)">
      <template #head>
        <tr><th scope="col" class="p-3">Kode dan barang</th><th scope="col" class="p-3">Nomor pesanan dan PO</th>
          <th scope="col" class="p-3">Pemasok</th><th scope="col" class="p-3">Tanggal Pemesanan</th><th scope="col" class="p-3">Batas waktu barang dibutuhkan</th>
          <th scope="col" class="p-3">Jadwal awal / jadwal berlaku</th><th scope="col" class="p-3">Penerimaan terakhir</th>
          <th scope="col" class="p-3">Rencana / diterima / selisih</th><th scope="col" class="p-3">Status</th></tr>
      </template>
      <tr v-for="row in data.items" :key="row.inbound_id">
        <td class="p-3">{{ row.material_code ?? '—' }} <span class="block text-siris-muted">{{ row.material_name ?? 'Nama belum tersedia' }}</span></td>
        <th scope="row" class="p-3"><RouterLink :to="{ path: `/inbound/orders/${row.inbound_id}`, query: { ...appliedFilters, as_of: data.as_of, warehouse_id: sessionStore.state.activeWarehouseId } }"
          class="text-siris-primary underline">{{ row.source_ref }}</RouterLink><span class="block font-normal text-siris-muted">{{ row.po_ref ?? 'PO belum tersedia' }}</span></th>
        <td class="p-3">{{ row.supplier_name ?? row.supplier_code ?? 'Belum tersedia' }}</td>
        <td class="p-3">{{ row.order_date ? formatDate(row.order_date) : 'Sumber belum memuat tanggal' }}</td>
        <td class="p-3">{{ formatDate(row.requested_date) }}</td>
        <td class="p-3">{{ formatDate(row.initial_promised_date) }} / {{ formatDate(row.effective_promised_date) }}</td>
        <td class="p-3">{{ formatDateTime(row.last_observed_receipt_at) }}</td>
        <td class="p-3">{{ formatQuantity(row.expected_quantity, row.uom) }} / {{ formatQuantity(row.observed_received_quantity, row.uom) }} / {{ formatSignedQuantity(row.variance, row.uom) }}</td>
        <td class="p-3">{{ row.open_overdue ? statuses.OVERDUE : statuses[row.lifecycle] }} · {{ statuses[row.quantity_status] }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="9" class="p-3 text-siris-muted">Belum ada pesanan masuk yang cocok pada gudang dan filter ini.</td></tr>
    </TableSection>
  </section>
</template>
