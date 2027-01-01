<script setup lang="ts">
// Lencana status (design.md §5.6, profil keadaan P) dengan bentuk Tag/ObjectStatus SAP Horizon.
// Status selalu disampaikan lewat teks; warna hanya penguat, tidak pernah menjadi satu-satunya penanda.
withDefaults(
  defineProps<{
    variant?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  }>(),
  { variant: 'neutral' },
);
</script>

<template>
  <span
    class="siris-badge"
    :class="`siris-badge--${variant}`"
  >
    <slot />
  </span>
</template>

<style scoped>
/* Tag: tanpa border, titik status, sudut 0.25rem, teks semibold 0.75rem. */
.siris-badge {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  min-block-size: var(--space-s24);
  padding-block: 0;
  padding-inline: var(--space-s8);
  gap: 0.375rem;
  border: 0;
  border-radius: var(--radius-sm);
  font-family: var(--font-body);
  font-size: var(--type-caption-size);
  line-height: var(--type-caption-line-height);
  font-weight: 600;
  white-space: nowrap;
}

.siris-badge::before {
  content: '';
  flex: none;
  inline-size: 0.375rem;
  block-size: 0.375rem;
  border-radius: var(--radius-pill);
  background-color: currentColor;
}

.siris-badge--neutral {
  background-color: var(--color-bg-subtle);
  color: var(--color-fg-default);
}

.siris-badge--success {
  background-color: var(--color-feedback-success-bg);
  color: var(--color-feedback-success-fg);
}

.siris-badge--warning {
  background-color: var(--color-feedback-warning-bg);
  color: var(--color-feedback-warning-fg);
}

.siris-badge--danger {
  background-color: var(--color-feedback-danger-bg);
  color: var(--color-feedback-danger-fg);
}

.siris-badge--info {
  background-color: var(--color-feedback-info-bg);
  color: var(--color-feedback-info-fg);
}
</style>
