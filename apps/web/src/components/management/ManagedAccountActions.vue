<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ADMINISTRATIVE_PERMISSIONS, BUSINESS_USER_ROLES, DELEGATED_PERMISSIONS,
  type AccountResetTargetDto, type DelegatedPermission, type ManagedAccountDto, type PermissionDto, type UserRole } from '@siris/contracts';
import BaseButton from '../primitives/BaseButton.vue';
import ContentState from '../patterns/ContentState.vue';
import TableSection from '../patterns/TableSection.vue';
import MutationFeedback from '../warehouse/MutationFeedback.vue';
import CredentialResetPanel from './CredentialResetPanel.vue';
import { apiClient, ApiClientError } from '../../shared/api/client';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { roleLabel, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ account?: ManagedAccountDto; create?: boolean; grantOnly?: boolean }>();
const emit = defineEmits<{ changed: [account: ManagedAccountDto | null]; close: [] }>();
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const lookup = ref('');
const grantTarget = ref('');
const showGrants = ref(false);
const resetOpened = ref(false);
const resetPanel = ref<InstanceType<typeof CredentialResetPanel>>();
const targetId = computed(() => props.account?.account_id ?? grantTarget.value);
const other = computed(() => !!targetId.value && targetId.value !== sessionStore.state.accountId);
const can = (permission: (typeof ADMINISTRATIVE_PERMISSIONS)[number]) => sessionStore.hasPermission(permission, 'ADMINISTRATIVE');
const mayProvision = computed(() => !!props.create && can('account.manage') && can('scope.manage'));
const mayManage = computed(() => !!props.account && other.value && can('account.manage'));
const mayReset = computed(() => !!props.account && other.value && can('account.reset'));
const mayGrant = computed(() => other.value && can('permission.manage'));
const confirmedGrantTarget = computed(() => !!props.account || lookup.value.trim().toLowerCase() === grantTarget.value);
const warehouseSummary = computed(() => {
  const ids = props.account?.warehouse_ids ?? [];
  const names = sessionStore.state.warehouses.filter(({ id }) => ids.includes(id)).map(({ name }) => name);
  const otherWarehouses = ids.length - names.length;
  if (otherWarehouses > 0) names.push(`${otherWarehouses} gudang lain`);
  return names.join(', ') || 'Belum ada gudang';
});
const role = ref<UserRole>('WAREHOUSE');
const active = ref(true);
const scopes = ref<string[]>([]);
const editScopes = ref(false);
const username = ref('');
const name = ref('');
const verifier = ref('');
const formError = ref('');
const completed = ref('');
const copyStatus = ref('');
const accountPath = '/management/accounts';

watch(() => [props.account, props.create, warehouseId.value], () => {
  role.value = props.account?.role ?? 'WAREHOUSE';
  active.value = props.account?.is_active ?? true;
  scopes.value = [...(props.account?.warehouse_ids ?? (warehouseId.value ? [warehouseId.value] : []))];
  editScopes.value = false;
  verifier.value = ''; username.value = ''; name.value = ''; formError.value = ''; completed.value = ''; copyStatus.value = '';
}, { immediate: true });
watch(lookup, () => { formError.value = ''; });

const authorized = useScopedResource(['MANAGEMENT'], () =>
  mayProvision.value || mayManage.value && editScopes.value && can('scope.manage') ? 'account-scopes' : null,
  async (_, scope, signal) => {
    const rows = await Promise.all(sessionStore.state.warehouses.map(async (warehouse) => {
      try {
        const { data } = await apiClient.get<{ warehouse_id: string; permissions: PermissionDto[] }>('/auth/permissions',
          { params: { warehouse_id: warehouse.id, mode: scope.mode }, signal, responseFormat: 'envelope' });
        return data.warehouse_id === warehouse.id && ['account.manage', 'scope.manage'].every((permission) =>
          data.permissions.some((grant) => grant.permission === permission && grant.projection === 'ADMINISTRATIVE')) ? warehouse : null;
      } catch (cause) {
        if (cause instanceof ApiClientError && cause.statusCode === 403) return null;
        throw cause;
      }
    }));
    return rows.filter((row): row is NonNullable<typeof row> => !!row);
  }, 'gudang yang boleh dikelola');
