<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import WorkflowEvidencePanel from '../../components/purchasing/WorkflowEvidencePanel.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { readAvailableOrder, readPurchasingCase, readPurchasingDamage } from '../../shared/api/purchasing-read';
import type { SupplierAction, SupplierCaseRow, SupplierChannel } from '../../shared/api/purchasing-contracts';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { formatDate, formatDateTime, formatQuantity, formatSignedQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { SUPPLIER_ACTIONS, SUPPLIER_CHANNELS, SUPPLIER_HISTORY, SUPPLIER_ISSUES } from '../../shared/display/purchasing';
import { toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const inScope = computed(() => !route.query.warehouse_id || route.query.warehouse_id === warehouse.value);
const target = computed(() => inScope.value && typeof route.params.id === 'string' ? route.params.id : '');
const { data, loading, error, load } = useScopedResource(['PURCHASING'], () => target.value || null,
  readPurchasingCase, 'tindak lanjut pemasok',
);
const order = useScopedResource(['PURCHASING'], () => {
  if (!data.value || !sessionStore.hasPermission('inbound.read')) return null;
  if (data.value.inbound_id) return 'inbound|' + data.value.inbound_id;
  return data.value.damage_report_id ? 'damage|' + data.value.damage_report_id : null;
}, async (key, scope, signal) => {
  const [kind, id] = key.split('|');
  const inboundId = kind === 'damage' ? (await readPurchasingDamage(id, scope, signal)).inbound_id : id;
  return readAvailableOrder(inboundId, scope, signal);
}, 'pesanan sumber kasus');
const actions = computed<SupplierAction[]>(() => {
  const item = data.value;
  if (!item || !sessionStore.hasPermission('case.supplier_follow_up')) return [];
  const available: SupplierAction[] = [];
  if (item.available_actions.assign) available.push('ASSIGN');
  if (item.available_actions.contact) available.push('CONTACT');
  if (item.issue === 'DAMAGE' || !item.available_actions.follow_up) return available;
  if (item.state === 'INVESTIGATING') available.push('REQUEST_RESPONSE', 'START_RESOLUTION');
  if (item.state === 'WAITING_RESPONSE') available.push('RESUME', 'START_RESOLUTION');
  if (item.state === 'IN_RESOLUTION') available.push('SUBMIT_REVIEW');
  return available;
});
const choice = ref<SupplierAction | ''>('');
const reason = ref('');
const assignee = ref('');
const targetDate = ref('');
const contactDate = ref('');
const contactRef = ref('');
const contactSummary = ref('');
const channel = ref<SupplierChannel>('PHONE');
const reviewLane = ref<'PHYSICAL' | 'EVALUATION' | ''>('');
const evidenceIds = ref<string[]>([]);
const evidenceAction = computed(() => choice.value === 'CONTACT' || choice.value === 'SUBMIT_REVIEW');
const mayEditEvidence = computed(() => !!choice.value && actions.value.includes(choice.value) && evidenceAction.value);
const mayReadEvidence = computed(() => {
  const item = data.value;
  const actor = sessionStore.state.accountId;
  return !!(item && actor && sessionStore.hasPermission('case.supplier_follow_up') &&
    (item.issue === 'DAMAGE' ? !item.assignee_id || item.assignee_id === actor : item.owner_id === actor || item.assignee_id === actor));
});
const saved = ref('');
useScopeRequests(() => { saved.value = ''; evidenceIds.value = []; });
watch(target, () => { saved.value = ''; });
watch(choice, () => { evidenceIds.value = []; });
const visible = ref(40);
watch(data, () => {
  choice.value = ''; reason.value = ''; assignee.value = ''; targetDate.value = ''; contactDate.value = '';
  contactRef.value = ''; contactSummary.value = ''; channel.value = 'PHONE'; reviewLane.value = ''; evidenceIds.value = []; visible.value = 40;
});
const mutation = useScopedMutation<SupplierCaseRow>('PURCHASING', (result) => {
  saved.value = 'Tindakan tersimpan. Status kasus ' + workflowStateLabel(result.state) + '.';
  void load();
}, () => target.value);
function submit() {
  const item = data.value;
  const action = choice.value;
  if (!item || !action || !actions.value.includes(action) || !reason.value.trim() || mutation.stale.value) return;
  const occurred = toWibInstant(contactDate.value);
  if (action === 'CONTACT' && (!occurred || !contactSummary.value.trim())) return;
  if (action === 'SUBMIT_REVIEW' && (!reviewLane.value || !evidenceIds.value.length)) return;
  const assigneeId = assignee.value.trim() || sessionStore.state.accountId;
  if (action === 'ASSIGN' && !assigneeId) return;
  void mutation.submit({
    path: '/supplier-cases/' + item.id + '/actions',
    body: {
      action, expected_version: item.version, reason: reason.value.trim(),
      ...(action === 'ASSIGN' ? { assignee_id: assigneeId, due_at: toWibInstant(targetDate.value) } : {}),
      ...(action === 'CONTACT' ? { channel: channel.value, occurred_at: occurred, supplier_reference: contactRef.value.trim() || undefined,
        summary: contactSummary.value.trim(), ...(evidenceIds.value.length ? { evidence_ids: [...evidenceIds.value] } : {}) } : {}),
      ...(action === 'SUBMIT_REVIEW' ? { review_lane: reviewLane.value, evidence_ids: [...evidenceIds.value] } : {}),
    },
    confirmation: SUPPLIER_ACTIONS[action] + ' pada kasus versi ' + item.version + '?',
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/purchasing/supplier-cases" class="font-semibold text-siris-primary underline">Kembali ke antrean masalah pemasok</RouterLink>
    <ContentState v-if="!inScope" state="forbidden" message="Kasus tertaut berasal dari gudang lain." />
    <ContentState v-else-if="loading" state="loading" message="Memuat status kasus dan riwayat komunikasi…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <template v-if="data">
      <section class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">{{ SUPPLIER_ISSUES[data.issue] }} · {{ shortId('KAS', data.id) }}</h2>
        <dl class="grid gap-3 sm:grid-cols-3">
          <div><dt class="text-siris-muted">Status dan versi kasus</dt><dd>{{ workflowStateLabel(data.state) }} · versi {{ data.version }}</dd></div>
          <div><dt class="text-siris-muted">Penanggung jawab</dt><dd>{{ data.assignee_id ? shortId('USR', data.assignee_id) : 'Belum ditetapkan' }}</dd></div>
          <div><dt class="text-siris-muted">Target tindak lanjut (WIB)</dt><dd>{{ formatDateTime(data.due_at) }}</dd></div>
          <div><dt class="text-siris-muted">Penanggung jawab utama</dt><dd>{{ shortId('USR', data.owner_id) }}</dd></div>
        </dl>
        <div class="flex flex-wrap gap-3">
          <RouterLink v-if="data.inbound_id" :to="{ path: '/inbound/orders/' + data.inbound_id, query: { warehouse_id: warehouse } }"
            class="text-siris-primary underline">Buka pesanan sumber</RouterLink>
          <RouterLink v-if="data.damage_report_id" :to="{ path: '/purchasing/damage-reports/' + data.damage_report_id, query: { warehouse_id: warehouse } }"
            class="text-siris-primary underline">Buka laporan kerusakan dan keputusan penanganan</RouterLink>
          <RouterLink v-if="sessionStore.hasPermission('audit.operational.read')" :to="{ path: '/audit', query: { entity_type: 'CASE', entity_id: data.id, warehouse_id: warehouse } }"
            class="text-siris-primary underline">Telusuri riwayat penanganan</RouterLink>
        </div>
      </section>
      <ContentState v-if="order.loading.value" state="loading" message="Memuat pesanan dan penerimaan sumber…" />
      <ContentState v-else-if="order.error.value" state="error" :message="order.error.value" retry-label="Muat ulang sumber" @retry="order.load" />
      <section v-else-if="order.data.value" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4">
        <h2 class="font-bold">Pesanan dan Penerimaan Sumber</h2>
        <p>{{ order.data.value.po_ref ?? order.data.value.source_ref }} · {{ order.data.value.material_code }} {{ order.data.value.material_name }} ·
          {{ order.data.value.supplier_name ?? order.data.value.supplier_code ?? 'Pemasok belum tercatat' }}</p>
        <dl class="grid gap-3 sm:grid-cols-3">
          <div><dt>Tanggal pemesanan</dt><dd>{{ formatDate(order.data.value.order_date) }}</dd></div>
          <div><dt>Batas waktu barang dibutuhkan</dt><dd>{{ formatDate(order.data.value.requested_date) }}</dd></div>
          <div><dt>Jadwal awal / jadwal berlaku</dt><dd>{{ formatDate(order.data.value.initial_promised_date) }} / {{ formatDate(order.data.value.effective_promised_date) }}</dd></div>
          <div><dt>Penerimaan terakhir</dt><dd>{{ formatDateTime(order.data.value.last_observed_receipt_at) }}</dd></div>
          <div><dt>Jumlah rencana / diterima</dt><dd>{{ formatQuantity(order.data.value.expected_quantity, order.data.value.uom) }} /
            {{ formatQuantity(order.data.value.observed_received_quantity, order.data.value.uom) }}</dd></div>
          <div><dt>Selisih jumlah</dt><dd>{{ formatSignedQuantity(order.data.value.variance, order.data.value.uom) }}</dd></div>
        </dl>
      </section>
      <ContentState v-else state="unavailable" message="Detail pesanan sumber belum tersedia dalam cakupan ini." />
      <TableSection title="Riwayat Tindakan dan Komunikasi Pemasok" :has-next="data.actions.length > visible" @next="visible += 40">
        <template #head><tr><th scope="col" class="p-3">Tindakan dan versi</th><th scope="col" class="p-3">Waktu dan pelaku</th>
          <th scope="col" class="p-3">Alasan dan catatan komunikasi</th><th scope="col" class="p-3">Rujukan konfirmasi dan bukti</th></tr></template>
        <tr v-for="entry in data.actions.slice(0, visible)" :key="entry.case_version">
          <th scope="row" class="p-3">{{ SUPPLIER_HISTORY[entry.action] ?? workflowStateLabel(entry.action) }} · versi {{ entry.case_version }}</th>
          <td class="p-3">{{ formatDateTime(entry.occurred_at) }}<span class="block text-siris-muted">{{ shortId('USR', entry.actor_id) }}</span></td>
          <td class="p-3">{{ entry.reason ?? 'Belum tersedia' }}
            <p v-if="entry.channel">{{ SUPPLIER_CHANNELS[entry.channel] }} · {{ entry.summary }}</p>
            <p v-if="entry.review_lane">Jalur verifikasi {{ entry.review_lane === 'PHYSICAL' ? 'fisik Gudang' : 'evaluasi Manajemen' }}</p>
          </td>
          <td class="p-3">{{ entry.supplier_reference ?? 'Rujukan konfirmasi belum tercatat' }}
            <p v-for="evidence in entry.evidence_ids" :key="evidence" :title="evidence" class="text-sm">{{ shortId('EV', evidence) }}</p>
          </td>
        </tr>
        <tr v-if="!data.actions.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada tindakan tercatat.</td></tr>
      </TableSection>
      <p v-if="data.state === 'READY_FOR_REVIEW'" class="text-sm">Penyelesaian sudah diajukan dan menunggu reviewer berwenang.</p>
      <p v-if="saved" role="status">{{ saved }}</p>
      <WorkflowEvidencePanel v-if="mayReadEvidence" :key="data.id" v-model="evidenceIds" :target="{ case_id: data.id }"
        :editable="mayEditEvidence"
        :disabled="mutation.pending.value || mutation.unconfirmed.value || mutation.stale.value" />
      <form v-if="actions.length" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
        <h2 class="font-bold">Tindakan Pembelian</h2>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 sm:grid-cols-2">
          <label class="grid gap-1 font-semibold">Tindakan
            <select v-model="choice" required class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih tindakan</option><option v-for="action in actions" :key="action" :value="action">{{ SUPPLIER_ACTIONS[action] }}</option>
            </select>
          </label>
          <template v-if="choice === 'ASSIGN'">
            <label class="grid gap-1 font-semibold">ID akun Pembelian (kosong untuk diri sendiri)
              <input v-model="assignee" maxlength="36" class="min-h-9 rounded border border-siris-border px-2">
            </label>
            <label class="grid gap-1 font-semibold">Target tindak lanjut (WIB)
              <input v-model="targetDate" type="datetime-local" class="min-h-9 rounded border border-siris-border px-2">
            </label>
          </template>
          <template v-if="choice === 'CONTACT'">
            <p class="text-sm text-siris-muted sm:col-span-2">Catat komunikasi dengan pemasok yang sudah dilakukan. Tambahkan bukti pendukung dan rujukan konfirmasi bila tersedia.</p>
            <label class="grid gap-1 font-semibold">Saluran komunikasi
              <select v-model="channel" class="min-h-9 rounded border border-siris-border px-2">
                <option v-for="(label, code) in SUPPLIER_CHANNELS" :key="code" :value="code">{{ label }}</option>
              </select>
            </label>
            <label class="grid gap-1 font-semibold">Waktu komunikasi (WIB)
              <input v-model="contactDate" type="datetime-local" step="1" required class="min-h-9 rounded border border-siris-border px-2">
            </label>
            <label class="grid gap-1 font-semibold">Rujukan tanggapan atau konfirmasi (opsional)
              <input v-model="contactRef" maxlength="128" class="min-h-9 rounded border border-siris-border px-2">
            </label>
            <label class="grid gap-1 font-semibold sm:col-span-2">Ringkasan komunikasi
              <textarea v-model.trim="contactSummary" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
            </label>
          </template>
          <label v-if="choice === 'SUBMIT_REVIEW'" class="grid gap-1 font-semibold">Jenis verifikasi yang diperlukan
            <select v-model="reviewLane" required class="min-h-9 rounded border border-siris-border px-2">
              <option value="">Pilih jenis verifikasi</option><option value="PHYSICAL">Verifikasi fisik oleh Gudang</option>
              <option value="EVALUATION">Evaluasi oleh Manajemen</option>
            </select>
          </label>
          <label class="grid gap-1 font-semibold sm:col-span-2">Alasan tindakan
            <textarea v-model.trim="reason" required maxlength="500" rows="2" class="rounded border border-siris-border px-2" />
          </label>
        </fieldset>
        <BaseButton type="submit" :loading="mutation.pending.value"
          :disabled="!choice || mutation.stale.value || mutation.unconfirmed.value || (choice === 'SUBMIT_REVIEW' && !evidenceIds.length)">
          {{ choice === 'SUBMIT_REVIEW' ? 'Ajukan penyelesaian' : 'Simpan tindakan' }}
        </BaseButton>
      </form>
      <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value" @click="mutation.reloadBasis(load)">Muat ulang status kasus</BaseButton>
    </template>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
  </section>
</template>
