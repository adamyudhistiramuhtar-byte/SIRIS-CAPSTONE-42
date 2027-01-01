<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Info, CircleSlash2 } from 'lucide-vue-next';

const route = useRoute();

const useCaseId = computed(() => (route.meta.ucId as string) || 'UC-XX');
const isViewOnly = computed(() => route.meta.viewOnly === true);
const targetRole = computed(() => (route.meta.role as string) || 'Purchasing / Warehouse');
</script>

<template>
  <div class="space-y-6">
    <!-- Feature Context Notice -->
    <div class="p-6 rounded-lg bg-siris-card border border-siris-border space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-info-bg text-siris-info before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
            >
              {{ useCaseId }}
            </span>
            <span
              v-if="isViewOnly"
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-canvas text-siris-ink before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
            >
              Hanya lihat (UJI)
            </span>
            <span
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-semibold bg-siris-warning-bg text-siris-warning before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-['']"
            >
              UJI — integrasi belum tersedia
            </span>
          </div>
          <h2 class="text-lg font-semibold text-siris-ink mt-2">
            {{ route.meta.title }}
          </h2>
          <p class="text-sm text-siris-muted mt-1 max-w-2xl leading-relaxed">
            Route tersedia untuk pemeriksaan navigasi dan role. Alur bisnis, API runtime, dan sumber
            data belum terintegrasi pada branch ini. Halaman ini tidak menampilkan fixture sebagai
            hasil backend dan tidak menawarkan aksi simulasi.
          </p>
        </div>

        <div
          class="hidden sm:flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-md bg-siris-canvas border border-siris-border text-xs text-siris-muted"
        >
          <CircleSlash2
            class="w-4 h-4 text-siris-muted"
            aria-hidden="true"
          />
          <span>Role yang diizinkan: {{ targetRole }}</span>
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
            Status kemampuan: <strong>belum dapat dicoba</strong>. Tidak ada permintaan API yang
            dikirim dari halaman ini. Integrasi akan dibuka setelah endpoint, persistence, dan
            otorisasi server tersedia.
            <span v-if="isViewOnly"> Use case ini tetap hanya lihat; mutasi belum diizinkan.</span>
          </p>
        </div>
      </div>
    </div>
  </div>
</template>