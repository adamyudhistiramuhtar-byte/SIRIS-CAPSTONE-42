<script setup lang="ts">
import { computed, ref } from 'vue';
import BaseButton from '../components/primitives/BaseButton.vue';
import StatusBadge from '../components/primitives/StatusBadge.vue';
import ContentState from '../components/patterns/ContentState.vue';
import TableSection from '../components/patterns/TableSection.vue';
import { ApiClientError, apiClient } from '../shared/api/client';
import type { InboxDto, NotificationDto, NotificationReadDto } from '../shared/api/phase10-contracts';
import { useScopedCursorList } from '../shared/composables/useScopedCursorList';
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { businessReadError } from '../shared/display/business';
import { formatDateTime } from '../shared/display/format';
import { sessionStore } from '../shared/session/session-context';

const filter = ref<'all' | 'read' | 'unread'>('all');
const writing = ref<string | null>(null);
const writeError = ref('');
const requests = useScopeRequests(() => {
  writing.value = null;
  writeError.value = '';
});

const { data, loading, error, cursor, load } = useScopedCursorList<NotificationDto, InboxDto>({
  path: '/notifications',
  filters: () => ({ read: filter.value, limit: 30 }),
  reset: () => { filter.value = 'all'; },
  key: (notice) => notice.notification_id,
  error: (cause) => businessReadError(cause, 'notifikasi'),
  canRead: () => sessionStore.hasPermission('notification.own.read'),
});

const canMarkRead = computed(() => sessionStore.hasPermission('notification.own.mark_read'));
const targetLabels: Record<NotificationDto['target_type'], string> = {
  ADMIN_ACCOUNT: 'Administrasi akun',
  RECOMMENDATION: 'Rekomendasi tindak lanjut',
  KPI_POLICY: 'Kebijakan KPI pemasok',
  CORRECTION: 'Koreksi data',
  RECONCILIATION_RUN: 'Rekonsiliasi stok',
  DAMAGE_REPORT: 'Barang rusak',
  INBOUND_SUMMARY: 'Ringkasan penerimaan',
  DISCREPANCY_CASE: 'Selisih stok',
  SUPPLIER_CASE: 'Kasus pemasok',
  WORK_ORDER_REFERENCE: 'Referensi material WO',
  INBOUND_UPDATE: 'Pesanan masuk',
};

const actionLabels: Record<string, string> = {
  IMPORT_COMMIT_EXPECTED: 'Referensi pesanan masuk tersimpan',
  IMPORT_COMMIT_COMMITMENT: 'Janji pemasok tersimpan',
  IMPORT_COMMIT_RECEIVING: 'Penerimaan tersimpan',
  CORRECTION_REQUEST: 'Koreksi diajukan',
  CORRECTION_REVIEW: 'Keputusan koreksi tercatat',
  CORRECTION_CANCEL: 'Koreksi dibatalkan',
  CORRECTION_APPLY: 'Revisi hasil koreksi diterapkan',
  CORRECTION_RECOMPUTE: 'Hasil koreksi diperbarui',
  CASE_DAMAGE_REPORT: 'Kerusakan dilaporkan',
  CASE_DAMAGE_VERIFY: 'Hasil verifikasi kerusakan tersimpan',
  CASE_DISPOSITION_DECIDE: 'Purchasing menetapkan disposisi',
  CASE_DISPOSITION_EXECUTE: 'Disposisi dilaksanakan',
  CASE_RETURN_TRACK: 'Status retur diperbarui',
  CASE_CREATE: 'Kasus pemasok dibuka',
  CASE_ACTION: 'Tindak lanjut kasus tercatat',
  RECOMMENDATION_ASSIGN: 'Management memberi penugasan tindak lanjut',
  RECOMMENDATION_RESPOND: 'Pengerjaan penugasan diperbarui',
  RECOMMENDATION_VERIFY: 'Management mencatat hasil pemeriksaan penugasan',
  KPI_PROPOSE: 'Usulan kebijakan KPI menunggu pemeriksaan',
  KPI_DECIDE: 'Keputusan kebijakan KPI tersedia',
};

function noticeTitle(notice: NotificationDto): string {
  return actionLabels[notice.message_code] ?? `Pembaruan ${targetLabels[notice.target_type].toLocaleLowerCase('id-ID')}`;
}

