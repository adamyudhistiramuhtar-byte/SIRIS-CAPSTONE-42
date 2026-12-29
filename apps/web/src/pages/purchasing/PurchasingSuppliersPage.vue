<script setup lang="ts">
import { computed, ref } from 'vue';
import type { InboundOrderDto, PaginatedData } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import TableSection from '../../components/patterns/TableSection.vue';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { sessionStore } from '../../shared/session/session-context';

const supplier = ref('');
const { data, loading, error, cursor, load } = useScopedCursorList<InboundOrderDto, PaginatedData<InboundOrderDto>>({
  path: '/inbound/orders',
  filters: () => ({ supplier_code: supplier.value.trim() || undefined, limit: 50 }),
  reset: () => { supplier.value = ''; },
  key: (item) => item.inbound_id,
  error: (cause) => businessReadError(cause, 'identitas pemasok pada pesanan masuk'),
  canRead: () => sessionStore.state.role === 'PURCHASING' && sessionStore.hasPermission('inbound.read'),
});
const suppliers = computed(() => {
  const names = new Map<string, Set<string>>();
  for (const item of data.value?.items ?? []) {
    if (!item.supplier_code) continue;
    const known = names.get(item.supplier_code) ?? new Set<string>();
    if (item.supplier_name) known.add(item.supplier_name);
    names.set(item.supplier_code, known);
  }
  return [...names.entries()].sort(([left], [right]) => left.localeCompare(right));
});
const link = (path: string, code: string) => ({
  path, query: { warehouse_id: sessionStore.state.activeWarehouseId, supplier_code: code },
});
</script>

<template>
  <section class="space-y-4">
    <p class="text-sm text-siris-muted">Identitas berasal dari pesanan masuk UJI yang dimuat untuk gudang aktif. Direktori master lengkap dan kontak pemasok belum tersedia melalui kontrak API.</p>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="load()">
      <label class="grid gap-1 font-semibold">Kode pemasok
        <input v-model="supplier" maxlength="128" class="min-h-9 rounded border border-siris-border bg-siris-card px-2">
      </label>
      <BaseButton type="submit" :loading="loading">Cari</BaseButton>
      <BaseButton variant="tertiary" :disabled="loading" @click="supplier = ''; load()">Reset</BaseButton>
    </form>
    <ContentState v-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load()" />
    <ContentState v-else-if="loading && !data" state="loading" message="Memuat identitas pemasok dari pesanan masuk…" />
    <TableSection v-if="data" title="Identitas Pemasok dari Pesanan Masuk" :loading="loading" :has-next="!!cursor" @next="load(true)">
      <template #head><tr><th scope="col" class="p-3">Kode pemasok</th><th scope="col" class="p-3">Nama pada sumber</th>
        <th scope="col" class="p-3">Kontak</th><th scope="col" class="p-3">Penelusuran</th></tr></template>
      <tr v-for="[code, names] in suppliers" :key="code">
        <th scope="row" class="p-3">{{ code }}</th>
        <td class="p-3">{{ names.size ? [...names].join(' / ') : 'Belum tersedia' }}<p v-if="names.size > 1" class="text-sm text-siris-muted">Nama berbeda antar pesanan sumber.</p></td>
        <td class="p-3">Belum tersedia</td>
        <td class="space-x-3 p-3"><RouterLink :to="link('/inbound/orders', code)" class="text-siris-primary underline">Pesanan masuk</RouterLink>
          <RouterLink v-if="sessionStore.hasPermission('supplier.metrics.read')" :to="link('/inbound/metrics', code)" class="text-siris-primary underline">Kinerja pemasok</RouterLink></td>
      </tr>
      <tr v-if="!suppliers.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada kode pemasok pada pesanan yang dimuat.</td></tr>
    </TableSection>
  </section>
</template>
