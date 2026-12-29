<script setup lang="ts">
import ContentState from '../../components/patterns/ContentState.vue';
</script>

<template>
  <section class="space-y-4">
    <ContentState state="unavailable" message="Koordinasi terkait work order (FR-50) menunggu persetujuan cakupan data, penerima, dan kontrak pengiriman permintaan. Referensi material serta notifikasi yang sudah tersedia dapat dibuka dari halaman berikut." />
    <div class="flex flex-wrap gap-4">
      <RouterLink to="/materials/work-orders" class="font-semibold text-siris-primary underline">Buka kebutuhan material WO</RouterLink>
      <RouterLink to="/notifications" class="font-semibold text-siris-primary underline">Buka notifikasi</RouterLink>
    </div>
  </section>
</template>