function targetLink(notice: NotificationDto) {
  const allowed = sessionStore.hasPermission;
  const scoped = { warehouse_id: sessionStore.state.activeWarehouseId };
  if (sessionStore.state.role === 'MANAGEMENT') {
    if (notice.target_type === 'CORRECTION' && allowed('revision.approve')) return { path: '/management/corrections/' + notice.target_id, query: scoped };
    if (notice.target_type === 'RECOMMENDATION' && allowed('dashboard.operational.read')) return { path: '/management/recommendations/' + notice.target_id, query: scoped };
    if (notice.target_type === 'KPI_POLICY' && allowed('supplier.metrics.read')) return { path: '/management/kpi-policies/' + notice.target_id, query: scoped };
    if (notice.target_type === 'SUPPLIER_CASE' && allowed('dashboard.operational.read')) return { path: '/management/cases/' + notice.target_id, query: scoped };
    if (notice.target_type === 'DAMAGE_REPORT' && allowed('dashboard.operational.read')) return { path: '/management/cases/' + notice.target_id,
      query: { ...scoped, type: 'damage-report' } };
    if (notice.target_type === 'DISCREPANCY_CASE' && allowed('reconciliation.summary.read')) return { path: '/management/discrepancies/' + notice.target_id, query: scoped };
    if (notice.target_type === 'INBOUND_SUMMARY' && notice.message_code === 'CASE_DAMAGE_VERIFY' && allowed('dashboard.operational.read')) {
      return { path: '/management/cases', query: { ...scoped, issue: 'DAMAGE' } };
    }
    if (notice.target_type === 'INBOUND_SUMMARY' && allowed('supplier.metrics.read')) return { path: '/management/inbound', query: scoped };
  }
  if (sessionStore.state.role === 'PURCHASING') {
    if (notice.target_type === 'SUPPLIER_CASE' && allowed('case.read')) return { path: '/purchasing/supplier-cases/' + notice.target_id, query: scoped };
    if (notice.target_type === 'DAMAGE_REPORT' && allowed('case.read')) {
      const base = notice.message_code === 'CASE_RETURN_TRACK' ? '/purchasing/returns/' : '/purchasing/damage-reports/';
      return { path: base + notice.target_id, query: scoped };
    }
    if (notice.target_type === 'RECOMMENDATION' && allowed('recommendation.respond')) return { path: '/purchasing/recommendations/' + notice.target_id, query: scoped };
    if (notice.target_type === 'CORRECTION' && allowed('correction.request')) return { path: '/purchasing/corrections/' + notice.target_id, query: scoped };
    if (notice.target_type === 'INBOUND_UPDATE' && allowed('inbound.read')) return { path: '/inbound/orders', query: scoped };
  }
  if (sessionStore.state.role === 'WAREHOUSE') {
    if (notice.target_type === 'CORRECTION' && allowed('correction.request')) return { path: `/corrections/${notice.target_id}`, query: scoped };
    if (notice.target_type === 'DAMAGE_REPORT' && allowed('damage.report')) {
      const physical = ['CASE_DISPOSITION_DECIDE', 'CASE_DISPOSITION_EXECUTE', 'CASE_DAMAGE_VERIFY', 'CASE_RETURN_TRACK'].includes(notice.message_code);
      return { path: physical ? `/damage-reports/verification/${notice.target_id}` : `/damage-reports/${notice.target_id}`, query: scoped };
    }
    if (notice.target_type === 'DISCREPANCY_CASE' && allowed('case.read')) return { path: `/inventory/discrepancy-cases/${notice.target_id}`, query: scoped };
    if (notice.target_type === 'SUPPLIER_CASE' && allowed('case.read')) return { path: `/supplier-cases/${notice.target_id}`, query: scoped };
    if (notice.target_type === 'INBOUND_UPDATE' && allowed('inbound.read')) return { path: '/inbound/orders', query: scoped };
  }
  if (notice.target_type === 'RECONCILIATION_RUN' && allowed('reconciliation.summary.read')) {
    return { path: '/inventory/history', query: { run_id: notice.target_id, warehouse_id: sessionStore.state.activeWarehouseId } };
  }
  if (notice.target_type === 'WORK_ORDER_REFERENCE' && allowed('work_order.read')) {
    return { path: '/materials/work-orders', query: { ...scoped, source_record_id: notice.target_id } };
  }
  if (notice.target_type === 'INBOUND_UPDATE' && allowed('inbound.read')) return { path: '/inbound/history' };
  if (notice.target_type === 'INBOUND_SUMMARY' && allowed('dashboard.operational.read')) return { path: '/' };
  if (notice.target_type === 'ADMIN_ACCOUNT' && sessionStore.state.role === 'MANAGEMENT' &&
      allowed('account.manage', 'ADMINISTRATIVE')) return { path: '/management/administration/accounts' };
  return null;
}

