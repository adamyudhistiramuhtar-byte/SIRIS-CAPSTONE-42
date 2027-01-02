<script setup lang="ts">
import { modeLabel } from '../../shared/display/navigation';
import { sessionStore } from '../../shared/session/session-context';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ManagementReportSnapshotDto, PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import InboundEvaluationFacts from '../../components/management/InboundEvaluationFacts.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { ManagementReport, ReportFilters, SavedManagementReport } from '../../shared/api/management-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { businessLabel, businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, formatNumber, formatScore, formatQuantity, formatSignedQuantity, shortId } from '../../shared/display/format';
import { metricLabel } from '../../shared/display/management';

const { route, warehouse, id, inScope, allowed } = useManagementContext();
const router = useRouter();
const path = '/management/reports';
type Kind = ReportFilters['kind'];
type Row = ManagementReportSnapshotDto & { filters: ReportFilters };
const savedKind = ref('');
const kind = ref<Kind>('SUPPLIER');
const from = ref('');
const to = ref('');
const asOf = ref('');
const supplier = ref('');
const item = ref('');
const po = ref('');
const status = ref('');
const cutoff = ref('');
const submitted = ref('');
const exportError = ref('');
const exporting = ref(false);
const visible = ref(25);
const list = useScopedCursorList<Row, PaginatedData<Row>>({
  path, filters: () => ({ kind: savedKind.value || undefined }), reset: () => { savedKind.value = ''; },
  key: (row) => row.id, error: (cause) => businessReadError(cause, 'laporan tersimpan'),
  canRead: () => allowed('dashboard.operational.read') && !id.value,
});
const preview = useScopedResource(['MANAGEMENT'], () => !id.value && inScope.value ? submitted.value || null : null, async (key, scope, signal) => {
  const filters = JSON.parse(key) as ReportFilters;
  const { data } = await apiClient.get<{ report: ManagementReport; fingerprint: string }>(path + '/preview', {
    params: { ...scope, ...filters }, signal, responseFormat: 'envelope',
  });
  if (data.report.warehouse_id !== scope.warehouse_id || data.report.mode !== scope.mode || data.report.kind !== filters.kind)
    throw new Error('Cakupan pratinjau berubah.');
  return { ...data, filters };
}, 'pratinjau laporan');
const stored = useScopedResource(['MANAGEMENT'], () => id.value, async (target, scope, signal) => {
  const { data } = await apiClient.get<SavedManagementReport>(path + '/' + encodeURIComponent(target), { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target || data.data.warehouse_id !== scope.warehouse_id || data.data.mode !== scope.mode) throw new Error('Cakupan laporan berubah.');
  return data;
}, 'detail laporan tersimpan');

const reads = useScopeRequests(() => { submitted.value = ''; exportError.value = ''; exporting.value = false; visible.value = 25; });
watch(() => route.fullPath, () => {
  reads.cancel('export');
  exportError.value = ''; exporting.value = false; visible.value = 25;
  if (!id.value) void list.load();
});
const report = computed(() => id.value ? stored.data.value?.data : preview.data.value?.report);
watch(report, () => { visible.value = 25; });
const snapshotFilters = computed(() => id.value ? stored.data.value?.filters : preview.data.value?.filters);
const typeNames: Record<Kind, string> = { SUPPLIER: 'Statistik Kinerja Pemasok', INVENTORY: 'Perbandingan Stok dan Persediaan' };
const statuses: Record<string, string> = {
  OPEN: 'Masih berjalan', FINAL: 'Sudah ditutup', OVERDUE: 'Terbuka lewat kebutuhan', LATE: 'Terlambat',
  SHORT: 'Jumlah kurang', OVER: 'Jumlah lebih', MATCH: 'Jumlah sesuai',
};
const mutation = useScopedMutation<ManagementReportSnapshotDto>('MANAGEMENT', (row) => {
  void router.push({ path: path + '/' + row.id, query: { warehouse_id: warehouse.value } });
}, () => route.fullPath);

function loadPreview() {
  const filters: ReportFilters = { kind: kind.value, from: from.value || undefined, to: to.value || undefined, as_of: asOf.value || undefined,
    ...(kind.value === 'INVENTORY' ? { cutoff_id: cutoff.value.trim() || undefined } : {
      supplier_code: supplier.value.trim() || undefined, item_code: item.value.trim() || undefined,
      po_ref: po.value.trim() || undefined, status: status.value || undefined,
    }) };
  const key = JSON.stringify(filters);
  if (key === submitted.value) void mutation.reloadBasis(preview.load);
  else { submitted.value = key; void mutation.reloadBasis(async () => {}); }
}
function save() {
  const basis = preview.data.value;
  if (!basis || !inScope.value || mutation.stale.value) return;
  void mutation.submit({ path, body: { ...basis.filters, preview_fingerprint: basis.fingerprint },
    confirmation: 'Simpan hasil pratinjau ini sebagai laporan simulasi yang dapat diekspor?' });
}
async function exportReport(format: 'CSV' | 'JSON') {
  const snapshot = stored.data.value;
  if (!warehouse.value || !snapshot || exporting.value || !allowed('dashboard.operational.read')) return;
  const request = reads.start('export');
  exporting.value = true;
  exportError.value = '';
  try {
    const file = await apiClient.getBlob(path + '/' + encodeURIComponent(snapshot.id) + '/export',
      { params: { warehouse_id: warehouse.value, mode: 'UJI', format }, signal: request.signal });
    if (!request.current()) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'siris-' + snapshot.report_kind.toLowerCase() + '.' + format.toLowerCase();
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) {
    if (request.current()) exportError.value = businessReadError(cause, 'ekspor laporan');
  } finally {
    if (request.current()) exporting.value = false;
  }
}
function metricValue(value: number | null, unit: string) {
  return value == null ? 'Belum dapat dihitung' : formatNumber(value) + (unit === 'PERCENT' ? '%' : unit === 'DAYS' ? ' hari' : '');
}
</script>

<template>
  <section class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Laporan berada di luar gudang aktif." />
    <template v-else>
      <RouterLink v-if="id" :to="{ path, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Kembali ke daftar laporan</RouterLink>
      <form v-else class="space-y-3 rounded-xl border border-siris-border p-4" @submit.prevent="loadPreview">
        <h2 class="font-bold">Pratinjau Laporan Operasional</h2>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="grid gap-1">Jenis laporan<select v-model="kind" class="rounded border p-2"><option value="SUPPLIER">Kinerja pemasok</option><option value="INVENTORY">Perbandingan stok dan persediaan</option></select></label>
          <label class="grid gap-1">Dari tanggal (WIB)<input v-model="from" type="date" class="rounded border p-2"></label>
          <label class="grid gap-1">Hingga tanggal (WIB)<input v-model="to" type="date" class="rounded border p-2"></label>
          <label class="grid gap-1">Tanggal acuan (WIB)<input v-model="asOf" type="date" class="rounded border p-2"></label>
          <template v-if="kind === 'SUPPLIER'">
            <label class="grid gap-1">Kode pemasok<input v-model.trim="supplier" maxlength="128" class="rounded border p-2"></label>
            <label class="grid gap-1">Kode barang<input v-model.trim="item" maxlength="128" class="rounded border p-2"></label>
            <label class="grid gap-1">Nomor PO<input v-model.trim="po" maxlength="128" class="rounded border p-2"></label>
            <label class="grid gap-1">Status pesanan<select v-model="status" class="rounded border p-2"><option value="">Semua status</option>
              <option v-for="(label, key) in statuses" :key="key" :value="key">{{ label }}</option></select></label>
          </template>
          <label v-else class="grid gap-1">Nomor periode stok (opsional)<input v-model.trim="cutoff" maxlength="36" class="rounded border p-2"></label>
        </fieldset>
        <BaseButton type="submit" :disabled="mutation.pending.value || mutation.unconfirmed.value" :loading="preview.loading.value">Muat pratinjau</BaseButton>
      </form>
      <ContentState v-if="exportError || preview.error.value || stored.error.value || list.error.value" state="error"
        :message="exportError || preview.error.value || stored.error.value || list.error.value" />
      <ContentState v-if="preview.loading.value || stored.loading.value || list.loading.value && !list.data.value" state="loading" message="Memuat cakupan laporan…" />
      <template v-if="report">
        <section class="space-y-2 rounded-xl border border-siris-border p-4">
          <h2 class="font-bold">{{ typeNames[report.kind] }} · {{ id ? 'Laporan tersimpan' : 'Pratinjau saat dimuat' }}</h2>
          <p>Gudang {{ sessionStore.activeWarehouse.value?.name ?? 'aktif' }} · {{ modeLabel(report.mode) }} · {{ formatDate(report.period.from) }} – {{ formatDate(report.period.to) }} WIB · acuan {{ formatDate(report.period.asOf) }}</p>
          <p v-if="stored.data.value">Data stok sistem dicatat {{ formatDateTime(stored.data.value.created_at) }}.</p>
          <p v-if="snapshotFilters" class="text-sm">
            <template v-if="report.kind === 'SUPPLIER'">
              Pemasok {{ snapshotFilters.supplier_code ?? 'semua' }} · barang {{ snapshotFilters.item_code ?? 'semua' }}
              · PO {{ snapshotFilters.po_ref ?? 'semua' }} · {{ snapshotFilters.status ? statuses[snapshotFilters.status] ?? 'Status belum diketahui' : 'semua status' }}
              · {{ report.policy ? 'Kebijakan versi ' + report.policy.version : 'Aturan penilaian yang berlaku belum tersedia' }}
            </template>
            <template v-else>Waktu acuan stok {{ snapshotFilters.cutoff_id ?? 'sesuai periode' }}.</template>
          </p>
          <div class="flex flex-wrap gap-3">
            <BaseButton v-if="!id" :loading="mutation.pending.value" :disabled="mutation.stale.value || mutation.unconfirmed.value" @click="save">Simpan laporan</BaseButton>
            <template v-else>
              <BaseButton variant="secondary" :disabled="exporting" @click="exportReport('CSV')">Unduh CSV</BaseButton>
              <BaseButton variant="secondary" :disabled="exporting" @click="exportReport('JSON')">Unduh JSON</BaseButton>
              <BaseButton variant="tertiary" @click="stored.load">Perbarui tampilan laporan</BaseButton>
              <span v-if="exporting" role="status">Menyiapkan unduhan…</span>
            </template>
          </div>
        </section>
        <template v-if="report.kind === 'SUPPLIER'">
          <p>Cakupan data sumber {{ report.population.source_count }} fakta pesanan masuk. Cakupan {{ businessLabel(report.population.source_coverage) }}.</p>
          <InboundEvaluationFacts :items="report.inbound_facts" />
          <TableSection title="Kinerja Pengiriman pada Laporan Pemasok">
            <template #head><tr><th scope="col" class="p-3">Indikator</th><th scope="col" class="p-3">Nilai</th><th scope="col" class="p-3">Jumlah yang memenuhi kriteria dan jumlah yang dinilai</th><th scope="col" class="p-3">Batas data</th></tr></template>
            <tr v-for="(metric, code) in report.metrics" :key="code"><th scope="row" class="p-3">{{ metricLabel(metric.metric ?? String(code)) }}</th>
              <td class="p-3">{{ metricValue(metric.value, metric.unit) }}</td><td class="p-3">{{ metric.numerator ?? '—' }} / {{ metric.denominator ?? '—' }}</td>
              <td class="p-3">{{ metric.unavailable_reason ? businessLabel(metric.unavailable_reason) : 'Sesuai cakupan data pengukuran' }}</td></tr>
          </TableSection>
          <TableSection title="Pemenuhan Jumlah per Pemasok, Barang, dan Satuan" :has-next="report.fill.length > visible" @next="visible += 25">
            <template #head><tr><th scope="col" class="p-3">Pemasok dan barang</th><th scope="col" class="p-3">Pemenuhan</th>
              <th scope="col" class="p-3">Jumlah diterima / rencana</th></tr></template>
            <tr v-for="line in report.fill.slice(0, visible)" :key="[line.group.supplier_code, line.group.material_code, line.group.uom].join('|')">
              <th scope="row" class="p-3">{{ line.group.supplier_code }} · {{ line.group.material_code }}</th><td class="p-3">{{ metricValue(line.value, line.unit) }}</td>
              <td class="p-3">{{ formatQuantity(line.numerator_exact ?? line.numerator, line.group.uom) }} / {{ formatQuantity(line.denominator_exact ?? line.denominator, line.group.uom) }}</td></tr>
            <tr v-if="!report.fill.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada kelompok jumlah yang memenuhi syarat.</td></tr>
          </TableSection>
          <TableSection title="Skor dan Perbandingan terhadap Target Pemasok" :has-next="report.scorecards.length > visible" @next="visible += 25">
            <template #head><tr><th scope="col" class="p-3">Kode pemasok</th><th scope="col" class="p-3">Skor / target (skala 0–1)</th><th scope="col" class="p-3">Capaian</th></tr></template>
            <tr v-for="row in report.scorecards.slice(0, visible)" :key="row.supplier_code"><th scope="row" class="p-3">{{ row.supplier_code }}</th>
              <td class="p-3">{{ formatScore(row.score) }} / {{ formatScore(row.target) }}</td>
              <td class="p-3">{{ row.below_target === true ? 'Di bawah target' : row.below_target === false ? 'Target tercapai' : businessLabel(row.unavailable_reason) }}</td></tr>
            <tr v-if="!report.scorecards.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada penilaian kinerja pada cakupan laporan ini.</td></tr>
          </TableSection>
        </template>
        <template v-else>
          <dl class="grid gap-3 sm:grid-cols-3">
            <div><dt>Akurasi Stok</dt><dd>{{ metricValue(report.summary.i_exact.value, report.summary.i_exact.unit) }} · {{ report.summary.i_exact.numerator ?? '—' }} / {{ report.summary.i_exact.denominator ?? '—' }}</dd></div>
            <div><dt>Cakupan Hitung Fisik</dt><dd>{{ metricValue(report.summary.i_cover.value, report.summary.i_cover.unit) }} · {{ report.summary.i_cover.numerator ?? '—' }} / {{ report.summary.i_cover.denominator ?? '—' }}</dd></div>
            <div><dt>Barang dengan selisih berulang</dt><dd>{{ report.summary.i_repeat.value ?? 'Belum dapat dihitung' }} · {{ report.summary.i_repeat.eligible_cutoffs }} waktu acuan stok dinilai</dd></div>
          </dl>
          <TableSection title="Selisih Stok Per Satuan pada Laporan Perbandingan stok">
            <template #head><tr><th scope="col" class="p-3">Satuan</th><th scope="col" class="p-3">Selisih akhir</th><th scope="col" class="p-3">Total selisih tanpa saling menghapus</th></tr></template>
            <tr v-for="row in report.summary.i_var.by_uom" :key="row.uom"><th scope="row" class="p-3">{{ row.uom }}</th>
              <td class="p-3">{{ formatSignedQuantity(row.signed_net, row.uom) }}</td><td class="p-3">{{ formatQuantity(row.absolute, row.uom) }}</td></tr>
            <tr v-if="!report.summary.i_var.by_uom.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada pasangan stok yang sebanding.</td></tr>
          </TableSection>
        </template>
        <TableSection v-if="stored.data.value?.findings.length" title="Temuan di Bawah Target dari Data stok sistem Ini">
          <template #head><tr><th scope="col" class="p-3">Pemasok</th><th scope="col" class="p-3">Versi aturan penilaian</th><th scope="col" class="p-3">Tindak lanjut</th></tr></template>
          <tr v-for="row in stored.data.value.findings" :key="row.id"><th scope="row" class="p-3">{{ row.supplier_code }}</th>
            <td class="p-3">{{ row.policy_version }}</td><td class="p-3">
              <RouterLink v-if="allowed('recommendation.assign')" :to="{ path: '/management/recommendations', query: { warehouse_id: warehouse, source_metric_ref: row.id } }"
                class="text-siris-primary underline">Siapkan penugasan</RouterLink><span v-else>Temuan tersimpan</span></td></tr>
        </TableSection>
      </template>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
      <template v-if="!id">
        <form class="flex items-end gap-3" @submit.prevent="list.load()">
          <label class="grid gap-1">Jenis laporan tersimpan<select v-model="savedKind" class="rounded border p-2"><option value="">Semua jenis</option>
            <option value="SUPPLIER">Kinerja pemasok</option><option value="INVENTORY">Perbandingan stok dan persediaan</option></select></label>
          <BaseButton type="submit" variant="secondary" :loading="list.loading.value">Muat riwayat</BaseButton>
        </form>
        <TableSection v-if="list.data.value" title="Riwayat Laporan Laporan Manajemen" :loading="list.loading.value" :has-next="!!list.cursor.value" @next="list.load(true)">
          <template #head><tr><th scope="col" class="p-3">Laporan dan jenis</th><th scope="col" class="p-3">Waktu disimpan</th><th scope="col" class="p-3">Periode / tanggal acuan</th></tr></template>
          <tr v-for="row in list.data.value.items" :key="row.id"><th scope="row" class="p-3">
            <RouterLink :to="{ path: path + '/' + row.id, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">{{ typeNames[row.report_kind] }} · {{ shortId('LAP', row.id) }}</RouterLink></th>
            <td class="p-3">{{ formatDateTime(row.created_at) }}</td><td class="p-3">{{ formatDate(row.filters.from) }} – {{ formatDate(row.filters.to) }} / {{ formatDate(row.filters.as_of) }}</td></tr>
          <tr v-if="!list.data.value.items.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada laporan tersimpan pada filter ini.</td></tr>
        </TableSection>
        <p class="text-sm text-siris-muted">Riwayat kasus dan tugas tersedia melalui menu pemantauan dan penugasan. Unduh laporan tersimpan mendukung laporan pemasok dan persediaan.</p>
      </template>
    </template>
  </section>
</template>
