<script setup lang="ts">
import { computed, useId } from 'vue';
import BaseButton from '../primitives/BaseButton.vue';

const from = defineModel<string>('from', { required: true });
const to = defineModel<string>('to', { required: true });
const props = defineProps<{ label: string; loading?: boolean }>();
const emit = defineEmits<{ apply: []; reset: [] }>();
const id = useId();
const reversed = computed(() => !!from.value && !!to.value && from.value > to.value);
</script>

<template>
  <form class="flex flex-wrap items-end gap-3" @submit.prevent="!reversed && !props.loading && emit('apply')">
    <fieldset class="flex flex-wrap gap-2" :aria-describedby="reversed ? id : undefined">
      <legend class="mb-1 text-sm font-semibold text-siris-ink">{{ label }}</legend>
      <label class="grid gap-1 text-sm text-siris-ink">
        Mulai
        <input v-model="from" type="date" :max="to || undefined" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
      </label>
      <label class="grid gap-1 text-sm text-siris-ink">
        Sampai
        <input v-model="to" type="date" :min="from || undefined" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
      </label>
    </fieldset>
    <slot />
    <BaseButton type="submit" :loading="loading" :disabled="reversed">Terapkan</BaseButton>
    <BaseButton variant="tertiary" :disabled="loading" @click="emit('reset')">Atur ulang filter</BaseButton>
    <p v-if="reversed" :id="id" role="alert" class="w-full rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink">Tanggal akhir harus sama dengan atau sesudah tanggal mulai.</p>
  </form>
</template>