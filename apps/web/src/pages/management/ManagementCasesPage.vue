<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { CASE_STATES, type ManagementDamageOversightDto, type PaginatedData } from '@siris/contracts';
import ManagementDamageOversight from '../../components/management/ManagementDamageOversight.vue';
import BaseButton from '../../components/primitives/BaseButton.vue';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowEvidencePanel from '../../components/purchasing/WorkflowEvidencePanel.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { DamageSummary, OperationalCase } from '../../shared/api/management-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { SUPPLIER_HISTORY, SUPPLIER_ISSUES } from '../../shared/display/purchasing';
import { DAMAGE_STATES } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const { route, warehouse, id, inScope, allowed } = useManagementContext();
const damageRoute = computed(() => route.query.type === 'damage-report');
const issue = ref(route.query.warehouse_id === warehouse.value && route.query.issue === 'DAMAGE' ? 'DAMAGE' : '');
const state = ref('');
const source = ref('');
const from = ref('');
const to = ref('');
function reset() { issue.value = ''; state.value = ''; source.value = ''; from.value = ''; to.value = ''; }
const list = useScopedCursorList<OperationalCase, PaginatedData<OperationalCase>>({
  path: '/supplier-cases', filters: () => ({ state: state.value || undefined, issue: issue.value || undefined, source_ref: source.value.trim() || undefined,
    from: from.value || undefined, to: to.value || undefined }),
  reset, key: (row) => row.id, error: (cause) => businessReadError(cause, 'masalah pemasok'),
  canRead: () => allowed('dashboard.operational.read') && !id.value,
});
watch(() => route.fullPath, () => {
  if (!id.value) {
    reset();
    if (route.query.warehouse_id === warehouse.value && route.query.issue === 'DAMAGE') issue.value = 'DAMAGE';
    void list.load();
  }
});
const detail = useScopedResource(['MANAGEMENT'], () => id.value && !damageRoute.value ? id.value : null, async (target, scope, signal) => {
  const { data } = await apiClient.get<OperationalCase>('/supplier-cases/' + encodeURIComponent(target),
    { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target) throw new Error('Rujukan kasus berubah.');
  return data;
}, 'detail tindak lanjut pemasok');
const canOversee = computed(() => allowed('damage.oversight.read'));
const damage = useScopedResource(['MANAGEMENT'], () => id.value && damageRoute.value && !canOversee.value ? id.value : null, async (target, scope, signal) => {
  const { data } = await apiClient.get<DamageSummary>('/damage-reports/' + encodeURIComponent(target), { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target) throw new Error('Rujukan laporan berubah.');
  return data;
}, 'ringkasan laporan kerusakan');
const reportId = computed(() => {
  if (!canOversee.value) return null;
  if (damageRoute.value) return id.value;
  const item = detail.data.value;
  return item?.id === id.value && item?.issue === 'DAMAGE' ? item.damage_report_id ?? null : null;
});
const overview = useScopedResource(['MANAGEMENT'], () => reportId.value, async (target, scope, signal) => {
  const { data } = await apiClient.get<ManagementDamageOversightDto>('/management/damage-reports/' + encodeURIComponent(target),
    { params: scope, signal, responseFormat: 'envelope' });
  if (data.report.id !== target || data.report.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode ||
    (!damageRoute.value && data.case.id !== id.value)) throw new Error('Cakupan laporan atau kasus berubah.');
  return data;
}, 'pengawasan barang rusak dan pengembalian');
const damageView = computed(() => damageRoute.value || detail.data.value?.issue === 'DAMAGE');
const currentOverview = computed(() => canOversee.value && overview.data.value?.report.id === reportId.value ? overview.data.value : null);
const reviewable = computed(() => !damageView.value && allowed('supplier.case.verify_evaluation') && !!detail.data.value?.available_actions?.review &&
  detail.data.value.actions?.[0]?.actor_id !== sessionStore.state.accountId);
const damageLabel = computed(() => {
  const state = damage.data.value?.state;
  return state ? (DAMAGE_STATES as Record<string, string>)[state] ?? workflowStateLabel(state) : '';
});
const reasons = ref('');
const evidenceIds = ref<string[]>([]);
const visible = ref(25);
const result = ref('');
watch(() => route.fullPath, () => { result.value = ''; });
watch(detail.data, () => { reasons.value = ''; visible.value = 25; evidenceIds.value = []; });
const mutation = useScopedMutation<OperationalCase>('MANAGEMENT', (item) => {
  result.value = 'Hasil evaluasi tersimpan. Status kasus ' + workflowStateLabel(item.state) + '.';
  void detail.load();
}, () => route.fullPath);
function review(action: 'RESOLVE' | 'RETURN_TO_INVESTIGATION') {
  const item = detail.data.value;
  if (!item || !reviewable.value || !reasons.value.trim() || mutation.stale.value) return;
  void mutation.submit({ path: '/supplier-cases/' + item.id + '/actions',
    body: { action, expected_version: item.version, reason: reasons.value.trim() },
    confirmation: action === 'RESOLVE' ? 'Verifikasi hasil evaluasi dan selesaikan kasus?' : 'Kembalikan kasus untuk pemeriksaan masalah lanjutan?' });
}
async function refreshDetail() {
  if (damageRoute.value) await (canOversee.value ? overview.load() : damage.load());
  else await mutation.reloadBasis(detail.load);
}
</script>
<template>
  <section class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Pilih gudang yang sesuai dengan kasus." />
    <template v-else-if="!id">
      <BusinessDateFilters v-model:from="from" v-model:to="to" label="Tanggal kejadian kasus (WIB)" :loading="list.loading.value" @apply="list.load()" @reset="reset(); list.load()">
        <label class="grid gap-1">Jenis kasus<select v-model="issue" class="rounded border p-2"><option value="">Semua jenis kasus</option>
          <option v-for="(label, code) in SUPPLIER_ISSUES" :key="code" :value="code">{{ label }}</option></select></label>
        <label class="grid gap-1">Status kasus<select v-model="state" class="rounded border p-2"><option value="">Semua status</option>
          <option v-for="code in CASE_STATES" :key="code" :value="code">{{ workflowStateLabel(code) }}</option></select></label>
        <label class="grid gap-1">Nomor pesanan masuk<input v-model="source" maxlength="128" class="rounded border p-2"></label>
      </BusinessDateFilters>
      <ContentState v-if="list.error.value" state="error" :message="list.error.value" retry-label="Muat ulang" @retry="list.load()" />
      <ContentState v-else-if="list.loading.value && !list.data.value" state="loading" message="Memuat kasus pengiriman dan kerusakan…" />
      <TableSection v-if="list.data.value" title="Pengawasan Masalah Pemasok dan Kerusakan" :loading="list.loading.value" :has-next="!!list.cursor.value" @next="list.load(true)">
        <template #head><tr><th scope="col" class="p-3">Kasus dan jenis</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Target</th><th scope="col" class="p-3">Pembaruan</th></tr></template>
        <tr v-for="row in list.data.value.items" :key="row.id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: '/management/cases/' + row.id, query: { warehouse_id: warehouse } }"
            class="text-siris-primary underline">{{ shortId('KAS', row.id) }} · {{ SUPPLIER_ISSUES[row.issue] }}</RouterLink></th>
          <td class="p-3">{{ workflowStateLabel(row.state) }}</td><td class="p-3">{{ formatDateTime(row.due_at) }}</td><td class="p-3">{{ formatDateTime(row.updated_at) }}</td>
        </tr>
        <tr v-if="!list.data.value.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada kasus pada filter ini.</td></tr>
      </TableSection>
    </template>
    <template v-else>
      <RouterLink :to="{ path: '/management/cases', query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Kembali ke pemantauan kasus</RouterLink>
      <ContentState v-if="detail.loading.value || damage.loading.value || overview.loading.value" state="loading" message="Memuat ringkasan dan riwayat kasus…" />
      <ContentState v-if="detail.error.value || damage.error.value || overview.error.value" state="error"
        :message="detail.error.value || damage.error.value || overview.error.value" />
      <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value"
        @click="refreshDetail">Muat ulang kasus</BaseButton>
      <p v-if="result" role="status">{{ result }}</p>
      <ManagementDamageOversight v-if="currentOverview" :key="currentOverview.report.id" :item="currentOverview" />
      <section v-else-if="damage.data.value || detail.data.value" class="space-y-2 rounded-xl border border-siris-border p-4">
        <template v-if="damage.data.value">
          <h2 class="font-bold">Laporan Kerusakan {{ shortId('LAP', damage.data.value.id) }}</h2>
          <p>{{ damageLabel }} · versi {{ damage.data.value.version }}</p>
          <p>Pembaruan {{ formatDateTime(damage.data.value.updated_at) }}</p>
        </template>
        <template v-if="detail.data.value">
          <h2 class="font-bold">{{ SUPPLIER_ISSUES[detail.data.value.issue] }} · {{ shortId('KAS', detail.data.value.id) }}</h2>
          <p>{{ workflowStateLabel(detail.data.value.state) }} · versi {{ detail.data.value.version }} · target {{ formatDateTime(detail.data.value.due_at) }}</p>
          <p v-if="detail.data.value.owner_id">Pemilik {{ shortId('USR', detail.data.value.owner_id) }} · penanggung jawab {{ shortId('USR', detail.data.value.assignee_id) }}</p>
          <p v-if="detail.data.value.inbound_id">Nomor atau rujukan berkas asal pesanan masuk {{ shortId('PSN', detail.data.value.inbound_id) }}</p>
          <div class="flex flex-wrap gap-3">
            <RouterLink v-if="detail.data.value.inbound_id && allowed('supplier.metrics.read')" :to="{ path: '/management/inbound',
              query: { warehouse_id: warehouse, inbound_id: detail.data.value.inbound_id } }" class="text-siris-primary underline">Lihat pesanan sumber pada evaluasi</RouterLink>
            <RouterLink v-if="allowed('recommendation.assign')" :to="{ path: '/management/recommendations', query: { warehouse_id: warehouse, source_case_id: detail.data.value.id } }"
              class="text-siris-primary underline">Siapkan penugasan dari kasus</RouterLink>
            <RouterLink v-if="allowed('audit.operational.read')" :to="{ path: '/audit', query: { warehouse_id: warehouse, entity_type: 'CASE', entity_id: detail.data.value.id } }"
              class="text-siris-primary underline">Lihat riwayat penanganan</RouterLink>
          </div>
        </template>
      </section>
      <ContentState v-if="damageView && !canOversee" state="forbidden"
        message="Rincian barang rusak, keputusan penanganan, pengembalian dan bukti memerlukan izin pengawasan kasus pada gudang ini." />
      <ContentState v-else-if="canOversee && detail.data.value?.issue === 'DAMAGE' && !reportId" state="unavailable"
        message="Rujukan laporan barang rusak belum tersedia pada kasus ini." />
      <ContentState v-else-if="!damageView && detail.data.value && !detail.data.value.actions" state="unavailable" message="Riwayat komunikasi dan bukti memerlukan izin evaluasi kasus yang sesuai." />
      <TableSection v-if="detail.data.value?.actions" title="Riwayat Komunikasi dan Evaluasi Kasus" :has-next="detail.data.value.actions.length > visible" @next="visible += 25">
        <template #head><tr><th scope="col" class="p-3">Tindakan dan versi</th><th scope="col" class="p-3">Waktu dan pelaku</th><th scope="col" class="p-3">Hasil dan bukti</th></tr></template>
        <tr v-for="entry in detail.data.value.actions.slice(0, visible)" :key="entry.case_version">
          <th scope="row" class="p-3">{{ SUPPLIER_HISTORY[entry.action] ?? workflowStateLabel(entry.action) }} · versi {{ entry.case_version }}</th>
          <td class="p-3">{{ formatDateTime(entry.occurred_at) }} · {{ shortId('USR', entry.actor_id) }}</td>
          <td class="p-3">{{ entry.reason }}<span v-if="entry.summary" class="block">{{ entry.summary }} {{ entry.supplier_reference }}</span>
            <span v-for="evidence in entry.evidence_ids" :key="evidence" class="block">{{ shortId('EV', evidence) }}</span></td>
        </tr>
      </TableSection>
      <WorkflowEvidencePanel v-if="detail.data.value?.actions?.some((entry) => entry.review_lane === 'EVALUATION') && allowed('supplier.case.verify_evaluation')"
        :key="detail.data.value.id" v-model="evidenceIds" :target="{ case_id: detail.data.value.id }" :editable="false" management />
      <section v-if="reviewable" class="space-y-3 rounded-xl border border-siris-border p-4">
        <h2 class="font-bold">Evaluasi Penyelesaian Kasus</h2>
        <label class="grid gap-1">Alasan keputusan<textarea v-model.trim="reasons" maxlength="500" rows="2" class="rounded border p-2" /></label>
        <div class="flex flex-wrap gap-3">
          <BaseButton :loading="mutation.pending.value" :disabled="!reasons || mutation.stale.value || mutation.unconfirmed.value" @click="review('RESOLVE')">Verifikasi penyelesaian</BaseButton>
          <BaseButton variant="secondary" :loading="mutation.pending.value" :disabled="!reasons || mutation.stale.value || mutation.unconfirmed.value"
            @click="review('RETURN_TO_INVESTIGATION')">Kembalikan untuk pemeriksaan masalah</BaseButton>
        </div>
      </section>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    </template>
  </section>
</template>
