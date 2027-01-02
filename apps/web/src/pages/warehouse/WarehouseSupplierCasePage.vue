<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import type { CaseState } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import WorkflowTimeline from '../../components/patterns/WorkflowTimeline.vue';
import WorkflowEvidencePanel from '../../components/purchasing/WorkflowEvidencePanel.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { CaseActionEntry } from '../../shared/api/warehouse-contracts';
import { useWarehouseMutation } from '../../shared/composables/useWarehouseMutation';
import { useWarehouseResource } from '../../shared/composables/useWarehouseResource';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface SupplierCase {
  id: string; warehouse_id: string; state: CaseState; version: number; due_at: string | null; inbound_id: string | null;
  damage_report_id: string | null; assignee_id: string | null;
  actions: (CaseActionEntry & { review_lane?: 'PHYSICAL' | 'EVALUATION' | null })[];
  issue: 'DAMAGE' | 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH'; available_actions: { review: boolean };
}
const issueLabels = { DAMAGE: 'Barang rusak', DELIVERY_DELAY: 'Keterlambatan berdasarkan tanggal penutupan', QUANTITY_MISMATCH: 'Selisih jumlah saat pesanan ditutup' };
const actionLabels: Record<string, string> = {
  OPEN: 'Kasus dibuka', ASSIGN: 'Penanggung jawab ditetapkan', RECORD_SUPPLIER_FOLLOW_UP: 'Tindak lanjut pemasok dicatat',
  REQUEST_RESPONSE: 'Menunggu tanggapan', RESUME: 'Pemeriksaan masalah dilanjutkan', START_RESOLUTION: 'Penyelesaian dimulai',
  SUBMIT_REVIEW: 'Penyelesaian diajukan untuk diperiksa', RESOLVE: 'Penyelesaian terverifikasi', RETURN_TO_INVESTIGATION: 'Dikembalikan untuk pemeriksaan masalah',
};
const route = useRoute();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const { data, loading, error, load } = useWarehouseResource(
  () => inScope.value && typeof route.params.id === 'string' ? route.params.id : null,
  async (id, params, signal) => {
    const { data: record } = await apiClient.get<SupplierCase>('/supplier-cases/' + encodeURIComponent(id), { params, signal, responseFormat: 'envelope' });
    if (record.id !== id || record.warehouse_id !== params.warehouse_id) throw new Error('Cakupan kasus berubah.');
    return record;
  }, 'tindak lanjut pemasok',
);
const timeline = computed(() => data.value?.actions.map((entry) => ({
  id: String(entry.case_version), title: actionLabels[entry.action] ?? workflowStateLabel(entry.action),
  occurredAt: entry.occurred_at, actor: shortId('USR', entry.actor_id), detail: entry.reason,
})) ?? []);
const choice = ref<'RESOLVE' | 'RETURN_TO_INVESTIGATION'>('RESOLVE');
const reason = ref('');
const evidenceIds = ref<string[]>([]);
const result = ref('');
const mayReview = computed(() => data.value?.available_actions.review && sessionStore.hasPermission('supplier.case.verify_physical'));
const canReadReviewEvidence = computed(() => data.value?.issue !== 'DAMAGE' &&
  sessionStore.hasPermission('supplier.case.verify_physical') &&
  data.value?.actions.some((entry) => entry.action === 'SUBMIT_REVIEW' && entry.review_lane === 'PHYSICAL'));
const mutation = useWarehouseMutation<SupplierCase>((item) => {
  result.value = 'Pemeriksaan tersimpan. Status kasus ' + workflowStateLabel(item.state) + '.';
  reason.value = '';
  void load();
});
function submit() {
  if (!data.value || !mayReview.value || !reason.value.trim()) return;
  void mutation.submit({
    path: '/supplier-cases/' + data.value.id + '/actions',
    body: { action: choice.value, reason: reason.value.trim(), expected_version: data.value.version },
    confirmation: choice.value === 'RESOLVE' ? 'Konfirmasi penyelesaian berdasarkan pemeriksaan fisik?' : 'Kembalikan kasus untuk pemeriksaan masalah?',
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/inbound/exceptions" class="font-semibold text-siris-primary underline">Kembali ke pemantauan penerimaan</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan berasal dari gudang lain. Pilih gudang yang sesuai." />
    <ContentState v-else-if="loading" state="loading" message="Memuat status dan tindak lanjut pemasok…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <template v-if="data">
      <section class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">{{ issueLabels[data.issue] }} · {{ shortId('KAS', data.id) }}</h2>
        <dl class="grid gap-3 sm:grid-cols-3">
          <div><dt class="text-siris-muted">Status</dt><dd>{{ workflowStateLabel(data.state) }} · versi {{ data.version }}</dd></div>
          <div><dt class="text-siris-muted">Penanggung jawab</dt><dd>{{ data.assignee_id ? shortId('USR', data.assignee_id) : 'Belum ditetapkan' }}</dd></div>
          <div><dt class="text-siris-muted">Target</dt><dd>{{ formatDateTime(data.due_at) }}</dd></div>
        </dl>
        <div class="flex flex-wrap gap-3">
          <RouterLink v-if="data.inbound_id && sessionStore.hasPermission('inbound.read')" :to="{ path: '/inbound/orders/' + data.inbound_id, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Lihat pesanan masuk</RouterLink>
          <RouterLink v-if="data.damage_report_id && sessionStore.hasPermission('damage.report')" :to="{ path: '/damage-reports/' + data.damage_report_id, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Lihat laporan kerusakan</RouterLink>
        </div>
      </section>
      <WorkflowTimeline :events="timeline" />
      <WorkflowEvidencePanel v-if="canReadReviewEvidence" :key="data.id" v-model="evidenceIds"
        :target="{ case_id: data.id }" :editable="false" physical-review />
      <form v-if="mayReview" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
        <h2 class="font-bold">Pemeriksaan fisik penyelesaian kasus penerimaan</h2>
        <label class="grid gap-1 font-semibold">Hasil pemeriksaan
          <select v-model="choice" class="min-h-9 rounded border border-siris-border px-2">
            <option value="RESOLVE">Verifikasi penyelesaian</option><option value="RETURN_TO_INVESTIGATION">Minta pemeriksaan ulang</option>
          </select>
        </label>
        <label class="grid gap-1 font-semibold">Alasan
          <textarea v-model.trim="reason" required maxlength="500" rows="2" class="rounded border border-siris-border px-2" />
        </label>
        <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.stale.value || mutation.unconfirmed.value">Simpan pemeriksaan</BaseButton>
      </form>
    </template>
    <p v-if="result" role="status">{{ result }}</p>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="mutation.stale.value" variant="secondary" @click="mutation.reloadBasis(load)">Perbarui data sebelum menindaklanjuti</BaseButton>
  </section>
</template>
