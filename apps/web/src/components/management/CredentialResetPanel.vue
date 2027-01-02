<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AccountResetTargetDto } from '@siris/contracts';
import BaseButton from '../primitives/BaseButton.vue';
import ContentState from '../patterns/ContentState.vue';
import MutationFeedback from '../warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

const props = defineProps<{ accountId?: string; disabled?: boolean }>();
const emit = defineEmits<{ changed: [result: AccountResetTargetDto] }>();
const canReset = computed(() => sessionStore.state.role === 'MANAGEMENT' && sessionStore.state.mode === 'UJI' &&
  sessionStore.hasPermission('account.reset', 'ADMINISTRATIVE'));
const input = ref('');
const selected = ref('');
const target = computed(() => {
  const id = props.accountId ?? selected.value;
  return canReset.value && id && id !== sessionStore.state.accountId ? id : null;
});
const verifier = ref('');
const formError = ref('');
const completedVersion = ref<number | null>(null);
const path = '/management/accounts/';
const basis = useScopedResource(['MANAGEMENT'], () => target.value, async (id, scope, signal) => {
  const { data } = await apiClient.get<AccountResetTargetDto>(path + encodeURIComponent(id) + '/reset-target',
    { params: scope, signal, responseFormat: 'envelope' });
  if (data.account_id !== id) throw new Error('Rujukan akun berubah.');
  return data;
}, 'akun yang dapat direset');
const mutation = useScopedMutation<AccountResetTargetDto>('MANAGEMENT', (result) => {
  if (result.account_id !== target.value) return;
  completedVersion.value = result.version;
  verifier.value = '';
  emit('changed', { account_id: result.account_id, version: result.version });
}, () => target.value ?? '');
const busy = computed(() => mutation.pending.value || mutation.unconfirmed.value);
defineExpose({ busy });
const confirmedTarget = computed(() => !!props.accountId || input.value.trim().toLowerCase() === selected.value);
watch(target, () => { verifier.value = ''; completedVersion.value = null; });
watch(input, () => { verifier.value = ''; formError.value = ''; });
useScopeRequests(() => { input.value = ''; selected.value = ''; verifier.value = ''; formError.value = ''; completedVersion.value = null; });

function refreshBasis() {
  verifier.value = '';
  formError.value = '';
  completedVersion.value = null;
  void mutation.reloadBasis(basis.load);
}

function selectTarget() {
  const id = input.value.trim().toLowerCase();
  formError.value = '';
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id) || id === sessionStore.state.accountId) {
    selected.value = '';
    formError.value = 'Tempel rujukan lengkap untuk akun lain.';
    return;
  }
  if (selected.value === id) refreshBasis();
  else selected.value = id;
}

function resetCredential() {
  const account = basis.data.value;
  if (!account || account.account_id !== target.value || !confirmedTarget.value || props.disabled || busy.value || mutation.stale.value || completedVersion.value !== null) return;
  const value = verifier.value.trim();
  if (!/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/i.test(value)) {
    formError.value = 'Kode tidak valid. Minta kode atur ulang kata sandi dari pengelola.';
    return;
  }
  verifier.value = '';
  formError.value = '';
  void mutation.submit({ path: path + encodeURIComponent(account.account_id) + '/reset',
    body: { expected_version: account.version, credential_verifier: value },
    confirmation: 'Atur ulang kata sandi dan keluarkan akun ini dari semua sesi aktif?' });
}
</script>

<template>
  <section v-if="canReset" class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
    <h2 v-if="!accountId" class="text-lg font-semibold text-siris-ink">Atur ulang kata sandi</h2>
    <form v-if="!accountId" class="flex flex-wrap items-end gap-3" @submit.prevent="selectTarget">
      <label class="grid gap-1 text-sm text-siris-ink">Rujukan akun
        <input v-model.trim="input" required maxlength="36" placeholder="Tempel rujukan dari pengelola" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary" :disabled="busy">
      </label>
      <BaseButton type="submit" variant="secondary" :loading="basis.loading.value" :disabled="busy">Periksa akun</BaseButton>
    </form>
    <ContentState v-if="confirmedTarget && basis.loading.value" state="loading" message="Memeriksa akun…" />
    <ContentState v-if="confirmedTarget && basis.error.value" state="error" :message="basis.error.value" retry-label="Periksa kembali akun" @retry="refreshBasis" />
    <p v-if="completedVersion !== null && confirmedTarget" role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-success bg-siris-success-bg px-4 py-3 text-sm text-siris-ink">Kata sandi berhasil diatur ulang. Semua sesi aktif akun telah ditutup.</p>
    <form v-else-if="basis.data.value && basis.data.value.account_id === target && confirmedTarget && !mutation.stale.value" class="space-y-2" @submit.prevent="resetCredential">
      <p v-if="!accountId" class="text-sm">Akun diperiksa · {{ shortId('Akun', basis.data.value.account_id) }}</p>
      <label class="grid gap-1 text-sm text-siris-ink">Kode atur ulang kata sandi dari pengelola
        <input v-model="verifier" required type="password" autocomplete="off" maxlength="255" class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary" :disabled="busy || disabled">
      </label>
      <BaseButton type="submit" :disabled="busy || disabled">Atur ulang kata sandi</BaseButton>
    </form>
    <ContentState v-if="confirmedTarget && mutation.stale.value" state="stale" message="Akses akun sudah berubah. Periksa kembali sebelum mencoba lagi."
      retry-label="Periksa kembali akun" @retry="refreshBasis" />
    <BaseButton v-if="completedVersion !== null && accountId" variant="tertiary" :disabled="disabled" @click="refreshBasis">Atur ulang lagi</BaseButton>
    <p v-if="formError" role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink">{{ formError }}</p>
    <MutationFeedback :error="mutation.error.value" :stale="false" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
  </section>
</template>
