<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { compactTechnicalRefs, formatDateTime, formatQuantity, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface WorkOrderItem {
  work_order_ref: string; material_code: string; material_name: string;
  required_quantity: string; uom: string; source_record_id: string; recorded_at: string;
  source_batch_id: string | null; source_row_id: string | null; inbound_source_ref: string | null;
  provenance_status: 'SOURCE_LINKED' | 'LEGACY_WITHOUT_SOURCE'; inbound_link_status: 'LINKED' | 'SOURCE_UNAVAILABLE';
}
interface WorkOrderResponse {
  items: WorkOrderItem[]; next_cursor: string | null; warehouse_id: string; mode: 'UJI'; source_coverage: string; source_status: string;
}
const route = useRoute();
const warehouse = sessionStore.activeWarehouse;
const linkInScope = route?.query.warehouse_id === sessionStore.state.activeWarehouseId;
const target = linkInScope && typeof route?.query.source_record_id === 'string' ? route.query.source_record_id : '';
const order = ref('');
const material = ref(linkInScope && typeof route?.query.material_code === 'string' ? route.query.material_code : '');
const inbound = ref(linkInScope && typeof route?.query.inbound_source_ref === 'string' ? route.query.inbound_source_ref : '');
function reset() { order.value = ''; material.value = ''; inbound.value = ''; }
const { data, error, loading, cursor, load } = useScopedCursorList<WorkOrderItem, WorkOrderResponse>({
  path: '/materials/work-orders',
  filters: () => ({ work_order_ref: order.value.trim() || undefined, material_code: material.value.trim() || undefined,
    inbound_source_ref: inbound.value.trim() || undefined }),
  reset,
  key: (item) => item.source_record_id, error: (cause) => businessReadError(cause, 'kebutuhan barang perintah kerja produksi'),
  canRead: () => sessionStore.hasPermission('work_order.read'),
});
const visibleTarget = computed(() => target && data.value?.items.some((item) => item.source_record_id === target));
</script>

<template>
  <section class="space-y-4">
    <p class="text-sm text-siris-muted">{{ warehouse?.name ?? 'Gudang belum dipilih' }} · Rujukan kebutuhan barang simulasi. Batas waktu barang dibutuhkan dan saldo tersedia belum tersedia oleh sumber perintah kerja.</p>
    <form class="flex flex-wrap items-end gap-3 text-sm" @submit.prevent="load()">
      <label class="grid gap-1">Nomor Perintah Kerja
        <input v-model="order" maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
      </label>
      <label class="grid gap-1">Kode barang
        <input v-model="material" maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
      </label>
      <label class="grid gap-1 font-semibold">Pesanan barang terkait
        <input v-model="inbound" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <BaseButton type="submit" :loading="loading">Terapkan filter</BaseButton>
      <BaseButton variant="secondary" :disabled="loading" @click="load()">Muat ulang rujukan perintah kerja</BaseButton>
      <BaseButton variant="tertiary" :disabled="loading" @click="reset(); load()">Atur ulang</BaseButton>
    </form>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat kebutuhan barang…" />
    <p v-if="data && data.source_coverage === 'UNKNOWN'" class="text-sm text-siris-muted">Kelengkapan sumber perintah kerja belum diketahui.</p>
    <p v-if="data && target && !visibleTarget" role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">
      Rujukan dari notifikasi {{ shortId('WO', target) }} {{ cursor ? 'belum terlihat pada halaman yang telah dimuat.' : 'tidak muncul pada hasil saat ini.' }}
    </p>
    <TableSection v-if="data" title="Kebutuhan Daftar bahan per perintah kerja" :has-next="!!cursor" :loading="loading" @next="load(true)">
      <template #head><tr><th scope="col" class="p-3">Perintah kerja produksi</th><th scope="col" class="p-3">Kode dan nama barang</th>
        <th scope="col" class="p-3">Jumlah kebutuhan</th><th scope="col" class="p-3">Satuan</th>
        <th scope="col" class="p-3">Hubungan dengan pesanan masuk</th><th scope="col" class="p-3">Waktu pencatatan dan sumber</th></tr></template>
      <tr v-for="item in data.items" :key="item.source_record_id" :class="{ 'bg-siris-info-bg': target === item.source_record_id }">
        <th scope="row" class="p-3">{{ compactTechnicalRefs(item.work_order_ref) }}
          <span v-if="target === item.source_record_id" class="block text-xs text-siris-muted">Rujukan dari notifikasi</span></th>
        <td class="p-3">{{ item.material_code }}<span class="block text-siris-muted">{{ item.material_name }}</span></td>
        <td class="p-3">{{ formatQuantity(item.required_quantity) }}</td><td class="p-3">{{ item.uom }}</td>
        <td class="p-3">
          <RouterLink v-if="item.inbound_source_ref && sessionStore.hasPermission('inbound.read')"
            :to="{ path: '/inbound/orders', query: { source_ref: item.inbound_source_ref, warehouse_id: sessionStore.state.activeWarehouseId } }"
            class="text-siris-primary underline">{{ item.inbound_source_ref }}</RouterLink>
          <span v-else>{{ item.inbound_source_ref ?? 'Pesanan masuk belum tertaut' }}</span>
          <span v-if="item.inbound_link_status === 'LINKED' && !sessionStore.hasPermission('inbound.read')" class="block text-siris-muted">Rujukan tertaut · Status penerimaan belum tersedia untuk Produksi</span>
        </td>
        <td class="p-3">{{ formatDateTime(item.recorded_at) }}
          <span class="block text-sm text-siris-muted">{{ item.source_batch_id ? shortId('BAT', item.source_batch_id) : 'Sumber unggahan historis belum tercatat' }}</span>
        </td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="6" class="p-3 text-siris-muted">Rujukan perintah kerja belum tersedia untuk gudang dan filter ini.</td></tr>
    </TableSection>
  </section>
</template>
