<script setup lang="ts">
import { formatDateTime } from '../../shared/display/format';

defineProps<{
  events: readonly {
    id: string; title: string; occurredAt: string; actor?: string | null;
    assignee?: string | null; dueAt?: string | null; detail?: string | null;
  }[];
}>();
</script>

<template>
  <ol v-if="events.length" class="space-y-3 border-l border-siris-border pl-4">
    <li v-for="event in events" :key="event.id">
      <p class="font-semibold text-siris-ink">{{ event.title }}</p>
      <p class="text-sm text-siris-muted">
        <time :datetime="event.occurredAt">{{ formatDateTime(event.occurredAt) }}</time>
        <template v-if="event.actor"> · {{ event.actor }}</template>
      </p>
      <dl v-if="event.assignee || event.dueAt" class="mt-1 flex flex-wrap gap-x-4 text-sm">
        <div v-if="event.assignee"><dt class="text-siris-muted">Penanggung jawab</dt><dd>{{ event.assignee }}</dd></div>
        <div v-if="event.dueAt"><dt class="text-siris-muted">Target tindak lanjut</dt><dd>{{ formatDateTime(event.dueAt) }}</dd></div>
      </dl>
      <p v-if="event.detail" class="mt-1 text-sm">{{ event.detail }}</p>
    </li>
  </ol>
  <p v-else role="status" class="text-sm text-siris-muted">Belum ada aktivitas tercatat.</p>
</template>
