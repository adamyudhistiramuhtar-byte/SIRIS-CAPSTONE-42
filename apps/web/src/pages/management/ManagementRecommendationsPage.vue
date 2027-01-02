<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ManagedAccountDto, PaginatedData, ScopedPage } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowEvidencePanel from '../../components/purchasing/WorkflowEvidencePanel.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { RecommendationDetail, RecommendationRow, RecommendationState } from '../../shared/api/purchasing-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { RECOMMENDATION_ACTIONS } from '../../shared/display/purchasing';
import { toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const { route, id, warehouse, inScope, allowed } = useManagementContext();
const router = useRouter();
const base = '/management/recommendations';
const path = '/recommendations';
const states: RecommendationState[] = ['OPEN', 'IN_PROGRESS', 'AWAITING_REVIEW', 'RETURNED', 'RESOLVED'];
const state = ref<RecommendationState | ''>('');
const caseSearch = ref('');
const assigneeFilter = ref('');
const orderByTarget = ref(false);
function reset() { state.value = ''; caseSearch.value = ''; assigneeFilter.value = ''; orderByTarget.value = false; }
const list = useScopedCursorList<RecommendationRow, PaginatedData<RecommendationRow>>({
  path, filters: () => ({ state: state.value || undefined, assignee_id: assigneeFilter.value.trim() || undefined, source_case_id: caseSearch.value.trim() || undefined }),
  reset, key: (row) => row.id, error: (cause) => businessReadError(cause, 'penugasan Manajemen'),
  canRead: () => allowed('dashboard.operational.read') && !id.value,
});
function targetTime(row: RecommendationRow) {
  if (!row.due_at || row.state === 'RESOLVED') return Infinity;
  const timestamp = Date.parse(row.due_at.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isFinite(timestamp) ? timestamp : Infinity;
}
const rowsByAttention = computed(() => {
  const rows = list.data.value?.items ?? [];
  if (!orderByTarget.value) return rows;
  return [...rows].sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    const first = targetTime(a);
    const second = targetTime(b);
    return first === second ? 0 : first - second;
  });
});
const detail = useScopedResource(['MANAGEMENT'], () => id.value, async (target, scope, signal) => {
  const { data } = await apiClient.get<RecommendationDetail>(path + '/' + encodeURIComponent(target), { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target) throw new Error('Cakupan penugasan berubah.');
  return data;
}, 'detail hasil penugasan');
const draft = ref(false);
const sourceKind = ref<'case' | 'finding'>('case');
const source = ref('');
const assignee = ref('');
const instruction = ref('');
const due = ref('');
const reason = ref('');
const saved = ref('');
const visible = ref(25);
const evidenceIds = ref<string[]>([]);
function applyRoute() {
  draft.value = false; source.value = ''; assignee.value = ''; instruction.value = ''; due.value = ''; reason.value = ''; visible.value = 25; saved.value = '';
  state.value = states.find((code) => code === route.query.state) ?? '';
  if (id.value || !allowed('recommendation.assign') || route.query.warehouse_id !== warehouse.value) return;
  if (typeof route.query.source_case_id === 'string') {
    source.value = route.query.source_case_id; sourceKind.value = 'case'; draft.value = true;
  } else if (typeof route.query.source_metric_ref === 'string') {
    source.value = route.query.source_metric_ref; sourceKind.value = 'finding'; draft.value = true;
  }
}
watch(() => route.fullPath, () => { applyRoute(); if (!id.value) void list.load(); }, { immediate: true });
watch(detail.data, () => { reason.value = ''; evidenceIds.value = []; });
const directory = useScopedCursorList<ManagedAccountDto, ScopedPage<ManagedAccountDto>>({
  path: '/management/accounts', filters: () => ({ limit: 30 }), reset: () => { assignee.value = ''; }, key: (row) => row.account_id,
  error: (cause) => businessReadError(cause, 'akun Pembelian yang terlihat'),
  canRead: () => allowed('recommendation.assign') && sessionStore.hasPermission('account.manage', 'ADMINISTRATIVE') && draft.value,
});
watch(draft, (value) => { if (value) void directory.load(); });
const buyers = computed(() => directory.data.value?.items.filter((row) => row.role === 'PURCHASING' && row.is_active) ?? []);
const submission = computed(() => detail.data.value?.actions.find((action) => action.action === 'SUBMIT_RESOLUTION'));
const assignment = computed(() => detail.data.value?.actions.find((action) => action.action === 'ASSIGN'));
const independent = computed(() => !!detail.data.value && detail.data.value.assigned_by !== sessionStore.state.accountId &&
  detail.data.value.assigned_to !== sessionStore.state.accountId && submission.value?.actor_id !== sessionStore.state.accountId);
const mayReview = computed(() => allowed('recommendation.verify') && independent.value && !!detail.data.value?.available_actions.review && !!submission.value);
const mutation = useScopedMutation<RecommendationRow>('MANAGEMENT', (row) => {
  if (id.value) {
    saved.value = 'Keputusan tersimpan. Status penugasan ' + workflowStateLabel(row.state) + '.';
    void detail.load();
  }
  else void router.push({ path: base + '/' + row.id, query: { warehouse_id: warehouse.value } });
}, () => route.fullPath);

function assign() {
  if (!allowed('recommendation.assign') || !source.value.trim() || !assignee.value.trim() || !instruction.value.trim() || mutation.stale.value) return;
  void mutation.submit({ path, body: { assignee_id: assignee.value.trim(), instruction: instruction.value.trim(), due_at: toWibInstant(due.value),
    ...(sourceKind.value === 'case' ? { source_case_id: source.value.trim() } : { source_metric_ref: source.value.trim() }) },
    confirmation: 'Tugaskan tindak lanjut kepada akun Pembelian pada gudang aktif?' });
}
function review(action: 'VERIFY' | 'RETURN') {
  if (!detail.data.value || !mayReview.value || !reason.value.trim() || mutation.stale.value) return;
  void mutation.submit({ path: path + '/' + detail.data.value.id + '/actions',
    body: { action, expected_version: detail.data.value.version, reason: reason.value.trim() },
    confirmation: action === 'VERIFY' ? 'Terima dan verifikasi hasil penugasan?' : 'Kembalikan hasil kepada Pembelian untuk perbaikan?' });
}
</script>
<template>
  <section class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Penugasan berada di luar gudang aktif." />
    <template v-else-if="!id">
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="list.load()">
        <label class="grid gap-1">Status penugasan<select v-model="state" class="rounded border border-siris-border p-2">
          <option value="">Semua status</option><option v-for="code in states" :key="code" :value="code">{{ workflowStateLabel(code) }}</option></select></label>
        <label class="grid gap-1">ID kasus sumber<input v-model.trim="caseSearch" maxlength="36" class="rounded border border-siris-border p-2"></label>
        <label class="grid gap-1">ID akun Pembelian<input v-model.trim="assigneeFilter" maxlength="36" class="rounded border border-siris-border p-2"></label>
        <BaseButton type="submit" :loading="list.loading.value">Terapkan filter</BaseButton>
        <BaseButton variant="tertiary" @click="reset(); list.load()">Atur ulang</BaseButton>
      </form>
      <BaseButton v-if="allowed('recommendation.assign')" variant="secondary" @click="draft = !draft">{{ draft ? 'Tutup formulir' : 'Siapkan penugasan' }}</BaseButton>
      <div class="flex flex-wrap gap-3">
        <RouterLink to="/management/cases" class="text-siris-primary underline">Pilih sumber kasus</RouterLink>
        <RouterLink to="/management/reports" class="text-siris-primary underline">Lihat temuan pada laporan pemasok tersimpan</RouterLink>
      </div>
      <form v-if="draft && allowed('recommendation.assign')" class="space-y-3 rounded-xl border border-siris-border p-4" @submit.prevent="assign">
        <h2 class="font-bold">Penugasan Tindak Lanjut untuk Pembelian</h2>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 sm:grid-cols-2">
          <label class="grid gap-1">Jenis sumber<select v-model="sourceKind" class="rounded border p-2" @change="source = ''">
            <option value="case">Masalah pemasok atau kerusakan</option><option value="finding">Hasil di bawah target dari laporan tersimpan</option></select></label>
          <label class="grid gap-1">{{ sourceKind === 'case' ? 'ID kasus' : 'ID hasil di bawah target' }}
            <input v-model.trim="source" required maxlength="36" class="rounded border p-2">
          </label>
          <label v-if="sessionStore.hasPermission('account.manage', 'ADMINISTRATIVE') && buyers.length" class="grid gap-1">Akun Pembelian aktif yang dimuat
            <select v-model="assignee" class="rounded border p-2"><option value="">Pilih akun</option>
              <option v-for="buyer in buyers" :key="buyer.account_id" :value="buyer.account_id">{{ buyer.display_name }} · {{ buyer.username }}</option></select>
          </label>
          <label class="grid gap-1">ID akun Pembelian terpilih<input v-model.trim="assignee" required maxlength="36" class="rounded border p-2"></label>
          <BaseButton v-if="directory.cursor.value" variant="tertiary" :loading="directory.loading.value" @click="directory.load(true)">Muat akun berikutnya</BaseButton>
          <label class="grid gap-1">Target selesai (WIB, opsional)<input v-model="due" type="datetime-local" class="rounded border p-2"></label>
          <label class="grid gap-1 sm:col-span-2">Instruksi dan hasil yang diharapkan
            <textarea v-model.trim="instruction" required maxlength="500" rows="3" class="rounded border p-2" />
          </label>
        </fieldset>
        <ContentState v-if="directory.error.value" state="error" :message="directory.error.value" />
        <p class="text-sm text-siris-muted">Pilih penanggung jawab dari bagian Pembelian di gudang aktif dan tetapkan batas waktu.</p>
        <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.stale.value || mutation.unconfirmed.value">Buat penugasan</BaseButton>
      </form>
      <ContentState v-if="list.error.value" state="error" :message="list.error.value" retry-label="Muat ulang" @retry="list.load()" />
      <ContentState v-else-if="list.loading.value && !list.data.value" state="loading" message="Memuat penugasan tindak lanjut…" />
      <TableSection v-if="list.data.value" title="Penugasan Pemasok dan Hasil yang Perlu Diperiksa" :loading="list.loading.value" :has-next="!!list.cursor.value" @next="list.load(true)">
        <template #filters><label class="flex items-center gap-2 text-sm"><input v-model="orderByTarget" type="checkbox">
          Urutkan tugas yang dimuat menurut keterlambatan dan tenggat terdekat</label></template>
        <template #head><tr><th scope="col" class="p-3">Instruksi dan sumber</th><th scope="col" class="p-3">Penanggung jawab Pembelian</th>
          <th scope="col" class="p-3">Status dan target</th><th scope="col" class="p-3">Pembaruan</th></tr></template>
        <tr v-for="row in rowsByAttention" :key="row.id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: base + '/' + row.id, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">{{ row.instruction }}</RouterLink>
            <span class="block font-normal">{{ row.source_case_id ? shortId('KAS', row.source_case_id) : shortId('TEM', row.source_metric_ref) }}</span></th>
          <td class="p-3">{{ shortId('USR', row.assigned_to) }}</td>
          <td class="p-3">{{ workflowStateLabel(row.state) }} · {{ row.due_at ? formatDateTime(row.due_at) : 'Target belum dijadwalkan' }}<span v-if="row.overdue" class="block text-siris-warning">Lewat target</span></td>
          <td class="p-3">{{ formatDateTime(row.updated_at) }}</td>
        </tr>
        <tr v-if="!list.data.value.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada penugasan pada filter ini.</td></tr>
      </TableSection>
    </template>
    <template v-else>
      <RouterLink :to="{ path: base, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Kembali ke daftar penugasan</RouterLink>
      <ContentState v-if="detail.loading.value" state="loading" message="Memuat hasil dan riwayat penugasan…" />
      <ContentState v-if="detail.error.value" state="error" :message="detail.error.value" />
      <p v-if="saved" role="status">{{ saved }}</p>
      <template v-if="detail.data.value">
        <section class="space-y-2 rounded-xl border border-siris-border p-4">
          <h2 class="font-bold">{{ shortId('TGS', detail.data.value.id) }} · {{ workflowStateLabel(detail.data.value.state) }}</h2>
          <p>{{ detail.data.value.instruction }}</p>
          <p>Penanggung jawab {{ shortId('USR', detail.data.value.assigned_to) }} · pemberi tugas {{ shortId('USR', detail.data.value.assigned_by) }} ·
            target {{ detail.data.value.due_at ? formatDateTime(detail.data.value.due_at) : 'belum dijadwalkan' }}<span v-if="detail.data.value.overdue"> · Lewat target</span></p>
          <p v-if="assignment">Ditugaskan {{ formatDateTime(assignment.occurred_at) }}.</p>
          <p>Pembaruan {{ formatDateTime(detail.data.value.updated_at) }}.</p>
          <RouterLink v-if="detail.data.value.source_case_id" :to="{ path: '/management/cases/' + detail.data.value.source_case_id, query: { warehouse_id: warehouse } }"
            class="text-siris-primary underline">Buka kasus sumber</RouterLink>
          <p v-else-if="detail.data.value.source_metric_ref">Hasil di bawah target {{ shortId('TEM', detail.data.value.source_metric_ref) }}</p>
          <RouterLink v-if="allowed('audit.operational.read')" :to="{ path: '/audit', query: { warehouse_id: warehouse, entity_type: 'RECOMMENDATION', entity_id: detail.data.value.id } }"
            class="ml-3 text-siris-primary underline">Lihat riwayat tugas</RouterLink>
        </section>
        <TableSection title="Riwayat Pengerjaan dan Keputusan Penugasan" :has-next="detail.data.value.actions.length > visible" @next="visible += 25">
          <template #head><tr><th scope="col" class="p-3">Tindakan dan versi</th><th scope="col" class="p-3">Waktu dan pelaku</th><th scope="col" class="p-3">Catatan hasil dan bukti</th></tr></template>
          <tr v-for="entry in detail.data.value.actions.slice(0, visible)" :key="entry.version">
            <th scope="row" class="p-3">{{ RECOMMENDATION_ACTIONS[entry.action] }} · versi {{ entry.version }}</th>
            <td class="p-3">{{ formatDateTime(entry.occurred_at) }} · {{ shortId('USR', entry.actor_id) }}</td>
            <td class="p-3">{{ entry.reason }}<span v-if="entry.reviewed_version" class="block">Hasil versi {{ entry.reviewed_version }}</span>
              <span v-for="evidence in entry.evidence_ids" :key="evidence" class="block">{{ shortId('EV', evidence) }}</span></td>
          </tr>
        </TableSection>
        <WorkflowEvidencePanel v-if="submission && independent && allowed('recommendation.verify')" :key="detail.data.value.id" v-model="evidenceIds"
          :target="{ recommendation_id: detail.data.value.id }" :editable="false" management />
        <section v-if="mayReview" class="space-y-3 rounded-xl border border-siris-border p-4">
          <h2 class="font-bold">Keputusan atas Hasil Pembelian</h2>
          <label class="grid gap-1">Alasan keputusan atau perbaikan yang diperlukan<textarea v-model.trim="reason" maxlength="500" rows="3" class="rounded border p-2" /></label>
          <div class="flex flex-wrap gap-3">
            <BaseButton :loading="mutation.pending.value" :disabled="!reason || mutation.stale.value || mutation.unconfirmed.value" @click="review('VERIFY')">Verifikasi hasil</BaseButton>
            <BaseButton variant="secondary" :loading="mutation.pending.value" :disabled="!reason || mutation.stale.value || mutation.unconfirmed.value" @click="review('RETURN')">Minta perbaikan</BaseButton>
          </div>
        </section>
      </template>
    </template>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="inScope" variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value"
      @click="mutation.reloadBasis(id ? detail.load : () => list.load())">Muat ulang penugasan</BaseButton>
  </section>
</template>
