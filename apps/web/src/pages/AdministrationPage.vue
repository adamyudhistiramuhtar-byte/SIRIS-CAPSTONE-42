<script setup lang="ts">
import { computed } from 'vue';
import { History, Users } from 'lucide-vue-next';
import type { AdministrativePermission } from '@siris/contracts';
import CredentialResetPanel from '../components/management/CredentialResetPanel.vue';
import ManagedAccountActions from '../components/management/ManagedAccountActions.vue';
import { sessionStore } from '../shared/session/session-context';

const can = (permission: AdministrativePermission) => sessionStore.hasPermission(permission, 'ADMINISTRATIVE');
const hasDirectory = computed(() => can('account.manage'));
const hasHistory = computed(() => can('audit.admin.read'));
</script>

<template>
  <section class="space-y-4">
    <div v-if="hasDirectory || hasHistory" class="grid gap-3 sm:grid-cols-2">
      <RouterLink v-if="hasDirectory" to="/management/administration/accounts"
        class="flex items-start gap-3 rounded-2xl border border-siris-border bg-siris-card p-5 shadow-sm transition-colors hover:border-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2">
        <Users aria-hidden="true" class="mt-0.5 size-5 shrink-0 text-siris-primary" />
        <div><h2 class="text-base font-bold text-siris-primary">Kelola akun</h2>
          <p class="text-sm text-siris-muted">Buka daftar akun dan pilih akun untuk dikelola.</p></div>
      </RouterLink>
      <RouterLink v-if="hasHistory" to="/management/administration/audit"
        class="flex items-start gap-3 rounded-2xl border border-siris-border bg-siris-card p-5 shadow-sm transition-colors hover:border-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2">
        <History aria-hidden="true" class="mt-0.5 size-5 shrink-0 text-siris-primary" />
        <div><h2 class="text-base font-bold text-siris-primary">Riwayat perubahan</h2>
          <p class="text-sm text-siris-muted">Lihat perubahan akun dan izin di gudang aktif.</p></div>
      </RouterLink>
    </div>
    <CredentialResetPanel v-if="!hasDirectory && can('account.reset')" />
    <ManagedAccountActions v-if="!hasDirectory && can('permission.manage')" grant-only />
    <p v-if="!hasDirectory && !hasHistory && !can('account.reset') && !can('permission.manage')" class="text-sm text-siris-muted">
      Untuk mengubah akses gudang, minta izin Kelola akun kepada pengelola.
    </p>
  </section>
</template>