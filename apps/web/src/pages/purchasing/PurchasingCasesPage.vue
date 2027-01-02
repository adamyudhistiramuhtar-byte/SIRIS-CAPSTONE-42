<script setup lang="ts">
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import { CASE_STATES, type PaginatedData } from '@siris/contracts';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { readAvailableOrder, readPurchasingDamage } from '../../shared/api/purchasing-read';
import type { SupplierCaseRow, SupplierIssue } from '../../shared/api/purchasing-contracts';
import type { OrderDetail } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { SUPPLIER_ISSUES } from '../../shared/display/purchasing';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const warehouse = sessionStore.state.activeWarehouseId;
const issue = ref<SupplierIssue | ''>(route.query.warehouse_id === warehouse && route.query.issue === 'DAMAGE' ? 'DAMAGE' : '');
const state = ref('');
const source = ref('');
const assigned = ref(false);
const from = ref('');
const to = ref('');
const supplier = ref('');
const material = ref('');
const po = ref('');
let appliedCodes = { supplier: '', material: '', po: '' };
type CaseContext = SupplierCaseRow & { order?: OrderDetail | null };
function reset() {
  issue.value = ''; state.value = ''; source.value = ''; assigned.value = false; from.value = ''; to.value = '';
  supplier.value = ''; material.value = ''; po.value = ''; appliedCodes = { supplier: '', material: '', po: '' };
}
const { data, loading, cursor, error, load } = useScopedCursorList<CaseContext, PaginatedData<CaseContext>>({
  path: '/supplier-cases',
  filters: () => ({ issue: issue.value || undefined, state: state.value || undefined, source_ref: source.value.trim() || undefined,
    assignee_id: assigned.value ? sessionStore.state.accountId ?? undefined : undefined, from: from.value || undefined, to: to.value || undefined, limit: 12 }),
  async project(page, { warehouse_id }, signal) {
    if (typeof warehouse_id !== 'string' || !sessionStore.hasPermission('inbound.read')) return page;
    const scope = { warehouse_id, mode: 'UJI' as const };
    const filters = appliedCodes;
    const items = await Promise.all(page.items.map(async (item) => {
      const inbound = item.inbound_id ?? (item.damage_report_id ? (await readPurchasingDamage(item.damage_report_id, scope, signal)).inbound_id : null);
      return { ...item, order: inbound ? await readAvailableOrder(inbound, scope, signal) : null };
    }));
    return { ...page, items: items.filter(({ order }) =>
      (!filters.supplier || order?.supplier_code?.toUpperCase() === filters.supplier) &&
      (!filters.material || order?.material_code?.toUpperCase() === filters.material) &&
      (!filters.po || order?.po_ref?.toUpperCase() === filters.po)) };
  },
  reset,
  key: (item) => item.id,
  error: (cause) => businessReadError(cause, 'masalah pemasok'),
  canRead: () => sessionStore.state.role === 'PURCHASING' && sessionStore.hasPermission('case.read'),
});
function applyFilters() {
  appliedCodes = { supplier: supplier.value.trim().toUpperCase(), material: material.value.trim().toUpperCase(), po: po.value.trim().toUpperCase() };
  void load();
}
const caseLink = (item: SupplierCaseRow) => ({ path: '/purchasing/supplier-cases/' + item.id, query: { warehouse_id: item.warehouse_id } });
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/inbound/orders" class="font-semibold text-siris-primary underline">Cari masalah penerimaan pada pesanan yang sudah ditutup</RouterLink>
    <BusinessDateFilters v-model:from="from" v-model:to="to" label="Tanggal kejadian kasus (WIB)" :loading="loading"
      @apply="applyFilters" @reset="reset(); load()">
      <label class="grid gap-1 font-semibold">Jenis kasus
        <select v-model="issue" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
          <option value="">Semua jenis kasus</option>
          <option v-for="(label, code) in SUPPLIER_ISSUES" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
      <label class="grid gap-1 font-semibold">Status
        <select v-model="state" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option>
          <option v-for="code in CASE_STATES" :key="code" :value="code">{{ workflowStateLabel(code) }}</option>
        </select>
      </label>
      <label class="grid gap-1 font-semibold">Nomor pesanan masuk
        <input v-model="source" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="sessionStore.hasPermission('inbound.read')" class="grid gap-1 font-semibold">Kode pemasok
        <input v-model="supplier" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="sessionStore.hasPermission('inbound.read')" class="grid gap-1 font-semibold">Kode barang
        <input v-model="material" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="sessionStore.hasPermission('inbound.read')" class="grid gap-1 font-semibold">Nomor PO
        <input v-model="po" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <label class="flex min-h-9 items-center gap-2"><input v-model="assigned" type="checkbox"> Ditugaskan kepada saya</label>
    </BusinessDateFilters>
    <p class="text-sm text-siris-muted">Filter pemasok, barang, dan PO dicocokkan dengan pesanan sumber pada setiap halaman kasus yang dimuat.</p>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat masalah pemasok…" />
    <TableSection v-if="data" title="Antrean Masalah Pemasok" :loading="loading" :has-next="!!cursor" @next="load(true)">
      <template #head><tr>
        <th scope="col" class="p-3">Rujukan kasus dan jenis</th><th scope="col" class="p-3">Pesanan, barang dan pemasok</th><th scope="col" class="p-3">Penanggung jawab</th>
        <th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Target tindak lanjut</th><th scope="col" class="p-3">Terakhir diperbarui</th>
      </tr></template>
      <tr v-for="item in data.items" :key="item.id">
        <th scope="row" class="p-3"><RouterLink :to="caseLink(item)" class="text-siris-primary underline">{{ shortId('KAS', item.id) }}</RouterLink>
          <span class="block font-normal">{{ SUPPLIER_ISSUES[item.issue] }}</span></th>
        <td class="p-3" v-if="item.order">
          {{ item.order.po_ref ?? item.order.source_ref }}
          <span class="block">{{ item.order.material_code ?? 'Kode belum tersedia' }} · {{ item.order.supplier_name ?? item.order.supplier_code ?? 'Pemasok belum tersedia' }}</span>
        </td>
        <td v-else class="p-3 text-siris-muted">Sumber belum tersedia</td>
        <td class="p-3">{{ item.assignee_id ? shortId('USR', item.assignee_id) : 'Belum ditetapkan' }}</td>
        <td class="p-3">{{ workflowStateLabel(item.state) }}</td>
        <td class="p-3">{{ formatDateTime(item.due_at) }}</td><td class="p-3">{{ formatDateTime(item.updated_at) }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="6" class="p-3 text-siris-muted">
        {{ cursor ? 'Belum ada kasus yang cocok pada halaman yang dimuat. Lanjutkan ke halaman berikutnya.' : 'Tidak ada kasus yang cocok pada hasil yang dimuat.' }}
      </td></tr>
    </TableSection>
  </section>
</template>
