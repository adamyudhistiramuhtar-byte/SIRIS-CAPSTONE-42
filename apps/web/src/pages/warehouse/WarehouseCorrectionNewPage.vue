<script setup lang="ts">
import { issueMessage } from '../../shared/display/messages';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { CorrectionSummaryDto, CreateCorrectionRequest, ImportDataIssuesDto } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ChangeComparison from '../../components/patterns/ChangeComparison.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { BatchLineage, CorrectionReplacementPreview, OwnedBatch } from '../../shared/api/warehouse-contracts';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useWarehouseMutation } from '../../shared/composables/useWarehouseMutation';
import { useWarehouseResource } from '../../shared/composables/useWarehouseResource';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, statusLabel } from '../../shared/display/format';
import { CORRECTION_KINDS, IMPORT_PAGES, correctionChanges, type WarehouseImportKind } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const router = useRouter();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const links = inScope.value ? route.query : {};
const kind = ref<WarehouseImportKind>(links.kind === 'STOCK' || links.kind === 'COUNT' ? links.kind : 'RECEIVING');
const sourceId = ref(typeof links.source_batch_id === 'string' ? links.source_batch_id : '');
const replacementId = ref(typeof links.replacement_batch_id === 'string' ? links.replacement_batch_id : '');
const sourceRowId = ref(typeof links.source_row_id === 'string' ? links.source_row_id : '');
const reason = ref('');
const compared = ref(false);
const visible = ref(100);
const expired = ref(false);
const previewable = (status: string) => ['STAGED', 'INVALID', 'PREVIEW_READY'].includes(status);
const canReadImports = () => sessionStore.hasPermission(kind.value === 'RECEIVING' ? 'inbound.receipt.write' : 'inventory.sources.write');
const batches = useWarehouseResource(() => inScope.value && canReadImports() ? kind.value : null, async (value, scope, signal) => {
  const { data } = await apiClient.get<{ items: OwnedBatch[] }>('/imports', {
    params: { kind: value, warehouse_id: scope.warehouse_id, limit: 50 }, responseFormat: 'envelope', signal,
  });
  return data.items.filter((item) => item.warehouse_id === scope.warehouse_id && item.mode === 'UJI' && item.kind === value);
}, 'unggahan saya');
const selectedReplacement = computed(() => batches.data.value?.find((item) => item.batch_id === replacementId.value && previewable(item.status)));
const source = useWarehouseResource(() => inScope.value && sourceId.value && canReadImports() && sessionStore.hasPermission('audit.operational.read')
  ? sourceId.value : null, async (id, scope, signal) => {
  let cursor: string | undefined;
  let batch: BatchLineage['batch'] | undefined;
  const rows: BatchLineage['rows'] = [];
  do {
    const { data } = await apiClient.get<BatchLineage>('/audit/lineage', {
      params: { ...scope, batch_id: id, limit: 100, cursor }, responseFormat: 'envelope', signal,
    });
    if (data.batch.batch_id !== id || data.batch.warehouse_id !== scope.warehouse_id || data.batch.mode !== 'UJI' ||
      data.batch.created_by !== sessionStore.state.accountId || data.batch.kind !== kind.value ||
      (batch && (batch.status !== data.batch.status || batch.preview_fingerprint !== data.batch.preview_fingerprint))) {
      throw new Error('Identitas atau versi unggahan asal berubah.');
    }
    batch = data.batch;
    rows.push(...data.rows);
    cursor = data.next_cursor ?? undefined;
  } while (cursor && !signal.aborted);
  return batch ? { batch, rows } : null;
}, 'riwayat sumber koreksi');
const original = computed(() => source.data.value?.batch);
const committed = computed(() => original.value?.status === 'COMMITTED');
const receiptRows = computed(() => source.data.value?.rows.filter((row) => row.domain_records.some((record) =>
  record.type === 'RECEIVING' && record.is_closing === false)) ?? []);
