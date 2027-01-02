<script setup lang="ts">
import { issueMessage } from '../../shared/display/messages';
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import type { CorrectionDetailDto, CorrectionSummaryDto, ReviewCorrectionRequest } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ChangeComparison from '../../components/patterns/ChangeComparison.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { formatDateTime, shortId } from '../../shared/display/format';
import { businessLabel } from '../../shared/display/business';
import { CORRECTION_STATES, correctionChanges, correctionKind, correctionSnapshotRows, recomputeLabel } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const props = defineProps<{ purchasing?: boolean; review?: boolean }>();
const role = props.review ? 'MANAGEMENT' : props.purchasing ? 'PURCHASING' : 'WAREHOUSE';
const base = props.review ? '/management/corrections' : props.purchasing ? '/purchasing/corrections' : '/corrections';
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const { data, loading, error, load } = useScopedResource(
  [role],
  () => inScope.value && typeof route.params.id === 'string' ? route.params.id : null,
  async (id, params, signal) => {
    const { data: item } = await apiClient.get<CorrectionDetailDto>('/corrections/' + encodeURIComponent(id), {
      params: { ...params, view: props.review ? 'review' : 'owner' }, responseFormat: 'envelope', signal,
    });
    if (item.id !== id || item.warehouse_id !== params.warehouse_id || item.mode !== 'UJI') throw new Error('Cakupan koreksi berubah.');
    return item;
  }, 'detail koreksi',
);
const changes = computed(() => data.value ? correctionChanges(data.value.kind, correctionSnapshotRows(data.value.before_values),
  correctionSnapshotRows(data.value.after_values), data.value.source_row_id !== null && data.value.workflow_kind === 'COMMITTED') : []);
const visible = ref(100);
const cancellation = ref('');
const reviewReason = ref('');
const reviewedWarnings = ref(false);
const mayReview = computed(() => props.review && sessionStore.hasPermission('revision.approve') &&
  !!data.value && data.value.requested_by !== sessionStore.state.accountId && data.value.workflow_kind === 'COMMITTED' &&
  (data.value.actions.approve.allowed || data.value.actions.reject.allowed));
const original = computed(() => data.value ? correctionSnapshotRows(data.value.before_values)[0]?.values : null);
watch(data, () => { cancellation.value = ''; reviewReason.value = ''; reviewedWarnings.value = false; visible.value = 100; });
const mutation = useScopedMutation<CorrectionSummaryDto>(role, () => { void load(); }, () => route.fullPath);

function decide(decision: 'APPROVED' | 'REJECTED') {
  const item = data.value;
  const reason = reviewReason.value.trim();
  if (!item || !mayReview.value || !reason || mutation.stale.value) return;
  if (decision === 'APPROVED' && (!item.actions.approve.allowed || (item.preview_warning_count > 0 && !reviewedWarnings.value))) return;
  if (decision === 'REJECTED' && !item.actions.reject.allowed) return;
  const common = { expected_version: item.version, reason };
  const body: ReviewCorrectionRequest = decision === 'APPROVED'
    ? { ...common, decision, preview_fingerprint: item.replacement_preview_fingerprint, warning_set_hash: item.warning_set_hash }
    : { ...common, decision };
  void mutation.submit({ path: '/corrections/' + item.id + '/review', body,
    confirmation: decision === 'APPROVED' ? 'Setujui revisi yang diperiksa ini?' : 'Tolak usulan koreksi ini?' });
}

