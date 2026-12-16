<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { confirmState, settleConfirm } from '../../shared/ui/confirm';

const request = computed(() => (confirmState.open ? confirmState.request : null));

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && confirmState.open) settleConfirm(false);
}

onMounted(() => { window.addEventListener('keydown', onKeydown); });
onBeforeUnmount(() => { window.removeEventListener('keydown', onKeydown); });
</script>

<template>
  <Teleport to="body">
    <div
      v-if="request"
      class="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      @click.self="settleConfirm(false)"
    >
      <div
        class="w-full max-w-md rounded-lg border border-siris-border bg-siris-card p-5 shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="siris-confirm-title"
      >
        <h2
          id="siris-confirm-title"
          class="text-lg font-semibold text-siris-ink"
        >
          {{ request?.title }}
        </h2>
        <p class="mt-2 text-sm text-siris-muted">
          {{ request?.message }}
        </p>
        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            class="min-h-11 rounded border border-siris-border px-4 text-sm font-semibold text-siris-ink hover:bg-siris-canvas"
            @click="settleConfirm(false)"
          >
            {{ request?.cancelLabel ?? 'Batal' }}
          </button>
          <button
            type="button"
            class="min-h-11 rounded px-4 text-sm font-semibold text-[var(--button-primary-fg)]"
            :class="request?.variant === 'danger' ? 'bg-siris-danger' : 'bg-siris-primary'"
            @click="settleConfirm(true)"
          >
            {{ request?.confirmLabel ?? 'Lanjutkan' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
