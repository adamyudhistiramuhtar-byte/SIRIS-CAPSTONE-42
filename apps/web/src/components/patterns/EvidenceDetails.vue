<script setup lang="ts">
import BaseButton from '../primitives/BaseButton.vue';
import StatusBadge from '../primitives/StatusBadge.vue';
import { businessLabel } from '../../shared/display/business';
import { formatBytes, formatDateTime, shortId } from '../../shared/display/format';

defineProps<{
  evidence: {
    evidence_id: string;
    file_name: string;
    size_bytes: number;
    media_type: string;
    status: 'PENDING_FINALIZE' | 'READY' | 'FAILED' | 'LEGACY_UNVERIFIED';
    verified_at?: string | null;
  };
  canDownload: boolean;
  checking?: boolean;
}>();
defineEmits<{ download: []; refresh: [] }>();
</script>

<template>
  <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-lg font-semibold text-siris-ink">Detail bukti {{ shortId('EV', evidence.evidence_id) }}</h2>
        <StatusBadge :variant="evidence.status === 'READY' ? 'success' : evidence.status === 'FAILED' ? 'danger' : 'warning'">
          {{ businessLabel(evidence.status) }}
        </StatusBadge>
      </div>
      <BaseButton v-if="canDownload && evidence.status === 'READY'" variant="secondary" @click="$emit('download')">Unduh bukti</BaseButton>
      <BaseButton v-if="canDownload && evidence.status === 'PENDING_FINALIZE'" variant="secondary" :loading="checking" @click="$emit('refresh')">
        Periksa status
      </BaseButton>
    </div>
    <dl class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <slot name="source" />
      <div class="rounded-md bg-siris-canvas p-4">
        <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Nama berkas</dt><dd class="mt-1 break-all">{{ evidence.file_name }}</dd>
      </div>
      <div class="rounded-md bg-siris-canvas p-4">
        <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Ukuran dan tipe</dt><dd class="mt-1">{{ formatBytes(evidence.size_bytes) }} · {{ evidence.media_type }}</dd>
      </div>
      <div v-if="evidence.verified_at" class="rounded-md bg-siris-canvas p-4">
        <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Diverifikasi pada</dt><dd class="mt-1">{{ formatDateTime(evidence.verified_at) }}</dd>
      </div>
    </dl>
  </section>
</template>