<script setup lang="ts">
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-vue-next';
import { dismissToast, toastState, type ToastVariant } from '../../shared/ui/toast';

const variantClasses: Record<ToastVariant, { border: string; icon: string; bar: string }> = {
  success: { border: 'border-siris-success', icon: 'text-siris-success', bar: 'bg-siris-success' },
  info: { border: 'border-siris-info', icon: 'text-siris-info', bar: 'bg-siris-info' },
  warning: { border: 'border-siris-warning', icon: 'text-siris-warning', bar: 'bg-siris-warning' },
  error: { border: 'border-siris-danger', icon: 'text-siris-danger', bar: 'bg-siris-danger' },
};
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-end gap-2 p-4 sm:inset-x-auto sm:right-0 sm:top-0 sm:bottom-auto sm:p-6"
      role="region"
      aria-label="Notifikasi"
    >
      <div
        v-for="toast in toastState.items"
        :key="toast.id"
        class="pointer-events-auto w-full max-w-sm overflow-hidden rounded-lg border bg-siris-card shadow-lg"
        :class="variantClasses[toast.variant].border"
        role="status"
        aria-live="polite"
      >
        <div class="flex items-start gap-3 p-4">
          <span
            class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center"
            :class="variantClasses[toast.variant].icon"
          >
            <CheckCircle2
              v-if="toast.variant === 'success'"
              class="h-5 w-5"
            />
            <Info
              v-else-if="toast.variant === 'info'"
              class="h-5 w-5"
            />
            <TriangleAlert
              v-else-if="toast.variant === 'warning'"
              class="h-5 w-5"
            />
            <XCircle v-else />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-siris-ink">
              {{ toast.title }}
            </p>
            <p
              v-if="toast.message"
              class="mt-1 text-sm text-siris-muted"
            >
              {{ toast.message }}
            </p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded p-1 text-siris-muted hover:bg-siris-canvas hover:text-siris-ink"
            aria-label="Tutup notifikasi"
            @click="dismissToast(toast.id)"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <div
          class="h-1 w-full"
          :class="variantClasses[toast.variant].bar"
        />
      </div>
    </div>
  </Teleport>
</template>
