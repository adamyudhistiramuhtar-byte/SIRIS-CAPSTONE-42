<script setup lang="ts">
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import type { PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import type { DamageDetail, DamageRow, OrderDetail } from '../../shared/api/warehouse-contracts';
import { readAvailableOrder, readPurchasingDamage } from '../../shared/api/purchasing-read';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, formatQuantity, shortId } from '../../shared/display/format';
import { DAMAGE_STATES, RETURN_STATES } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ returns: boolean }>();
const route = useRoute();
const state = ref('');
const source = ref('');
const returnStatus = ref('');
let appliedReturnStatus = '';
const actionable = ref(route.query.warehouse_id === sessionStore.state.activeWarehouseId &&
  route.query.pending === (props.returns ? 'returns' : 'disposition'));
const appliedActionable = ref(actionable.value);
interface DamageContext extends DamageRow {
  order?: OrderDetail | null;
  returnTrack?: DamageDetail['returns'][number] | null;
  returnDecisionVersion?: number;
}
function reset() {
  state.value = ''; source.value = ''; returnStatus.value = ''; appliedReturnStatus = '';
  actionable.value = false; appliedActionable.value = false;
}
const { data, loading, error, cursor, load } = useScopedCursorList<DamageContext, PaginatedData<DamageContext>>({
  path: '/damage-reports',
  filters: () => ({ state: state.value || undefined, source_ref: source.value.trim() || undefined, limit: 12 }),
  async project(page, { warehouse_id }, signal) {
    if (typeof warehouse_id !== 'string') return page;
    const scope = { warehouse_id, mode: 'UJI' as const };
    const returnOnly = props.returns;
    const filter = appliedReturnStatus;
    const openOnly = appliedActionable.value;
    const result = await Promise.all(page.items.map(async (row): Promise<DamageContext | null> => {
      let returnTrack: DamageContext['returnTrack'];
      let returnDecisionVersion: number | undefined;
      if (returnOnly) {
        const detail = await readPurchasingDamage(row.id, scope, signal);
        const active = detail.decisions[0];
        returnTrack = detail.returns[0] ?? null;
        if (!returnTrack && active?.option !== 'RETURN') return null;
        returnDecisionVersion = returnTrack?.disposition_version ?? active?.version;
        if (filter && (returnTrack?.state ?? 'UNREGISTERED') !== filter) return null;
        if (openOnly && returnTrack?.state === 'CLOSED') return null;
      } else if (openOnly) {
        const detail = await readPurchasingDamage(row.id, scope, signal);
        if (!detail.available_actions.decide || !sessionStore.hasPermission('supplier.disposition.decide')) return null;
      }
      const order = sessionStore.hasPermission('inbound.read') ? await readAvailableOrder(row.inbound_id, scope, signal) : null;
      return { ...row, order, returnTrack, returnDecisionVersion };
    }));
    return { ...page, items: result.filter((row): row is DamageContext => row !== null) };
  },
  reset,
  key: (item) => item.id,
  error: (cause) => businessReadError(cause, 'laporan barang rusak'),
  canRead: () => sessionStore.state.role === 'PURCHASING' && sessionStore.hasPermission('case.read'),
});
function applyFilters() {
  appliedReturnStatus = returnStatus.value;
  appliedActionable.value = actionable.value;
  void load();
}
const detailLink = (item: DamageRow) => ({
  path: (props.returns ? '/purchasing/returns/' : '/purchasing/damage-reports/') + item.id,
  query: { warehouse_id: item.warehouse_id },
});
</script>

