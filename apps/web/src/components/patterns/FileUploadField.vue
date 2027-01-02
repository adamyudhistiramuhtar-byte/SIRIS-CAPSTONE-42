<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { AlertCircle, FileText, Upload, X } from 'lucide-vue-next';
import { formatBytes } from '../../shared/display/format';

// Pola FileUpload (design.md §5.5): input native (sr-only), tombol pilih file, dropzone opsional,
// metadata terbaca, dan keadaan empty/incompatible/oversize/error/success yang eksplisit.
// Komponen ini hanya memegang presentasi berkas; validasi domain tetap milik halaman/backend.
const props = withDefaults(
  defineProps<{
    modelValue: File | null;
    label: string;
    id?: string;
    accept?: string;
    maxBytes?: number;
    formatNote?: string;
    hint?: string;
    error?: string;
    disabled?: boolean;
    required?: boolean;
  }>(),
  {
    id: undefined,
    accept: undefined,
    maxBytes: undefined,
    formatNote: 'Hanya format JSON yang didukung untuk data ini.',
    hint: '',
    error: '',
    disabled: false,
    required: false,
  },
);

const emit = defineEmits<{ 'update:modelValue': [file: File | null] }>();
const slots = defineSlots<{ action?: Record<string, unknown> }>();

const uid = useId();
const inputId = computed(() => props.id ?? `${uid}-file`);
const hintId = computed(() => `${uid}-hint`);
const errorId = computed(() => `${uid}-error`);
const input = ref<HTMLInputElement | null>(null);
const isDragging = ref(false);
const localError = ref('');

const displayError = computed(() => props.error || localError.value);
const describedBy = computed(() => {
  const ids: string[] = [];
  if (props.hint) ids.push(hintId.value);
  if (displayError.value) ids.push(errorId.value);
  return ids.length > 0 ? ids.join(' ') : undefined;
});
const acceptedMime = computed(() =>
  (props.accept ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.includes('/')),
);
const acceptedExtensions = computed(() =>
  (props.accept ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.startsWith('.')),
);

function matchesAccept(file: File): boolean {
  if (!props.accept) return true;
  const type = file.type.toLowerCase();
  if (type && acceptedMime.value.includes(type)) return true;
  const name = file.name.toLowerCase();
  return acceptedExtensions.value.some((extension) => name.endsWith(extension));
}

function validate(file: File): string {
  if (!matchesAccept(file)) {
    return `Format berkas tidak didukung. Gunakan ${props.accept}.`;
  }
  if (props.maxBytes !== undefined && file.size > props.maxBytes) {
    return `Ukuran berkas melebihi batas ${formatBytes(props.maxBytes)}.`;
  }
  return '';
}

function commit(file: File | null) {
  if (props.disabled) return;
  localError.value = file ? validate(file) : '';
  emit('update:modelValue', localError.value ? null : file);
  if (localError.value && input.value) input.value.value = '';
}

function handleChange(event: Event) {
  const target = event.target as HTMLInputElement;
  commit(target.files?.[0] ?? null);
}

function handleDrop(event: DragEvent) {
  isDragging.value = false;
  if (props.disabled) return;
  const file = event.dataTransfer?.files?.[0] ?? null;
  if (file) commit(file);
}

function clear() {
  if (props.disabled) return;
  localError.value = '';
  emit('update:modelValue', null);
  if (input.value) input.value.value = '';
}

watch(
  () => props.modelValue,
  (value) => {
    if (!value && input.value) input.value.value = '';
  },
);
</script>

