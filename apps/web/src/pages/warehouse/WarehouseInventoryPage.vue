<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import BaseButton from '../../components/primitives/BaseButton.vue';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { apiClient } from '../../shared/api/client';
import type { MaterialRow, MovementRow } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useWarehouseResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, formatQuantity, readBusinessDate, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ view: 'materials' | 'movements' | 'material' }>();
const route = useRoute();
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const initialCode = props.view === 'movements' && route.query.warehouse_id === warehouseId.value &&
  typeof route.query.material_code === 'string' ? route.query.material_code : '';
const search = ref(initialCode);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouseId.value);
const from = ref(props.view === 'movements' && inScope.value ? readBusinessDate(route.query.from) : '');
const to = ref(props.view === 'movements' && inScope.value ? readBusinessDate(route.query.to) : '');
type Entry = MaterialRow | MovementRow;
const { data, loading, error, cursor, load } = useScopedCursorList<Entry, { items: Entry[]; next_cursor: string | null }>({
  path: props.view === 'movements' ? '/inventory/movements' : '/inventory/materials',
  filters: () => props.view === 'movements'
    ? { material_code: search.value.trim() || undefined, direction: 'OUT', from: from.value || undefined, to: to.value || undefined }
    : { search: search.value.trim() || undefined },
  reset: () => { search.value = ''; from.value = ''; to.value = ''; },
  key: (row) => 'movement_ref' in row ? row.id : row.material_id,
  error: (cause) => businessReadError(cause, 'persediaan'),
  canRead: () => props.view !== 'material' && sessionStore.hasPermission('inventory.sources.write'),
});
const detail = useWarehouseResource(
  () => props.view === 'material' && inScope.value && typeof route.params.id === 'string' ? route.params.id : null,
  async (id, params, signal) => {
    const { data: item } = await apiClient.get<MaterialRow & { warehouse_id: string; mode: 'UJI' }>(
      `/inventory/materials/${encodeURIComponent(id)}`, { params, signal, responseFormat: 'envelope' },
    );
    if (item.warehouse_id !== params.warehouse_id || item.material_id !== id) throw new Error('Cakupan barang berubah.');
    return item;
  },
  'detail barang',
);
const materials = computed(() => data.value?.items.filter((row): row is MaterialRow => 'material_id' in row) ?? []);
const movements = computed(() => data.value?.items.filter((row): row is MovementRow => 'movement_ref' in row) ?? []);

function reset() {
  search.value = '';
  from.value = '';
  to.value = '';
  void load();
}
</script>

