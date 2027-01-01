<script setup lang="ts">
// Input native SIRIS (design.md §5.3, profil keadaan F) dengan bentuk Input SAP Horizon.
// Elemen akar adalah <input>, sehingga id, aria-describedby, required, placeholder, disabled,
// readonly, dan autocomplete dari FormField/pemanggil langsung diteruskan ke elemen native.
withDefaults(
  defineProps<{
    type?: 'text' | 'password' | 'search';
    size?: 'md' | 'lg';
    invalid?: boolean;
  }>(),
  { type: 'text', size: 'md', invalid: false },
);

const model = defineModel<string>({ default: '' });
</script>

<template>
  <input
    v-model="model"
    :type="type"
    class="siris-input"
    :class="[`siris-input--${size}`, { 'siris-input--invalid': invalid }]"
    :aria-invalid="invalid ? 'true' : undefined"
  >
</template>

<style scoped>
/* Horizon: tinggi 2.25rem (lg 2.75rem), sudut 0.5rem, hover menebalkan warna garis ke aksen. */
.siris-input {
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: 2.25rem;
  padding-block: 0;
  padding-inline: 0.625rem;
  border: var(--border-default) solid var(--control-border);
  border-radius: var(--radius-control);
  background-color: var(--control-bg);
  color: var(--control-fg);
  font-family: var(--font-body);
  font-size: var(--type-body-md-size);
  line-height: var(--type-body-md-line-height);
  transition: border-color var(--motion-fast) var(--motion-easing);
}

.siris-input--lg {
  min-block-size: 2.75rem;
}

.siris-input::placeholder {
  color: var(--color-fg-muted);
  font-style: italic;
}

@media (hover: hover) {
  .siris-input:hover:not(:disabled):not(:read-only):not(.siris-input--invalid) {
    border-color: var(--color-accent-default);
  }
}

.siris-input:focus-visible {
  outline: var(--focus-width) solid var(--focus-ring);
  outline-offset: var(--focus-offset);
}

/* Galat: border lebih tebal + teks galat di FormField, bukan hanya warna. */
.siris-input--invalid {
  border-color: var(--control-error);
  border-width: var(--border-strong);
}

.siris-input--invalid:focus-visible {
  outline-color: var(--control-error);
}

.siris-input:disabled {
  background-color: var(--color-bg-disabled);
  border-color: var(--color-border-default);
  color: var(--color-fg-disabled);
  -webkit-text-fill-color: var(--color-fg-disabled);
  cursor: not-allowed;
}

.siris-input:read-only:not(:disabled) {
  background-color: var(--color-bg-subtle);
}
</style>