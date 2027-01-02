<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowTimeline from '../../components/patterns/WorkflowTimeline.vue';
import PurchasingDamageActions from '../../components/purchasing/PurchasingDamageActions.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import TargetEvidencePanel from '../../components/warehouse/TargetEvidencePanel.vue';
import { apiClient } from '../../shared/api/client';
import { readAvailableOrder } from '../../shared/api/purchasing-read';
import type { DamageDetail, ReceiptEvent } from '../../shared/api/warehouse-contracts';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useWarehouseMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { formatDate, formatDateTime, formatQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { DAMAGE_STATES, DISPOSITIONS, RETURN_STATES, quantityInRange, toWibInput, toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ lane: 'new' | 'report' | 'verification'; purchasing?: boolean; returns?: boolean }>();
const route = useRoute();
const router = useRouter();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || warehouse.value === route.query.warehouse_id);
const detail = useScopedResource(
  [props.purchasing ? 'PURCHASING' : 'WAREHOUSE'],
  () => inScope.value && props.lane !== 'new' && typeof route.params.id === 'string' ? route.params.id : null,
  async (id, params, signal) => {
    const { data } = await apiClient.get<DamageDetail>(`/damage-reports/${encodeURIComponent(id)}`, { params, signal, responseFormat: 'envelope' });
    if (data.warehouse_id !== params.warehouse_id || data.id !== id) throw new Error('Cakupan laporan berubah.');
    return data;
  }, 'detail barang rusak',
);
const report = computed(() => detail.data.value);
const purchasingOrder = useScopedResource(['PURCHASING'], () => props.purchasing && sessionStore.hasPermission('inbound.read')
  ? report.value?.inbound_id ?? null : null, readAvailableOrder, 'pesanan sumber laporan');
const receiptKey = computed(() => {
  if (props.purchasing && report.value && sessionStore.hasPermission('inbound.read')) return `${report.value.inbound_id}|${report.value.receipt_id}`;
  const { inbound_id: inbound, receipt_id: receipt } = route.query;
  return props.lane === 'new' && inScope.value && typeof inbound === 'string' && typeof receipt === 'string'
    ? `${inbound}|${receipt}` : null;
});
const source = useScopedResource([props.purchasing ? 'PURCHASING' : 'WAREHOUSE'], () => receiptKey.value, async (key, scope, signal) => {
  const [inbound, receipt] = key.split('|');
  let cursor: string | undefined;
  do {
    const { data } = await apiClient.get<PaginatedData<ReceiptEvent>>('/inbound/history', {
      params: { ...scope, inbound_id: inbound, cursor, limit: 100 }, signal, responseFormat: 'envelope',
    });
    const match = data.items.find((event) => event.event_id === receipt && event.inbound_id === inbound && event.event_type === 'RECEIVING');
    if (match) return match;
    cursor = data.next_cursor ?? undefined;
  } while (cursor && !signal.aborted);
  return null;
}, 'penerimaan sumber');

const receiptId = computed(() => report.value?.receipt_id ?? source.data.value?.event_id ?? null);
const receiptMaximum = computed(() => report.value?.received_quantity ?? source.data.value?.received_quantity ?? '');
const uom = computed(() => report.value?.uom ?? source.data.value?.uom ?? '');
const decision = computed(() => report.value?.decisions[0]);
const execution = computed(() => report.value?.executions.find((item) => item.disposition_version === decision.value?.version));
const mayExecute = computed(() => props.lane === 'verification' && !!report.value?.available_actions.execute && sessionStore.hasPermission('damage.report'));
const mayVerify = computed(() => props.lane === 'verification' && !!report.value?.available_actions.verify && sessionStore.hasPermission('damage.verify'));
const mayReport = computed(() => sessionStore.hasPermission('damage.report') && (props.lane === 'report'
  ? !!report.value?.available_actions.revise
  : props.lane === 'new' && source.data.value?.receipt_status === 'ACTIVE' && !!uom.value && quantityInRange(receiptMaximum.value, receiptMaximum.value)));
const evidenceIds = ref<string[]>([]);
const quantity = ref('');
const condition = ref('');
const reason = ref('');
const date = ref('');
const reference = ref('');
const outcome = ref<'VERIFIED' | 'RETURNED'>('VERIFIED');
const formError = ref('');
const saved = ref(false);
const purchasingSaved = ref('');
useScopeRequests(() => { purchasingSaved.value = ''; });
watch(() => route.fullPath, () => { purchasingSaved.value = ''; });

