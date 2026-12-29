<script setup lang="ts">
import TableSection from './TableSection.vue';

defineProps<{
  title: string;
  changes: readonly { field: string; before: string | null; after: string | null }[];
}>();
</script>

<template>
  <TableSection :title="title">
    <template #head>
      <tr><th scope="col" class="p-3">Bidang</th><th scope="col" class="p-3">Sebelum</th><th scope="col" class="p-3">Sesudah</th></tr>
    </template>
    <tr v-for="change in changes" :key="change.field">
      <th scope="row" class="p-3 font-medium">{{ change.field }}</th>
      <td class="p-3">{{ change.before ?? 'Tidak tersedia' }}</td>
      <td class="p-3">{{ change.after ?? 'Tidak tersedia' }}</td>
    </tr>
    <tr v-if="!changes.length"><td colspan="3" class="p-3 text-siris-muted">Belum ada bidang yang berubah.</td></tr>
  </TableSection>
</template>
