<script setup lang="ts">
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import type { CorrectionListItemDto } from '@siris/contracts';
import BusinessDateFilters from '../../components/patterns/BusinessDateFilters.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId } from '../../shared/display/format';
import { CORRECTION_KINDS, CORRECTION_STATES, correctionKind, recomputeLabel } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

type Position = { before_at: string; before_id: string };
type CorrectionPage = { items: CorrectionListItemDto[]; next_cursor: Position | null };
const props = defineProps<{ purchasing?: boolean; review?: boolean }>();
const route = useRoute();
const base = props.review ? '/management/corrections' : props.purchasing ? '/purchasing/corrections' : '/corrections';
const kinds = props.purchasing ? { EXPECTED: correctionKind('EXPECTED'), COMMITMENT: correctionKind('COMMITMENT') } : CORRECTION_KINDS;
const kind = ref('');
const state = ref(props.review && route.query.state !== 'all' ? 'REQUESTED' : '');
const source = ref('');
const requester = ref('');
const from = ref('');
const to = ref('');

function reset() {
  kind.value = ''; state.value = ''; source.value = ''; requester.value = ''; from.value = ''; to.value = '';
}
const { data, loading, error, cursor, load } = useScopedCursorList<CorrectionListItemDto, CorrectionPage, Position>({
  path: '/corrections',
  filters: () => ({ view: props.review ? 'review' : 'owner', kind: kind.value || undefined, state: state.value || undefined,
    source_reference: source.value.trim() || undefined, from: from.value || undefined, to: to.value || undefined,
    requested_by: props.review ? requester.value.trim() || undefined : undefined }),
  reset,
  key: (row) => row.id,
  error: (cause) => businessReadError(cause, 'koreksi data'),
  canRead: () => sessionStore.hasPermission(props.review ? 'revision.approve' : 'correction.request'),
});
</script>

<template>
  <section class="space-y-4">
    <RouterLink v-if="!review" :to="base + '/new'" class="font-semibold text-siris-primary underline">Siapkan koreksi dari unggahan</RouterLink>
    <p v-else class="text-sm text-siris-muted">Tinjau usulan versi baru dari Gudang dan Pembelian pada gudang aktif sebelum perubahan diterapkan.</p>
    <BusinessDateFilters v-model:from="from" v-model:to="to" label="Tanggal pengajuan (WIB)" :loading="loading"
      @apply="load()" @reset="reset(); load()">
      <label class="grid gap-1 text-sm font-semibold">Jenis data
        <select v-model="kind" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
          <option value="">Semua jenis</option><option v-for="(label, code) in kinds" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-semibold">Status
        <select v-model="state" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option><option v-for="(label, code) in CORRECTION_STATES" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-semibold">Nomor atau rujukan berkas asal
        <input v-model="source" maxlength="128" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
      </label>
      <label v-if="review" class="grid gap-1 text-sm font-semibold">ID akun pengaju
        <input v-model="requester" maxlength="36" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
      </label>
    </BusinessDateFilters>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat permintaan koreksi…" />
    <TableSection v-if="data" :title="review ? 'Antrean dan Riwayat Verifikasi Koreksi Data' : 'Riwayat Koreksi yang Saya Ajukan'" :has-next="!!cursor" :loading="loading" @next="load(true)">
      <template #head><tr><th scope="col" class="p-3">Nomor atau rujukan berkas asal</th><th scope="col" class="p-3">Jenis data</th>
        <th scope="col" class="p-3">Diajukan</th><th scope="col" class="p-3">Status dan versi</th><th scope="col" class="p-3">Perhitungan ulang</th></tr></template>
      <tr v-for="item in data.items" :key="item.id">
        <th scope="row" class="p-3"><RouterLink :to="{ path: base + '/' + item.id, query: { warehouse_id: item.warehouse_id } }"
          class="text-siris-primary underline">{{ item.source_reference }}</RouterLink><span class="block font-normal text-siris-muted">{{ shortId('REV', item.id) }}</span></th>
        <td class="p-3">{{ correctionKind(item.kind) }} · {{ item.workflow_kind === 'DRAFT' ? 'Ganti unggahan yang belum disimpan' : 'Koreksi data tersimpan' }}</td>
        <td class="p-3">{{ formatDateTime(item.created_at) }}<span v-if="review" class="block">{{ shortId('USR', item.requested_by) }}</span></td>
        <td class="p-3">{{ CORRECTION_STATES[item.state] }} · versi {{ item.version }}</td>
        <td class="p-3">{{ recomputeLabel(item.recompute_status) }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="5" class="p-3 text-siris-muted">Belum ada permintaan koreksi yang cocok dengan filter.</td></tr>
    </TableSection>
  </section>
</template>
