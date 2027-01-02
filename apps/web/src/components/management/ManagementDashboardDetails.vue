<script setup lang="ts">
import { computed } from 'vue';
import type { CorrectionListItemDto, SupplierScorecardDto } from '@siris/contracts';
import ContentState from '../patterns/ContentState.vue';
import TableSection from '../patterns/TableSection.vue';
import { apiClient } from '../../shared/api/client';
import type { KpiPolicy } from '../../shared/api/management-contracts';
import type { DashboardDto } from '../../shared/api/phase10-contracts';
import type { RecommendationRow } from '../../shared/api/purchasing-contracts';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { formatDate, formatDateTime, formatNumber, formatScore, formatQuantity, formatSignedQuantity, shortId, workflowStateLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ dashboard: Exclude<DashboardDto, { role: 'PRODUCTION' }>; supplierCode: string }>();
const allow = sessionStore.hasPermission;
const key = computed(() => sessionStore.state.activeWarehouseId === props.dashboard.warehouse_id ? props.dashboard.refreshed_at : null);
const pending = useScopedResource(['MANAGEMENT'], () => allow('revision.approve') ? key.value : null, async (_, scope, signal) => {
  const { data } = await apiClient.get<{ items: CorrectionListItemDto[] }>('/corrections', {
    params: { ...scope, view: 'review', state: 'REQUESTED', limit: 5 }, signal, responseFormat: 'envelope',
  });
  return data.items.filter((entry) => entry.warehouse_id === scope.warehouse_id);
}, 'antrean verifikasi koreksi');
const policies = useScopedResource(['MANAGEMENT'], () => allow('kpi.config.approve') ? key.value : null, async (_, scope, signal) => {
  const { data } = await apiClient.get<{ items: KpiPolicy[] }>('/management/kpi-policies', {
    params: { ...scope, limit: 25 }, signal, responseFormat: 'envelope',
  });
  return data.items.filter((entry) => entry.warehouse_id === scope.warehouse_id && entry.decision === null &&
    entry.maker_id !== sessionStore.state.accountId).slice(0, 5);
}, 'usulan pengaturan penilaian');
const tasks = useScopedResource(['MANAGEMENT'], () => allow('recommendation.verify') ? key.value : null, async (_, scope, signal) => {
  const { data } = await apiClient.get<{ items: RecommendationRow[] }>('/recommendations', {
    params: { ...scope, state: 'AWAITING_REVIEW', limit: 10 }, signal, responseFormat: 'envelope',
  });
  return data.items.filter((entry) => entry.assigned_by !== sessionStore.state.accountId && entry.assigned_to !== sessionStore.state.accountId).slice(0, 5);
}, 'hasil penugasan yang menunggu peninjauan');
const score = useScopedResource(['MANAGEMENT'], () => allow('supplier.metrics.read') ? key.value : null, async (_, scope, signal) => {
  const { period } = props.dashboard;
  const { data } = await apiClient.get<{ items: SupplierScorecardDto[] }>('/analytics/scorecards', {
    params: { ...scope, as_of: period.asOf, from: period.from, to: period.to, supplier_code: props.supplierCode || undefined },
    signal, responseFormat: 'envelope',
  });
  return data.items.filter((item) => item.below_target === true).slice(0, 5);
}, 'pemasok yang berada di bawah target');
const links = computed(() => ({ warehouse_id: props.dashboard.warehouse_id, from: props.dashboard.period.from,
  to: props.dashboard.period.to, as_of: props.dashboard.period.asOf, supplier_code: props.supplierCode || undefined }));
</script>

