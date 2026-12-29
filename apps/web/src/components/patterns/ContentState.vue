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
  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-siris-border bg-siris-card p-4">
    <p
      :role="['error', 'forbidden', 'stale'].includes(state) ? 'alert' : 'status'"
      class="text-sm"
      :class="state === 'error' || state === 'forbidden' ? 'text-siris-danger' : 'text-siris-muted'"
    >
      {{ message }}
    </p>
    <BaseButton v-if="retryLabel" variant="secondary" @click="$emit('retry')">{{ retryLabel }}</BaseButton>
  </div>
</template>