<template>
  <div class="space-y-4">
    <template v-if="view === 'material'">
      <RouterLink to="/inventory/materials" class="font-semibold text-siris-primary underline">Kembali ke daftar barang</RouterLink>
      <ContentState v-if="!inScope" state="forbidden" message="Barang tertaut berasal dari gudang lain." />
      <ContentState v-else-if="detail.loading.value" state="loading" message="Memuat sumber saldo barang…" />
      <ContentState v-else-if="detail.error.value" state="error" :message="detail.error.value" retry-label="Muat ulang" @retry="detail.load" />
      <section v-else-if="detail.data.value" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="text-base font-bold">{{ detail.data.value.material_code }} · {{ detail.data.value.material_name }}</h2>
        <dl v-if="detail.data.value.stock_observation" class="grid gap-3 sm:grid-cols-2">
          <div><dt class="text-siris-muted">Saldo akhir dari sumber</dt><dd>{{ formatQuantity(detail.data.value.stock_observation.system_quantity, detail.data.value.stock_observation.uom) }}</dd></div>
          <div><dt class="text-siris-muted">Jumlah tersedia dari sumber</dt><dd>{{ detail.data.value.stock_observation.available_quantity === null ? 'Belum tersedia' : formatQuantity(detail.data.value.stock_observation.available_quantity, detail.data.value.stock_observation.uom) }}</dd></div>
          <div><dt class="text-siris-muted">Tanggal acuan stok (WIB)</dt><dd>{{ formatDate(detail.data.value.stock_observation.cutoff_date) }}</dd></div>
          <div><dt class="text-siris-muted">Baris sumber</dt><dd>{{ shortId('ROW', detail.data.value.stock_observation.source_row_id) }}</dd></div>
          <div class="sm:col-span-2"><dt class="text-siris-muted">Kode pemeriksaan berkas</dt><dd class="break-all"><details><summary>Detail Teknis</summary>{{ detail.data.value.stock_observation.source_hash }}</details></dd></div>
        </dl>
        <ContentState v-else state="unavailable" message="Ada beberapa sumber pada waktu acuan stok terbaru. Saldo tunggal belum dapat ditentukan." />
        <p class="text-siris-muted">Sumber ini belum memuat lokasi, stok minimum, atau jam pencatatan stok.</p>
        <div class="flex flex-wrap gap-4">
          <RouterLink v-if="detail.data.value.stock_observation && sessionStore.hasPermission('audit.operational.read')"
            :to="{ path: '/audit', query: { batch_id: detail.data.value.stock_observation.batch_id, warehouse_id: warehouseId } }"
            class="font-semibold text-siris-primary underline">Telusuri unggahan asal</RouterLink>
          <RouterLink :to="{ path: '/inventory/movements', query: { material_code: detail.data.value.material_code, warehouse_id: warehouseId } }"
            class="font-semibold text-siris-primary underline">Pergerakan keluar barang</RouterLink>
          <RouterLink v-if="sessionStore.hasPermission('inbound.read')" :to="{ path: '/inbound/orders', query: { item_code: detail.data.value.material_code, warehouse_id: warehouseId } }"
            class="font-semibold text-siris-primary underline">Pesanan masuk barang</RouterLink>
          <RouterLink v-if="sessionStore.hasPermission('reconciliation.summary.read')" :to="{ path: '/inventory/history', query: { material_code: detail.data.value.material_code, warehouse_id: warehouseId } }"
            class="font-semibold text-siris-primary underline">Riwayat stok dan hitung fisik barang</RouterLink>
        </div>
      </section>
    </template>
    <template v-else>
      <form v-if="view === 'materials'" class="flex flex-wrap items-end gap-3" @submit.prevent="load()">
        <label class="grid gap-1 font-semibold">Kode atau nama barang
          <input v-model="search" maxlength="128" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3">
        </label>
        <BaseButton type="submit" :loading="loading">Cari</BaseButton>
        <BaseButton variant="tertiary" :disabled="loading" @click="reset">Atur ulang filter</BaseButton>
      </form>
      <BusinessDateFilters v-else v-model:from="from" v-model:to="to" label="Tanggal pergerakan keluar (WIB)" :loading="loading" @apply="load()" @reset="reset">
        <label class="grid gap-1 font-semibold">Kode barang
          <input v-model="search" maxlength="128" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3">
        </label>
      </BusinessDateFilters>
      <p class="text-sm text-siris-muted">{{ view === 'materials' ? 'Saldo akhir berasal dari stok sistem. Stok tersedia ditampilkan terpisah jika tercatat.' : 'Tabel menampilkan nomor catatan barang keluar dari komponen pergerakan stok yang tersimpan. Kelengkapan sumber dan tujuan barang belum tersedia.' }}</p>
      <ContentState v-if="error" state="error" :message="error" retry-label="Coba lagi" @retry="load()" />
      <ContentState v-if="loading && !data" state="loading" message="Memuat data persediaan…" />
      <TableSection v-if="data" :title="view === 'materials' ? 'Saldo Stok per Barang' : 'Riwayat Barang Keluar'"
        :loading="loading" :has-next="!!cursor" @next="load(true)">
        <template #head>
          <tr v-if="view === 'materials'">
            <th scope="col" class="p-3">Kode barang</th><th scope="col" class="p-3">Nama barang</th><th scope="col" class="p-3">Satuan</th>
            <th scope="col" class="p-3">Saldo akhir</th><th scope="col" class="p-3">Jumlah tersedia</th><th scope="col" class="p-3">Waktu acuan stok</th><th scope="col" class="p-3">Status sumber</th>
          </tr>
          <tr v-else>
            <th scope="col" class="p-3">Nomor catatan barang keluar</th><th scope="col" class="p-3">Kode barang</th><th scope="col" class="p-3">Tanggal kejadian</th>
            <th scope="col" class="p-3">Jumlah dan satuan</th><th scope="col" class="p-3">Sumber</th>
          </tr>
        </template>
        <tr v-for="item in materials" :key="item.material_id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: '/inventory/materials/' + item.material_id, query: { warehouse_id: warehouseId } }" class="text-siris-primary underline">{{ item.material_code }}</RouterLink></th>
          <td class="p-3">{{ item.material_name }}</td><td class="p-3">{{ item.stock_observation?.uom ?? '—' }}</td>
          <td class="p-3">{{ formatQuantity(item.stock_observation?.system_quantity) }}</td>
          <td class="p-3">{{ item.stock_observation?.available_quantity == null ? 'Belum tersedia' : formatQuantity(item.stock_observation.available_quantity) }}</td>
          <td class="p-3">{{ formatDate(item.stock_observation?.cutoff_date) }}</td>
          <td class="p-3">{{ item.stock_status === 'AVAILABLE' ? 'Data stok sistem tersimpan' : 'Data stok terbaru perlu diperiksa' }}</td>
        </tr>
        <tr v-for="item in movements" :key="item.id">
          <th scope="row" class="p-3">{{ item.movement_ref }}</th>
          <td class="p-3">{{ item.material_code }}</td><td class="p-3">{{ formatDateTime(item.occurred_at) }}</td>
          <td class="p-3">{{ formatQuantity(item.quantity, item.uom) }}</td>
          <td class="p-3">
            <RouterLink v-if="sessionStore.hasPermission('audit.operational.read')" :to="{ path: '/audit', query: { batch_id: item.source_batch_id, warehouse_id: warehouseId } }"
              class="text-siris-primary underline">{{ shortId('BAT', item.source_batch_id) }}</RouterLink>
            <span v-else>{{ shortId('BAT', item.source_batch_id) }}</span>
          </td>
        </tr>
        <tr v-if="!data.items.length"><td :colspan="view === 'materials' ? 7 : 5" class="p-3 text-siris-muted">
          {{ search || from || to ? 'Tidak ada baris yang cocok dengan filter.' : view === 'materials' ? 'Belum ada data stok sistem untuk simulasi.' : 'Nomor catatan barang keluar belum ditemukan pada sumber simulasi.' }}
        </td></tr>
      </TableSection>
    </template>
  </div>
</template>
