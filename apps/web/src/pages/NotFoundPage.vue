<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { SearchX } from 'lucide-vue-next';

const heading = ref<HTMLElement | null>(null);

onMounted(() => {
  heading.value?.focus();
});
</script>

<template>
  <section
    class="mx-auto max-w-2xl rounded-lg border border-siris-border bg-siris-card p-6"
    aria-labelledby="not-found-title"
  >
    <div class="flex items-start gap-3">
      <SearchX
        class="mt-0.5 h-6 w-6 shrink-0 text-siris-muted"
        aria-hidden="true"
      />
      <div>
        <h2
          id="not-found-title"
          ref="heading"
          tabindex="-1"
          class="text-lg font-semibold text-siris-ink focus:outline-none"
        >
          Halaman tidak ditemukan
        </h2>
        <p class="mt-2 text-sm text-siris-muted">
          Alamat yang Anda buka tidak tersedia. Periksa alamat atau gunakan menu untuk
          membuka halaman yang diizinkan.
        </p>
        <router-link
          to="/"
          class="mt-4 inline-flex min-h-9 items-center rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink hover:border-siris-primary hover:text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2"
        >
          Kembali ke Beranda
        </router-link>
      </div>
    </div>
  </section>
</template>