<template>
  <section class="space-y-4">
    <p v-if="returns" class="text-sm text-siris-muted">Daftar mencakup pengembalian tercatat dan keputusan pengembalian yang menunggu rujukan resmi. Hasil ditelusuri per halaman laporan sumber.</p>
    <RouterLink v-else :to="{ path: '/purchasing/supplier-cases', query: { warehouse_id: sessionStore.state.activeWarehouseId, issue: 'DAMAGE' } }"
      class="font-semibold text-siris-primary underline">Buka antrean tindak lanjut kerusakan</RouterLink>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="applyFilters">
      <label class="grid gap-1 font-semibold">Nomor pesanan masuk
        <input v-model="source" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="returns" class="grid gap-1 font-semibold">Status pengembalian
        <select v-model="returnStatus" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
          <option value="">Semua status pengembalian</option><option value="UNREGISTERED">Menunggu rujukan resmi</option>
          <option v-for="(label, code) in RETURN_STATES" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
      <label v-else class="grid gap-1 font-semibold">Status laporan
        <select v-model="state" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option>
          <option v-for="(label, code) in DAMAGE_STATES" :key="code" :value="code">{{ code === 'AWAITING_EXECUTION' ? 'Menunggu pelaksanaan atau verifikasi' : label }}</option>
        </select>
      </label>
      <label v-if="returns || sessionStore.hasPermission('supplier.disposition.decide')" class="flex min-h-9 items-center gap-2">
        <input v-model="actionable" type="checkbox"> {{ returns ? 'Pengembalian yang belum ditutup' : 'Hanya laporan yang dapat saya putuskan' }}
      </label>
      <BaseButton type="submit" :loading="loading">Terapkan filter</BaseButton>
      <BaseButton variant="tertiary" :disabled="loading" @click="reset(); load()">Atur ulang</BaseButton>
    </form>
    <p v-if="!returns && appliedActionable" class="text-sm text-siris-muted">Kelayakan tindakan diperiksa pada laporan yang dimuat. Gunakan halaman berikutnya untuk memeriksa laporan lain.</p>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat laporan barang rusak…" />
    <TableSection v-if="data" :title="returns ? 'Antrean Pengembalian Barang dan Pengembalian Tercatat' : 'Laporan Kerusakan dari Gudang'"
      :loading="loading" :has-next="!!cursor" @next="load(true)">
      <template #head><tr>
        <th scope="col" class="p-3">{{ returns ? 'Pengembalian dan keputusan sumber' : 'Laporan dan pesanan masuk' }}</th>
        <th scope="col" class="p-3">Barang, PO dan pemasok</th>
        <th scope="col" class="p-3">{{ returns ? 'Jumlah pengembalian tercatat' : 'Jumlah rusak / diterima' }}</th>
        <th scope="col" class="p-3">{{ returns ? 'Status pengembalian' : 'Kondisi saat dilaporkan dan status' }}</th>
        <th scope="col" class="p-3">Pembaruan laporan</th></tr></template>
      <tr v-for="item in data.items" :key="item.id">
        <th scope="row" class="p-3"><RouterLink :to="detailLink(item)" class="text-siris-primary underline">{{ item.returnTrack?.erp_reference ?? item.source_ref }}</RouterLink>
          <span class="block font-normal text-siris-muted">{{ returns ? 'Keputusan versi ' + item.returnDecisionVersion : shortId('LAP', item.id) }}</span></th>
        <td class="p-3">
          <template v-if="item.order">{{ item.order.material_code }} {{ item.order.material_name }}<span class="block">{{ item.order.po_ref ?? item.source_ref }} ·
            {{ item.order.supplier_name ?? item.order.supplier_code ?? 'Pemasok belum tersedia' }}</span></template>
          <span v-else class="text-siris-muted">Detail pesanan belum tersedia</span>
        </td>
        <template v-if="returns">
          <td class="p-3">{{ item.returnTrack ? formatQuantity(item.returnTrack.quantity, item.returnTrack.uom) : 'Belum tercatat' }}</td>
          <td class="p-3">{{ item.returnTrack ? RETURN_STATES[item.returnTrack.state] : 'Menunggu rujukan resmi' }}</td>
        </template>
        <template v-else>
          <td class="p-3">{{ formatQuantity(item.damaged_quantity, item.uom) }} / {{ formatQuantity(item.received_quantity, item.uom) }}</td>
          <td class="p-3">{{ item.condition }}<span class="block">{{ item.state === 'AWAITING_EXECUTION' ? 'Menunggu pelaksanaan atau verifikasi' : DAMAGE_STATES[item.state] }}</span></td>
        </template>
        <td class="p-3">{{ formatDateTime(item.updated_at) }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="5" class="p-3 text-siris-muted">
        {{ cursor ? 'Belum ada hasil pada halaman yang dimuat. Lanjutkan ke halaman berikutnya.' : 'Belum ada hasil yang dapat ditampilkan.' }}
      </td></tr>
    </TableSection>
  </section>
</template>
