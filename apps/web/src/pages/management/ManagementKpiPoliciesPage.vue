<script setup lang="ts">
import { metricLabel, categoryName } from '../../shared/display/management';
import { computed, ref, watch } from 'vue';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { KpiPolicy, KpiPolicyDetail } from '../../shared/api/management-contracts';
import { useManagementContext } from '../../shared/composables/useManagementContext';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { businessReadError } from '../../shared/display/business';
import { formatDate, formatDateTime, formatScore, shortId } from '../../shared/display/format';
import { KPI_POLICY_METRIC_BASIS, MANAGEMENT_METRIC_LABELS } from '../../shared/display/management';
import { sessionStore } from '../../shared/session/session-context';

const { warehouse, id, inScope, allowed } = useManagementContext();
const path = '/management/kpi-policies';
type Page = { items: KpiPolicy[]; next_version: number | null; next_cursor?: { before_version: number } | null };
const list = useScopedCursorList<KpiPolicy, Page, { before_version: number }>({
  path, filters: () => ({ limit: 25 }), key: (item) => item.id, reset() {},
  canRead: () => allowed('supplier.metrics.read'), error: (cause) => businessReadError(cause, 'versi aturan penilaian indikator kinerja'),
  project: async (page) => ({ ...page, next_cursor: page.next_version === null ? null : { before_version: page.next_version } }),
});
async function readPolicy(target: string, scope: { warehouse_id: string; mode: 'UJI' }, signal: AbortSignal) {
  const { data } = await apiClient.get<KpiPolicyDetail>(path + '/' + encodeURIComponent(target), { params: scope, signal, responseFormat: 'envelope' });
  if (data.id !== target || data.warehouse_id !== scope.warehouse_id) throw new Error('Kebijakan berada di luar cakupan ini.');
  return data;
}
const detail = useScopedResource(['MANAGEMENT'], () => id.value, readPolicy, 'detail aturan penilaian');
const comparisonId = ref('');
const comparison = useScopedResource(['MANAGEMENT'], () => id.value ? comparisonId.value || null : null, readPolicy, 'versi aturan penilaian pembanding');
const candidates = computed(() => list.data.value?.items.filter((item) => item.id !== id.value) ?? []);
const otherComponents = computed(() => new Map(comparison.data.value?.components.map((row) => [row.metric_code, row])));

const metrics = ['OTD_R', 'OTD_C', 'QUANTITY_MISMATCH_RATE', 'S_FILL', 'S_LEAD', 'S_CHANGE', 'DEFECT_RATE'] as const;
type Component = { metric_code: typeof metrics[number]; weight: string; target: string };
const draft = ref(false);
const from = ref('');
const to = ref('');
const overall = ref('');
const components = ref<Component[]>([]);
const categories = ref<{ code: string; minimum: string; maximum: string }[]>([]);
const proposalReason = ref('');
const reason = ref('');
const formError = ref('');
const saved = ref('');
const mayDecide = computed(() => allowed('kpi.config.approve') && !!detail.data.value && detail.data.value.decision === null &&
  detail.data.value.maker_id !== sessionStore.state.accountId);
watch(id, () => { reason.value = ''; saved.value = ''; draft.value = false; comparisonId.value = ''; formError.value = ''; });
useScopeRequests(() => { draft.value = false; components.value = []; categories.value = []; from.value = ''; to.value = '';
  overall.value = ''; proposalReason.value = ''; reason.value = ''; comparisonId.value = ''; formError.value = ''; saved.value = ''; });

const mutation = useScopedMutation<{ id: string; version: number; decision?: string }>('MANAGEMENT', (result) => {
  saved.value = result.decision ? 'Keputusan tersimpan pada kebijakan versi ' + result.version + '.' : 'Usulan versi ' + result.version + ' menunggu pemeriksa independen.';
  draft.value = false;
  if (!result.decision) proposalReason.value = '';
  reason.value = '';
  void list.load();
  if (id.value) void detail.load();
}, () => id.value ?? '');

