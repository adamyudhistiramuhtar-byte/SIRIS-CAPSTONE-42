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
import { roleLabel } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ account?: ManagedAccountDto; create?: boolean; grantOnly?: boolean }>();
const emit = defineEmits<{ changed: [account: ManagedAccountDto | null]; close: [] }>();
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const lookup = ref('');
const grantTarget = ref('');
const targetId = computed(() => props.account?.account_id ?? grantTarget.value);
const other = computed(() => !!targetId.value && targetId.value !== sessionStore.state.accountId);
const can = (permission: (typeof ADMINISTRATIVE_PERMISSIONS)[number]) => sessionStore.hasPermission(permission, 'ADMINISTRATIVE');
const mayProvision = computed(() => !!props.create && can('account.manage') && can('scope.manage'));
const mayManage = computed(() => !!props.account && other.value && can('account.manage'));
const mayReset = computed(() => !!props.account && other.value && can('account.reset'));
const mayGrant = computed(() => other.value && can('permission.manage'));
const role = ref<UserRole>('WAREHOUSE');
const active = ref(true);
const scopes = ref<string[]>([]);
const editScopes = ref(false);
const username = ref('');
const name = ref('');
const verifier = ref('');
const formError = ref('');
const completed = ref('');
const accountPath = '/management/accounts';

watch(() => [props.account, props.create, warehouseId.value], () => {
  role.value = props.account?.role ?? 'WAREHOUSE';
  active.value = props.account?.is_active ?? true;
  scopes.value = [...(props.account?.warehouse_ids ?? (warehouseId.value ? [warehouseId.value] : []))];
  editScopes.value = false;
  verifier.value = ''; username.value = ''; name.value = ''; formError.value = ''; completed.value = '';
}, { immediate: true });

