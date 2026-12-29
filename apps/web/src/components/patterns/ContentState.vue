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
    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
    :class="{
      'border-siris-danger bg-siris-danger-bg text-siris-danger': state === 'error' || state === 'forbidden',
      'border-siris-warning bg-siris-warning-bg text-siris-warning': state === 'stale',
      'border-siris-info bg-siris-info-bg text-siris-info': state === 'loading',
      'border-siris-border bg-siris-card text-siris-muted': state === 'empty' || state === 'unavailable',
    }"
  >
    <p :role="['error', 'forbidden', 'stale'].includes(state) ? 'alert' : 'status'">
      {{ message }}
    </p>
    <BaseButton v-if="retryLabel" variant="secondary" @click="$emit('retry')">{{ retryLabel }}</BaseButton>
  </div>
</template>