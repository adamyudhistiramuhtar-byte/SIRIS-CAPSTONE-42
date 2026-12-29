<script setup lang="ts">
import { useId } from 'vue';
import BaseButton from '../primitives/BaseButton.vue';

defineProps<{ title: string; hasNext?: boolean; loading?: boolean }>();
defineEmits<{ next: [] }>();
const titleId = useId();
</script>

<template>
  <section class="min-w-0 space-y-3">
    <h2 :id="titleId" class="text-base font-bold text-siris-ink">{{ title }}</h2>
    <slot name="filters" />
    <p v-if="loading" role="status" class="sr-only">Memuat data tabel {{ title }}.</p>
    <div class="max-w-full overflow-x-auto rounded-xl border border-siris-border bg-siris-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-siris-primary"
      tabindex="0" role="region" :aria-labelledby="titleId">
      <table class="w-full border-collapse text-left text-sm tabular-nums" :aria-labelledby="titleId" :aria-busy="loading || undefined">
        <thead class="bg-siris-canvas text-siris-ink"><slot name="head" /></thead>
        <tbody class="divide-y divide-siris-border"><slot /></tbody>
      </table>
    </div>
    <BaseButton v-if="hasNext" variant="secondary" :loading="loading" @click="$emit('next')">
      Muat lainnya
    </BaseButton>
  </section>
</template>
