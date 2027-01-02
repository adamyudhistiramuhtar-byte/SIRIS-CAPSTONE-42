<script setup lang="ts">
import { issueMessage } from '../../shared/display/messages';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { CommittedCorrectionSourceDto, CorrectionSummaryDto, CreateCorrectionRequest, ImportDataIssuesDto, PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import ChangeComparison from '../../components/patterns/ChangeComparison.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { CorrectionReplacementPreview, InboundSourceEvent, OwnedBatch } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, readBusinessDate, shortId, statusLabel } from '../../shared/display/format';
import { correctionChanges, correctionKind, correctionSnapshotRows } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const router = useRouter();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
type Kind = 'EXPECTED' | 'COMMITMENT';
const kind = ref<Kind>(inScope.value && route.query.kind === 'COMMITMENT' ? 'COMMITMENT' : 'EXPECTED');
const sourceId = ref(inScope.value && typeof route.query.source_batch_id === 'string' ? route.query.source_batch_id : '');
const rowId = ref(inScope.value && typeof route.query.source_row_id === 'string' ? route.query.source_row_id : '');
const workflow = ref<'DRAFT' | 'COMMITTED'>(rowId.value || !sourceId.value || route.query.workflow === 'COMMITTED' ? 'COMMITTED' : 'DRAFT');
const replacementId = ref(inScope.value && typeof route.query.replacement_batch_id === 'string' ? route.query.replacement_batch_id : '');
const comparisonChecked = ref(false);
const reason = ref('');
const visible = ref(80);
const mayImport = () => sessionStore.hasPermission('inbound.plan.write');
const materialFilter = ref('');
const orderFilter = ref('');
const supplierFilter = ref('');
const horizon = ref(readBusinessDate(route.query.as_of));
const sourceEvents = useScopedCursorList<InboundSourceEvent, PaginatedData<InboundSourceEvent>>({
  path: '/inbound/history',
  filters: () => ({ source_actor_id: sessionStore.state.accountId ?? undefined, item_code: materialFilter.value.trim() || undefined,
    po_ref: orderFilter.value.trim() || undefined, supplier_code: supplierFilter.value.trim() || undefined, as_of: horizon.value || undefined,
    ...(typeof route.query.inbound_id === 'string' ? { inbound_id: route.query.inbound_id } : {}),
    ...(route.query.workflow === 'COMMITTED' && typeof route.query.source_batch_id === 'string' ? { source_batch_id: route.query.source_batch_id } : {}),
    limit: 30 }),
  canRead: () => inScope.value && workflow.value === 'COMMITTED' && !!sessionStore.state.accountId &&
    sessionStore.hasPermission('inbound.read') && sessionStore.hasPermission('correction.request'),
  reset: () => { materialFilter.value = ''; orderFilter.value = ''; supplierFilter.value = ''; horizon.value = ''; },
  key: (event) => event.event_id,
  error: (cause) => businessReadError(cause, 'sumber koreksi tersimpan'),
});
const candidates = computed(() => sourceEvents.data.value?.items.filter((event) =>
  event.source_actor_id === sessionStore.state.accountId && !!event.source_batch_id && !!event.source_row_id &&
  (kind.value === 'EXPECTED' ? event.event_type === 'EXPECTED' && event.release_date == null :
    ['INITIAL', 'CHANGE'].includes(event.event_type))) ?? []);

function selectSource(event: InboundSourceEvent) {
  if (!candidates.value.includes(event) || !event.source_batch_id || !event.source_row_id) return;
  sourceId.value = event.source_batch_id;
  rowId.value = event.source_row_id;
  replacementId.value = '';
}
const history = useScopedResource(['PURCHASING'], () => inScope.value && mayImport() ? kind.value : null, async (key, scope, signal) => {
  const { data } = await apiClient.get<{ items: OwnedBatch[] }>('/imports', {
    params: { kind: key, warehouse_id: scope.warehouse_id, limit: 50 }, responseFormat: 'envelope', signal,
  });
  return data.items.filter((item) => item.kind === key && item.warehouse_id === scope.warehouse_id && item.mode === 'UJI');
}, 'unggahan Pembelian milik akun');
const source = computed(() => history.data.value?.find((batch) => batch.batch_id === sourceId.value));
const validated = (batch: OwnedBatch) => batch.status === 'PREVIEW_READY' || batch.status === 'INVALID';
const replacement = computed(() => history.data.value?.find((batch) => batch.batch_id === replacementId.value && validated(batch)));
async function readPreview(id: string, scope: { warehouse_id: string; mode: 'UJI' }, signal: AbortSignal) {
  const { data } = await apiClient.get<CorrectionReplacementPreview>('/imports/' + encodeURIComponent(id) + '/preview', { responseFormat: 'envelope', signal });
  if (data.batch_id !== id || data.kind !== kind.value || data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode) {
    throw new Error('Cakupan pratinjau berubah.');
  }
  return data;
}
const before = useScopedResource(['PURCHASING'], () => workflow.value === 'DRAFT' && source.value && validated(source.value) ? source.value.batch_id : null, readPreview, 'pratinjau draf sumber');
const after = useScopedResource(['PURCHASING'], () => replacement.value?.batch_id ?? null, readPreview, 'pratinjau draf pengganti');
const committed = useScopedResource(['PURCHASING'], () => inScope.value && workflow.value === 'COMMITTED' &&
  sessionStore.hasPermission('correction.request') && sourceId.value && rowId.value ? sourceId.value + '|' + rowId.value : null,
async (key, scope, signal) => {
  const [batch, row] = key.split('|');
  const { data } = await apiClient.get<CommittedCorrectionSourceDto>(`/corrections/sources/${encodeURIComponent(batch)}/rows/${encodeURIComponent(row)}`, {
    params: scope, responseFormat: 'envelope', signal,
  });
  if (data.source_batch_id !== batch || data.source_row_id !== row || data.warehouse_id !== scope.warehouse_id ||
    data.mode !== scope.mode || data.kind !== kind.value) throw new Error('Cakupan sumber koreksi berubah.');
  return data;
}, 'versi sumber tersimpan');
const beforeRows = computed(() => committed.data.value ? correctionSnapshotRows(committed.data.value.before_values) : []);
const original = computed(() => beforeRows.value[0]?.values);
const proposed = computed(() => after.data.value?.normalized_rows[0]?.normalized);
const committedCompatible = computed(() => {
  const previous = original.value;
  const next = proposed.value;
  const preview = after.data.value;
  if (!previous || !next || !preview || preview.normalized_rows.length !== 1) return false;
  if (kind.value === 'EXPECTED') return previous.release_date == null && typeof next.release_date === 'string' &&
    previous.source_ref === next.source_ref;
  return preview.status === 'VALID' && previous.inbound_source_ref === next.inbound_source_ref &&
    next.event_type === 'CHANGE' && previous.event_ref !== next.event_ref && previous.promised_date !== next.promised_date;
});

const issues = ref<ImportDataIssuesDto | null>(null);
const issuesLoading = ref(false);
const issuesError = ref('');
function clearIssues() { issues.value = null; issuesLoading.value = false; issuesError.value = ''; }
const requests = useScopeRequests(clearIssues);
useScopeRequests(() => {
  sourceId.value = ''; rowId.value = ''; replacementId.value = ''; reason.value = ''; comparisonChecked.value = false;
});
async function loadIssues(append = false) {
  const batch = source.value;
  const previous = issues.value;
  if (!batch || (append && (!previous?.preview_revision_id || previous.next_offset === null))) return;
  const request = requests.start('issues');
  if (!append) clearIssues();
  issuesLoading.value = true;
  issuesError.value = '';
  try {
    const { data } = await apiClient.get<ImportDataIssuesDto>('/imports/' + encodeURIComponent(batch.batch_id) + '/issues', {
      params: append && previous ? { offset: previous.next_offset ?? undefined, preview_revision_id: previous.preview_revision_id ?? undefined } : {},
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    if (data.warehouse_id !== batch.warehouse_id || data.batch_id !== batch.batch_id || data.mode !== 'UJI') throw new Error('Cakupan isu berubah.');
    issues.value = append && previous ? { ...data, items: [...previous.items, ...data.items] } : data;
  } catch (cause) {
    if (request.current()) issuesError.value = businessReadError(cause, 'catatan pemeriksaan data unggah data');
  } finally {
    if (request.current()) issuesLoading.value = false;
  }
}
watch(source, (batch, _, onCleanup) => {
  clearIssues();
  if (batch) void loadIssues();
  onCleanup(() => requests.cancel('issues'));
}, { immediate: true });

function changeKind() {
  sourceId.value = ''; rowId.value = ''; replacementId.value = ''; reason.value = '';
  void sourceEvents.load();
}
const changes = computed(() => {
  if (!after.data.value) return [];
  const prepare = (preview: CorrectionReplacementPreview) => preview.normalized_rows.map((row) => ({
    position: row.row_number, component: row.component, values: row.normalized,
  }));
  if (workflow.value === 'COMMITTED') return beforeRows.value.length
    ? correctionChanges(kind.value, beforeRows.value, prepare(after.data.value), true) : [];
  return before.data.value ? correctionChanges(kind.value, prepare(before.data.value), prepare(after.data.value), false) : [];
});
watch([before.data, committed.data, after.data], () => { comparisonChecked.value = false; visible.value = 80; });
const importPath = computed(() => kind.value === 'EXPECTED' ? '/inbound/import-reference' : '/inbound/import-commitment');
const maySubmit = computed(() => !!(replacement.value && after.data.value && comparisonChecked.value && changes.value.length &&
  sourceId.value !== replacement.value.batch_id && sessionStore.hasPermission('correction.request') &&
  (workflow.value === 'COMMITTED' ? committed.data.value && committedCompatible.value : before.data.value)));
const mutation = useScopedMutation<CorrectionSummaryDto>('PURCHASING', (item) => {
  void router.replace({ path: '/purchasing/corrections/' + item.id, query: { warehouse_id: item.warehouse_id } });
});

function submit() {
  if (!maySubmit.value || !after.data.value || !reason.value.trim() || mutation.stale.value) return;
  const basis = committed.data.value;
  const preview = before.data.value;
  if ((workflow.value === 'COMMITTED' && !basis) || (workflow.value === 'DRAFT' && !preview)) return;
  const body: CreateCorrectionRequest = {
    workflow_kind: workflow.value, source_batch_id: sourceId.value,
    expected_source_preview_fingerprint: basis?.expected_source_preview_fingerprint ?? preview?.fingerprint ?? null,
    replacement_batch_id: after.data.value.batch_id, reason: reason.value.trim(),
    ...(workflow.value === 'COMMITTED' ? { source_row_id: basis?.source_row_id, evidence_reference: replacement.value?.source_reference,
      replacement_preview_fingerprint: after.data.value.fingerprint } : {}),
  };
  void mutation.submit({ path: '/corrections', body,
    confirmation: basis ? 'Kirim usulan perubahan ini untuk diverifikasi oleh Manajemen?' :
      'Ganti draf sumber dengan unggahan ini? Sistem akan membatalkan draf sumber dan memeriksa penggantinya.' });
}
async function reload() {
  await mutation.reloadBasis(async () => {
    await history.load();
    await Promise.all([before.load(), committed.load(), after.load(), sourceEvents.load()]);
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/purchasing/corrections" class="font-semibold text-siris-primary underline">Kembali ke riwayat koreksi</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan koreksi berasal dari gudang lain." />
    <template v-else>
      <form class="space-y-4" @submit.prevent="submit">
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 rounded-xl border border-siris-border bg-siris-card p-4 sm:grid-cols-2">
          <label class="grid gap-1 font-semibold">Jenis koreksi
            <select v-model="workflow" class="min-h-9 rounded border border-siris-border px-2" @change="changeKind">
              <option value="COMMITTED">Usulan koreksi data yang sudah tercatat</option>
              <option value="DRAFT">Ganti draf unggah data</option>
            </select>
          </label>
          <label class="grid gap-1 font-semibold">Jenis sumber
            <select v-model="kind" class="min-h-9 rounded border border-siris-border px-2" @change="changeKind">
              <option value="EXPECTED">{{ correctionKind('EXPECTED') }}</option><option value="COMMITMENT">{{ correctionKind('COMMITMENT') }}</option>
            </select>
          </label>
          <label v-if="workflow === 'DRAFT'" class="grid gap-1 font-semibold">Draf sumber milik saya
            <select v-model="sourceId" class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih sumber</option>
              <option v-for="batch in history.data.value?.filter((item) => item.status !== 'CANCELLED' && item.status !== 'COMMITTED')" :key="batch.batch_id" :value="batch.batch_id">
                {{ batch.source_reference }} · {{ statusLabel(batch.status) }}
              </option>
            </select>
          </label>
          <label v-if="before.data.value || committed.data.value" class="grid gap-1 font-semibold">Berkas pengganti yang sudah diperiksa
            <select v-model="replacementId" class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih pengganti</option>
              <option v-for="batch in history.data.value?.filter((item) => validated(item) && item.batch_id !== sourceId)" :key="batch.batch_id" :value="batch.batch_id">
                {{ batch.source_reference }} · {{ statusLabel(batch.status) }}
              </option>
            </select>
          </label>
          <p class="text-sm text-siris-muted sm:col-span-2">Pemilih memuat hingga 50 unggahan terakhir untuk jenis dan gudang ini.</p>
          <RouterLink v-if="mayImport() && (before.data.value || committed.data.value)"
            :to="{ path: importPath, query: { correction: 'replacement', source_batch_id: sourceId, source_row_id: rowId || undefined, warehouse_id: warehouse } }"
            class="text-siris-primary underline">Unggah dan periksa berkas pengganti</RouterLink>
          <RouterLink v-if="workflow === 'DRAFT' && mayImport() && source?.status === 'STAGED'" :to="importPath" class="text-siris-primary underline">Buka halaman unggah data untuk memeriksa draf sumber</RouterLink>
          <BaseButton variant="secondary" @click="reload">Muat ulang unggahan dan pratinjau</BaseButton>
        </fieldset>
        <template v-if="workflow === 'COMMITTED'">
          <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="flex flex-wrap items-end gap-3">
            <label class="grid gap-1">Kode barang<input v-model="materialFilter" maxlength="128" class="min-h-9 rounded border border-siris-border px-2"></label>
            <label class="grid gap-1">Kode pemasok<input v-model="supplierFilter" maxlength="128" class="min-h-9 rounded border border-siris-border px-2"></label>
            <label class="grid gap-1">Nomor PO<input v-model="orderFilter" maxlength="128" class="min-h-9 rounded border border-siris-border px-2"></label>
            <label class="grid gap-1">Tampilkan sumber hingga (WIB)<input v-model="horizon" type="date" class="min-h-9 rounded border border-siris-border px-2"></label>
            <BaseButton variant="secondary" :loading="sourceEvents.loading.value" @click="sourceEvents.load()">Cari sumber milik saya</BaseButton>
          </fieldset>
          <ContentState v-if="sourceEvents.error.value" state="error" :message="sourceEvents.error.value" />
          <TableSection title="Pilih Data yang Akan Dikoreksi" :loading="sourceEvents.loading.value"
            :has-next="!!sourceEvents.cursor.value" @next="sourceEvents.load(true)">
            <template #head><tr><th scope="col" class="p-3">Pesanan dan rujukan data</th><th scope="col" class="p-3">Barang dan pemasok</th>
              <th scope="col" class="p-3">{{ kind === 'EXPECTED' ? 'Batas waktu barang dibutuhkan' : 'Waktu dan tanggal janji' }}</th>
              <th scope="col" class="p-3">Tindakan</th></tr></template>
            <tr v-for="event in candidates" :key="event.event_id">
              <th scope="row" class="p-3">{{ event.po_ref ?? event.source_ref }}<span class="block font-normal">{{ event.event_ref ?? event.source_ref }}</span></th>
              <td class="p-3">{{ event.material_code ?? 'Kode belum tersedia' }} {{ event.material_name }} · {{ event.supplier_code ?? 'Pemasok belum tersedia' }}</td>
              <td class="p-3">{{ kind === 'EXPECTED' ? formatDate(event.requested_date) : formatDateTime(event.occurred_at) + ' · ' + formatDate(event.promised_date) }}</td>
              <td class="p-3"><BaseButton variant="secondary" size="sm" :disabled="mutation.pending.value || mutation.unconfirmed.value"
                @click="selectSource(event)">{{ rowId === event.source_row_id ? 'Sumber terpilih' : 'Periksa kelayakan' }}</BaseButton></td>
            </tr>
            <tr v-if="!candidates.length && !sourceEvents.loading.value">
              <td colspan="4" class="p-3 text-siris-muted">{{ sourceEvents.cursor.value ? 'Belum ada kandidat pada halaman yang dimuat. Lanjutkan ke halaman berikutnya.' : 'Tidak ada kandidat pada hasil yang dimuat.' }}</td>
            </tr>
          </TableSection>
        </template>
        <ContentState v-if="history.loading.value || before.loading.value || committed.loading.value || after.loading.value" state="loading" message="Memuat sumber dan pratinjau…" />
        <ContentState v-if="history.error.value || before.error.value || committed.error.value || after.error.value" state="error"
          :message="history.error.value || before.error.value || committed.error.value || after.error.value" />
        <ContentState v-else-if="history.data.value?.length === 0" state="empty" message="Belum ada unggahan untuk jenis dan gudang ini." />
        <section v-if="committed.data.value && original" class="space-y-2 rounded-xl border border-siris-border bg-siris-card p-4">
          <h2 class="font-bold">Data Sebelum Koreksi</h2>
          <dl class="grid gap-3 sm:grid-cols-2">
            <div><dt>Rujukan unggahan dan pesanan</dt><dd>{{ committed.data.value.source_reference }} · {{ original.source_ref ?? original.inbound_source_ref }}</dd></div>
            <div><dt>Versi pemeriksaan data dan versi data</dt><dd>{{ committed.data.value.validation_version }} · {{ shortId('REV', committed.data.value.source_preview_revision_id) }}</dd></div>
            <div><dt>{{ kind === 'EXPECTED' ? 'Tanggal pesanan dilepas lama' : 'Tanggal janji lama' }}</dt>
              <dd>{{ (kind === 'EXPECTED' ? original.release_date : original.promised_date) ?? 'Belum tercatat' }}</dd></div>
          </dl>
          <p v-if="kind === 'EXPECTED'">Isi tanggal pesanan dilepas yang hilang pada satu baris pengganti. Pertahankan identitas pesanan, jumlah, satuan, dan batas waktu barang dibutuhkan.</p>
          <p v-else>Siapkan satu baris perubahan janji untuk pesanan yang sama, dengan rujukan kejadian baru, waktu yang lebih baru, dan tanggal janji yang diperbarui.</p>
        </section>
        <ContentState v-if="issuesError" state="error" :message="issuesError" retry-label="Muat ulang isu" @retry="loadIssues()" />
        <p v-else-if="issuesLoading && !issues" role="status">Memuat catatan pemeriksaan data sumber…</p>
        <TableSection v-if="issues" title="Catatan Pemeriksaan data Sumber Unggah data" :loading="issuesLoading"
          :has-next="issues.next_offset !== null && !!issues.preview_revision_id" @next="loadIssues(true)">
          <template #head><tr><th scope="col" class="p-3">Baris sumber</th><th scope="col" class="p-3">Temuan</th><th scope="col" class="p-3">Tindak lanjut</th></tr></template>
          <tr v-for="issue in issues.items" :key="issue.id">
            <td class="p-3">{{ issue.row_numbers.join(', ') || 'Tingkat berkas' }}</td><td class="p-3">{{ issueMessage(issue.status === 'UOM_MISMATCH' ? issue.status : issue.code, issue.status) }}
              <details class="mt-1 text-xs"><summary class="cursor-pointer">Detail Teknis</summary>
                {{ issue.code }} · {{ issue.field }} · {{ issue.message }} {{ issue.resolution }}
              </details></td><td class="p-3">{{ issue.action === 'REQUEST_CORRECTION' ? 'Ajukan koreksi' :
              issue.action === 'REVIEW_WARNING' ? 'Tinjau peringatan' : issue.action === 'REVALIDATE_SOURCE' ? 'Periksa ulang berkas asal' : 'Periksa data asal' }}</td>
          </tr>
          <tr v-if="!issues.items.length"><td colspan="3" class="p-3 text-siris-muted">{{ issues.preview_revision_id ? 'Belum ada isu yang ditampilkan.' : 'Unggahan ini belum pernah diperiksa.' }}</td></tr>
        </TableSection>
        <template v-if="(before.data.value || committed.data.value) && after.data.value">
          <p class="text-sm">Hasil pemeriksaan data pengganti {{ after.data.value.status === 'VALID' ? 'valid' : 'perlu diperbaiki' }} · berlaku sampai {{ formatDateTime(after.data.value.preview_expires_at) }}.</p>
          <p v-if="workflow === 'COMMITTED' && replacement">Rujukan bukti unggahan pengganti {{ replacement.source_reference }}.</p>
          <p v-if="workflow === 'COMMITTED' && kind === 'EXPECTED'">Sistem memeriksa ulang unggahan tanggal pesanan dilepas dalam konteks koreksi saat usulan diajukan.</p>
          <p v-if="workflow === 'COMMITTED' && !committedCompatible" role="status">Periksa bahwa unggahan berisi satu baris untuk pesanan yang sama dan nilai koreksi yang diizinkan.</p>
          <ChangeComparison :title="workflow === 'COMMITTED' ? 'Perbandingan Data Sebelum Koreksi dan Usulan Perubahan' : 'Perbandingan Nilai Draf Sumber dan Pengganti'" :changes="changes.slice(0, visible)" />
          <BaseButton v-if="changes.length > visible" variant="secondary" @click="visible += 80">Tampilkan perubahan berikutnya</BaseButton>
          <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
            <label v-if="changes.length" class="flex items-start gap-2"><input v-model="comparisonChecked" type="checkbox"> Saya sudah memeriksa nilai dan rujukan pengganti.</label>
            <label class="grid gap-1 font-semibold">{{ workflow === 'COMMITTED' ? 'Alasan Koreksi' : 'Alasan penggantian draf' }}
              <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
            </label>
            <BaseButton type="submit" :loading="mutation.pending.value" :disabled="!maySubmit || mutation.stale.value || mutation.unconfirmed.value">
              {{ workflow === 'COMMITTED' ? 'Ajukan untuk verifikasi Manajemen' : 'Simpan penggantian draf' }}
            </BaseButton>
          </fieldset>
        </template>
      </form>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    </template>
  </section>
</template>