<template>
  <div class="siris-file-upload">
    <label
      :for="inputId"
      class="siris-file-upload__label"
    >
      {{ label }}
      <span
        v-if="required"
        class="font-normal text-siris-muted"
      >(wajib diisi)</span>
    </label>
    <p
      v-if="hint"
      :id="hintId"
      class="siris-file-upload__hint"
    >
      {{ hint }}
    </p>

    <input
      :id="inputId"
      ref="input"
      type="file"
      :accept="accept"
      :disabled="disabled"
      class="sr-only"
      :aria-describedby="describedBy"
      :aria-invalid="displayError ? 'true' : undefined"
      @change="handleChange"
    >

    <div
      v-if="!modelValue"
      class="siris-file-upload__dropzone"
      :class="{ 'siris-file-upload__dropzone--active': isDragging, 'siris-file-upload__dropzone--disabled': disabled }"
      @dragenter.prevent="isDragging = true"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="handleDrop"
    >
      <Upload
        class="h-5 w-5 shrink-0 text-siris-muted"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1 text-sm">
        <p class="font-medium text-siris-ink">
          Tarik berkas ke sini atau pilih dari perangkat
        </p>
        <p class="mt-0.5 text-xs text-siris-muted">
          {{ formatNote }}
        </p>
      </div>
      <label
        :for="inputId"
        class="siris-file-upload__action"
        :class="{ 'pointer-events-none opacity-50': disabled }"
        role="button"
      >
        Pilih Berkas
      </label>
    </div>

    <div
      v-else
      class="siris-file-upload__file"
    >
      <FileText
        class="h-5 w-5 shrink-0 text-siris-primary"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1 text-sm">
        <p class="break-all font-medium text-siris-ink">
          {{ modelValue.name }}
        </p>
        <p class="mt-0.5 text-xs text-siris-muted">
          {{ formatBytes(modelValue.size) }}
        </p>
      </div>
      <label
        :for="inputId"
        class="siris-file-upload__action"
        :class="{ 'pointer-events-none opacity-50': disabled }"
        role="button"
      >
        Ganti
      </label>
      <span
        class="siris-file-upload__action siris-file-upload__action--danger"
        :class="{ 'pointer-events-none opacity-50': disabled }"
        role="button"
        tabindex="0"
        aria-label="Hapus berkas terpilih"
        @click="clear"
        @keydown.enter.prevent="clear"
        @keydown.space.prevent="clear"
      >
        <X
          class="h-4 w-4"
          aria-hidden="true"
        />
      </span>
    </div>

    <div
      v-if="slots.action"
      class="siris-file-upload__action-footer"
    >
      <slot name="action" />
    </div>

    <p
      v-if="displayError"
      :id="errorId"
      role="alert"
      class="siris-file-upload__error"
    >
      <AlertCircle
        class="h-4 w-4 shrink-0"
        aria-hidden="true"
      />
      <span>{{ displayError }}</span>
    </p>
  </div>
  <details v-if="modelValue?.type" class="text-xs text-siris-muted">
    <summary class="cursor-pointer">Detail Teknis</summary>
    Jenis berkas {{ modelValue.type }}
  </details>
</template>

<style scoped>
.siris-file-upload {
  display: flex;
  flex-direction: column;
  gap: var(--space-s4);
  min-inline-size: 0;
}

/* Horizon: label formulir berbobot normal. */
.siris-file-upload__label {
  font-size: var(--type-label-size);
  line-height: var(--type-label-line-height);
  font-weight: 400;
  color: var(--color-fg-default);
}

.siris-file-upload__hint {
  margin: 0;
  font-size: var(--type-caption-size);
  line-height: var(--type-caption-line-height);
  color: var(--color-fg-muted);
}

.siris-file-upload__dropzone {
  display: flex;
  align-items: center;
  gap: var(--space-s12);
  padding: var(--space-s16);
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-surface);
  background: var(--color-bg-subtle);
  transition: border-color 120ms ease, background-color 120ms ease;
}

.siris-file-upload__dropzone--active {
  border-color: var(--color-accent-default);
  background: var(--color-bg-hover);
}

.siris-file-upload__dropzone--disabled {
  opacity: 0.6;
}

.siris-file-upload__file {
  display: flex;
  align-items: center;
  gap: var(--space-s12);
  padding: var(--space-s12);
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-surface);
  background: var(--color-bg-surface);
}

/* Tombol sekunder: garis netral, aksen saat hover, tinggi 2.25rem. */
.siris-file-upload__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 2.25rem;
  flex: none;
  padding-inline: 1rem;
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-control);
  background: transparent;
  font-size: var(--type-label-size);
  font-weight: 600;
  color: var(--color-fg-default);
  cursor: pointer;
}

.siris-file-upload__action:hover {
  border-color: var(--color-accent-default);
  color: var(--color-accent-default);
}

.siris-file-upload__action:focus-visible {
  outline: 2px solid var(--color-accent-default);
  outline-offset: 2px;
}

/* Tombol hapus berupa ikon saja, jadi padding horizontal lebih sempit. */
.siris-file-upload__action--danger {
  padding-inline: 0.5rem;
  color: var(--control-error);
  border-color: var(--control-error);
}

.siris-file-upload__action--danger:focus-visible {
  outline-color: var(--control-error);
}

.siris-file-upload__action-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-s12);
}

.siris-file-upload__error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-s4);
  margin: 0;
  font-size: var(--type-caption-size);
  line-height: var(--type-caption-line-height);
  font-weight: 600;
  color: var(--control-error);
}
</style>