function cancel() {
  const item = data.value;
  if (!item?.actions.cancel.allowed || !cancellation.value.trim()) return;
  void mutation.submit({
    path: '/corrections/' + item.id + '/cancellation',
    body: { expected_version: item.version, reason: cancellation.value.trim() },
    confirmation: 'Batalkan permintaan dan draf pengganti yang terkait?',
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink :to="base" class="font-semibold text-siris-primary underline">Kembali ke riwayat koreksi</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan berasal dari gudang lain. Pilih gudang yang sesuai." />
    <ContentState v-else-if="loading" state="loading" message="Memuat versi dan keputusan koreksi…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <template v-if="data">
      <section class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">{{ correctionKind(data.kind) }} · {{ CORRECTION_STATES[data.state] }}</h2>
        <dl class="grid gap-3 sm:grid-cols-2">
          <div><dt class="text-siris-muted">Sumber dan baris</dt><dd>{{ data.source_reference }} · {{ shortId('BAT', data.source_batch_id) }}<span v-if="data.source_row_id"> · {{ shortId('ROW', data.source_row_id) }}</span></dd></div>
          <div><dt class="text-siris-muted">Sumber pengganti</dt><dd>{{ data.replacement_source_reference }} · {{ shortId('BAT', data.replacement_batch_id) }}</dd></div>
          <div><dt class="text-siris-muted">Versi permintaan / versi data</dt><dd>{{ data.version }} / {{ data.revision }}</dd></div>
          <div><dt class="text-siris-muted">Diajukan</dt><dd>{{ formatDateTime(data.created_at) }}</dd></div>
          <div v-if="review"><dt class="text-siris-muted">Pengaju</dt><dd>{{ shortId('USR', data.requested_by) }}</dd></div>
          <div v-if="review && original"><dt class="text-siris-muted">Pesanan, barang dan pemasok</dt>
            <dd>{{ original.source_ref ?? original.inbound_source_ref ?? 'Pesanan belum tersedia' }} · {{ original.material_code ?? 'Kode barang belum tersedia' }} ·
              {{ original.supplier_code ?? 'Pemasok belum tersedia' }}</dd></div>
          <div><dt class="text-siris-muted">Alasan pengajuan</dt><dd>{{ data.reason }}</dd></div>
          <div><dt class="text-siris-muted">Rujukan bukti sumber pengganti</dt><dd>{{ data.evidence_reference ?? 'Tidak berlaku untuk penggantian draf' }}</dd></div>
          <div v-if="data.reviewed_at"><dt class="text-siris-muted">Keputusan Manajemen</dt><dd>{{ formatDateTime(data.reviewed_at) }} · {{ shortId('USR', data.reviewed_by) }} · {{ data.review_reason }}</dd></div>
          <div v-if="data.cancelled_at"><dt class="text-siris-muted">Pembatalan</dt><dd>{{ formatDateTime(data.cancelled_at) }} · {{ data.cancellation_reason }}</dd></div>
          <div><dt class="text-siris-muted">Waktu efektif</dt><dd>{{ formatDateTime(data.effective_at) }}</dd></div>
          <div><dt class="text-siris-muted">Perhitungan ulang</dt><dd>{{ recomputeLabel(data.recompute_status) }}<span v-if="data.recompute_failure_code"> · {{ businessLabel(data.recompute_failure_code) }}</span></dd></div>
        </dl>
        <div class="flex flex-wrap gap-3">
          <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value" @click="mutation.reloadBasis(load)">Muat ulang status</BaseButton>
          <RouterLink v-if="sessionStore.hasPermission('audit.operational.read')" :to="{ path: '/audit', query: { batch_id: data.source_batch_id, warehouse_id: warehouse } }" class="self-center text-siris-primary underline">Telusuri unggahan asli</RouterLink>
        </div>
      </section>
      <ContentState v-if="data.recompute_status === 'PENDING' || data.recompute_status === 'FAILED'" state="stale"
        :message="data.recompute_status === 'PENDING'
          ? 'Perhitungan masih berjalan. Muat ulang status untuk memeriksa hasil terbaru.'
          : 'Perhitungan ulang berhenti. Periksa sumber dan revisi sebelum menggunakan hasil sebelumnya.'" />
      <RouterLink v-if="data.recompute_status === 'FAILED' && ['STOCK', 'COUNT'].includes(data.kind) && sessionStore.hasPermission('reconciliation.write')"
        class="inline-block font-medium text-siris-primary underline" :to="{ path: '/inventory/reconcile', query: { warehouse_id: warehouse } }">
        Periksa pasangan stok dan hasil hitung
      </RouterLink>
      <ChangeComparison :title="review ? 'Data Sebelum Koreksi dan Usulan Perubahan' : 'Perbandingan Nilai Sumber yang Tersimpan'" :changes="changes.slice(0, visible)" />
      <BaseButton v-if="changes.length > visible" variant="secondary" @click="visible += 100">Tampilkan perubahan berikutnya</BaseButton>
      <TableSection v-if="data.preview_issues.length" title="Catatan Pemeriksaan data Sumber Pengganti">
        <template #head><tr><th scope="col" class="p-3">Baris</th><th scope="col" class="p-3">Catatan</th></tr></template>
        <tr v-for="issue in data.preview_issues.slice(0, visible)" :key="issue.id">
          <td class="p-3">{{ issue.row_numbers.join(', ') || 'Tingkat berkas' }}</td><td class="p-3">{{ issueMessage(issue.status === 'UOM_MISMATCH' ? issue.status : issue.code, issue.status) }}
              <details class="mt-1 text-xs"><summary class="cursor-pointer">Detail Teknis</summary>
                {{ issue.code }} · {{ issue.field }} · {{ issue.message }} {{ issue.resolution }}
              </details></td>
        </tr>
      </TableSection>
      <BaseButton v-if="data.preview_issues.length > visible" variant="secondary" @click="visible += 100">Tampilkan catatan berikutnya</BaseButton>
      <section v-if="mayReview" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">Keputusan Verifikasi Independen</h2>
        <p v-if="!data.actions.approve.allowed" class="text-siris-muted">Persetujuan belum tersedia. Periksa status dan masa berlaku pratinjau, atau kembalikan melalui penolakan beralasan.</p>
        <p class="text-sm">Pratinjau berlaku hingga {{ formatDateTime(data.preview_expires_at) }}. Persetujuan memeriksa ulang dasar dan mencatat versi efektif bila lolos.</p>
        <label v-if="data.actions.approve.allowed && data.preview_warning_count" class="flex gap-2">
          <input v-model="reviewedWarnings" type="checkbox" :disabled="mutation.pending.value || mutation.unconfirmed.value">
          Saya telah memeriksa {{ data.preview_warning_count }} peringatan dari sumber pengganti.
        </label>
        <label class="grid gap-1 font-semibold">Alasan keputusan
          <textarea v-model.trim="reviewReason" maxlength="500" rows="2" class="rounded border border-siris-border px-2"
            :disabled="mutation.pending.value || mutation.unconfirmed.value" />
        </label>
        <div class="flex flex-wrap gap-2">
          <BaseButton v-if="data.actions.approve.allowed" :loading="mutation.pending.value"
            :disabled="!reviewReason || mutation.stale.value || mutation.unconfirmed.value || (!!data.preview_warning_count && !reviewedWarnings)"
            @click="decide('APPROVED')">Setujui koreksi</BaseButton>
          <BaseButton v-if="data.actions.reject.allowed" variant="danger" :loading="mutation.pending.value"
            :disabled="!reviewReason || mutation.stale.value || mutation.unconfirmed.value" @click="decide('REJECTED')">Tolak koreksi</BaseButton>
        </div>
      </section>
      <form v-if="!review && data.actions.cancel.allowed" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="cancel">
        <label class="grid gap-1 font-semibold">Alasan pembatalan
          <textarea v-model.trim="cancellation" required maxlength="500" rows="2" class="rounded border border-siris-border px-2" />
        </label>
        <BaseButton type="submit" variant="danger" :loading="mutation.pending.value" :disabled="mutation.stale.value || mutation.unconfirmed.value">Batalkan permintaan</BaseButton>
      </form>
    </template>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
  </section>
</template>