const rows = computed(() => data.value?.items.map((notice) => ({ notice, target: targetLink(notice) })) ?? []);

async function markRead(notice: NotificationDto) {
  const warehouseId = sessionStore.state.activeWarehouseId;
  if (!warehouseId || !canMarkRead.value || writing.value || loading.value || notice.read_status === 'READ') return;
  const request = requests.start('mark-read');
  writing.value = notice.notification_id;
  writeError.value = '';
  try {
    await apiClient.post<NotificationReadDto>(`/notifications/${encodeURIComponent(notice.notification_id)}/read`, undefined, {
      params: { warehouse_id: warehouseId, mode: 'UJI' }, responseFormat: 'envelope', signal: request.signal,
    });
    if (request.current()) await load();
  } catch (cause) {
    if (!request.current()) return;
    writeError.value = cause instanceof ApiClientError && cause.outcome === 'unknown'
      ? 'Status baca belum terkonfirmasi. Muat ulang notifikasi untuk memeriksa hasilnya.'
      : businessReadError(cause, 'notifikasi');
  } finally {
    if (request.current()) writing.value = null;
  }
}
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-wrap items-end gap-3">
      <label class="grid gap-1 text-sm font-semibold">
        Status baca
        <select v-model="filter" :disabled="!!writing" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary" @change="load()">
          <option value="all">Semua notifikasi</option>
          <option value="unread">Belum dibaca</option>
          <option value="read">Sudah dibaca</option>
        </select>
      </label>
      <BaseButton variant="secondary" :loading="loading" :disabled="!!writing" @click="load()">Muat ulang</BaseButton>
    </div>
    <dl v-if="data" class="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <div><dt class="text-siris-muted">Belum dibaca</dt><dd>{{ data.unread_count }}</dd></div>
      <div><dt class="text-siris-muted">Terakhir dimuat</dt><dd>{{ formatDateTime(data.refreshed_at) }}</dd></div>
      <div><dt class="text-siris-muted">Pengiriman terakhir</dt><dd>{{ formatDateTime(data.latest_delivery_at) }}</dd></div>
    </dl>
    <ContentState v-if="data && (data.pending_count || data.failed_count)" state="stale"
      :message="`Pengiriman notifikasi: ${data.pending_count} tertunda dan ${data.failed_count} gagal.`" />
    <ContentState v-if="writeError" state="error" :message="writeError" />
    <ContentState v-if="error" state="error" :message="error" retry-label="Coba lagi" @retry="load()" />
    <ContentState v-if="loading && !data" state="loading" message="Memuat notifikasi…" />
    <TableSection v-if="data" title="Kotak masuk notifikasi" :has-next="!!cursor" :loading="loading || !!writing" @next="load(true)">
      <template #head>
        <tr><th scope="col" class="p-3">Pemberitahuan</th><th scope="col" class="p-3">Diterima</th><th scope="col" class="p-3">Status baca</th><th scope="col" class="p-3">Tindakan</th></tr>
      </template>
      <tr v-for="{ notice, target } in rows" :key="notice.notification_id">
        <td class="p-3">
          <p class="font-semibold">{{ noticeTitle(notice) }}</p>
          <p v-if="notice.recompute_status === 'PENDING'" class="text-sm text-siris-muted">Perhitungan ulang tertunda</p>
          <p v-else-if="notice.recompute_status === 'FAILED'" class="text-sm text-siris-danger">Perhitungan ulang gagal</p>
          <RouterLink v-if="target" :to="target" class="text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka {{ targetLabels[notice.target_type] }}</RouterLink>
        </td>
        <td class="p-3"><time :datetime="notice.created_at">{{ formatDateTime(notice.created_at) }}</time></td>
        <td class="p-3"><StatusBadge :variant="notice.read_status === 'READ' ? 'neutral' : 'info'">{{ notice.read_status === 'READ' ? 'Sudah dibaca' : 'Belum dibaca' }}</StatusBadge></td>
        <td class="p-3">
          <BaseButton v-if="notice.read_status === 'UNREAD' && canMarkRead" size="sm" variant="secondary"
            :loading="writing === notice.notification_id" :disabled="loading || !!writing" @click="markRead(notice)">
            Tandai dibaca
          </BaseButton>
          <span v-else>—</span>
        </td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada notifikasi yang cocok dengan filter.</td></tr>
    </TableSection>
  </section>
</template>