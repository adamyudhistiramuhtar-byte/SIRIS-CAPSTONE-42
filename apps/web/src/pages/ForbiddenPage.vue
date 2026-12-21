<script setup lang="ts">
import { ShieldAlert } from 'lucide-vue-next';
</script>

<template>
  <div
    class="p-6 rounded-2xl bg-siris-card border border-siris-border shadow-sm space-y-3"
    role="alert"
  >
    <div class="flex items-center gap-2 text-siris-ink">
      <ShieldAlert
        class="w-5 h-5 text-siris-danger"
        aria-hidden="true"
      />
      <h2 class="text-lg font-bold">
        Halaman tidak tersedia untuk peran atau mode saat ini
      </h2>
    </div>
    <p class="text-sm text-siris-muted max-w-xl">
      Anda tidak memiliki akses ke halaman yang diminta pada konteks saat ini.
      Gunakan menu di samping untuk membuka halaman yang tersedia.
    </p>
    <router-link
      to="/"
      class="inline-flex min-h-9 items-center rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary hover:bg-siris-primary-light focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2"
    >
      Kembali ke Beranda
    </router-link>
  </div>
</template>