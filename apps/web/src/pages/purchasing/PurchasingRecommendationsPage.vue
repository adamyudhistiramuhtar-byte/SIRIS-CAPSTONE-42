<script setup lang="ts">
import { ref } from 'vue';
import type { PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import type { RecommendationRow } from '../../shared/api/purchasing-contracts';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { formatDateTime, shortId, workflowStateLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const states = ['OPEN', 'IN_PROGRESS', 'AWAITING_REVIEW', 'RESOLVED', 'RETURNED'];
const state = ref('');
const { data, loading, error, cursor, load } = useScopedCursorList<RecommendationRow, PaginatedData<RecommendationRow>>({
  path: '/recommendations',
  filters: () => ({ state: state.value || undefined }),
  reset: () => { state.value = ''; },
  key: (item) => item.id,
  error: (cause) => businessReadError(cause, 'penugasan Manajemen'),
  canRead: () => sessionStore.state.role === 'PURCHASING' && sessionStore.hasPermission('recommendation.respond'),
});
</script>

<template>
  <section class="space-y-4">
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="load()">
      <label class="grid gap-1 font-semibold">Status penugasan
        <select v-model="state" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
          <option value="">Semua status</option><option v-for="code in states" :key="code" :value="code">{{ workflowStateLabel(code) }}</option>
        </select>
      </label>
      <BaseButton type="submit" :loading="loading">Terapkan filter</BaseButton>
      <BaseButton variant="tertiary" :disabled="loading" @click="state = ''; load()">Atur ulang</BaseButton>
    </form>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat penugasan Manajemen…" />
    <TableSection v-if="data" title="Penugasan Manajemen untuk Saya" :loading="loading" :has-next="!!cursor" @next="load(true)">
      <template #head><tr><th scope="col" class="p-3">Penugasan dan instruksi</th><th scope="col" class="p-3">Pemberi tugas</th>
        <th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Target (WIB)</th><th scope="col" class="p-3">Terakhir diperbarui</th></tr></template>
      <tr v-for="item in data.items" :key="item.id">
        <th scope="row" class="p-3"><RouterLink :to="{ path: '/purchasing/recommendations/' + item.id, query: { warehouse_id: sessionStore.state.activeWarehouseId } }"
          class="text-siris-primary underline">{{ shortId('TGS', item.id) }}</RouterLink><span class="block font-normal">{{ item.instruction }}</span></th>
        <td class="p-3">{{ shortId('USR', item.assigned_by) }}</td>
        <td class="p-3">{{ workflowStateLabel(item.state) }}<span v-if="item.overdue" class="block text-siris-warning">Lewat target</span></td>
        <td class="p-3">{{ formatDateTime(item.due_at) }}</td><td class="p-3">{{ formatDateTime(item.updated_at) }}</td>
      </tr>
      <tr v-if="!data.items.length"><td colspan="5" class="p-3 text-siris-muted">Belum ada tugas milik akun ini pada filter tersebut.</td></tr>
    </TableSection>
  </section>
</template>
