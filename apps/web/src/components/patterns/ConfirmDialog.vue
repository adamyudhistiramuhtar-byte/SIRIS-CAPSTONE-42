<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { confirmState, settleConfirm } from '../../shared/ui/confirm';

const request = computed(() => (confirmState.open ? confirmState.request : null));

const cancel = ref<HTMLButtonElement | null>(null);
const accept = ref<HTMLButtonElement | null>(null);
let previousFocus: HTMLElement | null = null;

watch(() => confirmState.open, async (open) => {
  if (open) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await nextTick();
    if (confirmState.open) cancel.value?.focus();
  } else {
    const returnTo = previousFocus;
    previousFocus = null;
    // Restore focus after the calling form has re-enabled its action and rendered.
    requestAnimationFrame(() => {
      if (!confirmState.open && returnTo?.isConnected) returnTo.focus();
    });
  }
}, { flush: 'sync' });

function onKeydown(event: KeyboardEvent) {
  if (!confirmState.open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    settleConfirm(false);
  } else if (event.key === 'Tab' && cancel.value && accept.value) {
    event.preventDefault();
    const active = document.activeElement;
    const next = event.shiftKey
      ? (active === accept.value ? cancel.value : accept.value)
      : (active === cancel.value ? accept.value : cancel.value);
    next.focus();
  }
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
      <!-- Dialog Horizon: sudut 1rem, judul tebal, tombol aksi rata kanan di footer -->
      <div
        class="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-siris-border bg-siris-card p-5 shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="siris-confirm-title"
        aria-describedby="siris-confirm-message"
      >
        <h2
          id="siris-confirm-title"
          class="text-lg font-bold text-siris-ink"
        >
          {{ request?.title }}
        </h2>
        <p
          id="siris-confirm-message"
          class="mt-2 text-sm text-siris-ink"
        >
          {{ request?.message }}
        </p>
        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <!-- Batal = Transparent; konfirmasi = Emphasized (Negative bila variant danger) -->
          <button
            ref="cancel"
            type="button"
            class="inline-flex min-h-9 items-center rounded-2xl px-4 text-sm font-semibold text-siris-primary hover:bg-siris-primary-light focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2"
            @click="settleConfirm(false)"
          >
            {{ request?.cancelLabel ?? 'Batal' }}
          </button>
          <button
            ref="accept"
            type="button"
            class="inline-flex min-h-9 items-center rounded-2xl px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 hover:opacity-90"
            :class="request?.variant === 'danger' ? 'bg-siris-danger focus-visible:ring-siris-danger' : 'bg-siris-primary focus-visible:ring-siris-primary'"
            @click="settleConfirm(true)"
          >
            {{ request?.confirmLabel ?? 'Lanjutkan' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