const replacement = useWarehouseResource(() => inScope.value && selectedReplacement.value?.status !== 'STAGED'
  ? selectedReplacement.value?.batch_id ?? null : null, async (id, scope, signal) => {
  const { data } = await apiClient.get<CorrectionReplacementPreview>('/imports/' + encodeURIComponent(id) + '/preview', {
    responseFormat: 'envelope', signal,
  });
  if (data.batch_id !== id || data.warehouse_id !== scope.warehouse_id || data.mode !== 'UJI' || data.kind !== kind.value) {
    throw new Error('Cakupan hasil pemeriksaan data pengganti berubah.');
  }
  return data;
}, 'pratinjau sumber pengganti');
const importLink = computed(() => ({
  path: IMPORT_PAGES[kind.value],
  query: { correction: 'replacement', source_batch_id: sourceId.value || undefined,
    source_row_id: sourceRowId.value || undefined, warehouse_id: warehouse.value },
}));

const issuePage = ref<ImportDataIssuesDto | null>(null);
const issueLoading = ref(false);
const issueError = ref('');
const requests = useScopeRequests(clearIssues);
function clearIssues() {
  issuePage.value = null; issueError.value = ''; issueLoading.value = false;
}
async function loadIssues(append = false) {
  const batch = original.value;
  const previous = issuePage.value;
  if (!batch || (append && (!previous?.preview_revision_id || previous.next_offset === null))) return;
  const request = requests.start('issues');
  if (!append) clearIssues();
  issueError.value = '';
  issueLoading.value = true;
  try {
    const { data } = await apiClient.get<ImportDataIssuesDto>('/imports/' + encodeURIComponent(batch.batch_id) + '/issues', {
      params: append && previous ? { offset: previous.next_offset ?? undefined, preview_revision_id: previous.preview_revision_id ?? undefined,
        comparison_fingerprint: previous.comparison_fingerprint ?? undefined } : {},
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    if (data.batch_id !== batch.batch_id || data.warehouse_id !== batch.warehouse_id || data.mode !== 'UJI') throw new Error('Cakupan isu berubah.');
    issuePage.value = append && previous ? { ...data, items: [...previous.items, ...data.items] } : data;
  } catch (cause) {
    if (request.current()) issueError.value = businessReadError(cause, 'catatan pemeriksaan data sumber');
  } finally {
    if (request.current()) issueLoading.value = false;
  }
}
watch(original, (value, _, onCleanup) => {
  clearIssues();
  if (value) void loadIssues();
  onCleanup(() => requests.cancel('issues'));
});

const changes = computed(() => {
  const preview = replacement.data.value;
  const history = source.data.value;
  if (!preview || !history) return [];
  const single = committed.value && kind.value === 'RECEIVING';
  if (single && !sourceRowId.value) return [];
  const before = single ? history.rows.filter((row) => row.row_id === sourceRowId.value) : history.rows;
  return correctionChanges(kind.value, before.map((row) => ({ position: row.row_number, component: row.component, values: row.normalized })),
    preview.normalized_rows.map((row) => ({ position: row.row_number, component: row.component, values: row.normalized })), single);
});
watch([original, () => replacement.data.value, sourceRowId], () => {
  compared.value = false;
  expired.value = committed.value && !!replacement.data.value && Date.parse(replacement.data.value.preview_expires_at) <= Date.now();
  visible.value = 100;
});
function changeKind() {
  sourceId.value = ''; replacementId.value = ''; sourceRowId.value = ''; reason.value = '';
}
function changeSource() {
  sourceRowId.value = '';
}
const canSubmit = computed(() => {
  const batch = original.value;
  const preview = replacement.data.value;
  return !!(batch?.source_hash && selectedReplacement.value && preview && preview.batch_id !== batch.batch_id && compared.value &&
    (!committed.value || (changes.value.length && preview.status === 'VALID' &&
      (kind.value !== 'RECEIVING' || receiptRows.value.some((row) => row.row_id === sourceRowId.value)))) &&
    ['STAGED', 'VALIDATED', 'COMMITTED'].includes(batch.status));
});
const mutation = useWarehouseMutation<CorrectionSummaryDto>((item) => {
  void router.replace({ path: '/corrections/' + item.id, query: { warehouse_id: item.warehouse_id } });
});
async function reload() {
  await mutation.reloadBasis(async () => {
    await Promise.all([source.load(), batches.load()]);
    await replacement.load();
  });
}
function submit() {
  const originalBatch = original.value;
  const preview = replacement.data.value;
  const candidate = selectedReplacement.value;
  if (!canSubmit.value || !originalBatch || !preview || !candidate || !reason.value.trim()) return;
  if (committed.value && Date.parse(preview.preview_expires_at) <= Date.now()) {
    expired.value = true;
    compared.value = false;
    return;
  }
  const body: CreateCorrectionRequest = {
    workflow_kind: committed.value ? 'COMMITTED' : 'DRAFT',
    source_batch_id: originalBatch.batch_id,
    expected_source_preview_fingerprint: originalBatch.preview_fingerprint,
    replacement_batch_id: candidate.batch_id,
    reason: reason.value.trim(),
    ...(committed.value ? { replacement_preview_fingerprint: preview.fingerprint, evidence_reference: candidate.source_reference,
      ...(kind.value === 'RECEIVING' ? { source_row_id: sourceRowId.value } : {}) } : {}),
  };
  void mutation.submit({ path: '/corrections', body, confirmation: committed.value
    ? 'Ajukan perubahan dan bukti sumber ini untuk diperiksa Manajemen?'
    : 'Ganti draf unggah data dengan sumber ini? Unggahan draf sebelumnya akan dibatalkan dan sumber pengganti akan diperiksa kembali.' });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/corrections" class="font-semibold text-siris-primary underline">Kembali ke riwayat koreksi</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan berasal dari gudang lain. Pilih gudang yang sesuai." />
    <template v-else>
      <ContentState v-if="!sessionStore.hasPermission('audit.operational.read')" state="forbidden" message="Peninjauan nilai sumber memerlukan akses riwayat aktivitas gudang." />
      <form class="space-y-4" @submit.prevent="submit">
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 rounded-xl border border-siris-border bg-siris-card p-4 sm:grid-cols-2">
          <label class="grid gap-1 font-semibold">Jenis data
            <select v-model="kind" class="min-h-9 rounded border border-siris-border px-2" @change="changeKind">
              <option v-for="(label, code) in CORRECTION_KINDS" :key="code" :value="code">{{ label }}</option>
            </select>
          </label>
          <label class="grid gap-1 font-semibold">Unggahan asal milik saya
            <select v-model="sourceId" class="min-h-9 rounded border border-siris-border px-2" @change="changeSource">
              <option value="">Pilih unggahan</option>
              <option v-if="sourceId && !batches.data.value?.some((batch) => batch.batch_id === sourceId)" :value="sourceId">{{ shortId('BAT', sourceId) }} · unggahan yang dipilih</option>
              <option v-for="batch in batches.data.value?.filter((item) => item.status !== 'CANCELLED')" :key="batch.batch_id" :value="batch.batch_id">{{ batch.source_reference }} · {{ statusLabel(batch.status) }}</option>
            </select>
          </label>
          <label v-if="committed && kind === 'RECEIVING'" class="grid gap-1 font-semibold">Baris penerimaan sebagian
            <select v-model="sourceRowId" class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih baris</option>
              <option v-for="row in receiptRows" :key="row.row_id" :value="row.row_id">Baris {{ row.row_number }} · {{ row.normalized?.event_ref ?? shortId('ROW', row.row_id) }}</option>
            </select>
          </label>
          <label class="grid gap-1 font-semibold">Draf pengganti yang telah diperiksa
            <select v-model="replacementId" class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih unggahan</option>
              <option v-for="batch in batches.data.value?.filter((item) => previewable(item.status) && item.status !== 'STAGED' && item.batch_id !== sourceId)" :key="batch.batch_id" :value="batch.batch_id">{{ batch.source_reference }} · {{ statusLabel(batch.status) }}</option>
            </select>
          </label>
          <p class="text-sm text-siris-muted sm:col-span-2">Pemilih memuat hingga 50 unggahan terakhir. Untuk data tersimpan, bukti adalah rujukan berkas pengganti yang diperiksa.</p>
          <RouterLink v-if="canReadImports()" :to="importLink" class="text-siris-primary underline">Unggah dan periksa berkas pengganti</RouterLink>
          <BaseButton variant="secondary" @click="reload">Muat ulang unggahan dan pratinjau</BaseButton>
        </fieldset>
        <ContentState v-if="source.loading.value || batches.loading.value || replacement.loading.value" state="loading" message="Memuat sumber dan hasil pemeriksaan data pengganti…" />
        <ContentState v-if="source.error.value || batches.error.value || replacement.error.value" state="error"
          :message="source.error.value || batches.error.value || replacement.error.value" />
        <ContentState v-else-if="!canReadImports()" state="forbidden" message="Akun ini tidak memiliki izin unggah data untuk jenis data yang dipilih." />
        <ContentState v-else-if="batches.data.value && !batches.data.value.length && !original" state="empty"
          message="Belum ada unggahan saya ini untuk jenis data dan gudang tersebut." />
        <ContentState v-if="committed && kind === 'RECEIVING' && !receiptRows.length" state="unavailable"
          message="Unggahan ini tidak memiliki baris penerimaan sebagian yang dapat dipilih. Penerimaan yang ditutup dipertahankan dalam riwayat." />
        <p v-if="issueLoading" role="status">Memuat catatan pemeriksaan data sumber…</p>
        <ContentState v-if="issueError" state="error" :message="issueError" retry-label="Muat ulang isu" @retry="loadIssues()" />
        <TableSection v-if="issuePage" title="Masalah dan Hasil Pemeriksaan Data"
          :has-next="issuePage.next_offset !== null && !!issuePage.preview_revision_id" :loading="issueLoading" @next="loadIssues(true)">
          <template #head><tr><th scope="col" class="p-3">Baris</th><th scope="col" class="p-3">Temuan</th><th scope="col" class="p-3">Tindak lanjut</th></tr></template>
          <tr v-for="issue in issuePage.items" :key="issue.id">
            <td class="p-3">{{ issue.row_numbers.join(', ') || 'Tingkat berkas' }}
              <span v-if="issue.source_rows?.some((row) => row.physical_row)" class="block text-sm text-siris-muted">Baris fisik {{ issue.source_rows.flatMap((row) => row.physical_row ?? []).join(', ') }}</span>
            </td><td class="p-3">{{ issueMessage(issue.status === 'UOM_MISMATCH' ? issue.status : issue.code, issue.status) }}
              <details class="mt-1 text-xs"><summary class="cursor-pointer">Detail Teknis</summary>
                {{ issue.code }} · {{ issue.field }} · {{ issue.message }} {{ issue.resolution }}
              </details></td><td class="p-3">{{ issue.action === 'REQUEST_CORRECTION' ? 'Ajukan koreksi' :
              issue.action === 'REVIEW_WARNING' ? 'Tinjau peringatan' : issue.action === 'REVALIDATE_SOURCE' ? 'Periksa ulang berkas asal' : 'Periksa data asal' }}</td>
          </tr>
          <tr v-if="!issuePage.items.length"><td colspan="3" class="p-3 text-siris-muted">{{ issuePage.preview_revision_id ? 'Pemeriksaan tidak menemukan masalah.' : 'Unggahan ini belum pernah diperiksa.' }}</td></tr>
        </TableSection>
        <template v-if="replacement.data.value">
          <p class="text-sm">Hasil pemeriksaan data pengganti {{ replacement.data.value.status === 'VALID' ? 'valid' : 'perlu diperbaiki' }} · {{ replacement.data.value.warning_count }} peringatan,
            {{ replacement.data.value.error_count }} kesalahan · berlaku sampai {{ formatDateTime(replacement.data.value.preview_expires_at) }}.</p>
          <ContentState v-if="expired" state="stale" message="Hasil pemeriksaan data pengganti kedaluwarsa. Buka unggahan di halaman unggah data dan periksa ulang sebelum mengajukan koreksi." />
          <p v-if="committed && selectedReplacement" class="text-sm">Rujukan bukti {{ selectedReplacement.source_reference }}</p>
          <ChangeComparison v-if="original && (!committed || kind !== 'RECEIVING' || sourceRowId)"
            title="Tinjau Nilai Sebelum dan Sesudah" :changes="changes.slice(0, visible)" />
          <BaseButton v-if="changes.length > visible" variant="secondary" @click="visible += 100">Tampilkan perubahan berikutnya</BaseButton>
        </template>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
          <label v-if="original && replacement.data.value" class="flex items-start gap-2"><input v-model="compared" type="checkbox" class="mt-1"> Saya sudah memeriksa perbandingan dan sumber penggantinya.</label>
          <label class="grid gap-1 font-semibold">Alasan koreksi
            <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
          </label>
          <BaseButton type="submit" :loading="mutation.pending.value" :disabled="!canSubmit || expired || mutation.stale.value || mutation.unconfirmed.value">
            {{ committed ? 'Ajukan ke Manajemen' : 'Simpan penggantian draf' }}
          </BaseButton>
        </fieldset>
      </form>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    </template>
  </section>
</template>