watch([report, () => source.data.value], () => {
  evidenceIds.value = []; reason.value = ''; condition.value = ''; date.value = ''; reference.value = ''; quantity.value = ''; formError.value = '';
  outcome.value = 'VERIFIED';
  const current = report.value;
  if (!current) return;
  if (props.lane === 'report') {
    quantity.value = current.damaged_quantity; condition.value = current.condition;
    reference.value = current.quarantine_reference ?? ''; date.value = toWibInput(current.occurred_at);
  } else if (decision.value) {
    quantity.value = decision.value.quantity;
  }
}, { immediate: true });

const mutation = useWarehouseMutation<{ damage_id: string }>((result) => {
  saved.value = true;
  if (props.lane === 'new') {
    void router.replace({ path: `/damage-reports/${result.damage_id}`, query: { warehouse_id: warehouse.value } });
  } else void detail.load();
});

function submit() {
  formError.value = '';
  if (!receiptId.value || !evidenceIds.value.length || !condition.value.trim() || !reason.value.trim()) {
    formError.value = 'Isi kondisi dan alasan, lalu pilih minimal satu bukti yang siap diunduh pada penerimaan ini.';
    return;
  }
  const common = { condition: condition.value.trim(), reason: reason.value.trim(), evidence_ids: [...evidenceIds.value] };
  const current = report.value;
  const time = toWibInstant(date.value);
  if (mayReport.value) {
    if (!quantityInRange(quantity.value, receiptMaximum.value) || !time) {
      formError.value = 'Masukkan waktu kejadian WIB dan jumlah rusak positif dalam batas jumlah yang diterima.';
      return;
    }
    const body = { ...common, damaged_quantity: quantity.value, uom: uom.value, occurred_at: time,
      quarantine_reference: reference.value.trim() || undefined };
    void mutation.submit(current ? {
      path: `/damage-reports/${current.id}`, method: 'PATCH', body: { ...body, expected_version: current.version },
      confirmation: 'Simpan revisi laporan barang rusak ini?',
    } : { path: '/damage-reports', body: { ...body, receipt_id: receiptId.value }, confirmation: 'Kirim laporan barang rusak untuk ditindaklanjuti Pembelian?' });
  } else if (current && decision.value && mayExecute.value) {
    if (!time || !reference.value.trim()) {
      formError.value = 'Waktu pelaksanaan WIB dan rujukan bukti pelaksanaan wajib diisi.';
      return;
    }
    void mutation.submit({ path: `/damage-reports/${current.id}/executions`, body: {
      ...common, expected_version: current.version, decision_version: decision.value.version,
      quantity: decision.value.quantity, uom: decision.value.uom, executed_at: time, execution_reference: reference.value.trim(),
    }, confirmation: 'Catat pelaksanaan fisik untuk keputusan Pembelian ini?' });
  } else if (current && decision.value && execution.value && mayVerify.value) {
    if (!quantityInRange(quantity.value, execution.value.quantity, outcome.value === 'RETURNED', outcome.value === 'VERIFIED')) {
      formError.value = 'Jumlah terverifikasi harus sama dengan pelaksanaan. Jumlah yang dikembalikan untuk tindak lanjut dapat berada di bawahnya.';
      return;
    }
    void mutation.submit({ path: `/damage-reports/${current.id}/verifications`, body: {
      ...common, expected_version: current.version, decision_version: decision.value.version, execution_id: execution.value.id,
      quantity: quantity.value, uom: execution.value.uom, outcome: outcome.value,
    }, confirmation: outcome.value === 'VERIFIED' ? 'Konfirmasi hasil verifikasi fisik?' : 'Kembalikan pelaksanaan untuk ditindaklanjuti?' });
  }
}

const reportTimeline = computed(() => report.value?.revisions.map((entry) => ({
  id: String(entry.revision), title: `Laporan versi ${entry.revision} · ${formatQuantity(entry.damaged_quantity, uom.value)}`,
  occurredAt: entry.occurred_at, actor: shortId('USR', entry.actor_id),
  detail: [entry.condition, entry.quarantine_reference, entry.reason].filter(Boolean).join(' · '),
})) ?? []);
</script>

