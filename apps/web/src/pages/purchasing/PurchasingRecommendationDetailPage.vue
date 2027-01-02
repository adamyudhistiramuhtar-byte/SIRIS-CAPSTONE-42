<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowEvidencePanel from '../../components/purchasing/WorkflowEvidencePanel.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { RecommendationDetail, RecommendationRow } from '../../shared/api/purchasing-contracts';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { RECOMMENDATION_ACTIONS } from '../../shared/display/purchasing';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const target = computed(() => inScope.value && typeof route.params.id === 'string' ? route.params.id : '');
const { data, loading, error, load } = useScopedResource(['PURCHASING'],
  () => target.value || null, async (id, params, signal) => {
    const { data: item } = await apiClient.get<RecommendationDetail>('/recommendations/' + encodeURIComponent(id), {
      params, responseFormat: 'envelope', signal,
    });
    if (item.id !== id || item.assigned_to !== sessionStore.state.accountId) throw new Error('Cakupan penugasan berubah.');
    return item;
  }, 'detail penugasan',
);
const mayRespond = computed(() => !!data.value?.available_actions.respond && sessionStore.hasPermission('recommendation.respond'));
const mayStart = computed(() => mayRespond.value && !!data.value && ['OPEN', 'RETURNED'].includes(data.value.state));
const maySubmit = computed(() => mayRespond.value && data.value?.state === 'IN_PROGRESS');
const assignedAt = computed(() => data.value?.actions.find((entry) => entry.action === 'ASSIGN')?.occurred_at);
const review = computed(() => data.value?.actions.find((entry) => entry.action === 'VERIFY' || entry.action === 'RETURN'));
const reason = ref('');
const saved = ref('');
const evidenceIds = ref<string[]>([]);
const visible = ref(40);
useScopeRequests(() => { saved.value = ''; evidenceIds.value = []; reason.value = ''; });
watch(target, () => { saved.value = ''; visible.value = 40; });
watch(data, () => { reason.value = ''; evidenceIds.value = []; });
const mutation = useScopedMutation<RecommendationRow>('PURCHASING', (result) => {
  saved.value = 'Tindakan tersimpan. Status penugasan ' + workflowStateLabel(result.state) + '.';
  void load();
}, () => target.value);
function submit() {
  const item = data.value;
  if (!item || !reason.value.trim() || mutation.stale.value || (!mayStart.value && (!maySubmit.value || !evidenceIds.value.length))) return;
  void mutation.submit({
    path: '/recommendations/' + item.id + '/actions',
    body: { action: mayStart.value ? 'START' : 'SUBMIT_RESOLUTION', expected_version: item.version, reason: reason.value.trim(),
      ...(maySubmit.value ? { evidence_ids: [...evidenceIds.value] } : {}) },
    confirmation: mayStart.value ? 'Catat bahwa pengerjaan tugas ini dimulai?' : 'Kirim hasil dan bukti terpilih untuk diperiksa oleh Manajemen?',
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/purchasing/recommendations" class="font-semibold text-siris-primary underline">Kembali ke penugasan</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Penugasan tertaut berasal dari gudang lain." />
    <ContentState v-else-if="loading" state="loading" message="Memuat penugasan dan keputusan Manajemen…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <template v-if="data">
      <section class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">{{ shortId('TGS', data.id) }} · {{ workflowStateLabel(data.state) }}</h2>
        <p>{{ data.instruction }}</p>
        <dl class="grid gap-3 sm:grid-cols-3">
          <div><dt class="text-siris-muted">Pemberi tugas</dt><dd>{{ shortId('USR', data.assigned_by) }}</dd></div>
          <div><dt class="text-siris-muted">Tanggal penugasan</dt><dd>{{ formatDateTime(assignedAt) }}</dd></div>
          <div><dt class="text-siris-muted">Target tindak lanjut</dt><dd>{{ formatDateTime(data.due_at) }}<span v-if="data.overdue"> · Lewat target</span></dd></div>
          <div><dt class="text-siris-muted">Versi penugasan</dt><dd>{{ data.version }}</dd></div>
        </dl>
        <RouterLink v-if="data.source_case_id && sessionStore.hasPermission('case.read')" :to="{ path: '/purchasing/supplier-cases/' + data.source_case_id, query: { warehouse_id: warehouse } }"
          class="text-siris-primary underline">Buka kasus sumber</RouterLink>
        <p v-else-if="data.source_metric_ref">Hasil penilaian yang perlu ditindaklanjuti {{ shortId('KPI', data.source_metric_ref) }}</p>
      </section>
      <p v-if="review && (data.state === 'RETURNED' || data.state === 'RESOLVED')" role="status">
        {{ RECOMMENDATION_ACTIONS[review.action] }} · {{ review.reason }}
      </p>
      <p v-if="saved" role="status">{{ saved }}</p>
      <TableSection title="Riwayat Pengerjaan dan Pemeriksaan Manajemen" :has-next="data.actions.length > visible" @next="visible += 40">
        <template #head><tr><th scope="col" class="p-3">Tindakan</th><th scope="col" class="p-3">Waktu dan pelaku</th>
          <th scope="col" class="p-3">Alasan dan versi yang diperiksa</th><th scope="col" class="p-3">Rujukan bukti</th></tr></template>
        <tr v-for="item in data.actions.slice(0, visible)" :key="item.version">
          <th scope="row" class="p-3">{{ RECOMMENDATION_ACTIONS[item.action] }} · versi {{ item.version }}</th>
          <td class="p-3">{{ formatDateTime(item.occurred_at) }}<span class="block text-siris-muted">{{ shortId('USR', item.actor_id) }}</span></td>
          <td class="p-3">{{ item.reason }}<span v-if="item.reviewed_version !== null" class="block text-siris-muted">Hasil versi {{ item.reviewed_version }}</span></td>
          <td class="p-3"><span v-if="!item.evidence_ids.length">Belum tercatat</span>
            <span v-for="id in item.evidence_ids" :key="id" :title="id" class="block">{{ shortId('EV', id) }}</span></td>
        </tr>
        <tr v-if="!data.actions.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada riwayat tindakan.</td></tr>
      </TableSection>
      <WorkflowEvidencePanel :key="data.id" v-model="evidenceIds" :target="{ recommendation_id: data.id }" :editable="maySubmit"
        :disabled="mutation.pending.value || mutation.unconfirmed.value || mutation.stale.value" />
      <form v-if="mayStart || maySubmit" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
        <label class="grid gap-1 font-semibold">{{ mayStart ? 'Alasan atau rencana tindak lanjut' : 'Catatan pelaksanaan dan hasil' }}
          <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2"
            :disabled="mutation.pending.value || mutation.unconfirmed.value" />
        </label>
        <BaseButton type="submit" :loading="mutation.pending.value"
          :disabled="mutation.stale.value || mutation.unconfirmed.value || maySubmit && !evidenceIds.length">
          {{ mayStart ? 'Mulai pengerjaan' : 'Kirim hasil ke Manajemen' }}
        </BaseButton>
      </form>
      <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value" @click="mutation.reloadBasis(load)">Muat ulang penugasan</BaseButton>
    </template>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="mutation.stale.value" variant="secondary" @click="mutation.reloadBasis(load)">Muat ulang penugasan</BaseButton>
  </section>
</template>
