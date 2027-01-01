<script setup lang="ts">
import BaseButton from '../primitives/BaseButton.vue';

defineProps<{
  state: 'loading' | 'empty' | 'unavailable' | 'forbidden' | 'stale' | 'error';
  message: string;
  retryLabel?: string;
}>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-siris-border border-l-4 px-4 py-3 text-sm"
    :class="{
      'border-l-siris-danger bg-siris-danger-bg text-siris-ink': state === 'error' || state === 'forbidden',
      'border-l-siris-warning bg-siris-warning-bg text-siris-ink': state === 'stale',
      'border-l-siris-info bg-siris-info-bg text-siris-ink': state === 'loading',
      'border-l-siris-border bg-siris-card text-siris-muted': state === 'empty' || state === 'unavailable',
    }"
  >
    <p :role="['error', 'forbidden', 'stale'].includes(state) ? 'alert' : 'status'">
      {{ message }}
    </p>
    <BaseButton v-if="retryLabel" variant="secondary" @click="$emit('retry')">{{ retryLabel }}</BaseButton>
  </div>
</template>