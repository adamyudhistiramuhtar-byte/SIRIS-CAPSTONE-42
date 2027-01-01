<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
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
import { actionLabel, formatDateTime, outcomeLabel, roleLabel, shortId } from '../shared/display/format';
import { sessionStore } from '../shared/session/session-context';

type Row = ManagedAccountDto | AdministrativeAuditDto;
const props = defineProps<{ view: 'accounts' | 'audit' }>();
const accountsView = props.view === 'accounts';
const title = accountsView ? 'Akun di gudang aktif' : 'Perubahan di gudang aktif';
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
const search = ref('');
const matchingAccounts = computed(() => {
  const query = search.value.trim().toLocaleLowerCase('id-ID');
  return accounts.value.filter(({ display_name, username }) =>
    display_name.toLocaleLowerCase('id-ID').includes(query) || username.toLocaleLowerCase('id-ID').includes(query));
});
const editing = ref<ManagedAccountDto>();
const creating = ref(false);
const notice = ref('');
const editor = ref<HTMLElement>();
const searchInput = ref<HTMLInputElement>();
useScopeRequests(() => { editing.value = undefined; creating.value = false; search.value = ''; notice.value = ''; });
async function openAccount(account?: ManagedAccountDto) {
  editing.value = account;
  creating.value = !account;
  notice.value = '';
  await nextTick();
  editor.value?.focus();
}
async function closeAccount() {
  editing.value = undefined;
  creating.value = false;
  await nextTick();
  searchInput.value?.focus();
}
function changed(account: ManagedAccountDto | null) {
  if (creating.value && account) notice.value = 'Akun berhasil ditambahkan.';
  if (account) { editing.value = account; creating.value = false; }
  void load();
}
function actorLabel(event: AdministrativeAuditDto) {
  if (event.actor_id && event.actor_id === sessionStore.state.accountId) return sessionStore.state.displayName;
  if (event.actor_id) return shortId('Akun', event.actor_id);
  return event.action === 'account.bootstrap' ? 'Sistem' : 'Pelaku tidak tercatat';
}
</script>

<template>
  <section class="space-y-4">
    <div v-if="!editing && !creating" class="flex flex-wrap items-center gap-3">
      <RouterLink to="/management/administration" class="text-sm font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Kembali ke Administrasi</RouterLink>
      <BaseButton variant="secondary" :loading="loading" @click="load()">Muat ulang</BaseButton>
      <BaseButton v-if="accountsView && sessionStore.hasPermission('scope.manage', 'ADMINISTRATIVE')" variant="secondary"
        @click="openAccount()">Tambah akun</BaseButton>
    </div>
    <p v-if="notice" role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-success bg-siris-success-bg px-4 py-3 text-sm text-siris-ink">{{ notice }}</p>
    <div v-if="accountsView && (editing || creating)" ref="editor" tabindex="-1">
      <ManagedAccountActions :key="editing?.account_id ?? 'new'" :account="editing" :create="creating"
        @changed="changed" @close="closeAccount" />
    </div>
    <template v-else>
      <ContentState v-if="error" state="error" :message="error" retry-label="Coba lagi" @retry="load()" />
      <ContentState v-if="loading && !data" state="loading" message="Memuat data administrasi…" />
      <TableSection v-if="data" :title="title" :has-next="!!cursor" :loading="loading" @next="load(true)">
        <template v-if="accountsView" #filters>
          <label class="grid max-w-sm gap-1 text-sm font-semibold">Cari di daftar akun
            <input ref="searchInput" v-model="search" type="search" placeholder="Nama atau nama pengguna"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary font-normal">
          </label>
        </template>
        <template #head>
          <tr v-if="accountsView">
            <th scope="col" class="p-3">Akun</th><th scope="col" class="p-3">Peran</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Tindakan</th>
          </tr>
          <tr v-else>
            <th scope="col" class="p-2 sm:p-3">Waktu (WIB) dan pelaku</th><th scope="col" class="p-2 sm:p-3">Perubahan</th><th scope="col" class="p-2 sm:p-3">Hasil</th><th scope="col" class="p-2 sm:p-3">Rujukan</th>
          </tr>
        </template>
        <template v-if="accountsView">
          <tr v-for="account in matchingAccounts" :key="account.account_id">
            <th scope="row" class="p-3 font-semibold">{{ account.display_name }}<span class="block break-all text-xs font-normal text-siris-muted">{{ account.username }}</span></th>
            <td class="p-3">{{ roleLabel(account.role) }}</td>
            <td class="p-3"><StatusBadge :variant="account.is_active ? 'success' : 'neutral'">{{ account.is_active ? 'Aktif' : 'Nonaktif' }}</StatusBadge></td>
            <td class="p-3"><BaseButton size="sm" variant="secondary"
              :aria-label="'Kelola akun ' + account.display_name + ' (' + account.username + ')'" @click="openAccount(account)">Kelola</BaseButton></td>
          </tr>
          <tr v-if="accounts.length && !matchingAccounts.length"><td colspan="4" class="p-3 text-siris-muted">
            {{ cursor ? 'Belum ada kecocokan di daftar yang tampil. Muat lainnya untuk melanjutkan.' : 'Tidak ada akun yang cocok.' }}
          </td></tr>
        </template>
        <template v-else>
          <tr v-for="event in events" :key="event.id">
            <th scope="row" class="whitespace-nowrap p-2 sm:p-3">{{ formatDateTime(event.created_at) }}
              <span class="block font-normal">{{ actorLabel(event) }}</span></th><td class="p-2 sm:p-3">{{ actionLabel(event.action) }}</td>
            <td class="p-2 sm:p-3">{{ outcomeLabel(event.outcome) }}</td>
            <td class="p-2 sm:p-3"><details>
              <summary class="cursor-pointer whitespace-nowrap text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
                :aria-label="'Lihat rujukan lengkap ' + shortId('REF', event.correlation_id)">{{ shortId('REF', event.correlation_id) }}</summary>
              <div class="mt-2 space-y-1 break-all text-xs">
                <p>Rujukan {{ event.correlation_id }}</p>
                <p v-if="event.actor_id">Rujukan pelaku {{ event.actor_id }}</p>
                <p v-if="event.context_safe?.account_id">Rujukan akun {{ event.context_safe.account_id }}</p>
                <p v-if="event.context_safe?.access_version !== undefined">Versi akses {{ event.context_safe.access_version }}</p>
              </div>
            </details></td>
          </tr>
        </template>
        <tr v-if="!data.items.length"><td colspan="4" class="p-3 text-siris-muted">{{ accountsView ? 'Belum ada akun.' : 'Belum ada perubahan.' }}</td></tr>
      </TableSection>
    </template>
  </section>
</template>
