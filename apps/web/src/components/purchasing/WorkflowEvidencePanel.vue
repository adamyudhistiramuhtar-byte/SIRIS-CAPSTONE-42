<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import type { WorkflowEvidenceDto, WorkflowEvidencePageDto, WorkflowEvidenceTarget } from '@siris/contracts';
import BaseButton from '../primitives/BaseButton.vue';
import StatusBadge from '../primitives/StatusBadge.vue';
import ContentState from '../patterns/ContentState.vue';
import FileUploadField from '../patterns/FileUploadField.vue';
import TableSection from '../patterns/TableSection.vue';
import MutationFeedback from '../warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { businessLabel, businessReadError, evidenceStatusTone } from '../../shared/display/business';
import { formatBytes, formatDateTime, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ target: WorkflowEvidenceTarget; editable: boolean; disabled?: boolean; receiptId?: string; management?: boolean;
  physicalReview?: boolean; damageAssociations?: ReadonlyMap<string, readonly string[]> }>();
const selected = defineModel<string[]>({ required: true });
const file = shallowRef<File | null>(null);
const recent = shallowRef<WorkflowEvidenceDto | null>(null);
const metadata = shallowRef<WorkflowEvidenceDto | null>(null);
const detailError = ref('');
const busyId = ref('');
const path = '/workflow/evidence';
const damageOversight = computed(() => props.management && props.damageAssociations !== undefined);
const canRead = computed(() => {
  const { mode, role } = sessionStore.state;
  if (mode !== 'UJI') return false;
  if (props.physicalReview) return role === 'WAREHOUSE' && !!props.target.case_id && sessionStore.hasPermission('supplier.case.verify_physical');
  if (damageOversight.value) return role === 'MANAGEMENT' && !!props.target.case_id && !!props.receiptId && sessionStore.hasPermission('damage.oversight.read');
  if (props.management) return role === 'MANAGEMENT' && sessionStore.hasPermission(props.target.case_id ? 'supplier.case.verify_evaluation' : 'recommendation.verify');
  return role === 'PURCHASING' && sessionStore.hasPermission(props.target.case_id ? 'case.supplier_follow_up' : 'recommendation.respond');
});
const mayEdit = computed(() => props.editable && !props.management && !props.physicalReview);

function matches(row: WorkflowEvidenceDto) {
  return row.warehouse_id === sessionStore.state.activeWarehouseId && row.mode === 'UJI' &&
    (!damageOversight.value || (row.status === 'READY' && props.damageAssociations?.has(row.evidence_id))) &&
    (!props.receiptId || row.receipt_id === null || row.receipt_id === props.receiptId) &&
    (props.target.case_id ? row.case_id === props.target.case_id || (row.case_id === null && !!row.receipt_id)
      : row.recommendation_id === props.target.recommendation_id || (row.recommendation_id === null && !!row.receipt_id));
}
const list = useScopedCursorList<WorkflowEvidenceDto, WorkflowEvidencePageDto>({
  path, filters: () => ({ ...props.target }), key: (row) => row.evidence_id, canRead: () => canRead.value,
  reset: () => { recent.value = null; file.value = null; selected.value = []; },
  error: (cause) => businessReadError(cause, 'bukti privat workflow'),
});
const rows = computed(() => {
  const loaded = (list.data.value?.items ?? []).filter(matches);
  return recent.value && matches(recent.value) && !loaded.some((row) => row.evidence_id === recent.value?.evidence_id)
    ? [recent.value, ...loaded]
    : loaded;
});
const requestScope = useScopeRequests(() => { busyId.value = ''; detailError.value = ''; metadata.value = null; });
const upload = useScopedMutation<WorkflowEvidenceDto>('PURCHASING', (row) => {
  if (!matches(row)) return;
  recent.value = row;
  file.value = null;
  void list.load();
});
const busy = computed(() => !!props.disabled || upload.pending.value || upload.unconfirmed.value);

