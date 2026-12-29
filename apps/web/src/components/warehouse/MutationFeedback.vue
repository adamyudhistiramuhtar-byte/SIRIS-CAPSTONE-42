<script setup lang="ts">
import ContentState from '../patterns/ContentState.vue';
defineProps<{ error: string; stale: boolean; unconfirmed: boolean; pending: boolean }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <ContentState v-if="error" :message="error" :state="stale ? 'stale' : 'error'"
    :retry-label="unconfirmed && !pending ? 'Ulangi permintaan yang sama' : undefined" @retry="$emit('retry')" />
</template>