const grants = useScopedResource(['MANAGEMENT'], () =>
  mayGrant.value && (props.grantOnly || showGrants.value) ? targetId.value : null,
  async (id, scope, signal) => {
    const { data } = await apiClient.get<{ warehouse_id: string; mode: 'UJI'; account_id: string; version: number; permissions: DelegatedPermission[] }>(
      accountPath + '/' + encodeURIComponent(id) + '/permissions', { params: scope, signal, responseFormat: 'envelope' });
    if (data.account_id !== id || data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode)
      throw new Error('Izin akun sudah berubah.');
    return data;
  }, 'izin akun pada gudang aktif');
const mutation = useScopedMutation<ManagedAccountDto | { account_id: string; version: number; granted: boolean }>('MANAGEMENT', (result) => {
  if ('username' in result) emit('changed', result);
  else {
    if (props.account) emit('changed', { ...props.account, version: result.version });
    void grants.load();
  }
  completed.value = 'Perubahan tersimpan.';
  verifier.value = '';
}, () => targetId.value || (props.create ? 'create' : ''));

function safeVerifier() {
  if (/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/i.test(verifier.value.trim())) return verifier.value.trim();
  formError.value = 'Kode tidak valid. Minta kode pembuatan akun dari pengelola.';
  return '';
}
function provision() {
  if (!mayProvision.value || !username.value.trim() || !name.value.trim() || !warehouseId.value || !scopes.value.includes(warehouseId.value) ||
    mutation.stale.value || scopes.value.some((id) => !authorized.data.value?.some((row) => row.id === id))) return;
  const value = safeVerifier();
  if (!value) return;
  verifier.value = ''; formError.value = '';
  void mutation.submit({ path: accountPath, body: { username: username.value.trim(), display_name: name.value.trim(), role: role.value,
    warehouse_ids: [...scopes.value], credential_verifier: value }, confirmation: 'Tambahkan akun dengan peran dan gudang yang dipilih?' });
}
function update(revokeOnly: boolean) {
  const account = props.account;
  if (!account || !mayManage.value || locked.value) return;
  if (!revokeOnly && editScopes.value && (!scopes.value.length || scopes.value.some((id) => !authorized.data.value?.some((row) => row.id === id)))) return;
  void mutation.submit({ path: accountPath + '/' + account.account_id + '/access', method: 'PATCH',
    body: { expected_version: account.version, role: revokeOnly ? account.role : role.value, is_active: revokeOnly ? account.is_active : active.value,
      ...(revokeOnly ? { revoke_sessions: true } : editScopes.value ? { warehouse_ids: [...scopes.value] } : {}) },
    confirmation: revokeOnly ? `Keluarkan ${account.username} dari semua sesi aktif?` : `Simpan perubahan akses untuk ${account.username}?` });
}
const grantOptions = computed(() => DELEGATED_PERMISSIONS.filter((permission) => {
  const warehouseRole = permission === 'damage.verify' || permission === 'supplier.case.verify_physical';
  if (props.account && props.account.role !== (warehouseRole ? 'WAREHOUSE' : 'MANAGEMENT')) return false;
  return !(ADMINISTRATIVE_PERMISSIONS as readonly string[]).includes(permission) ||
    sessionStore.hasPermission(permission, 'ADMINISTRATIVE');
}));
const labels: Record<DelegatedPermission, string> = {
  'account.manage': 'Kelola akun', 'account.reset': 'Atur ulang kata sandi', 'scope.manage': 'Ubah akses gudang',
  'permission.manage': 'Kelola izin akun', 'audit.admin.read': 'Lihat riwayat perubahan', 'revision.approve': 'Verifikasi koreksi data',
  'damage.verify': 'Periksa barang rusak', 'damage.oversight.read': 'Pantau kasus barang rusak',
  'supplier.case.verify_physical': 'Periksa fisik barang dari pemasok',
  'supplier.case.verify_evaluation': 'Tinjau penyelesaian masalah pemasok', 'recommendation.assign': 'Buat penugasan',
  'recommendation.verify': 'Tinjau hasil penugasan', 'kpi.config.propose': 'Usulkan aturan penilaian', 'kpi.config.approve': 'Putuskan usulan indikator kinerja',
};
function changeGrant(permission: DelegatedPermission) {
  const basis = grants.data.value;
  if (!basis || !mayGrant.value || !confirmedGrantTarget.value || !grantOptions.value.includes(permission) || locked.value) return;
  const granted = !basis.permissions.includes(permission);
  if (granted && props.account && !props.account.is_active) return;
  void mutation.submit({ path: accountPath + '/' + basis.account_id + '/permissions',
    body: { expected_version: basis.version, permission, granted },
    confirmation: `${granted ? 'Berikan' : 'Cabut'} izin ${labels[permission]} untuk ${props.account?.username ?? shortId('Akun', basis.account_id)} di gudang aktif?` });
}
const busy = computed(() => mutation.pending.value || mutation.unconfirmed.value || resetPanel.value?.busy === true);
const locked = computed(() => busy.value || mutation.stale.value);
function refreshAfterReset(result: AccountResetTargetDto) {
  const account = props.account;
  if (!account || account.account_id !== result.account_id) return;
  emit('changed', { ...account, version: result.version });
  void grants.load();
}
function lookupGrant() {
  if (busy.value) return;
  const id = lookup.value.trim().toLowerCase();
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) || id === sessionStore.state.accountId) {
    grantTarget.value = '';
    formError.value = 'Tempel rujukan lengkap untuk akun lain.';
    return;
  }
  formError.value = '';
  if (grantTarget.value === id) void mutation.reloadBasis(grants.load);
  else grantTarget.value = id;
}
async function copyReference() {
  if (!props.account) return;
  try {
    await navigator.clipboard.writeText(props.account.account_id);
    copyStatus.value = 'Rujukan akun disalin.';
  } catch {
    copyStatus.value = 'Salin rujukan akun dari teks di atas.';
  }
}
</script>

