<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CASE_STATES, type CaseState, type PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowTimeline from '../../components/patterns/WorkflowTimeline.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import TargetEvidencePanel from '../../components/warehouse/TargetEvidencePanel.vue';
import { apiClient } from '../../shared/api/client';
import type { DiscrepancyDetail, DiscrepancyRow, EvidenceTarget } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useWarehouseMutation } from '../../shared/composables/useWarehouseMutation';
import { useWarehouseResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, formatQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

interface RunLine {
  line_id: string; material_id: string; material_code: string; material_name: string | null; status: string; variance: string | null;
  stock_line_id: string | null; count_line_id: string | null; stock_uom: string | null; count_uom: string | null;
  system_quantity: string | null; physical_quantity: string | null; case_id: string | null;
}
interface RunDetail { run_id: string; warehouse_id: string; created_by: string; next_cursor: string | null; lines: RunLine[] }
type Action = 'ASSIGN' | 'START_RESOLUTION' | 'SUBMIT_REVIEW' | 'RETURN_TO_INVESTIGATION' | 'RESOLVE' | 'REOPEN' | 'CANCEL';
const labels: Record<Action | 'OPEN', string> = {
  OPEN: 'Buka pemeriksaan masalah', ASSIGN: 'Tetapkan penanggung jawab', START_RESOLUTION: 'Mulai tindak lanjut',
  SUBMIT_REVIEW: 'Ajukan untuk verifikasi', RETURN_TO_INVESTIGATION: 'Kembalikan untuk diselidiki',
  RESOLVE: 'Verifikasi dan selesaikan', REOPEN: 'Buka kembali', CANCEL: 'Batalkan kasus',
};

const props = defineProps<{ view: 'list' | 'detail' | 'new' }>();
const route = useRoute();
const router = useRouter();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const state = ref<CaseState | ''>('');
const assigneeFilter = ref('');
const runFilter = ref(typeof route.query.run_id === 'string' && inScope.value ? route.query.run_id : '');
const from = ref('');
const to = ref('');
function reset() {
  state.value = ''; runFilter.value = ''; assigneeFilter.value = ''; from.value = ''; to.value = '';
}
const list = useScopedCursorList<DiscrepancyRow, PaginatedData<DiscrepancyRow>>({
  path: '/inventory/discrepancy-cases',
  filters: () => ({ state: state.value || undefined, run_id: runFilter.value.trim() || undefined, assignee_id: assigneeFilter.value.trim() || undefined,
    from: from.value || undefined, to: to.value || undefined }),
  reset,
  error: (cause) => businessReadError(cause, 'kasus selisih stok'),
  key: (row) => row.id,
  canRead: () => props.view === 'list' && inScope.value && sessionStore.hasPermission('case.read'),
});
const focusId = computed(() => props.view === 'detail' && typeof route.params.id === 'string' && inScope.value ? route.params.id : null);
const detail = useWarehouseResource(() => focusId.value, async (id, params, signal) => {
  const { data } = await apiClient.get<DiscrepancyDetail>(`/inventory/discrepancy-cases/${encodeURIComponent(id)}`, { params, signal, responseFormat: 'envelope' });
  if (data.id !== id || data.warehouse_id !== params.warehouse_id || data.mode !== 'UJI') throw new Error('Cakupan kasus berubah.');
  return data;
}, 'detail pemeriksaan masalah');
const record = computed(() => detail.data.value);
const sourceKey = computed(() => {
  if (record.value) return `${record.value.run_id}|${record.value.line_id}`;
  const { run_id: run, line_id: line } = route.query;
  return props.view === 'new' && inScope.value && typeof run === 'string' && typeof line === 'string' ? `${run}|${line}` : null;
});
const source = useWarehouseResource(() => sourceKey.value, async (key, scope, signal) => {
  const [run, line] = key.split('|');
  let cursor: string | undefined;
  const materialCode = props.view === 'new' && typeof route.query.material_code === 'string' ? route.query.material_code : undefined;
  do {
    const { data } = await apiClient.get<RunDetail>(`/inventory/reconciliations/${encodeURIComponent(run)}`, {
      params: { mode: scope.mode, cursor, limit: 100, material_code: materialCode }, signal, responseFormat: 'envelope',
    });
    if (data.warehouse_id !== scope.warehouse_id || data.run_id !== run) throw new Error('Cakupan hasil perbandingan berubah.');
    const selected = data.lines.find((item) => item.line_id === line);
    if (selected) return { run, line: selected, owner: data.created_by };
    cursor = data.next_cursor ?? undefined;
  } while (cursor && !signal.aborted);
  return null;
}, 'baris perbandingan stok');
const uom = computed(() => source.data.value?.line.stock_uom ?? source.data.value?.line.count_uom ?? null);
const targets = computed<EvidenceTarget[]>(() => {
  const item = source.data.value?.line;
  return [
    ...(item?.stock_line_id ? [{ field: 'stock_line_id' as const, id: item.stock_line_id }] : []),
    ...(item?.count_line_id ? [{ field: 'count_line_id' as const, id: item.count_line_id }] : []),
  ];
});
const evidenceSelections = ref<Record<string, string[]>>({});
const actions = computed<Action[]>(() => {
  const item = record.value;
  if (!item || !sessionStore.hasPermission('case.investigate') || !sessionStore.hasPermission('reconciliation.write')) return [];
  const account = sessionStore.state.accountId;
  const owner = item.owner_id === account;
  const assigned = item.assignee_id === account;
  if (item.state === 'READY_FOR_REVIEW') {
    const latestReview = item.actions.find(({ action }) => action === 'SUBMIT_REVIEW');
    return !owner && latestReview && latestReview.actor_id !== account ? ['RESOLVE', 'RETURN_TO_INVESTIGATION'] : [];
  }
  if (!owner && !assigned) return [];
  if (item.state === 'OPEN') return owner ? ['ASSIGN', 'CANCEL'] : [];
  if (item.state === 'INVESTIGATING') return owner ? ['ASSIGN', 'START_RESOLUTION', 'CANCEL'] : ['START_RESOLUTION'];
  if (item.state === 'IN_RESOLUTION') return owner ? ['SUBMIT_REVIEW', 'CANCEL'] : ['SUBMIT_REVIEW'];
  return item.state === 'RESOLVED' && owner ? ['REOPEN'] : [];
});
const allowCreate = computed(() => props.view === 'new' && source.data.value?.owner === sessionStore.state.accountId
  && source.data.value.line.status === 'DISCREPANCY' && !!source.data.value.line.variance
  && !/^-?0+(?:\.0+)?$/.test(source.data.value.line.variance) && !source.data.value.line.case_id
  && sessionStore.hasPermission('case.investigate') && sessionStore.hasPermission('reconciliation.write'));

const action = ref<Action | ''>('');
const reason = ref('');
const dueAt = ref('');
const assignee = ref('');
const validation = ref('');
const saved = ref(false);
watch(record, () => {
  action.value = ''; reason.value = ''; dueAt.value = ''; assignee.value = ''; validation.value = ''; evidenceSelections.value = {};
});
const mutation = useWarehouseMutation<DiscrepancyRow>((result) => {
  saved.value = true;
  if (props.view === 'new') void router.replace({ path: `/inventory/discrepancy-cases/${result.id}`, query: { warehouse_id: warehouse.value } });
  else void detail.load();
});

function submit() {
  validation.value = '';
  if (!reason.value.trim()) { validation.value = 'Alasan wajib diisi.'; return; }
  if (allowCreate.value && source.data.value) {
    void mutation.submit({ path: '/inventory/discrepancy-cases', body: { line_id: source.data.value.line.line_id, reason: reason.value.trim() },
      confirmation: 'Buka pemeriksaan masalah untuk baris selisih ini?' });
    return;
  }
  const current = record.value;
  const chosen = action.value;
  if (!current || !chosen || !actions.value.includes(chosen)) return;
  const evidence = [...new Set(Object.values(evidenceSelections.value).flat())];
  if (evidence.length > 10 || (chosen === 'SUBMIT_REVIEW' && !evidence.length)) {
    validation.value = 'Pilih satu sampai sepuluh bukti yang siap dipakai untuk mengajukan verifikasi.';
    return;
  }
  const due = dueAt.value ? toWibInstant(dueAt.value) : undefined;
  if (chosen === 'ASSIGN' && dueAt.value && !due) { validation.value = 'Waktu target WIB tidak valid.'; return; }
  void mutation.submit({
    path: `/inventory/discrepancy-cases/${current.id}/actions`,
    body: { action: chosen, expected_version: current.version, reason: reason.value.trim(), evidence_ids: evidence,
      ...(chosen === 'ASSIGN' ? { assignee_id: assignee.value.trim() || undefined, due_at: due } : {}) },
    confirmation: `${labels[chosen]} pada kasus versi ${current.version}?`,
  });
}
</script>

<template>
  <div class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan ini berasal dari gudang lain. Pilih gudang yang sesuai." />
    <template v-else-if="view === 'list'">
      <BusinessDateFilters v-model:from="from" v-model:to="to" label="Tanggal kasus (WIB)" :loading="list.loading.value"
        @apply="list.load()" @reset="reset(); list.load()">
        <label class="grid gap-1 font-semibold">Status
          <select v-model="state" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
            <option value="">Semua status</option><option v-for="code in CASE_STATES" :key="code" :value="code">{{ workflowStateLabel(code) }}</option>
          </select>
        </label>
        <label class="grid gap-1 font-semibold">ID hasil perbandingan <input v-model="runFilter" maxlength="36" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2"></label>
        <label class="grid gap-1 font-semibold">ID penanggung jawab <input v-model="assigneeFilter" maxlength="36" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      </BusinessDateFilters>
      <p class="text-siris-muted">Untuk membuka kasus, pilih baris selisih dari <RouterLink to="/inventory/history" class="text-siris-primary underline">hasil perbandingan stok yang Anda simpan</RouterLink>.</p>
      <ContentState v-if="list.error.value" state="error" :message="list.error.value" retry-label="Muat ulang" @retry="list.load()" />
      <ContentState v-if="list.loading.value && !list.data.value" state="loading" message="Memuat kasus selisih stok…" />
      <TableSection v-if="list.data.value" title="Kasus Tindak Lanjut Selisih Stok" :has-next="!!list.cursor.value" :loading="list.loading.value" @next="list.load(true)">
        <template #head><tr><th scope="col" class="p-3">Kasus dan hasil perbandingan sumber</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Target tindak lanjut</th><th scope="col" class="p-3">Terakhir diubah</th></tr></template>
        <tr v-for="item in list.data.value.items" :key="item.id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: `/inventory/discrepancy-cases/${item.id}`, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">{{ shortId('KAS', item.id) }}</RouterLink>
            <span class="block font-normal text-siris-muted">{{ shortId('RUN', item.run_id) }}</span>
          </th>
          <td class="p-3">{{ workflowStateLabel(item.state) }}</td><td class="p-3">{{ formatDateTime(item.due_at) }}</td><td class="p-3">{{ formatDateTime(item.updated_at) }}</td>
        </tr>
        <tr v-if="!list.data.value.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada kasus yang cocok pada gudang ini.</td></tr>
      </TableSection>
    </template>
    <template v-else>
      <RouterLink to="/inventory/discrepancy-cases" class="text-siris-primary underline">Daftar kasus selisih</RouterLink>
      <ContentState v-if="detail.loading.value || source.loading.value" state="loading" message="Memuat kasus dan sumber perbandingan stok…" />
      <ContentState v-if="detail.error.value || source.error.value" state="error" :message="detail.error.value || source.error.value"
        retry-label="Muat ulang" @retry="source.error.value || view === 'new' ? source.load() : detail.load()" />
      <ContentState v-if="view === 'new' && !source.loading.value && !allowCreate && !source.data.value?.line.case_id" state="unavailable"
        message="Buka kasus dari baris selisih yang masih memenuhi syarat pada hasil perbandingan milik Anda." />
      <RouterLink v-if="view === 'new' && source.data.value?.line.case_id" :to="`/inventory/discrepancy-cases/${source.data.value.line.case_id}`" class="block text-siris-primary underline">Buka kasus yang sudah ada</RouterLink>
      <section v-if="record || source.data.value" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="text-base font-bold">{{ source.data.value?.line.material_code ?? 'Barang sumber' }} {{ source.data.value?.line.material_name }}</h2>
        <p v-if="source.data.value">Sistem {{ formatQuantity(source.data.value.line.system_quantity, source.data.value.line.stock_uom) }} · Fisik {{ formatQuantity(source.data.value.line.physical_quantity, source.data.value.line.count_uom) }} · Selisih {{ formatQuantity(source.data.value.line.variance, uom) }}</p>
        <p v-if="record">{{ workflowStateLabel(record.state) }} · Versi {{ record.version }} · Target {{ formatDateTime(record.due_at) }}</p>
        <p v-if="record">Penanggung jawab: {{ record.assignee_id ? shortId('USR', record.assignee_id) : 'Belum ditetapkan' }}</p>
        <RouterLink :to="{ path: '/inventory/history', query: { run_id: record?.run_id ?? source.data.value?.run, warehouse_id: warehouse } }" class="text-siris-primary underline">Buka hasil perbandingan stok tersimpan</RouterLink>
      </section>
      <div v-for="target in targets" :key="target.id">
        <h3 class="mb-1 font-semibold">{{ target.field === 'stock_line_id' ? 'Bukti baris stok' : 'Bukti baris hitung fisik' }}</h3>
        <TargetEvidencePanel :target="target" :model-value="evidenceSelections[target.id] ?? []"
          :selectable="actions.length > 0" @update:model-value="evidenceSelections[target.id] = $event" />
      </div>
      <p v-if="saved" role="status">Tindakan pemeriksaan masalah tersimpan.</p>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value"
        :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
      <BaseButton v-if="mutation.stale.value" variant="secondary" @click="mutation.reloadBasis(view === 'new' ? source.load : detail.load)">Muat ulang sumber kasus</BaseButton>
      <form v-if="allowCreate || actions.length" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3">
          <label v-if="!allowCreate" class="grid gap-1 font-semibold">Tindakan
            <select v-model="action" required class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih tindakan</option><option v-for="choice in actions" :key="choice" :value="choice">{{ labels[choice] }}</option>
            </select>
          </label>
          <label v-if="action === 'ASSIGN'" class="grid gap-1 font-semibold">ID akun Gudang (kosong untuk diri sendiri)
            <input v-model="assignee" maxlength="36" class="min-h-9 rounded border border-siris-border px-2">
          </label>
          <label v-if="action === 'ASSIGN'" class="grid gap-1 font-semibold">Target tindak lanjut (WIB)
            <input v-model="dueAt" type="datetime-local" class="min-h-9 rounded border border-siris-border px-2">
          </label>
          <label class="grid gap-1 font-semibold">Alasan
            <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
          </label>
        </fieldset>
        <p v-if="validation" role="alert" class="text-siris-danger">{{ validation }}</p>
        <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.unconfirmed.value || mutation.stale.value">{{ allowCreate ? 'Buka kasus' : 'Simpan tindakan' }}</BaseButton>
      </form>
      <section v-if="record" class="space-y-2">
        <h2 class="font-bold">Riwayat tindakan pemeriksaan masalah</h2>
        <WorkflowTimeline :events="record.actions.map(entry => ({ id: String(entry.case_version), title: labels[entry.action as keyof typeof labels] ?? workflowStateLabel(entry.action),
          occurredAt: entry.occurred_at, actor: shortId('USR', entry.actor_id), detail: entry.reason }))" />
      </section>
    </template>
  </div>
</template>
