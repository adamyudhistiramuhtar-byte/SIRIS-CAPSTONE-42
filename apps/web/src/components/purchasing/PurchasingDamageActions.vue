<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DispositionOption } from '@siris/contracts';
import BaseButton from '../primitives/BaseButton.vue';
import ContentState from '../patterns/ContentState.vue';
import TableSection from '../patterns/TableSection.vue';
import MutationFeedback from '../warehouse/MutationFeedback.vue';
import WorkflowEvidencePanel from './WorkflowEvidencePanel.vue';
import type { DamageDetail } from '../../shared/api/warehouse-contracts';
import { readPurchasingCase } from '../../shared/api/purchasing-read';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { formatDateTime, formatQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { DISPOSITIONS, RETURN_STATES, quantityInRange, toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ report: DamageDetail; returns: boolean; refresh: () => Promise<void> }>();
const emit = defineEmits<{ saved: [message: string] }>();
const decision = computed(() => props.report.decisions[0]);
const track = computed(() => props.report.returns.find((item) => item.disposition_version === decision.value?.version));
const supplierCase = useScopedResource(['PURCHASING'], () => props.report.case_id, readPurchasingCase, 'kasus kerusakan tertaut');
const canUseEvidence = computed(() => {
  const item = supplierCase.data.value;
  return !!item && sessionStore.hasPermission('case.supplier_follow_up') &&
    (!item.assignee_id || item.assignee_id === sessionStore.state.accountId);
});
const mayDecide = computed(() => !props.returns && props.report.available_actions.decide &&
  sessionStore.hasPermission('supplier.disposition.decide') && canUseEvidence.value);
const returnStep = computed<'REGISTER' | 'SENT' | 'CONFIRMED' | 'CLOSED' | null>(() => {
  if (!props.returns || !canUseEvidence.value || !sessionStore.hasPermission('supplier.return.manage') || decision.value?.option !== 'RETURN') return null;
  if (!track.value) return props.report.state === 'AWAITING_EXECUTION' ? 'REGISTER' : null;
  if (track.value.state === 'APPROVED') return 'SENT';
  if (track.value.state === 'SENT') return 'CONFIRMED';
  return props.report.available_actions.return_close ? 'CLOSED' : null;
});
const returnActions = {
  REGISTER: 'Catat rujukan pengembalian resmi', SENT: 'Catat pengiriman ke pemasok',
  CONFIRMED: 'Catat konfirmasi penerimaan dari pemasok', CLOSED: 'Tutup pengembalian terverifikasi',
} as const;
const optionLabels: Record<DispositionOption, string> = {
  RETURN: 'Pengembalian Barang', SEPARATE_STORAGE: 'Penyimpanan Terpisah',
  REPLACEMENT: 'Permintaan Penggantian Barang', ADDITION: 'Permintaan Penambahan Barang',
};
const returnHistory = computed(() => supplierCase.data.value?.actions.filter((entry) =>
  ['RETURN_TRACK', 'VERIFY_DAMAGE', 'EXECUTE_DISPOSITION'].includes(entry.action)) ?? []);
const historyLabels: Record<string, string> = {
  RETURN_TRACK: 'Pencatatan atau pembaruan pengembalian', VERIFY_DAMAGE: 'Verifikasi fisik Gudang',
  EXECUTE_DISPOSITION: 'Pelaksanaan fisik Gudang',
};
const option = ref<DispositionOption | ''>('');
const quantity = ref('');
const confirmation = ref('');
const reference = ref('');
const date = ref('');
const dueDate = ref('');
const reason = ref('');
const evidenceIds = ref<string[]>([]);
const inputError = ref('');
const visible = ref(25);
function resetForm() {
  option.value = ''; quantity.value = ''; confirmation.value = ''; reference.value = '';
  date.value = ''; dueDate.value = ''; reason.value = ''; evidenceIds.value = []; inputError.value = '';
}
useScopeRequests(resetForm);
watch(() => props.report.id, () => { resetForm(); visible.value = 25; });
watch(() => [props.report.version, track.value?.version, props.returns], resetForm);
const mutation = useScopedMutation<{ state: string; version: number }>('PURCHASING', (result) => {
  const status = props.returns ? RETURN_STATES[result.state] ?? workflowStateLabel(result.state)
    : result.state === 'AWAITING_EXECUTION' ? 'Menunggu pelaksanaan fisik Gudang' : workflowStateLabel(result.state);
  emit('saved', 'Tindakan tersimpan. ' + status + ' · versi ' + result.version + '.');
  resetForm();
  void props.refresh();
}, () => props.report.id + '|' + props.returns);

function submit() {
  inputError.value = '';
  if ((!mayDecide.value && !returnStep.value) || mutation.stale.value || !reason.value.trim() || !evidenceIds.value.length) return;
  const path = '/damage-reports/' + props.report.id;
  const common = { reason: reason.value.trim(), evidence_ids: [...evidenceIds.value] };
  if (mayDecide.value) {
    if (!option.value || !confirmation.value.trim() || !quantityInRange(quantity.value, props.report.damaged_quantity)) {
      inputError.value = 'Pilih keputusan, isi rujukan konfirmasi, dan masukkan jumlah positif dalam batas jumlah rusak.';
      return;
    }
    void mutation.submit({ path: path + '/dispositions', body: { ...common, expected_version: props.report.version, option: option.value,
      quantity: quantity.value, uom: props.report.uom, supplier_confirmation_ref: confirmation.value.trim(), due_at: toWibInstant(dueDate.value) },
      confirmation: 'Simpan keputusan ' + optionLabels[option.value] + '? Gudang akan menindaklanjuti pelaksanaan fisik.' });
    return;
  }
  const step = returnStep.value;
  const occurredAt = toWibInstant(date.value);
  if (!step || !occurredAt || !decision.value) return;
  if (step === 'REGISTER') {
    if (!reference.value.trim()) return;
    void mutation.submit({ path: path + '/return', body: { ...common, expected_version: props.report.version,
      decision_version: decision.value.version, occurred_at: occurredAt, erp_reference: reference.value.trim(),
      quantity: decision.value.quantity, uom: decision.value.uom },
      confirmation: 'Catat pengembalian yang memiliki rujukan resmi ini?' });
  } else if (track.value) {
    void mutation.submit({ path: path + '/return/' + track.value.id + '/actions', body: { ...common, state: step,
      expected_version: track.value.version, occurred_at: occurredAt }, confirmation: returnActions[step] + '?' });
  }
}
</script>

<template>
  <section class="space-y-4">
    <ContentState v-if="supplierCase.loading.value" state="loading" message="Memuat penanggung jawab dan tindakan kasus…" />
    <ContentState v-else-if="supplierCase.error.value" state="error" :message="supplierCase.error.value" retry-label="Muat ulang kasus" @retry="supplierCase.load" />
    <p v-if="returns && track?.state === 'CONFIRMED'" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">Menunggu pelaksanaan fisik dicatat oleh Gudang.</p>
    <p v-if="returns && track?.state === 'AWAITING_VERIFICATION'" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">Menunggu verifikasi fisik oleh Gudang.</p>
    <p v-if="returns && track?.state === 'CLOSED'" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">Pengembalian sudah ditutup pada versi {{ track.version }}.</p>
    <p v-if="returns && decision?.option !== 'RETURN'" class="text-siris-muted">Keputusan aktif belum menetapkan pengembalian barang.</p>
    <p v-if="!returns && decision && !mayDecide" class="text-siris-muted">
      Keputusan aktif {{ DISPOSITIONS[decision.option] }} · versi {{ decision.version }}. Pantau pelaksanaan dan hasil verifikasi pada riwayat laporan.
    </p>
    <p v-if="supplierCase.data.value?.assignee_id" class="text-sm">
      Penanggung jawab {{ shortId('USR', supplierCase.data.value.assignee_id) }} · target {{ formatDateTime(supplierCase.data.value.due_at) }}.
    </p>

    <template v-if="canUseEvidence">
      <WorkflowEvidencePanel :key="report.case_id" v-model="evidenceIds" :target="{ case_id: report.case_id }"
        :receipt-id="report.receipt_id" :editable="mayDecide || !!returnStep" :disabled="mutation.pending.value || mutation.unconfirmed.value || mutation.stale.value" />
      <form v-if="mayDecide || returnStep" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6" @submit.prevent="submit">
        <h2 class="text-lg font-semibold text-siris-ink">{{ returnStep ? returnActions[returnStep] : decision ? 'Revisi keputusan penanganan barang' : 'Catat keputusan penanganan barang' }}</h2>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 sm:grid-cols-2">
          <template v-if="mayDecide">
            <label class="grid gap-1 text-sm text-siris-ink">Keputusan
              <select v-model="option" required class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
                <option value="">Pilih keputusan</option>
                <option v-for="(label, value) in optionLabels" :key="value" :value="value">{{ label }}</option>
              </select>
            </label>
            <label class="grid gap-1 text-sm text-siris-ink">Jumlah keputusan ({{ report.uom }})
              <input v-model.trim="quantity" required inputmode="decimal" maxlength="21" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
            </label>
            <label class="grid gap-1 text-sm text-siris-ink">Nomor atau bukti konfirmasi pemasok
              <input v-model.trim="confirmation" required maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
            </label>
            <label class="grid gap-1 text-sm text-siris-ink">Target tindak lanjut (WIB, opsional)
              <input v-model="dueDate" type="datetime-local" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
            </label>
          </template>
          <template v-else>
            <label v-if="returnStep === 'REGISTER'" class="grid gap-1 text-sm text-siris-ink">Nomor dokumen pengembalian di Erasoft
              <input v-model.trim="reference" required maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
            </label>
            <label class="grid gap-1 text-sm text-siris-ink">{{ returnStep === 'SENT' ? 'Waktu pengiriman' : returnStep === 'CONFIRMED' ? 'Waktu konfirmasi pemasok' : 'Waktu pencatatan tindakan' }} (WIB)
              <input v-model="date" required type="datetime-local" step="1" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
            </label>
            <p>Jumlah pengembalian sesuai keputusan versi {{ decision?.version }} · {{ formatQuantity(decision?.quantity, decision?.uom) }}</p>
          </template>
          <label class="grid gap-1 text-sm text-siris-ink sm:col-span-2">Alasan dan catatan {{ returns ? 'pengembalian' : 'keputusan' }}
            <textarea v-model.trim="reason" required maxlength="500" rows="3" class="w-full rounded-md border border-siris-border bg-siris-card px-3 py-2 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary" />
          </label>
        </fieldset>
        <p v-if="inputError" role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink">{{ inputError }}</p>
        <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.unconfirmed.value || mutation.stale.value || !evidenceIds.length">
          {{ returnStep ? returnActions[returnStep] : 'Simpan keputusan' }}
        </BaseButton>
      </form>
    </template>

    <TableSection v-if="returns && decision?.option === 'RETURN' && supplierCase.data.value" title="Riwayat Tindakan Kasus Terkait Pengembalian"
      :has-next="returnHistory.length > visible" @next="visible += 25">
      <template #head><tr><th scope="col" class="p-3">Tindakan dan versi kasus</th><th scope="col" class="p-3">Waktu dan pelaku</th>
        <th scope="col" class="p-3">Alasan dan bukti</th></tr></template>
      <tr v-for="entry in returnHistory.slice(0, visible)" :key="entry.case_version">
        <th scope="row" class="p-3">{{ historyLabels[entry.action] }} · versi {{ entry.case_version }}</th>
        <td class="p-3">{{ formatDateTime(entry.occurred_at) }} · {{ shortId('USR', entry.actor_id) }}</td>
        <td class="p-3">{{ entry.reason ?? 'Belum tersedia' }}<span v-for="id in entry.evidence_ids" :key="id" class="block">{{ shortId('EV', id) }}</span></td>
      </tr>
      <tr v-if="!returnHistory.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada tindakan pengembalian atau verifikasi yang ditampilkan pada kasus ini.</td></tr>
    </TableSection>
    <p v-if="returns && track" class="text-sm text-siris-muted">Tanggal kirim dan waktu konfirmasi per tahap belum tersedia. Riwayat di atas menunjukkan waktu tindakan yang tersedia dari kasus.</p>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value"
      :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value"
      @click="mutation.reloadBasis(refresh)">Muat ulang keputusan dan status</BaseButton>
  </section>
</template>