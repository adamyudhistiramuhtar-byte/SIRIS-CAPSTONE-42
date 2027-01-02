<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import BaseButton from '../primitives/BaseButton.vue';
import StatusBadge from '../primitives/StatusBadge.vue';
import FileUploadField from '../patterns/FileUploadField.vue';
import ContentState from '../patterns/ContentState.vue';
import MutationFeedback from './MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { EvidenceTarget, TargetEvidence } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useWarehouseMutation } from '../../shared/composables/useWarehouseMutation';
import { businessLabel, businessReadError, evidenceStatusTone } from '../../shared/display/business';
import { formatBytes, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ target: EvidenceTarget; selectable?: boolean; allowUpload?: boolean }>();
const selected = defineModel<string[]>({ default: () => [] });
const file = shallowRef<File | null>(null);
const uploaded = shallowRef<TargetEvidence | null>(null);
const errorDetail = ref('');
const busyId = ref('');
const canAccess = computed(() => sessionStore.hasPermission('inventory.evidence.access'));
const typeByField = { stock_line_id: 'STOCK', count_line_id: 'COUNT', receipt_id: 'RECEIPT' } as const;
const { data, loading, error, cursor, load } = useScopedCursorList<TargetEvidence, { items: TargetEvidence[]; next_cursor: string | null }>({
  path: '/evidence',
  filters: () => ({ target_type: typeByField[props.target.field], limit: 50 }),
  reset: () => { uploaded.value = null; file.value = null; },
  key: (row) => row.evidence_id,
  error: (cause) => businessReadError(cause, 'bukti dengan akses terbatas'),
  canRead: () => canAccess.value,
});
const rows = computed(() => {
  const scope = sessionStore.state.activeWarehouseId;
  const matches = (data.value?.items ?? []).filter((row) => row[props.target.field] === props.target.id && row.warehouse_id === scope);
  if (uploaded.value && !matches.some((row) => row.evidence_id === uploaded.value?.evidence_id)) return [uploaded.value, ...matches];
  return matches;
});

const mutation = useWarehouseMutation<TargetEvidence>((row) => {
  if (row[props.target.field] !== props.target.id || row.warehouse_id !== sessionStore.state.activeWarehouseId) return;
  uploaded.value = row;
  file.value = null;
  void load();
});
const requests = useScopeRequests(() => { busyId.value = ''; errorDetail.value = ''; });

function upload() {
  if (!file.value || !canAccess.value || props.allowUpload === false) return;
  const body = new FormData();
  body.set('file', file.value);
  body.set(props.target.field, props.target.id);
  void mutation.submit({ path: '/evidence', body, evidenceUpload: true });
}

async function retrieve(row: TargetEvidence, download: boolean) {
  if (!canAccess.value || busyId.value || row.warehouse_id !== sessionStore.state.activeWarehouseId) return;
  const request = requests.start('retrieve');
  const path = `/evidence/${encodeURIComponent(row.evidence_id)}`;
  busyId.value = row.evidence_id;
  errorDetail.value = '';
  try {
    if (download) {
      if (row.status !== 'READY') return;
      const blob = await apiClient.getBlob(`${path}/content`, { signal: request.signal });
      if (!request.current()) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = row.file_name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const { data: result } = await apiClient.get<TargetEvidence>(path, { signal: request.signal, responseFormat: 'envelope' });
      if (!request.current() || result[props.target.field] !== props.target.id ||
        result.warehouse_id !== sessionStore.state.activeWarehouseId) return;
      uploaded.value = result;
      await load();
    }
  } catch (cause) {
    if (request.current()) errorDetail.value = businessReadError(cause, 'bukti dengan akses terbatas');
  } finally {
    if (request.current()) busyId.value = '';
  }
}

function toggle(row: TargetEvidence, event: Event) {
  if (row.status !== 'READY') return;
  const checked = (event.target as HTMLInputElement).checked;
  if (!checked) selected.value = selected.value.filter((id) => id !== row.evidence_id);
  else if (selected.value.length < 10) selected.value = [...new Set([...selected.value, row.evidence_id])];
}
</script>

<template>
  <section v-if="canAccess" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
    <h3 class="font-bold">Bukti pada sumber ini</h3>
    <FileUploadField v-if="allowUpload !== false" v-model="file" label="Lampirkan bukti PDF, JPEG atau PNG"
      accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" :max-bytes="5242880"
      format-note="PDF, JPEG, PNG hingga 5 MiB" :disabled="mutation.pending.value || mutation.unconfirmed.value">
      <template #action>
        <BaseButton variant="secondary" :disabled="!file || mutation.unconfirmed.value" :loading="mutation.pending.value" @click="upload">Unggah bukti</BaseButton>
      </template>
    </FileUploadField>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value"
      :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <ContentState v-if="error || errorDetail" state="error" :message="error || errorDetail" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-if="loading && !rows.length" state="loading" message="Memuat daftar bukti dengan akses terbatas…" />
    <p v-if="!loading && !rows.length && !error" role="status" class="text-sm text-siris-muted">
      {{ cursor ? 'Tidak ada bukti untuk sumber ini pada halaman yang sudah dimuat.' : 'Belum ada bukti untuk sumber ini.' }}
    </p>
    <p v-if="selectable" class="text-sm text-siris-muted">{{ selected.length }} dari maksimal 10 bukti dipilih</p>
    <ul v-if="rows.length" class="divide-y divide-siris-border">
      <li v-for="row in rows" :key="row.evidence_id" class="flex flex-wrap items-center gap-3 py-2">
        <label v-if="selectable && row.status === 'READY'" class="flex items-center gap-2">
          <input type="checkbox" :checked="selected.includes(row.evidence_id)"
            :disabled="selected.length >= 10 && !selected.includes(row.evidence_id)" @change="toggle(row, $event)">
          <span>Pilih {{ row.file_name }}</span>
        </label>
        <span v-else class="break-all">{{ row.file_name }}</span>
        <span class="text-xs text-siris-muted">{{ shortId('EV', row.evidence_id) }} · {{ formatBytes(row.size_bytes) }}</span>
        <StatusBadge :variant="evidenceStatusTone(row.status)">{{ businessLabel(row.status) }}</StatusBadge>
        <BaseButton v-if="row.status === 'READY'" size="sm" variant="secondary" :disabled="!!busyId" @click="retrieve(row, true)">Unduh</BaseButton>
        <BaseButton v-else-if="row.status === 'PENDING_FINALIZE'" size="sm" variant="secondary" :loading="busyId === row.evidence_id" @click="retrieve(row, false)">Periksa status</BaseButton>
      </li>
    </ul>
    <BaseButton v-if="cursor" variant="secondary" :loading="loading" @click="load(true)">Muat bukti lainnya</BaseButton>
  </section>
</template>
