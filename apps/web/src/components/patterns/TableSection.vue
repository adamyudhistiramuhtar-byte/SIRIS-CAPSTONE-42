<script setup lang="ts">
import { useId } from 'vue';
import BaseButton from '../primitives/BaseButton.vue';

defineProps<{ title: string; hasNext?: boolean; loading?: boolean }>();
defineEmits<{ next: [] }>();
const titleId = useId();
</script>

<template>
  <section class="space-y-3">
    <h2 :id="titleId" class="text-base font-semibold text-siris-ink">{{ title }}</h2>
    <slot name="filters" />
    <div class="overflow-x-auto rounded-lg border border-siris-border bg-siris-card">
      <table class="siris-table w-full border-collapse text-left text-sm" :aria-labelledby="titleId" :aria-busy="loading || undefined">
        <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted"><slot name="head" /></thead>
        <tbody class="divide-y divide-siris-border"><slot /></tbody>
      </table>
    </div>
    <BaseButton v-if="hasNext" variant="secondary" :loading="loading" @click="$emit('next')">
      Muat lainnya
    </BaseButton>
  </section>
</template>

<style scoped>
/* Tabel: header kecil uppercase, baris menyorot saat hover. Isi baris datang dari slot pemanggil, jadi memakai :deep(). */
.siris-table :deep(thead th) {
  padding-block: 0.625rem;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-fg-muted);
}

.siris-table :deep(tbody th) {
  font-weight: 500;
}

.siris-table :deep(tbody tr) {
  transition: background-color var(--motion-fast) var(--motion-easing);
}

@media (hover: hover) {
  .siris-table :deep(tbody tr:hover) {
    background-color: var(--color-bg-hover);
  }
}
</style>