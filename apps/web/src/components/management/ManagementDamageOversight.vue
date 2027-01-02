<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { DamageEvidenceAssociation, ManagementDamageOversightDto } from '@siris/contracts';
import TableSection from '../patterns/TableSection.vue';
import WorkflowEvidencePanel from '../purchasing/WorkflowEvidencePanel.vue';
import { formatDate, formatDateTime, formatQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { SUPPLIER_HISTORY } from '../../shared/display/purchasing';
import { DAMAGE_STATES, DISPOSITIONS, RETURN_STATES } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ item: ManagementDamageOversightDto }>();
const report = computed(() => props.item.report);
const warehouse = computed(() => sessionStore.state.warehouses.find(({ id }) => id === report.value.warehouse_id)?.name ?? report.value.warehouse_id);
const scope = computed(() => ({ warehouse_id: report.value.warehouse_id }));
const can = sessionStore.hasPermission;
const evidenceSection = useId();
const evidenceIds = ref<string[]>([]);
const visibleActions = ref(25);
const visibleReturnEvents = ref(25);
const activityLabels = { ...SUPPLIER_HISTORY, PHYSICAL_VERIFICATION: 'Verifikasi fisik dicatat' } as Record<string, string>;
const activity = (code: string) => activityLabels[code] ?? workflowStateLabel(code);
const damageState = (state: string) => (DAMAGE_STATES as Record<string, string>)[state] ?? workflowStateLabel(state);
const dispositionLabels = { ...DISPOSITIONS, RETURN: 'Pengembalian barang', SEPARATE_STORAGE: 'Penyimpanan terpisah',
  REPLACEMENT: 'Penggantian barang', ADDITION: 'Penambahan barang' };
const channels: Record<string, string> = { EMAIL: 'Surel', PHONE: 'Telepon', MEETING: 'Pertemuan', OTHER: 'Lainnya' };
const activities = computed(() => new Map(props.item.case_actions.map((row) => [row.case_version, row.action])));
const evidenceLabels = computed(() => {
  const associations = new Map<string, string[]>();
  for (const link of props.item.evidence_associations) {
    let label: string;
    if (link.target_type === 'CASE_ACTION' && link.case_version !== null) {
      const action = activities.value.get(link.case_version);
      label = `${action ? activity(action) : 'Tindakan kasus'} · versi kasus ${link.case_version}`;
    } else if (link.target_type === 'VERIFICATION') label = 'Verifikasi ' + shortId('VRF', link.target_id);
    else if (link.target_type === 'RETURN') label = 'Pengembalian ' + shortId('RET', link.target_id);
    else label = link.target_type === 'DAMAGE_REPORT' ? 'Laporan kerusakan' : 'Masalah pemasok';
    const labels = associations.get(link.evidence_id) ?? [];
    if (!labels.includes(label)) labels.push(label);
    associations.set(link.evidence_id, labels);
  }
  return associations;
});
function evidenceFor(type: DamageEvidenceAssociation['target_type'], targetId: string, caseVersion?: number) {
  return props.item.evidence_associations.filter((link) => link.target_type === type && link.target_id === targetId &&
    (caseVersion === undefined || link.case_version === caseVersion)).map((link) => shortId('EV', link.evidence_id)).join(', ');
}
const returnHistory = computed(() => props.item.returns.flatMap((row) => row.actions.map((action) => ({ ...action, returnId: row.id, reference: row.erp_reference }))));
</script>

