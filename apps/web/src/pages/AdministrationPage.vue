<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AdministrativePermission } from '@siris/contracts';
import BaseButton from '../components/primitives/BaseButton.vue';
import CredentialResetPanel from '../components/management/CredentialResetPanel.vue';
import ManagedAccountActions from '../components/management/ManagedAccountActions.vue';
import { sessionStore } from '../shared/session/session-context';

const labels: Record<AdministrativePermission, string> = {
  'account.manage': 'Kelola akun',
  'account.reset': 'Reset kredensial akun',
  'scope.manage': 'Kelola cakupan gudang',
  'permission.manage': 'Kelola izin',
  'audit.admin.read': 'Baca riwayat administrasi',
};
const granted = computed(() => (Object.keys(labels) as AdministrativePermission[])
  .filter((permission) => sessionStore.hasPermission(permission, 'ADMINISTRATIVE')));
const showGrantLookup = ref(false);
</script>

<template>
  <section class="space-y-4 rounded-2xl border border-siris-border bg-siris-card p-5">
    <h2 class="text-base font-bold">Izin administrasi di gudang aktif</h2>
    <ul class="list-inside list-disc space-y-1">
      <li v-for="permission in granted" :key="permission">{{ labels[permission] }}</li>
    </ul>
    <ul class="flex flex-wrap gap-x-4 gap-y-2">
      <li v-if="granted.includes('account.manage')">
        <RouterLink to="/management/administration/accounts" class="font-semibold text-siris-primary underline">Daftar akun</RouterLink>
      </li>
      <li v-if="granted.includes('audit.admin.read')">
        <RouterLink to="/management/administration/audit" class="font-semibold text-siris-primary underline">Riwayat administrasi</RouterLink>
      </li>
    </ul>
    <BaseButton v-if="granted.includes('permission.manage') && !granted.includes('account.manage')" variant="secondary"
      @click="showGrantLookup = !showGrantLookup">Buka pengelolaan izin akun</BaseButton>
    <ManagedAccountActions v-if="showGrantLookup && granted.includes('permission.manage')" grant-only @close="showGrantLookup = false" />
    <CredentialResetPanel v-if="granted.includes('account.reset')" />
  </section>
</template>