<template>
  <section class="space-y-4">
    <section class="space-y-2 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <h2 class="text-lg font-semibold text-siris-ink">Pilih Tindak Lanjut dari Kondisi Operasional</h2>
      <div class="flex flex-wrap gap-3">
        <RouterLink v-if="allow('supplier.metrics.read')" :to="{ path: '/management/inbound', query: links }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Evaluasi penyimpangan pengiriman</RouterLink>
        <RouterLink v-if="allow('reconciliation.summary.read')" :to="{ path: '/inventory/history', query: links }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Telusuri hasil perbandingan stok</RouterLink>
        <RouterLink v-if="allow('reconciliation.summary.read')" :to="{ path: '/management/discrepancies', query: { warehouse_id: dashboard.warehouse_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Pantau selisih stok</RouterLink>
        <RouterLink v-if="allow('dashboard.operational.read')" :to="{ path: '/management/cases', query: { warehouse_id: dashboard.warehouse_id, issue: 'DAMAGE' } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Pantau kasus kerusakan dan pengembalian</RouterLink>
        <RouterLink v-if="allow('dashboard.operational.read')" :to="{ path: '/management/recommendations', query: { warehouse_id: dashboard.warehouse_id, state: 'OPEN' } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Tugas yang menunggu pengerjaan</RouterLink>
        <RouterLink v-if="allow('recommendation.verify')" :to="{ path: '/management/recommendations', query: { warehouse_id: dashboard.warehouse_id, state: 'AWAITING_REVIEW' } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Hasil tugas menunggu pemeriksaan</RouterLink>
        <RouterLink v-if="allow('revision.approve')" :to="{ path: '/management/corrections', query: { warehouse_id: dashboard.warehouse_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Antrean koreksi data</RouterLink>
        <RouterLink v-if="allow('notification.own.read')" to="/notifications" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Notifikasi</RouterLink>
      </div>
    </section>
    <section v-if="dashboard.inventory" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <h2 class="text-lg font-semibold text-siris-ink">Selisih Stok dan Kecocokan Hasil Hitung</h2>
      <p>Barang dengan selisih berulang {{ dashboard.inventory.metrics.i_repeat?.value ?? 'Belum dapat dihitung' }}.
        <span v-if="dashboard.inventory.metrics.i_repeat">{{ dashboard.inventory.metrics.i_repeat.eligible_cutoffs }} waktu acuan stok memenuhi syarat pembandingan.</span></p>
      <TableSection title="Selisih Stok per Satuan">
        <template #head><tr><th scope="col" class="p-3">Satuan</th><th scope="col" class="p-3">Selisih akhir</th><th scope="col" class="p-3">Total selisih tanpa saling menghapus</th></tr></template>
        <tr v-for="row in dashboard.inventory.metrics.i_var?.by_uom ?? []" :key="row.uom">
          <th scope="row" class="p-3">{{ row.uom }}</th><td class="p-3">{{ formatSignedQuantity(row.signed_net, row.uom) }}</td>
          <td class="p-3">{{ formatQuantity(row.absolute, row.uom) }}</td></tr>
        <tr v-if="!dashboard.inventory.metrics.i_var?.by_uom.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada selisih yang dapat dihitung pada cakupan ini.</td></tr>
      </TableSection>
    </section>
    <section v-if="dashboard.supplier" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <h2 class="text-lg font-semibold text-siris-ink">Pencapaian Pemasok dan Prioritas Evaluasi</h2>
      <p>Rata-rata lama pengiriman sejak pesanan dilepas
        {{ dashboard.supplier.metrics.s_lead.value == null ? 'belum tersedia' : formatNumber(dashboard.supplier.metrics.s_lead.value) + ' hari' }}.
        <span v-if="dashboard.supplier.metrics.s_lead.denominator != null">{{ dashboard.supplier.metrics.s_lead.denominator }} penerimaan memenuhi syarat.</span></p>
      <p>Perubahan jadwal pengiriman {{ dashboard.supplier.metrics.s_change.value ?? 'belum dapat dihitung' }} ·
        {{ dashboard.supplier.policy ? 'Aturan penilaian versi ' + dashboard.supplier.policy.version + ', target skor ' + formatScore(dashboard.supplier.policy.target) : 'Aturan penilaian yang berlaku belum tersedia' }}.</p>
      <p class="text-sm">Pemenuhan jumlah dievaluasi per pemasok, barang, dan satuan.</p>
      <RouterLink :to="{ path: '/inbound/metrics', query: links }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Lihat pemenuhan pesanan dan dasar penilaian</RouterLink>
      <RouterLink :to="{ path: '/management/scorecards', query: links }" class="ml-3 font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Lihat penilaian kinerja pemasok</RouterLink>
      <ContentState v-if="score.loading.value" state="loading" message="Memuat pemasok yang memerlukan evaluasi…" />
      <ContentState v-if="score.error.value" state="error" :message="score.error.value" retry-label="Muat ulang penilaian kinerja" @retry="score.load" />
      <TableSection v-if="score.data.value" title="Pemasok di Bawah Target Periode Ini">
        <template #head><tr><th scope="col" class="p-3">Pemasok</th><th scope="col" class="p-3">Skor / target (skala 0–1)</th><th scope="col" class="p-3">Versi aturan penilaian</th></tr></template>
        <tr v-for="row in score.data.value" :key="row.supplier_code">
          <th scope="row" class="p-3"><RouterLink :to="{ path: '/management/scorecards', query: { ...links, supplier_code: row.supplier_code } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ row.supplier_code }}</RouterLink></th>
          <td class="p-3">{{ formatScore(row.score) }} / {{ formatScore(row.target) }}</td><td class="p-3">{{ row.policy_version }}</td>
        </tr>
        <tr v-if="!score.data.value.length"><td colspan="3" class="p-3 text-siris-muted">Tidak ada pemasok yang ditandai di bawah target pada hasil evaluasi yang tersedia.</td></tr>
      </TableSection>
    </section>

    <ContentState v-if="pending.error.value || tasks.error.value || policies.error.value" state="error" :message="pending.error.value || tasks.error.value || policies.error.value" />
    <ContentState v-if="pending.loading.value || tasks.loading.value || policies.loading.value" state="loading" message="Memuat keputusan yang menunggu tindakan…" />
    <TableSection v-if="pending.data.value || tasks.data.value || policies.data.value" title="Menunggu Pemeriksaan Anda">
      <template #head><tr><th scope="col" class="p-3">Keputusan</th><th scope="col" class="p-3">Rujukan yang dapat dibuka</th><th scope="col" class="p-3">Waktu atau target</th></tr></template>
      <tr v-for="row in pending.data.value ?? []" :key="'correction-' + row.id"><th scope="row" class="p-3">Koreksi data</th>
        <td class="p-3"><RouterLink :to="{ path: '/management/corrections/' + row.id, query: { warehouse_id: dashboard.warehouse_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ row.source_reference }}</RouterLink></td>
        <td class="p-3">{{ formatDateTime(row.created_at) }}</td></tr>
      <tr v-for="row in tasks.data.value ?? []" :key="'task-' + row.id"><th scope="row" class="p-3">Hasil penugasan</th>
        <td class="p-3"><RouterLink :to="{ path: '/management/recommendations/' + row.id, query: { warehouse_id: dashboard.warehouse_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">{{ shortId('TGS', row.id) }}</RouterLink>
          · {{ workflowStateLabel(row.state) }}</td>
        <td class="p-3">{{ formatDateTime(row.due_at) }}</td></tr>
      <tr v-for="row in policies.data.value ?? []" :key="'policy-' + row.id"><th scope="row" class="p-3">Usulan pengaturan penilaian</th>
        <td class="p-3"><RouterLink :to="{ path: '/management/kpi-policies/' + row.id, query: { warehouse_id: dashboard.warehouse_id } }" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Versi {{ row.version }}</RouterLink></td>
        <td class="p-3">{{ formatDate(row.valid_from) }} – {{ formatDate(row.valid_to) }}</td></tr>
      <tr v-if="!pending.data.value?.length && !tasks.data.value?.length && !policies.data.value?.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada pengajuan yang perlu Anda periksa.</td></tr>
    </TableSection>
  </section>
</template>