function submitUpload() {
  if (!canRead.value || !mayEdit.value || busy.value || !file.value) return;
  detailError.value = '';
  if (file.value.size === 0) {
    detailError.value = 'Berkas kosong. Pilih PDF, JPEG atau PNG yang berisi bukti.';
    return;
  }
  const body = new FormData();
  body.set('file', file.value);
  void upload.submit({ path, body, params: props.target, retryCodes: ['EVIDENCE_UPLOAD_UNCERTAIN', 'EVIDENCE_IN_PROGRESS'] });
}

async function retrieve(row: WorkflowEvidenceDto, download: boolean) {
  const warehouse = sessionStore.state.activeWarehouseId;
  if (!warehouse || !canRead.value || busyId.value || !matches(row) || (download && row.status !== 'READY')) return;
  const request = requestScope.start('evidence-item');
  const itemPath = `${path}/${encodeURIComponent(row.evidence_id)}`;
  const options = { signal: request.signal, params: { ...props.target, warehouse_id: warehouse, mode: 'UJI' } };
  busyId.value = row.evidence_id;
  detailError.value = '';
  try {
    if (download) {
      const bytes = await apiClient.getBlob(itemPath + '/content', options);
      if (!request.current() || !canRead.value || !matches(row)) return;
      const url = URL.createObjectURL(bytes);
      const link = document.createElement('a');
      link.href = url;
      link.download = row.file_name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const { data } = await apiClient.get<WorkflowEvidenceDto>(itemPath, { ...options, responseFormat: 'envelope' });
      if (!request.current() || !matches(data) || data.evidence_id !== row.evidence_id) return;
      if (damageOversight.value) metadata.value = data;
      else {
        recent.value = data;
        if (data.status !== 'READY') selected.value = selected.value.filter((id) => id !== data.evidence_id);
        await list.load();
      }
    }
  } catch (cause) {
    if (request.current()) detailError.value = businessReadError(cause, 'bukti privat workflow');
  } finally {
    if (request.current()) busyId.value = '';
  }
}

function refresh() {
  recent.value = null;
  metadata.value = null;
  detailError.value = '';
  selected.value = [];
  void upload.reloadBasis(() => list.load());
}
function toggle(row: WorkflowEvidenceDto) {
  if (!mayEdit.value || busy.value || row.status !== 'READY' || !matches(row)) return;
  if (selected.value.includes(row.evidence_id)) selected.value = selected.value.filter((id) => id !== row.evidence_id);
  else if (selected.value.length < 10) selected.value = [...selected.value, row.evidence_id];
}
</script>