<template>
  <div class="space-y-4">
    <RouterLink :to="purchasing ? (returns ? '/purchasing/returns' : '/purchasing/damage-reports') : lane === 'verification' ? '/damage-reports/verification' : '/damage-reports'"
      class="font-semibold text-siris-primary underline">Kembali ke daftar</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Rujukan ini berasal dari gudang lain. Pilih gudang yang sesuai." />
    <ContentState v-else-if="detail.loading.value || (!purchasing && source.loading.value)" state="loading" message="Memuat laporan atau penerimaan sumber…" />
    <ContentState v-else-if="detail.error.value || (!purchasing && source.error.value)" state="error" :message="detail.error.value || source.error.value" retry-label="Muat ulang" @retry="lane === 'new' ? source.load() : detail.load()" />
    <ContentState v-else-if="lane === 'new' && !mayReport" state="unavailable" message="Pilih penerimaan yang berlaku dengan jumlah fisik yang sah untuk melaporkan kerusakan." />
    <RouterLink v-if="lane === 'new' && !mayReport" to="/inbound/orders" class="block text-siris-primary underline">Pilih penerimaan dari pesanan masuk</RouterLink>

    <section v-if="report" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
      <h2 class="text-base font-bold">{{ report.source_ref }} · Laporan versi {{ report.version }}</h2>
      <p>{{ report.case_state === 'READY_FOR_REVIEW' ? 'Pelaksanaan tercatat dan menunggu verifikasi' : DAMAGE_STATES[report.state] }}</p>
      <dl class="grid gap-3 sm:grid-cols-3">
        <div><dt class="text-siris-muted">Diterima</dt><dd>{{ formatQuantity(report.received_quantity, report.uom) }}</dd></div>
        <div><dt class="text-siris-muted">Rusak</dt><dd>{{ formatQuantity(report.damaged_quantity, report.uom) }}</dd></div>
        <div><dt class="text-siris-muted">Baik dari penerimaan</dt><dd>{{ formatQuantity(report.good_quantity, report.uom) }}</dd></div>
        <div><dt class="text-siris-muted">Status kasus</dt><dd>{{ workflowStateLabel(report.case_state) }}</dd></div>
        <div><dt class="text-siris-muted">Pemisahan barang rusak</dt><dd>{{ report.quarantine_reference ?? 'Tidak tercatat' }}</dd></div>
        <div><dt class="text-siris-muted">Kondisi</dt><dd>{{ report.condition }}</dd></div>
      </dl>
      <RouterLink v-if="sessionStore.hasPermission('inbound.read')" :to="{ path: `/inbound/orders/${report.inbound_id}`, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Lihat penerimaan sumber</RouterLink>
      <RouterLink v-if="lane === 'report' && !purchasing" :to="{ path: `/damage-reports/verification/${report.id}`, query: { warehouse_id: warehouse } }" class="ml-4 text-siris-primary underline">Buka alur pelaksanaan dan verifikasi</RouterLink>
      <RouterLink v-if="purchasing" :to="{ path: '/purchasing/supplier-cases/' + report.case_id, query: { warehouse_id: warehouse } }"
        class="ml-4 text-siris-primary underline">Buka komunikasi, kasus dan rujukan bukti terkait</RouterLink>
      <RouterLink v-if="purchasing && !returns && (decision?.option === 'RETURN' || report.returns.length)"
        :to="{ path: '/purchasing/returns/' + report.id, query: { warehouse_id: warehouse } }" class="ml-4 text-siris-primary underline">Buka pemantauan pengembalian</RouterLink>
    </section>

    <section v-if="purchasing && report" class="space-y-2 rounded-xl border border-siris-border bg-siris-card p-4">
      <h2 class="font-bold">Pesanan, Barang, dan Penerimaan Sumber</h2>
      <ContentState v-if="purchasingOrder.loading.value || source.loading.value" state="loading" message="Memuat konteks pesanan dan penerimaan…" />
      <ContentState v-if="purchasingOrder.error.value || source.error.value" state="error"
        :message="purchasingOrder.error.value || source.error.value" retry-label="Muat ulang sumber" @retry="purchasingOrder.load(); source.load()" />
      <dl v-if="purchasingOrder.data.value" class="grid gap-3 sm:grid-cols-2">
        <div><dt>Barang</dt><dd>{{ purchasingOrder.data.value.material_code ?? 'Kode belum tersedia' }} {{ purchasingOrder.data.value.material_name }}</dd></div>
        <div><dt>Pemasok</dt><dd>{{ purchasingOrder.data.value.supplier_name ?? purchasingOrder.data.value.supplier_code ?? 'Belum tersedia' }}</dd></div>
        <div><dt>PO dan tanggal pemesanan</dt><dd>{{ purchasingOrder.data.value.po_ref ?? report.source_ref }} · {{ formatDate(purchasingOrder.data.value.order_date) }}</dd></div>
        <div><dt>Rujukan penerimaan</dt><dd>{{ source.data.value?.event_ref ?? shortId('TER', report.receipt_id) }} · {{ formatDateTime(source.data.value?.physical_occurrence_at) }}</dd></div>
      </dl>
      <p v-else-if="!purchasingOrder.loading.value && !purchasingOrder.error.value" class="text-siris-muted">Detail pesanan belum tersedia. Rujukan penerimaan {{ shortId('TER', report.receipt_id) }}.</p>
    </section>
    <p v-if="purchasingSaved" role="status">{{ purchasingSaved }}</p>
    <PurchasingDamageActions v-if="purchasing && report" :key="report.id + '|' + !!returns" :report="report" :returns="!!returns"
      :refresh="detail.load" @saved="purchasingSaved = $event" />

    <TableSection v-if="report?.decisions.length" title="Riwayat Keputusan Penanganan Barang Pembelian">
      <template #head><tr><th scope="col" class="p-3">Versi</th><th scope="col" class="p-3">Keputusan</th><th scope="col" class="p-3">Jumlah</th><th scope="col" class="p-3">Konfirmasi pemasok</th><th scope="col" class="p-3">Waktu efektif dan alasan</th></tr></template>
      <tr v-for="item in report.decisions" :key="item.version">
        <th scope="row" class="p-3">{{ item.version }}</th><td class="p-3">{{ DISPOSITIONS[item.option] }}</td><td class="p-3">{{ formatQuantity(item.quantity, item.uom) }}</td>
        <td class="p-3">{{ item.supplier_confirmation_ref ?? 'Belum tercatat' }}</td><td class="p-3">{{ formatDateTime(item.effective_at) }} · {{ item.reason }}
          <span class="block text-siris-muted">{{ shortId('USR', item.decided_by) }}</span></td>
      </tr>
    </TableSection>
    <ContentState v-else-if="report" state="empty" message="Keputusan Pembelian belum tercatat." />

    <TableSection v-if="report?.returns.length" title="Dokumen Pengembalian Terkait">
      <template #head><tr><th scope="col" class="p-3">Nomor dokumen Erasoft</th><th scope="col" class="p-3">Jumlah</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Versi keputusan</th></tr></template>
      <tr v-for="item in report.returns" :key="item.id">
        <th scope="row" class="p-3">{{ item.erp_reference }}</th><td class="p-3">{{ formatQuantity(item.quantity, item.uom) }}</td>
        <td class="p-3">{{ RETURN_STATES[item.state] ?? workflowStateLabel(item.state) }}</td><td class="p-3">{{ item.disposition_version }} · pengembalian versi {{ item.version }}</td>
      </tr>
    </TableSection>
    <ContentState v-else-if="decision?.option === 'RETURN'" state="empty" message="Rujukan pengembalian resmi belum dicatat oleh Pembelian." />

    <TableSection v-if="report?.executions.length" title="Riwayat Pelaksanaan Fisik">
      <template #head><tr><th scope="col" class="p-3">Rujukan pelaksanaan</th><th scope="col" class="p-3">Waktu dan petugas</th><th scope="col" class="p-3">Jumlah</th><th scope="col" class="p-3">Kondisi</th></tr></template>
      <tr v-for="item in report.executions" :key="item.id">
        <th scope="row" class="p-3">{{ item.execution_reference }} · keputusan {{ item.disposition_version }}</th>
        <td class="p-3">{{ formatDateTime(item.executed_at) }} · {{ shortId('USR', item.performed_by) }}</td>
        <td class="p-3">{{ formatQuantity(item.quantity, item.uom) }}</td><td class="p-3">{{ item.condition }}</td>
      </tr>
    </TableSection>
    <TableSection v-if="report?.verifications.length" title="Riwayat Verifikasi Fisik">
      <template #head><tr><th scope="col" class="p-3">Waktu</th><th scope="col" class="p-3">Hasil</th><th scope="col" class="p-3">Jumlah</th><th scope="col" class="p-3">Alasan</th></tr></template>
      <tr v-for="item in report.verifications" :key="item.id">
        <th scope="row" class="p-3">{{ formatDateTime(item.verified_at) }}</th><td class="p-3">{{ DAMAGE_STATES[item.outcome] }}</td>
        <td class="p-3">{{ formatQuantity(item.quantity, report.uom) }}</td><td class="p-3">{{ item.reason }}</td>
      </tr>
    </TableSection>

    <p v-if="lane === 'new' && mayReport && source.data.value">Penerimaan {{ source.data.value.event_ref }} · {{ formatDateTime(source.data.value.physical_occurrence_at) }} · {{ formatQuantity(receiptMaximum, uom) }}</p>
    <TargetEvidencePanel v-if="!purchasing && receiptId && (report || mayReport)" :key="receiptId" v-model="evidenceIds"
      :target="{ field: 'receipt_id', id: receiptId }" :selectable="mayReport || mayExecute || mayVerify" :allow-upload="mayReport || mayExecute || mayVerify" />
    <ContentState v-if="report && lane === 'verification' && !mayExecute && !mayVerify" state="unavailable"
      :message="report.case_state === 'READY_FOR_REVIEW' ? 'Verifikasi menunggu petugas yang memiliki izin dan berbeda dari pelaksana.' : 'Tindakan fisik belum tersedia untuk status laporan dan pengembalian saat ini.'" />
    <ContentState v-if="saved" state="empty" message="Tindakan telah tersimpan pada riwayat laporan." />
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="mutation.stale.value" variant="secondary" @click="mutation.reloadBasis(lane === 'new' ? source.load : detail.load)">Perbarui data sebelum menindaklanjuti</BaseButton>
    <form v-if="mayReport || mayExecute || mayVerify" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
      <h2 class="text-base font-bold">{{ mayVerify ? 'Verifikasi hasil fisik' : mayExecute ? 'Catat pelaksanaan penanganan barang' : lane === 'new' ? 'Lapor barang rusak' : 'Revisi laporan sebelum keputusan penanganan' }}</h2>
      <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 sm:grid-cols-2">
        <label v-if="!mayExecute" class="grid gap-1 font-semibold">Jumlah {{ mayVerify ? 'hasil pemeriksaan' : 'rusak' }} ({{ uom }})
          <input v-model.trim="quantity" required inputmode="decimal" maxlength="21" class="min-h-9 rounded border border-siris-border px-2">
        </label>
        <p v-else>Jumlah sesuai keputusan: {{ formatQuantity(decision?.quantity, decision?.uom) }}</p>
        <label v-if="!mayVerify" class="grid gap-1 font-semibold">Waktu {{ mayExecute ? 'pelaksanaan' : 'kejadian' }} (WIB)
          <input v-model="date" required type="datetime-local" step="1" class="min-h-9 rounded border border-siris-border px-2">
        </label>
        <label v-if="!mayVerify" class="grid gap-1 font-semibold">{{ mayExecute ? 'Rujukan pelaksanaan' : 'Nomor catatan pemisahan barang (opsional)' }}
          <input v-model.trim="reference" :required="mayExecute" maxlength="128" class="min-h-9 rounded border border-siris-border px-2">
        </label>
        <label v-else class="grid gap-1 font-semibold">Hasil verifikasi
          <select v-model="outcome" class="min-h-9 rounded border border-siris-border px-2"><option value="VERIFIED">Terverifikasi</option><option value="RETURNED">Kembalikan untuk tindak lanjut</option></select>
        </label>
        <label class="grid gap-1 font-semibold">Kondisi fisik <input v-model.trim="condition" required maxlength="500" class="min-h-9 rounded border border-siris-border px-2"></label>
        <label class="grid gap-1 font-semibold sm:col-span-2">Alasan dan catatan
          <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
        </label>
      </fieldset>
      <p v-if="formError" role="alert" class="text-siris-danger">{{ formError }}</p>
      <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.unconfirmed.value || mutation.stale.value">Simpan tindakan</BaseButton>
    </form>
    <section v-if="reportTimeline.length" class="space-y-3">
      <h2 class="text-base font-bold">Riwayat laporan kerusakan</h2>
      <WorkflowTimeline :events="reportTimeline" />
    </section>
  </div>
</template>