const authorized = useScopedResource(['MANAGEMENT'], () => mayProvision.value || mayManage.value && can('scope.manage') ? 'account-scopes' : null,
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
const grants = useScopedResource(['MANAGEMENT'], () => mayGrant.value ? targetId.value : null,
  async (id, scope, signal) => {
    const { data } = await apiClient.get<{ warehouse_id: string; mode: 'UJI'; account_id: string; version: number; permissions: DelegatedPermission[] }>(
      accountPath + '/' + encodeURIComponent(id) + '/permissions', { params: scope, signal, responseFormat: 'envelope' });
    if (data.account_id !== id || data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode)
      throw new Error('Cakupan izin berubah.');
    return data;
  }, 'izin akun pada gudang aktif');
const mutation = useScopedMutation<ManagedAccountDto | { account_id: string; version: number; granted: boolean }>('MANAGEMENT', (result) => {
  if ('username' in result) emit('changed', result);
  else {
    if (props.account) emit('changed', { ...props.account, version: result.version });
    void grants.load();
  }
  completed.value = 'Perubahan administrasi tersimpan. Periksa versi akses terbaru.';
  verifier.value = '';
}, () => targetId.value || (props.create ? 'create' : ''));

function safeVerifier() {
  if (/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/i.test(verifier.value.trim())) return verifier.value.trim();
  formError.value = 'Gunakan verifier yang diterbitkan melalui proses operator terotorisasi.';
  return '';
}
function provision() {
  if (!mayProvision.value || !username.value.trim() || !name.value.trim() || !warehouseId.value || !scopes.value.includes(warehouseId.value) ||
    mutation.stale.value || scopes.value.some((id) => !authorized.data.value?.some((row) => row.id === id))) return;
  const value = safeVerifier();
  if (!value) return;
  verifier.value = ''; formError.value = '';
  void mutation.submit({ path: accountPath, body: { username: username.value.trim(), display_name: name.value.trim(), role: role.value,
    warehouse_ids: [...scopes.value], credential_verifier: value }, confirmation: 'Buat akun internal dengan role dan cakupan gudang terpilih?' });
}
function update(revokeOnly: boolean) {
  const account = props.account;
  if (!account || !mayManage.value || mutation.stale.value) return;
  if (!revokeOnly && editScopes.value && (!scopes.value.length || scopes.value.some((id) => !authorized.data.value?.some((row) => row.id === id)))) return;
  void mutation.submit({ path: accountPath + '/' + account.account_id + '/access', method: 'PATCH',
    body: { expected_version: account.version, role: revokeOnly ? account.role : role.value, is_active: revokeOnly ? account.is_active : active.value,
      ...(revokeOnly ? { revoke_sessions: true } : editScopes.value ? { warehouse_ids: [...scopes.value] } : {}) },
    confirmation: revokeOnly ? 'Cabut sesi aktif akun ini?' : 'Simpan akses akun? Server akan memvalidasi gudang dan izin terdampak.' });
}
const grantOptions = computed(() => DELEGATED_PERMISSIONS.filter((permission) => {
  const warehouseRole = permission === 'damage.verify' || permission === 'supplier.case.verify_physical';
  if (props.account && props.account.role !== (warehouseRole ? 'WAREHOUSE' : 'MANAGEMENT')) return false;
  return !(ADMINISTRATIVE_PERMISSIONS as readonly string[]).includes(permission) ||
    sessionStore.hasPermission(permission, 'ADMINISTRATIVE');
}));
const labels: Record<DelegatedPermission, string> = {
  'account.manage': 'Kelola akun', 'account.reset': 'Reset kredensial', 'scope.manage': 'Kelola cakupan gudang',
  'permission.manage': 'Kelola izin tambahan', 'audit.admin.read': 'Baca audit administrasi', 'revision.approve': 'Verifikasi koreksi data',
  'damage.verify': 'Verifikasi fisik kerusakan', 'damage.oversight.read': 'Baca pengawasan kasus kerusakan',
  'supplier.case.verify_physical': 'Verifikasi fisik kasus pemasok',
  'supplier.case.verify_evaluation': 'Verifikasi evaluasi kasus pemasok', 'recommendation.assign': 'Buat penugasan',
  'recommendation.verify': 'Verifikasi hasil penugasan', 'kpi.config.propose': 'Usulkan kebijakan KPI', 'kpi.config.approve': 'Putuskan usulan kebijakan KPI',
};
function changeGrant(permission: DelegatedPermission) {
  const basis = grants.data.value;
  if (!basis || !mayGrant.value || !grantOptions.value.includes(permission) || mutation.stale.value) return;
  const granted = !basis.permissions.includes(permission);
  if (granted && props.account && !props.account.is_active) return;
  void mutation.submit({ path: accountPath + '/' + basis.account_id + '/permissions',
    body: { expected_version: basis.version, permission, granted },
    confirmation: (granted ? 'Berikan izin ' : 'Cabut izin ') + labels[permission] + ' pada gudang aktif?' });
}
const locked = computed(() => mutation.pending.value || mutation.unconfirmed.value || mutation.stale.value);
function refreshAfterReset(result: AccountResetTargetDto) {
  const account = props.account;
  if (!account || account.account_id !== result.account_id) return;
  emit('changed', { ...account, version: result.version });
  void grants.load();
}
function lookupGrant() {
  const id = lookup.value.trim().toLowerCase();
  if (id === sessionStore.state.accountId) {
    grantTarget.value = '';
    formError.value = 'Izin akun sendiri tidak dapat diubah.';
    return;
  }
  formError.value = '';
  if (grantTarget.value === id) void mutation.reloadBasis(grants.load);
  else grantTarget.value = id;
}
</script>

<template>
  <section class="space-y-4 rounded-xl border border-siris-border p-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="font-bold">{{ create ? 'Provisioning Akun Internal' : grantOnly ? 'Kelola Izin Akun yang Dirujuk' : account?.display_name }}</h2>
      <BaseButton variant="tertiary" :disabled="mutation.pending.value || mutation.unconfirmed.value" @click="emit('close')">Tutup detail akun</BaseButton>
    </div>
    <p v-if="account">{{ account.username }} · {{ roleLabel(account.role) }} · versi akses {{ account.version }}
      · {{ account.is_active ? 'Aktif' : 'Nonaktif' }}</p>
    <p v-if="account">Gudang yang terlihat {{ account.warehouse_ids.join(', ') || 'Belum tersedia' }}.</p>
    <p v-if="account && !other" class="text-sm">Perubahan akses akun sendiri tidak tersedia dari halaman ini.</p>
    <p v-if="completed" role="status">{{ completed }}</p>
    <ContentState v-if="authorized.error.value || grants.error.value" state="error" :message="authorized.error.value || grants.error.value" />
    <ContentState v-else-if="authorized.loading.value || grants.loading.value" state="loading" message="Memeriksa cakupan administrasi…" />
    <form v-if="grantOnly && can('permission.manage')" class="flex flex-wrap items-end gap-3" @submit.prevent="lookupGrant">
      <label class="grid gap-1">ID akun dalam gudang aktif
        <input v-model.trim="lookup" required maxlength="36" class="rounded border p-2" :disabled="mutation.pending.value || mutation.unconfirmed.value">
      </label>
      <BaseButton type="submit" :loading="grants.loading.value" :disabled="mutation.pending.value || mutation.unconfirmed.value">Periksa izin akun</BaseButton>
      <p v-if="grants.data.value" class="text-sm">Versi akses {{ grants.data.value.version }}. Server memeriksa role, status akun, dan izin yang dapat didelegasikan.</p>
    </form>

    <form v-if="mayProvision || mayManage" class="space-y-3" @submit.prevent="mayProvision ? provision() : update(false)">
      <fieldset :disabled="locked" class="grid gap-3 sm:grid-cols-2">
        <template v-if="mayProvision">
          <label class="grid gap-1">Nama pengguna<input v-model.trim="username" required maxlength="64" autocomplete="off" class="rounded border p-2"></label>
          <label class="grid gap-1">Nama tampilan<input v-model.trim="name" required maxlength="128" class="rounded border p-2"></label>
        </template>
        <label class="grid gap-1">Peran<select v-model="role" class="rounded border p-2">
          <option v-for="code in BUSINESS_USER_ROLES" :key="code" :value="code">{{ roleLabel(code) }}</option></select>
        </label>
        <label v-if="mayManage" class="flex items-center gap-2"><input v-model="active" type="checkbox"> Akun aktif</label>
        <label v-if="mayManage && can('scope.manage')" class="flex items-center gap-2"><input v-model="editScopes" type="checkbox"> Ubah cakupan gudang</label>
        <label v-if="mayProvision" class="grid gap-1">Verifier internal dari operator
          <input v-model="verifier" required type="password" autocomplete="off" maxlength="255" class="rounded border p-2">
        </label>
        <fieldset v-if="mayProvision || editScopes" class="space-y-2 sm:col-span-2">
          <legend>Gudang dalam cakupan administrasi</legend>
          <label v-for="warehouse in authorized.data.value" :key="warehouse.id" class="flex items-center gap-2">
            <input v-model="scopes" type="checkbox" :value="warehouse.id" :disabled="mayProvision && warehouse.id === warehouseId">{{ warehouse.name }}
          </label>
        </fieldset>
      </fieldset>
      <div class="flex flex-wrap gap-3">
        <BaseButton type="submit" :disabled="locked || mayProvision && !authorized.data.value?.length">{{ mayProvision ? 'Buat akun internal' : 'Simpan akses' }}</BaseButton>
        <BaseButton v-if="mayManage" variant="secondary" :disabled="locked" @click="update(true)">Cabut sesi akun</BaseButton>
      </div>
    </form>
    <CredentialResetPanel v-if="mayReset && account" :account-id="account.account_id" :disabled="locked" @changed="refreshAfterReset" />
    <TableSection v-if="mayGrant && grants.data.value" title="Izin Tambahan pada Gudang Aktif">
      <template #head><tr><th scope="col" class="p-3">Izin</th><th scope="col" class="p-3">Cakupan hak</th><th scope="col" class="p-3">Tindakan</th></tr></template>
      <tr v-for="permission in grantOptions" :key="permission">
        <th scope="row" class="p-3">{{ labels[permission] }}</th><td class="p-3">{{ grants.data.value.permissions.includes(permission) ? 'Diberikan' : 'Belum diberikan' }}</td>
        <td class="p-3"><BaseButton size="sm" variant="secondary" :disabled="locked || !!account && !account.is_active && !grants.data.value.permissions.includes(permission)"
          @click="changeGrant(permission)">{{ grants.data.value.permissions.includes(permission) ? 'Cabut izin' : 'Berikan izin' }}</BaseButton></td>
      </tr>
      <tr v-if="!grantOptions.length"><td colspan="3" class="p-3 text-siris-muted">Role akun ini tidak mempunyai izin tambahan yang dapat diubah di sini.</td></tr>
    </TableSection>
    <p v-if="formError" role="alert" class="text-siris-danger">{{ formError }}</p>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <p v-if="mutation.stale.value" class="text-sm">Muat ulang daftar akun dan buka kembali detail sebelum mengulangi perubahan.</p>
  </section>
</template>