<template>
  <section v-if="canRead" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
    <FileUploadField v-if="mayEdit" v-model="file" label="Berkas bukti pendukung"
      accept="application/pdf,image/jpeg,image/png,.pdf,.jpeg,.jpg,.png" :max-bytes="5242880"
      format-note="PDF, JPEG atau PNG hingga 5 MiB." :disabled="busy">
      <template #action>
        <BaseButton variant="secondary" :loading="upload.pending.value" loading-label="Mengunggah…" :disabled="busy || !file" @click="submitUpload">
          Unggah bukti privat
        </BaseButton>
      </template>
    </FileUploadField>
    <MutationFeedback :error="upload.error.value" :stale="upload.stale.value" :pending="upload.pending.value"
      :unconfirmed="upload.unconfirmed.value" @retry="upload.retry" />
    <ContentState v-if="list.error.value || detailError" state="error" :message="list.error.value || detailError" />
    <ContentState v-if="damageOversight && list.loading.value && !list.data.value" state="loading" message="Memuat bukti privat yang terkait laporan ini…" />
    <p v-if="recent && rows.some((row) => row.evidence_id === recent?.evidence_id && row.status === 'PENDING_FINALIZE')" role="status" class="text-sm">
      Unggahan diterima. Periksa status hingga bukti siap dipilih.
    </p>
    <div v-if="mayEdit" class="flex flex-wrap items-center gap-3">
      <p class="text-sm text-siris-muted">{{ selected.length }} dari maksimal 10 bukti dipilih. Hanya bukti siap yang bisa dipakai.</p>
      <BaseButton v-if="selected.length" variant="tertiary" size="sm" :disabled="busy" @click="selected = []">Bersihkan pilihan</BaseButton>
    </div>
    <BaseButton variant="secondary" :loading="list.loading.value" :disabled="busy || !!busyId" @click="refresh">Muat ulang daftar bukti</BaseButton>
    <div v-if="metadata && canRead && matches(metadata)" class="rounded border border-siris-border p-3" role="status">
      <p class="font-semibold break-all">{{ metadata.file_name }}</p>
      <p>{{ metadata.media_type }} · {{ formatBytes(metadata.size_bytes) }} · {{ businessLabel(metadata.status) }}</p>
      <p>Verifikasi berkas {{ metadata.verified_at ? formatDateTime(metadata.verified_at) : 'belum tercatat' }}</p>
    </div>
    <TableSection :title="damageOversight ? 'Bukti Privat Kasus Kerusakan dan Retur' : physicalReview ? 'Bukti untuk Pemeriksaan Fisik Kasus' : 'Bukti Privat untuk Kasus atau Penugasan Ini'"
      :loading="list.loading.value" :has-next="!!list.cursor.value" @next="list.load(true)">
      <template #head><tr>
        <th scope="col" class="p-3">Nama berkas dan referensi</th><th scope="col" class="p-3">Ukuran dan waktu unggah</th>
        <th scope="col" class="p-3">Status berkas</th><th scope="col" class="p-3">Tindakan</th>
      </tr></template>
      <tr v-for="row in rows" :key="row.evidence_id">
        <th scope="row" class="p-3 break-all">{{ row.file_name }}<span class="block font-normal text-siris-muted">{{ shortId('EV', row.evidence_id) }}</span>
          <span v-for="label in damageAssociations?.get(row.evidence_id) ?? []" :key="label" class="block font-normal">{{ label }}</span></th>
        <td class="p-3">{{ formatBytes(row.size_bytes) }} · {{ formatDateTime(row.created_at) }}</td>
        <td class="p-3"><StatusBadge :variant="evidenceStatusTone(row.status)">{{ businessLabel(row.status) }}</StatusBadge></td>
        <td class="space-y-1 p-3">
          <label v-if="mayEdit && row.status === 'READY'" class="flex items-center gap-2">
            <input type="checkbox" :checked="selected.includes(row.evidence_id)" :disabled="busy || selected.length >= 10 && !selected.includes(row.evidence_id)"
              @change="toggle(row)">
            Pilih <span class="sr-only">{{ row.file_name }}</span>
          </label>
          <BaseButton v-if="row.status === 'READY'" size="sm" variant="tertiary" :disabled="!!busyId" @click="retrieve(row, true)">Unduh</BaseButton>
          <BaseButton v-else-if="row.status === 'PENDING_FINALIZE'" size="sm" variant="secondary" :disabled="!!busyId"
            :loading="busyId === row.evidence_id" @click="retrieve(row, false)">Periksa status</BaseButton>
          <span v-else class="text-siris-muted">Unggah ulang berkas bila diperlukan.</span>
          <BaseButton v-if="damageOversight && row.status === 'READY'" size="sm" variant="tertiary" :disabled="!!busyId" @click="retrieve(row, false)">Lihat metadata</BaseButton>
        </td>
      </tr>
      <tr v-if="!rows.length && !list.loading.value && !list.error.value"><td colspan="4" class="p-3 text-siris-muted">{{ damageOversight ? 'Belum ada bukti siap yang dapat dilihat pada laporan ini.' : 'Belum ada bukti yang dapat dilihat pada konteks ini.' }}</td></tr>
    </TableSection>
  </section>
</template>
