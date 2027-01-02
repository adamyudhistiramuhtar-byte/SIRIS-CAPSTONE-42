<script setup lang="ts">
import { ref } from 'vue';
import type { PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import type { DamageRow, DamageState } from '../../shared/api/warehouse-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, formatQuantity } from '../../shared/display/format';
import { DAMAGE_STATES } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ lane: 'report' | 'verification' }>();
const defaultState = props.lane === 'verification' ? 'AWAITING_EXECUTION' : '';
const state = ref<DamageState | ''>(defaultState);
const source = ref('');
const { data, loading, error, cursor, load } = useScopedCursorList<DamageRow, PaginatedData<DamageRow>>({
  path: '/damage-reports', filters: () => ({ state: state.value || undefined, source_ref: source.value.trim() || undefined }),
  reset: () => { source.value = ''; state.value = defaultState; },
  error: (cause) => businessReadError(cause, 'laporan kerusakan'),
  key: (row) => row.id,
  canRead: () => sessionStore.hasPermission('damage.report'),
});
</script>

<template>
  <section class="space-y-4">
    <p v-if="lane === 'verification'" class="text-siris-muted">Buka laporan untuk melihat apakah keputusan penanganan menunggu pelaksanaan atau verifikasi. Pilih status dikembalikan untuk meninjau pelaksanaan yang perlu ditindaklanjuti.</p>
    <RouterLink v-else to="/inbound/orders" class="font-semibold text-siris-primary underline">Pilih penerimaan untuk melaporkan barang rusak</RouterLink>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="load()">
      <label class="grid gap-1 font-semibold">Nomor pesanan masuk <input v-model="source" maxlength="128" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2"></label>
      <label class="grid gap-1 font-semibold">Status laporan
        <select v-model="state" class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option>
          <option v-for="(label, code) in DAMAGE_STATES" :key="code" :value="code">{{ code === 'AWAITING_EXECUTION' ? 'Menunggu pelaksanaan atau verifikasi' : label }}</option>
        </select>
      </label>
      <BaseButton type="submit" :loading="loading">Terapkan</BaseButton>
      <BaseButton variant="tertiary" :disabled="loading" @click="source = ''; state = defaultState; load()">Atur ulang filter</BaseButton>
    </form>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-if="loading && !data" state="loading" message="Memuat laporan kerusakan…" />
    <TableSection v-if="data" :title="lane === 'verification' ? 'Antrean Pelaksanaan dan Verifikasi Fisik' : 'Laporan Barang Rusak'"
      :has-next="!!cursor" :loading="loading" @next="load(true)">
      <template #head><tr><th scope="col" class="p-3">Nomor pesanan masuk</th><th scope="col" class="p-3">Kerusakan / diterima</th><th scope="col" class="p-3">Kondisi</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Diperbarui</th></tr></template>
      <tr v-for="row in data.items" :key="row.id">
        <th scope="row" class="p-3"><RouterLink :to="{ path: lane === 'verification' ? `/damage-reports/verification/${row.id}` : `/damage-reports/${row.id}`, query: { warehouse_id: sessionStore.state.activeWarehouseId } }"
          class="text-siris-primary underline">{{ row.source_ref }}</RouterLink></th>
        <td class="p-3">{{ formatQuantity(row.damaged_quantity, row.uom) }} / {{ formatQuantity(row.received_quantity, row.uom) }}</td>
        <td class="p-3">{{ row.condition }}</td>
        <td class="p-3">{{ row.state === 'AWAITING_EXECUTION' ? 'Menunggu pelaksanaan atau verifikasi' : DAMAGE_STATES[row.state] }}<span class="block text-sm text-siris-muted">Laporan versi {{ row.version }}</span></td>
        <td class="p-3">{{ formatDateTime(row.updated_at) }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="5" class="p-3 text-siris-muted">Belum ada laporan pada filter ini.</td></tr>
    </TableSection>
  </section>
</template>
