<script setup lang="ts">
import ContentState from '../../components/patterns/ContentState.vue';
</script>

<template>
  <section class="space-y-4">
    <ContentState state="unavailable" message="Pengiriman permintaan belum tersedia. Periksa kebutuhan bahan dan notifikasi terkait melalui tautan berikut." />
    <div class="flex flex-wrap gap-4">
      <RouterLink to="/materials/work-orders" class="font-semibold text-siris-primary underline">Buka kebutuhan bahan produksi</RouterLink>
      <RouterLink to="/notifications" class="font-semibold text-siris-primary underline">Buka notifikasi</RouterLink>
    </div>
  </section>
</template>