function fraction(value: string) {
  if (!/^(?:0|1)(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, decimal = ''] = value.split('.');
  const scaled = Number(whole) * 1_000_000 + Number(decimal.padEnd(6, '0'));
  return scaled <= 1_000_000 ? scaled : null;
}
const weight = computed(() => components.value.reduce((total, row) => total + (fraction(row.weight) ?? 0), 0));
function addComponent() {
  const code = metrics.find((candidate) => !components.value.some((row) => row.metric_code === candidate));
  if (code) components.value.push({ metric_code: code, weight: '', target: '' });
}
function propose() {
  if (!allowed('kpi.config.propose') || mutation.stale.value) return;
  const note = proposalReason.value.trim();
  if (!note || note.length > 500 || note.includes('\0')) {
    formError.value = 'Isi alasan usulan dengan 1–500 karakter yang valid.';
    return;
  }
  const ranges = categories.value.map((row) => ({ min: fraction(row.minimum), max: fraction(row.maximum) }))
    .sort((a, b) => (a.min ?? -1) - (b.min ?? -1));
  if (!from.value || !to.value || from.value > to.value || fraction(overall.value) === null ||
    !components.value.length || components.value.some((row) => fraction(row.weight) === null) || weight.value !== 1_000_000 ||
    new Set(components.value.map((row) => row.metric_code)).size !== components.value.length ||
    categories.value.some((row) => !row.code.trim()) || new Set(categories.value.map((row) => row.code.trim())).size !== categories.value.length ||
    ranges[0]?.min !== 0 || ranges.at(-1)?.max !== 1_000_000 ||
    ranges.some((row, index) => row.min === null || row.max === null || row.min >= row.max || (index > 0 && ranges[index - 1].max !== row.min))) {
    formError.value = 'Periksa periode, indikator unik, target berskala 0–1, total bobot 1, dan rentang kategori berurutan dari 0 hingga 1.';
    return;
  }
  if (components.value.some((row) => row.metric_code === 'S_LEAD' ? !/^\d+(?:\.\d{1,6})?$/.test(row.target) || Number(row.target) <= 0
    : row.metric_code === 'S_CHANGE' && !/^\d+$/.test(row.target))) {
    formError.value = 'Target waktu tunggu harus positif dalam hari. Target perubahan janji harus berupa jumlah kejadian bulat nonnegatif.';
    return;
  }
  formError.value = '';
  void mutation.submit({ path, body: { valid_from: from.value, valid_to: to.value, target: overall.value, proposal_reason: note,
    components: components.value.map(({ metric_code, weight: value, target }) => ({ metric_code, weight: value,
      ...(metric_code === 'S_LEAD' || metric_code === 'S_CHANGE' ? { target } : {}) })),
    categories: categories.value.map(({ code, minimum, maximum }) => ({ code: code.trim(), minimum, maximum })) },
    confirmation: 'Kirim konfigurasi versi baru untuk diperiksa oleh akun Manajemen lain?' });
}
function decide(decision: 'APPROVED' | 'REJECTED') {
  const item = detail.data.value;
  if (!item || !mayDecide.value || !reason.value.trim() || mutation.stale.value) return;
  void mutation.submit({ path: path + '/' + item.id + '/decision',
    body: { expected_version: item.version, decision, reason: reason.value.trim() },
    confirmation: decision === 'APPROVED' ? 'Setujui konfigurasi dan periode ini?' : 'Tolak usulan konfigurasi ini?' });
}
function label(decision: KpiPolicy['decision']) {
  return decision === 'APPROVED' ? 'Disetujui' : decision === 'REJECTED' ? 'Ditolak' : 'Menunggu keputusan';
}
async function refresh() {
  await mutation.reloadBasis(async () => { await Promise.all([list.load(), detail.load()]); });
}
</script>

<template>
  <section class="space-y-4">
    <ContentState v-if="!inScope" state="forbidden" message="Pilih gudang yang sesuai dengan kebijakan." />
    <template v-else>
      <p role="status" v-if="saved">{{ saved }}</p>
      <div class="flex flex-wrap gap-3">
        <BaseButton variant="secondary" :disabled="mutation.pending.value || mutation.unconfirmed.value" @click="refresh">Muat ulang kebijakan</BaseButton>
        <BaseButton v-if="allowed('kpi.config.propose') && !id" variant="secondary" @click="draft = !draft">{{ draft ? 'Tutup formulir' : 'Usulkan kebijakan baru' }}</BaseButton>
        <RouterLink v-if="allowed('supplier.metrics.read')" :to="{ path: '/management/scorecards', query: { warehouse_id: warehouse } }" class="self-center text-siris-primary underline">Lihat aturan penilaian yang berlaku untuk periode penilaian</RouterLink>
      </div>
      <ContentState v-if="list.error.value || detail.error.value" state="error" :message="list.error.value || detail.error.value" />
      <ContentState v-if="detail.loading.value || list.loading.value && !list.data.value" state="loading" message="Memuat versi dan keputusan kebijakan…" />
      <TableSection v-if="list.data.value" title="Versi Aturan Penilaian indikator kinerja Pemasok dan Keputusan" :has-next="!!list.cursor.value" :loading="list.loading.value" @next="list.load(true)">
        <template #head><tr><th scope="col" class="p-3">Versi aturan penilaian</th><th scope="col" class="p-3">Periode berlaku (WIB)</th>
          <th scope="col" class="p-3">Target keseluruhan</th><th scope="col" class="p-3">Keputusan dan petugas</th></tr></template>
        <tr v-for="item in list.data.value.items" :key="item.id">
          <th scope="row" class="p-3"><RouterLink :to="{ path: path + '/' + item.id, query: { warehouse_id: warehouse } }" class="text-siris-primary underline">Versi {{ item.version }}</RouterLink></th>
          <td class="p-3">{{ formatDate(item.valid_from) }} – {{ item.valid_to ? formatDate(item.valid_to) : 'Batas akhir belum tercatat' }}</td><td class="p-3">{{ formatScore(item.target, 'Target belum tercatat') }}</td>
          <td class="p-3">{{ label(item.decision) }} · Pengusul {{ shortId('USR', item.maker_id) }}
            <span class="block">Diusulkan {{ formatDateTime(item.proposed_at) }}</span>
            <span v-if="item.checker_id" class="block">Pemeriksa {{ shortId('USR', item.checker_id) }} · {{ formatDateTime(item.decided_at) }}</span></td>
        </tr>
        <tr v-if="!list.data.value.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada versi aturan penilaian pada gudang aktif.</td></tr>
      </TableSection>

      <template v-if="detail.data.value">
        <section class="space-y-3 rounded-xl border border-siris-border p-4">
          <h2 class="font-bold">Rincian Kebijakan Versi {{ detail.data.value.version }} · {{ label(detail.data.value.decision) }}</h2>
          <dl class="grid gap-3 sm:grid-cols-2">
            <div><dt class="font-semibold">Periode kebijakan (WIB)</dt><dd>{{ formatDate(detail.data.value.valid_from) }} – {{ detail.data.value.valid_to ? formatDate(detail.data.value.valid_to) : 'Batas akhir belum tercatat' }}</dd></div>
            <div><dt class="font-semibold">Target skor keseluruhan</dt><dd>{{ detail.data.value.target ?? 'Target belum tercatat' }}</dd></div>
            <div><dt class="font-semibold">Pengusul dan waktu usulan</dt><dd>{{ shortId('USR', detail.data.value.maker_id) }} · {{ formatDateTime(detail.data.value.proposed_at) }}</dd></div>
            <div><dt class="font-semibold">Alasan usulan</dt><dd class="whitespace-pre-wrap break-words">{{ detail.data.value.proposal_reason ?? 'Alasan usulan belum tercatat.' }}</dd></div>
            <template v-if="detail.data.value.decision !== null">
              <div><dt class="font-semibold">Pemeriksa dan waktu keputusan</dt><dd>{{ shortId('USR', detail.data.value.checker_id) }} · {{ formatDateTime(detail.data.value.decided_at) }}</dd></div>
              <div><dt class="font-semibold">Alasan keputusan</dt><dd class="whitespace-pre-wrap break-words">{{ detail.data.value.decision_reason ?? 'Alasan keputusan belum tercatat.' }}</dd></div>
            </template>
          </dl>
        </section>
        <label class="grid max-w-sm gap-1">Versi pembanding
          <select v-model="comparisonId" class="rounded border p-2">
            <option value="">Pilih versi bila diperlukan</option>
            <option v-for="row in candidates" :key="row.id" :value="row.id">Versi {{ row.version }} · {{ label(row.decision) }}</option>
          </select>
        </label>
        <ContentState v-if="comparison.loading.value" state="loading" message="Memuat kebijakan pembanding…" />
        <ContentState v-if="comparison.error.value" state="error" :message="comparison.error.value" retry-label="Muat ulang" @retry="comparison.load" />
        <TableSection title="Indikator dan Bobot Kebijakan">
          <template #head><tr><th scope="col" class="p-3">Indikator penilaian</th><th scope="col" class="p-3">Bobot (skala 0–1)</th><th scope="col" class="p-3">Target indikator</th>
            <th v-if="comparison.data.value" scope="col" class="p-3">Bobot dan target versi {{ comparison.data.value.version }}</th></tr></template>
          <tr v-for="row in detail.data.value.components" :key="row.metric_code">
            <th scope="row" class="p-3">{{ metricLabel(row.metric_code) }}
              <span class="block font-normal text-siris-muted">{{ KPI_POLICY_METRIC_BASIS[row.metric_code] }}</span></th><td class="p-3">{{ formatScore(row.weight) }}</td>
            <td class="p-3">{{ row.target === null ? 'Tidak berlaku' : formatScore(row.target) + (row.metric_code === 'S_LEAD' ? ' hari' : ' kejadian') }}</td>
            <td v-if="comparison.data.value" class="p-3">{{ formatScore(otherComponents.get(row.metric_code)?.weight, 'Belum ada') }}
              / {{ formatScore(otherComponents.get(row.metric_code)?.target, 'Tidak berlaku') }}</td>
          </tr>
          <tr v-for="row in comparison.data.value?.components.filter((entry) => !detail.data.value?.components.some((current) => current.metric_code === entry.metric_code)) ?? []"
            :key="'comparison-' + row.metric_code">
            <th scope="row" class="p-3">{{ metricLabel(row.metric_code) }}</th><td colspan="2" class="p-3">Tidak tercantum pada versi ini</td>
            <td class="p-3">{{ formatScore(row.weight) }} / {{ formatScore(row.target, 'Tidak berlaku') }}</td>
          </tr>
          <tr v-if="!detail.data.value.components.length && !comparison.data.value?.components.length"><td :colspan="comparison.data.value ? 4 : 3" class="p-3 text-siris-muted">Indikator versi ini belum tercatat.</td></tr>
        </TableSection>
        <TableSection title="Rentang Kategori Skor">
          <template #head><tr><th scope="col" class="p-3">Kategori</th><th scope="col" class="p-3">Minimum</th><th scope="col" class="p-3">Maksimum</th></tr></template>
          <tr v-for="row in detail.data.value.categories" :key="row.category_code"><th scope="row" class="p-3">{{ categoryName(row.category_code) }}</th>
            <td class="p-3">{{ formatScore(row.minimum) }}</td><td class="p-3">{{ formatScore(row.maximum) }}</td></tr>
          <tr v-if="!detail.data.value.categories.length"><td colspan="3" class="p-3 text-siris-muted">Kategori skor belum tercatat.</td></tr>
        </TableSection>
        <RouterLink v-if="allowed('audit.operational.read')" :to="{ path: '/audit', query: { warehouse_id: warehouse, action: detail.data.value.decision === null ? 'kpi.propose' : 'kpi.decide' } }"
          class="text-siris-primary underline">Telusuri aktivitas kebijakan pada gudang ini</RouterLink>
        <section v-if="mayDecide" class="space-y-3 rounded-xl border border-siris-border p-4">
          <label class="grid gap-1">Alasan keputusan<textarea v-model.trim="reason" maxlength="500" rows="2" class="rounded border border-siris-border px-2" /></label>
          <div class="flex gap-3">
            <BaseButton :disabled="!reason || mutation.stale.value || mutation.unconfirmed.value" :loading="mutation.pending.value" @click="decide('APPROVED')">Setujui</BaseButton>
            <BaseButton variant="danger" :disabled="!reason || mutation.stale.value || mutation.unconfirmed.value" :loading="mutation.pending.value" @click="decide('REJECTED')">Tolak</BaseButton>
          </div>
        </section>
        <p v-else-if="detail.data.value.decision === null" class="text-siris-muted">Usulan ini menunggu pemeriksa berizin yang berbeda dari pengusul.</p>
      </template>

      <form v-if="draft && allowed('kpi.config.propose')" class="space-y-3 rounded-xl border border-siris-border p-4" @submit.prevent="propose">
        <h2 class="font-bold">Usulan Kebijakan Penilaian Pemasok</h2>
        <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="space-y-3">
          <div class="flex flex-wrap gap-3">
            <label class="grid gap-1">Berlaku mulai (WIB)<input v-model="from" required type="date" class="rounded border p-2"></label>
            <label class="grid gap-1">Berlaku hingga (WIB)<input v-model="to" required type="date" class="rounded border p-2"></label>
            <label class="grid gap-1">Target skor keseluruhan (0–1)<input v-model.trim="overall" required inputmode="decimal" class="rounded border p-2"></label>
          </div>
          <label class="grid gap-1">Alasan usulan
            <textarea v-model.trim="proposalReason" required maxlength="500" rows="3" class="rounded border border-siris-border p-2" />
          </label>
          <p class="text-sm">Isi bobot sebagai pecahan dengan maksimal enam desimal. Total saat ini {{ weight / 1000000 }} dari 1.</p>
          <div v-for="(row, index) in components" :key="index" class="flex flex-wrap items-end gap-3">
            <label class="grid gap-1">Indikator<select v-model="row.metric_code" class="rounded border p-2">
              <option v-for="metric in metrics" :key="metric" :value="metric">{{ MANAGEMENT_METRIC_LABELS[metric] }}</option>
            </select></label>
            <label class="grid gap-1">Bobot<input v-model.trim="row.weight" required inputmode="decimal" class="rounded border p-2"></label>
            <label v-if="row.metric_code === 'S_LEAD' || row.metric_code === 'S_CHANGE'" class="grid gap-1">
              {{ row.metric_code === 'S_LEAD' ? 'Target hari' : 'Target jumlah kejadian' }}<input v-model.trim="row.target" required inputmode="decimal" class="rounded border p-2">
            </label>
            <BaseButton variant="tertiary" @click="components.splice(index, 1)">Hapus indikator</BaseButton>
            <p class="basis-full text-sm text-siris-muted">{{ KPI_POLICY_METRIC_BASIS[row.metric_code] }}</p>
          </div>
          <BaseButton variant="secondary" :disabled="components.length >= metrics.length" @click="addComponent">Tambah indikator</BaseButton>
          <p class="text-sm">Tentukan kategori berurutan yang mencakup skor 0 sampai 1.</p>
          <div v-for="(row, index) in categories" :key="index" class="flex flex-wrap items-end gap-3">
            <label class="grid gap-1">Nama kategori<input v-model.trim="row.code" maxlength="32" required class="rounded border p-2"></label>
            <label class="grid gap-1">Skor minimum<input v-model.trim="row.minimum" required inputmode="decimal" class="rounded border p-2"></label>
            <label class="grid gap-1">Skor maksimum<input v-model.trim="row.maximum" required inputmode="decimal" class="rounded border p-2"></label>
            <BaseButton variant="tertiary" @click="categories.splice(index, 1)">Hapus kategori</BaseButton>
          </div>
          <BaseButton variant="secondary" :disabled="categories.length >= 12" @click="categories.push({ code: '', minimum: '', maximum: '' })">Tambah kategori</BaseButton>
        </fieldset>
        <p v-if="formError" role="alert" class="text-siris-danger">{{ formError }}</p>
        <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.stale.value || mutation.unconfirmed.value">Ajukan konfigurasi</BaseButton>
      </form>
      <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    </template>
  </section>
</template>
