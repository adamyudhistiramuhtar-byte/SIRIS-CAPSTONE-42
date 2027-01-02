<script setup lang="ts">
import { assessmentNote } from '../../shared/display/messages';

defineProps<{ note: string }>();
</script>

<template>
  {{ assessmentNote(note) }}
  <details class="mt-1 text-xs">
    <summary class="cursor-pointer">Detail Teknis</summary>
    <p>{{ note }}</p>
  </details>
</template>
