<script setup lang="ts">
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-vue-next';
import { dismissToast, toastState, type ToastVariant } from '../../shared/ui/toast';

// Toast bergaya Message Strip Horizon: latar tinta semantik, garis dan ikon sewarna status.
// Status tetap disampaikan lewat judul dan ikon, bukan hanya warna.
const variantClasses: Record<ToastVariant, { border: string; icon: string; bg: string }> = {
  success: { border: 'border-siris-success', icon: 'text-siris-success', bg: 'bg-siris-success-bg' },
  info: { border: 'border-siris-info', icon: 'text-siris-info', bg: 'bg-siris-info-bg' },
  warning: { border: 'border-siris-warning', icon: 'text-siris-warning', bg: 'bg-siris-warning-bg' },
  error: { border: 'border-siris-danger', icon: 'text-siris-danger', bg: 'bg-siris-danger-bg' },
};
</script>

<template>
  <Teleport to="body">
    <!-- Di layar lebar posisinya di bawah Shell Bar agar tidak menutupi menu pengguna. -->
    <div
      class="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-end gap-2 p-4 sm:inset-x-auto sm:right-0 sm:top-14 sm:bottom-auto sm:p-6 lg:top-[3.25rem]"
      role="region"
      aria-label="Notifikasi"
    >
      <div
        v-for="toast in toastState.items"
        :key="toast.id"
        class="pointer-events-auto w-full max-w-sm overflow-hidden rounded-lg border shadow-lg"
        :class="[variantClasses[toast.variant].border, variantClasses[toast.variant].bg]"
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
              aria-hidden="true"
            />
            <Info
              v-else-if="toast.variant === 'info'"
              class="h-5 w-5"
              aria-hidden="true"
            />
            <TriangleAlert
              v-else-if="toast.variant === 'warning'"
              class="h-5 w-5"
              aria-hidden="true"
            />
            <XCircle
              v-else
              class="h-5 w-5"
              aria-hidden="true"
            />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-siris-ink">
              {{ toast.title }}
            </p>
            <p
              v-if="toast.message"
              class="mt-1 text-sm text-siris-ink"
            >
              {{ toast.message }}
            </p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded-md p-1 text-siris-ink hover:bg-siris-card focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary"
            aria-label="Tutup notifikasi"
            @click="dismissToast(toast.id)"
          >
            <X
              class="h-4 w-4"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>