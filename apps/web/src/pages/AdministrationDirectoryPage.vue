<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ManagedAccountDto, ScopedPage } from '@siris/contracts';
import BaseButton from '../components/primitives/BaseButton.vue';
import StatusBadge from '../components/primitives/StatusBadge.vue';
import ContentState from '../components/patterns/ContentState.vue';
import TableSection from '../components/patterns/TableSection.vue';
import ManagedAccountActions from '../components/management/ManagedAccountActions.vue';
import type { AdministrativeAuditDto } from '../shared/api/phase10-contracts';
import { useScopedCursorList } from '../shared/composables/useScopedCursorList';
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { businessReadError } from '../shared/display/business';
import { actionLabel, formatDateTime, outcomeLabel, roleLabel } from '../shared/display/format';
import { sessionStore } from '../shared/session/session-context';

type Row = ManagedAccountDto | AdministrativeAuditDto;
const props = defineProps<{ view: 'accounts' | 'audit' }>();
const accountsView = props.view === 'accounts';
const title = accountsView ? 'Akun di gudang aktif' : 'Riwayat administrasi gudang aktif';
const { data, loading, error, cursor, load } = useScopedCursorList<Row, ScopedPage<Row>>({
  path: accountsView ? '/management/accounts' : '/management/audit',
  filters: () => ({ limit: 30 }),
  reset: () => {},
  key: (row) => 'account_id' in row ? row.account_id : row.id,
  error: (cause) => businessReadError(cause, accountsView ? 'daftar akun' : 'riwayat administrasi'),
  canRead: () => sessionStore.state.role === 'MANAGEMENT'
    && sessionStore.hasPermission(accountsView ? 'account.manage' : 'audit.admin.read', 'ADMINISTRATIVE'),
});
const accounts = computed(() => data.value?.items.filter((row): row is ManagedAccountDto => 'account_id' in row) ?? []);
const events = computed(() => data.value?.items.filter((row): row is AdministrativeAuditDto => 'action' in row) ?? []);
const editing = ref<ManagedAccountDto>();
const creating = ref(false);
useScopeRequests(() => { editing.value = undefined; creating.value = false; });
function changed(account: ManagedAccountDto | null) {
  if (account) { editing.value = account; creating.value = false; }
  void load();
}
function refresh() {
  editing.value = undefined;
  creating.value = false;
  void load();
}
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <RouterLink to="/management/administration" class="text-sm font-semibold text-siris-primary underline">Administrasi</RouterLink>
      <BaseButton variant="secondary" :loading="loading" @click="refresh">Muat ulang</BaseButton>
      <BaseButton v-if="accountsView && sessionStore.hasPermission('scope.manage', 'ADMINISTRATIVE')" variant="secondary"
        @click="editing = undefined; creating = true">Provisioning akun</BaseButton>
    </div>
    <ManagedAccountActions v-if="accountsView && (editing || creating)" :key="editing?.account_id ?? 'new'" :account="editing" :create="creating"
      @changed="changed" @close="editing = undefined; creating = false" />
    <ContentState v-if="error" state="error" :message="error" retry-label="Coba lagi" @retry="load()" />
    <ContentState v-if="loading && !data" state="loading" message="Memuat data administrasi…" />
    <TableSection v-if="data" :title="title" :has-next="!!cursor" :loading="loading" @next="load(true)">
      <template #head>
        <tr v-if="accountsView">
          <th scope="col" class="p-3">Nama pengguna</th><th scope="col" class="p-3">Nama</th><th scope="col" class="p-3">Peran</th><th scope="col" class="p-3">Status akun</th>
        </tr>
        <tr v-else>
          <th scope="col" class="p-3">Waktu (WIB) dan pelaku</th><th scope="col" class="p-3">Tindakan</th><th scope="col" class="p-3">Hasil</th><th scope="col" class="p-3">Referensi audit</th>
        </tr>
      </template>
      <template v-if="accountsView">
        <tr v-for="account in accounts" :key="account.account_id">
          <th scope="row" class="p-3 font-semibold"><button type="button" class="text-siris-primary underline"
            @click="creating = false; editing = account">{{ account.username }}</button></th><td class="p-3">{{ account.display_name }}</td>
          <td class="p-3">{{ roleLabel(account.role) }}</td>
          <td class="p-3"><StatusBadge :variant="account.is_active ? 'success' : 'neutral'">{{ account.is_active ? 'Aktif' : 'Nonaktif' }}</StatusBadge></td>
        </tr>
      </template>
      <template v-else>
        <tr v-for="event in events" :key="event.id">
          <th scope="row" class="whitespace-nowrap p-3">{{ formatDateTime(event.created_at) }}
            <span class="block font-normal">{{ event.actor_id ?? 'Pelaku belum diketahui' }}</span></th><td class="p-3">{{ actionLabel(event.action) }}</td>
          <td class="p-3">{{ outcomeLabel(event.outcome) }}</td><td class="break-all p-3">{{ event.correlation_id }}
            <span v-if="event.context_safe?.account_id" class="block">Akun {{ event.context_safe.account_id }}</span>
            <span v-if="event.context_safe?.access_version !== undefined" class="block">Versi akses {{ event.context_safe.access_version }}</span></td>
        </tr>
      </template>
      <tr v-if="!data.items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada catatan administrasi yang dapat ditampilkan.</td></tr>
    </TableSection>
  </section>
</template>