<template>
  <section class="space-y-5">
    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <h2 class="text-lg font-semibold text-siris-ink">Laporan Barang Rusak {{ shortId('LAP', report.id) }}</h2>
      <p>{{ damageState(report.state) }} · versi {{ report.version }} · {{ warehouse }} · simulasi</p>
      <dl class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Pemasok</dt><dd class="mt-1 font-medium text-siris-ink">{{ item.source?.supplier_code ?? 'Kode belum tersedia' }} · {{ item.source?.supplier_name ?? 'Nama belum tercatat' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Kode dan nama barang</dt><dd class="mt-1 font-medium text-siris-ink">{{ item.source?.material_code ?? 'Kode belum tersedia' }} · {{ item.source?.material_name ?? 'Nama belum tersedia' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Jumlah rusak dan diterima</dt><dd class="mt-1 font-medium text-siris-ink">{{ formatQuantity(report.damaged_quantity, report.uom) }} dari {{ formatQuantity(report.received_quantity, report.uom) }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Kondisi dan pemisahan barang</dt><dd class="mt-1 break-words font-medium text-siris-ink">{{ report.condition }} · {{ report.quarantine_reference ?? 'Nomor catatan pemisahan barang belum tercatat' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Pesanan dan baris</dt><dd class="mt-1 font-medium text-siris-ink">{{ report.source_ref }} · PO {{ item.source?.po_ref ?? 'belum tercatat' }} · baris {{ item.source?.line_ref ?? 'belum tercatat' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Tanggal pemesanan dan kebutuhan</dt><dd class="mt-1 font-medium text-siris-ink">{{ item.source?.order_date ? formatDate(item.source.order_date) : 'Pemesanan belum tercatat' }} · {{ item.source?.requested_date ? formatDate(item.source.requested_date) : 'Kebutuhan belum tersedia' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Penerimaan</dt><dd class="mt-1 font-medium text-siris-ink">{{ item.source?.receipt_ref ?? shortId('TRM', report.receipt_id) }} · {{ item.source?.received_at ? formatDateTime(item.source.received_at) : 'Waktu belum tersedia' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Pelapor dan waktu kejadian</dt><dd class="mt-1 font-medium text-siris-ink">{{ shortId('USR', report.reported_by) }} · {{ formatDateTime(report.occurred_at) }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Pembaruan laporan</dt><dd class="mt-1 font-medium text-siris-ink">{{ formatDateTime(report.updated_at) }}</dd></div>
      </dl>
      <p><span class="font-semibold">Kasus {{ shortId('KAS', item.case.id) }}</span> · {{ workflowStateLabel(item.case.state) }} · versi {{ item.case.version }}</p>
      <p>Pemilik {{ shortId('USR', item.case.owner_id) }} · penanggung jawab {{ item.case.assignee_id ? shortId('USR', item.case.assignee_id) : 'Belum ditugaskan' }} · target {{ item.case.due_at ? formatDateTime(item.case.due_at) : 'Belum dijadwalkan' }}</p>
      <p class="text-sm text-siris-muted">Pembaruan kasus {{ formatDateTime(item.case.updated_at) }}. Gunakan muat ulang untuk melihat catatan terbaru.</p>
      <div class="flex flex-wrap gap-3">
        <RouterLink v-if="can('supplier.metrics.read')" :to="{ path: '/management/inbound', query: { ...scope, inbound_id: report.inbound_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka evaluasi pesanan</RouterLink>
        <RouterLink v-if="can('recommendation.assign')" :to="{ path: '/management/recommendations', query: { ...scope, source_case_id: item.case.id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Siapkan penugasan dari kasus</RouterLink>
        <RouterLink v-if="can('audit.operational.read')" :to="{ path: '/audit', query: { ...scope, entity_type: 'CASE', entity_id: item.case.id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka riwayat penanganan</RouterLink>
        <a v-if="evidenceLabels.size" :href="'#' + evidenceSection" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka bukti dengan akses terbatas kasus</a>
      </div>
    </section>

    <TableSection title="Keputusan Penanganan Barang dan Konfirmasi Pemasok">
      <template #head><tr><th scope="col" class="p-3">Keputusan dan versi</th><th scope="col" class="p-3">Jumlah dan alasan</th>
        <th scope="col" class="p-3">Pengambil keputusan dan waktu</th><th scope="col" class="p-3">Konfirmasi dan target</th></tr></template>
      <tr v-for="row in item.dispositions" :key="row.version">
        <th scope="row" class="p-3">{{ dispositionLabels[row.option] }} · versi {{ row.version }}<span v-if="row.previous_version" class="block font-normal">Mengikuti versi {{ row.previous_version }}</span></th>
        <td class="p-3">{{ formatQuantity(row.quantity, row.uom) }}<span class="block break-words">{{ row.reason }}</span></td>
        <td class="p-3">{{ shortId('USR', row.decided_by) }} · {{ formatDateTime(row.effective_at) }}</td>
        <td class="p-3">{{ row.supplier_confirmation_ref }}<span class="block">Target {{ row.due_at ? formatDateTime(row.due_at) : 'belum dijadwalkan' }}</span></td>
      </tr>
      <tr v-if="!item.dispositions.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada keputusan penanganan barang untuk laporan ini.</td></tr>
    </TableSection>

    <TableSection title="Riwayat Verifikasi Fisik Gudang">
      <template #head><tr><th scope="col" class="p-3">Verifikasi dan pelaksanaan</th><th scope="col" class="p-3">Hasil, jumlah dan catatan</th>
        <th scope="col" class="p-3">Pemeriksa dan waktu verifikasi</th><th scope="col" class="p-3">Bukti verifikasi</th></tr></template>
      <tr v-for="row in item.verifications" :key="row.id">
        <th scope="row" class="p-3">{{ shortId('VRF', row.id) }}<span class="block font-normal">Versi keputusan penanganan {{ row.disposition_version }} · {{ row.execution_reference }} · {{ formatDateTime(row.executed_at) }}</span>
          <span v-if="row.return_id" class="block font-normal">{{ shortId('RET', row.return_id) }}</span></th>
        <td class="p-3">{{ damageState(row.outcome) }} · {{ formatQuantity(row.quantity, row.uom) }}<span class="block break-words">{{ row.reason }}</span>
          <span v-if="row.condition" class="block break-words">{{ row.condition }}</span></td>
        <td class="p-3">{{ shortId('USR', row.verifier_id) }} · {{ formatDateTime(row.verified_at) }}</td>
        <td class="p-3"><a v-if="evidenceFor('VERIFICATION', row.id)" :href="'#' + evidenceSection" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ evidenceFor('VERIFICATION', row.id) }}</a><span v-else>Belum ada bukti tertaut</span></td>
      </tr>
      <tr v-if="!item.verifications.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada hasil verifikasi fisik yang tercatat.</td></tr>
    </TableSection>

    <TableSection title="Pemantauan Pengembalian dan Waktu Kejadian yang Dicatat">
      <template #head><tr><th scope="col" class="p-3">Pengembalian dan rujukan Erasoft</th><th scope="col" class="p-3">Status, jumlah dan keputusan penanganan</th>
        <th scope="col" class="p-3">Pengiriman</th><th scope="col" class="p-3">Konfirmasi</th><th scope="col" class="p-3">Penutupan</th><th scope="col" class="p-3">Bukti pengembalian</th></tr></template>
      <tr v-for="row in item.returns" :key="row.id">
        <th scope="row" class="p-3">{{ row.erp_reference }}<span class="block font-normal">{{ shortId('RET', row.id) }} · versi {{ row.version }}</span></th>
        <td class="p-3">{{ RETURN_STATES[row.state] ?? workflowStateLabel(row.state) }} · {{ formatQuantity(row.quantity, row.uom) }}<span class="block">Versi keputusan penanganan {{ row.disposition_version }}</span></td>
        <td class="p-3">{{ row.sent_at ? formatDateTime(row.sent_at) : 'Belum tercatat' }}</td>
        <td class="p-3">{{ row.confirmed_at ? formatDateTime(row.confirmed_at) : 'Belum tercatat' }}</td>
        <td class="p-3">{{ row.closed_at ? formatDateTime(row.closed_at) : 'Belum tercatat' }}</td>
        <td class="p-3"><a v-if="evidenceFor('RETURN', row.id)" :href="'#' + evidenceSection" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ evidenceFor('RETURN', row.id) }}</a><span v-else>Belum ada bukti tertaut</span></td>
      </tr>
      <tr v-if="!item.returns.length"><td colspan="6" class="p-3 text-siris-muted">Belum ada pengembalian yang tercatat.</td></tr>
    </TableSection>
    <TableSection v-if="returnHistory.length" title="Riwayat Status Pengembalian" :has-next="returnHistory.length > visibleReturnEvents" @next="visibleReturnEvents += 25">
      <template #head><tr><th scope="col" class="p-3">Rujukan dan versi pengembalian</th><th scope="col" class="p-3">Status dan alasan</th><th scope="col" class="p-3">Waktu dan pelaku</th></tr></template>
      <tr v-for="row in returnHistory.slice(0, visibleReturnEvents)" :key="row.returnId + '-' + row.return_version">
        <th scope="row" class="p-3">{{ row.reference }} · versi {{ row.return_version }}</th>
        <td class="p-3">{{ RETURN_STATES[row.state] ?? workflowStateLabel(row.state) }}<span class="block break-words">{{ row.reason }}</span></td>
        <td class="p-3">{{ formatDateTime(row.occurred_at) }} · {{ shortId('USR', row.actor_id) }}</td>
      </tr>
    </TableSection>

    <TableSection title="Riwayat Komunikasi, Keputusan penanganan dan Tindakan Kasus" :has-next="item.case_actions.length > visibleActions" @next="visibleActions += 25">
      <template #head><tr><th scope="col" class="p-3">Tindakan dan versi kasus</th><th scope="col" class="p-3">Waktu dan pelaku</th>
        <th scope="col" class="p-3">Catatan dan rujukan pemasok</th><th scope="col" class="p-3">Bukti pada tindakan</th></tr></template>
      <tr v-for="row in item.case_actions.slice(0, visibleActions)" :key="row.case_version">
        <th scope="row" class="p-3">{{ activity(row.action) }} · versi {{ row.case_version }}</th>
        <td class="p-3">{{ formatDateTime(row.occurred_at) }} · {{ shortId('USR', row.actor_id) }}</td>
        <td class="p-3 break-words">{{ row.reason }}<span v-if="row.channel || row.contact_occurred_at" class="block">{{ row.channel ? channels[row.channel] ?? 'Cara lain' : 'Cara menghubungi belum tercatat' }} · {{ formatDateTime(row.contact_occurred_at) }}</span>
          <span v-if="row.summary" class="block">{{ row.summary }}</span><span v-if="row.supplier_reference" class="block">Rujukan pemasok {{ row.supplier_reference }}</span></td>
        <td class="p-3"><a v-if="evidenceFor('CASE_ACTION', item.case.id, row.case_version)" :href="'#' + evidenceSection" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ evidenceFor('CASE_ACTION', item.case.id, row.case_version) }}</a><span v-else>Belum ada bukti tertaut</span></td>
      </tr>
      <tr v-if="!item.case_actions.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada riwayat tindakan pada kasus ini.</td></tr>
    </TableSection>
    <TableSection title="Riwayat Revisi Laporan Kerusakan">
      <template #head><tr><th scope="col" class="p-3">Versi laporan</th><th scope="col" class="p-3">Jumlah, kondisi dan pemisahan barang</th><th scope="col" class="p-3">Alasan, kejadian dan pelaku</th></tr></template>
      <tr v-for="row in item.report_revisions" :key="row.revision">
        <th scope="row" class="p-3">Versi {{ row.revision }}</th><td class="p-3 break-words">{{ formatQuantity(row.damaged_quantity, report.uom) }} · {{ row.condition }}
          <span class="block">{{ row.quarantine_reference ?? 'Nomor catatan pemisahan barang belum tercatat' }}</span></td>
        <td class="p-3 break-words">{{ row.reason }}<span class="block">{{ formatDateTime(row.occurred_at) }} · {{ shortId('USR', row.actor_id) }}</span></td>
      </tr>
      <tr v-if="!item.report_revisions.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada catatan revisi laporan.</td></tr>
    </TableSection>
    <TableSection v-if="item.follow_up_tasks.length" title="Penugasan yang Terkait dengan Kasus">
      <template #head><tr><th scope="col" class="p-3">Nomor tugas</th><th scope="col" class="p-3">Penanggung jawab Pembelian</th><th scope="col" class="p-3">Status dan target</th></tr></template>
      <tr v-for="row in item.follow_up_tasks" :key="row.id">
        <th scope="row" class="p-3"><RouterLink v-if="can('dashboard.operational.read')" :to="{ path: '/management/recommendations/' + row.id, query: scope }"
          class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ shortId('TGS', row.id) }}</RouterLink><span v-else>{{ shortId('TGS', row.id) }}</span> · versi {{ row.version }}</th>
        <td class="p-3">{{ shortId('USR', row.assigned_to) }}</td><td class="p-3">{{ workflowStateLabel(row.state) }} · {{ row.due_at ? formatDateTime(row.due_at) : 'Belum dijadwalkan' }}</td>
      </tr>
    </TableSection>
    <div :id="evidenceSection">
      <WorkflowEvidencePanel v-model="evidenceIds" :target="{ case_id: item.case.id }" :receipt-id="report.receipt_id"
        :editable="false" :damage-associations="evidenceLabels" management />
    </div>
  </section>
</template>