<template>
  <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-lg font-semibold text-siris-ink">{{ create ? 'Tambah akun' : grantOnly ? 'Izin akun' : account?.display_name }}</h2>
      <BaseButton v-if="!grantOnly" variant="tertiary" :disabled="busy" @click="emit('close')">Kembali ke daftar</BaseButton>
    </div>
    <p v-if="account" class="break-all text-sm text-siris-muted">{{ account.username }} · {{ roleLabel(account.role) }}
      · {{ account.is_active ? 'Aktif' : 'Nonaktif' }}</p>
    <p v-if="account" class="text-sm"><span class="font-semibold">Akses gudang</span> · {{ warehouseSummary }}</p>
    <p v-if="account && !other" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">Perubahan untuk akun Anda harus dilakukan oleh pengelola lain.</p>
    <p v-if="completed" role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-success bg-siris-success-bg px-4 py-3 text-sm text-siris-ink">{{ completed }}</p>
    <ContentState v-if="authorized.error.value" state="error" :message="authorized.error.value" retry-label="Coba lagi" @retry="authorized.load()" />
    <ContentState v-else-if="authorized.loading.value && (mayProvision || editScopes)" state="loading" message="Memuat pilihan gudang…" />
    <form v-if="grantOnly && can('permission.manage')" class="flex flex-wrap items-end gap-3" @submit.prevent="lookupGrant">
      <label class="grid gap-1 text-sm text-siris-ink">Rujukan akun
        <input v-model.trim="lookup" required maxlength="36" placeholder="Tempel rujukan dari pengelola" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary" :disabled="busy">
      </label>
      <BaseButton type="submit" :loading="grants.loading.value" :disabled="busy">Periksa akun</BaseButton>
    </form>

    <form v-if="mayProvision || mayManage" class="space-y-3" @submit.prevent="mayProvision ? provision() : update(false)">
      <h3 v-if="mayManage" class="font-semibold">Akses akun</h3>
      <fieldset :disabled="locked" class="grid gap-3 sm:grid-cols-2">
        <template v-if="mayProvision">
          <label class="grid gap-1 text-sm text-siris-ink">Nama pengguna<input v-model.trim="username" required maxlength="64" autocomplete="off" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"></label>
          <label class="grid gap-1 text-sm text-siris-ink">Nama<input v-model.trim="name" required maxlength="128" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"></label>
        </template>
        <label class="grid gap-1 text-sm text-siris-ink">Peran<select v-model="role" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
          <option v-for="code in BUSINESS_USER_ROLES" :key="code" :value="code">{{ roleLabel(code) }}</option></select>
        </label>
        <label v-if="mayManage" class="flex items-center gap-2 text-sm text-siris-ink"><input v-model="active" type="checkbox"> Akun aktif</label>
        <label v-if="mayManage && can('scope.manage')" class="flex items-center gap-2 text-sm text-siris-ink"><input v-model="editScopes" type="checkbox"> Ubah akses gudang</label>
        <label v-if="mayProvision" class="grid gap-1 text-sm text-siris-ink">Kode pembuatan akun
          <input v-model="verifier" required type="password" autocomplete="off" maxlength="255" placeholder="Tempel kode dari pengelola" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary">
        </label>
        <fieldset v-if="mayProvision || editScopes" class="space-y-2 sm:col-span-2">
          <legend class="text-sm font-semibold text-siris-ink">Gudang yang boleh diakses</legend>
          <label v-for="warehouse in authorized.data.value" :key="warehouse.id" class="flex items-center gap-2 text-sm text-siris-ink">
            <input v-model="scopes" type="checkbox" :value="warehouse.id" :disabled="mayProvision && warehouse.id === warehouseId">{{ warehouse.name }}
          </label>
        </fieldset>
      </fieldset>
      <div class="flex flex-wrap gap-3">
        <BaseButton type="submit" :disabled="locked || (mayProvision || editScopes) && !authorized.data.value?.length">{{ mayProvision ? 'Tambah akun' : 'Simpan perubahan' }}</BaseButton>
        <BaseButton v-if="mayManage" variant="secondary" :disabled="locked" @click="update(true)">Keluarkan dari semua sesi</BaseButton>
      </div>
    </form>
    <details v-if="can('permission.manage') && (grantOnly ? mayGrant && confirmedGrantTarget : other && grantOptions.length)" :open="grantOnly"
      class="rounded-lg border border-siris-border p-3" @toggle="showGrants = ($event.target as HTMLDetailsElement).open">
      <summary class="cursor-pointer font-semibold">Izin tambahan</summary>
      <div v-if="confirmedGrantTarget" class="mt-3">
        <ContentState v-if="grants.error.value" state="error" :message="grants.error.value" retry-label="Coba lagi" @retry="grants.load()" />
        <ContentState v-else-if="grants.loading.value" state="loading" message="Memuat izin akun…" />
        <TableSection v-else-if="grants.data.value" :title="grantOnly ? 'Izin ' + shortId('Akun', grants.data.value.account_id) : 'Izin di gudang aktif'">
          <template #head><tr><th scope="col" class="p-3">Izin</th><th scope="col" class="p-3">Status</th><th scope="col" class="p-3">Tindakan</th></tr></template>
          <tr v-for="permission in grantOptions" :key="permission">
            <th scope="row" class="p-3">{{ labels[permission] }}</th><td class="p-3">{{ grants.data.value.permissions.includes(permission) ? 'Aktif' : 'Belum aktif' }}</td>
            <td class="p-3"><BaseButton size="sm" variant="secondary" :disabled="locked || !!account && !account.is_active && !grants.data.value.permissions.includes(permission)"
              :aria-label="(grants.data.value.permissions.includes(permission) ? 'Cabut izin ' : 'Berikan izin ') + labels[permission]"
              @click="changeGrant(permission)">{{ grants.data.value.permissions.includes(permission) ? 'Cabut' : 'Berikan' }}</BaseButton></td>
          </tr>
        </TableSection>
      </div>
    </details>
    <details v-if="mayReset && account" class="rounded-lg border border-siris-border p-3"
      @toggle="resetOpened ||= ($event.target as HTMLDetailsElement).open">
      <summary class="cursor-pointer font-semibold">Atur ulang kata sandi</summary>
      <CredentialResetPanel v-if="resetOpened" ref="resetPanel" class="mt-3" :account-id="account.account_id" :disabled="locked" @changed="refreshAfterReset" />
    </details>
    <details v-if="account" class="text-sm">
      <summary class="cursor-pointer text-siris-primary">Rujukan untuk pengelola</summary>
      <p class="mt-2 break-all">{{ account.account_id }}</p>
      <BaseButton size="sm" variant="tertiary" @click="copyReference">Salin rujukan akun</BaseButton>
      <p v-if="copyStatus" role="status">{{ copyStatus }}</p>
    </details>
    <p v-if="formError" role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink">{{ formError }}</p>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="mutation.stale.value && grantOnly" size="sm" variant="secondary" @click="lookupGrant">Muat ulang izin</BaseButton>
    <p v-else-if="mutation.stale.value" class="rounded-lg border border-siris-warning bg-siris-warning-bg px-3 py-2.5 text-sm text-siris-warning">Kembali ke daftar, lalu buka akun ini lagi sebelum menyimpan.</p>
  </section>
</template>
