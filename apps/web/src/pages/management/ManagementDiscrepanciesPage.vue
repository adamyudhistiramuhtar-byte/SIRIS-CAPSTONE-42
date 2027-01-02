<script setup lang="ts">
import { ref, watch } from 'vue';
import { CASE_STATES, type PaginatedData } from '@siris/contracts';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { apiClient } from '../../shared/api/client';
import type { DiscrepancyRow } from '../../shared/api/warehouse-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';

const { route, id, inScope, warehouse, allowed } = useManagementContext();
const initialRun = () => route.query.warehouse_id === warehouse.value && typeof route.query.run_id === 'string' ? route.query.run_id : '';
const run = ref(initialRun());
const state = ref('');
const from = ref('');
const to = ref('');
const path = '/inventory/discrepancy-cases';
function reset() { run.value = ''; state.value = ''; from.value = ''; to.value = ''; }
const list = useScopedCursorList<DiscrepancyRow, PaginatedData<DiscrepancyRow>>({
  path, filters: () => ({ run_id: run.value.trim() || undefined, state: state.value || undefined, from: from.value || undefined, to: to.value || undefined }),
  reset, key: (row) => row.id, canRead: () => allowed('reconciliation.summary.read') && !id.value,
  error: (cause) => businessReadError(cause, 'kasus selisih stok'),
});
watch(() => route.fullPath, () => { run.value = initialRun(); if (!id.value) void list.load(); });
const detail = useScopedResource(['MANAGEMENT'], () => id.value, async (target, scope, signal) => {
  const { data } = await apiClient.get<DiscrepancyRow>(path + '/' + encodeURIComponent(target), { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target || data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode) throw new Error('Cakupan kasus selisih berubah.');
  return data;
}, 'detail kasus selisih');
const historyLink = (row: DiscrepancyRow) => ({ path: '/inventory/history', query: { warehouse_id: warehouse.value, run_id: row.run_id } });
</script>
<template>
  <section class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan selisih berasal dari gudang lain." />
    <template v-else-if="id">
      <RouterLink :to="{ path: '/management/discrepancies', query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Kembali ke riwayat selisih</RouterLink>
      <ContentState v-if="detail.loading.value" state="loading" message="Memuat status kasus selisih…" />
      <ContentState v-if="detail.error.value" state="error" :message="detail.error.value" retry-label="Muat ulang" @retry="detail.load" />
      <template v-if="detail.data.value">
        <TableSection title="Kasus Selisih dan Perbandingan stok Sumber">
          <template #head><tr><th scope="col" class="p-3">Kasus dan barang</th><th scope="col" class="p-3">Status dan target</th><th scope="col" class="p-3">Perbandingan stok dan baris sumber</th></tr></template>
          <tr><th scope="row" class="p-3">{{ shortId('KAS', detail.data.value.id) }} · {{ shortId('MAT', detail.data.value.material_id) }}</th>
            <td class="p-3">{{ workflowStateLabel(detail.data.value.state) }} · versi {{ detail.data.value.version }}<span class="block">{{ formatDateTime(detail.data.value.due_at) }}</span></td>
            <td class="p-3"><RouterLink :to="historyLink(detail.data.value)" class="text-siris-primary underline">Buka hasil perbandingan untuk nilai dan satuan</RouterLink>
              <span class="block">{{ shortId('BAR', detail.data.value.line_id) }}</span></td></tr>
        </TableSection>
        <RouterLink v-if="allowed('audit.operational.read')" :to="{ path: '/audit', query: { warehouse_id: warehouse, entity_type: 'CASE', entity_id: detail.data.value.id } }"
          class="text-siris-primary underline">Telusuri riwayat aktivitas yang tersedia</RouterLink>
        <ContentState state="unavailable" message="Rincian bukti dengan akses terbatas dan catatan pemeriksaan masalah Gudang belum tersedia pada ringkasan kasus Manajemen." />
      </template>
    </template>
    <template v-else>
      <BusinessDateFilters v-model:from="from" v-model:to="to" label="Tanggal kejadian (WIB)" :loading="list.loading.value" @apply="list.load()" @reset="reset(); list.load()">
        <label class="grid gap-1">Status kasus<select v-model="state" class="rounded border p-2"><option value="">Semua status</option>
          <option v-for="code in CASE_STATES" :key="code" :value="code">{{ workflowStateLabel(code) }}</option></select></label>
        <label class="grid gap-1">ID perbandingan stok<input v-model.trim="run" maxlength="36" class="rounded border p-2"></label>
      </BusinessDateFilters>
      <ContentState v-if="list.error.value" state="error" :message="list.error.value" retry-label="Muat ulang" @retry="list.load()" />
      <ContentState v-else-if="list.loading.value && !list.data.value" state="loading" message="Memuat kasus selisih stok…" />
      <TableSection v-if="list.data.value" title="Kasus Selisih Stok dan Tindak Lanjut" :loading="list.loading.value" :has-next="!!list.cursor.value" @next="list.load(true)">
        <template #head><tr><th scope="col" class="p-3">Kasus dan rujukan barang</th><th scope="col" class="p-3">Status</th>
          <th scope="col" class="p-3">Target tindak lanjut</th><th scope="col" class="p-3">Sumber perbandingan stok</th></tr></template>
        <tr v-for="row in list.data.value.items" :key="row.id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: '/management/discrepancies/' + row.id, query: { warehouse_id: warehouse } }"
            class="text-siris-primary underline">{{ shortId('KAS', row.id) }}</RouterLink><span class="block">{{ shortId('MAT', row.material_id) }}</span></th>
          <td class="p-3">{{ workflowStateLabel(row.state) }}</td><td class="p-3">{{ formatDateTime(row.due_at) }}</td>
          <td class="p-3"><RouterLink :to="historyLink(row)" class="text-siris-primary underline">{{ shortId('RUN', row.run_id) }}</RouterLink></td>
        </tr>
        <tr v-if="!list.data.value.items.length"><td colspan="4" class="p-3 text-siris-muted">Tidak ada kasus pada filter ini.</td></tr>
      </TableSection>
    </template>
  </section>
</template>
