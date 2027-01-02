<script setup lang="ts">
import { roleLabel } from '../shared/display/format';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Info, CircleSlash2 } from 'lucide-vue-next';

const route = useRoute();

const isViewOnly = computed(() => route.meta.viewOnly === true);
const targetRole = computed(() => route.meta.role ? roleLabel(String(route.meta.role)) : 'Pembelian / Gudang');
</script>

<template>
  <div class="space-y-6">
    <!-- Feature Context Notice -->
    <div class="p-6 rounded-lg bg-siris-card border border-siris-border space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">

            <span
              v-if="isViewOnly"
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-canvas text-siris-ink before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
            >
              Hanya lihat (simulasi)
            </span>
            <span
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-warning-bg text-siris-warning before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
            >
              Fitur belum tersedia
            </span>
          </div>
          <h2 class="text-lg font-semibold text-siris-ink mt-2">
            {{ route.meta.title }}
          </h2>
          <p class="text-sm text-siris-muted mt-1 max-w-2xl leading-relaxed">
            Data untuk halaman ini belum tersedia. Buka menu lain atau kembali ke beranda.
          </p>
        </div>

        <div
          class="hidden sm:flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-md bg-siris-canvas border border-siris-border text-xs text-siris-muted"
        >
          <CircleSlash2
            class="w-4 h-4 text-siris-muted"
            aria-hidden="true"
          />
          <span>Peran yang diizinkan: {{ targetRole }}</span>
        </div>
      </div>

      <!-- Message Strip (Information) -->
      <div
        class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
        role="status"
      >
        <div class="flex items-start gap-2">
          <Info
            class="mt-0.5 h-4 w-4 shrink-0 text-siris-primary"
            aria-hidden="true"
          />
          <p>
            <RouterLink to="/" class="text-siris-primary underline">Kembali ke beranda</RouterLink>
          </p>
        </div>
      </div>
    </div>
  </div>
</template>