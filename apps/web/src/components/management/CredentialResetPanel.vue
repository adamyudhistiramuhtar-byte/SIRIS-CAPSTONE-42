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
  if (data.account_id !== id) throw new Error('Referensi akun berubah.');
  return data;
}, 'akun yang dapat direset');
const mutation = useScopedMutation<AccountResetTargetDto>('MANAGEMENT', (result) => {
  if (result.account_id !== target.value) return;
  completedVersion.value = result.version;
  verifier.value = '';
  emit('changed', { account_id: result.account_id, version: result.version });
}, () => target.value ?? '');
const busy = computed(() => mutation.pending.value || mutation.unconfirmed.value);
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
    formError.value = 'Masukkan ID akun lain yang valid dari rujukan administrasi.';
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
    formError.value = 'Gunakan verifier pengganti dari proses operator terotorisasi.';
    return;
  }
  verifier.value = '';
  formError.value = '';
  void mutation.submit({ path: path + encodeURIComponent(account.account_id) + '/reset',
    body: { expected_version: account.version, credential_verifier: value },
    confirmation: 'Reset kredensial akun yang diperiksa dan cabut sesi aktifnya?' });
}
</script>

<template>
  <section v-if="canReset" class="space-y-3 rounded-xl border border-siris-border p-4">
    <h2 class="font-bold">Reset Kredensial Akun</h2>
    <form v-if="!accountId" class="flex flex-wrap items-end gap-3" @submit.prevent="selectTarget">
      <label class="grid gap-1">ID akun dari rujukan administrasi
        <input v-model.trim="input" required maxlength="36" class="rounded border p-2" :disabled="busy">
      </label>
      <BaseButton type="submit" variant="secondary" :loading="basis.loading.value" :disabled="busy">Periksa target reset</BaseButton>
    </form>
    <ContentState v-if="basis.loading.value" state="loading" message="Memeriksa akun dan versi akses pada gudang aktif…" />
    <ContentState v-if="basis.error.value" state="error" :message="basis.error.value" retry-label="Periksa kembali akun" @retry="refreshBasis" />
    <p v-if="completedVersion !== null && confirmedTarget" role="status">Kredensial berhasil direset dan sesi aktif akun dicabut. Versi akses {{ completedVersion }}.</p>
    <form v-else-if="basis.data.value && basis.data.value.account_id === target && confirmedTarget && !mutation.stale.value" class="space-y-2" @submit.prevent="resetCredential">
      <p class="break-all text-sm">Akun {{ basis.data.value.account_id }} · versi akses {{ basis.data.value.version }}</p>
      <label class="grid gap-1">Verifier pengganti dari operator
        <input v-model="verifier" required type="password" autocomplete="off" maxlength="255" class="rounded border p-2" :disabled="busy || disabled">
      </label>
      <BaseButton type="submit" :disabled="busy || disabled">Reset kredensial dan cabut sesi</BaseButton>
    </form>
    <ContentState v-if="mutation.stale.value" state="stale" message="Versi akses sudah berubah. Periksa kembali akun sebelum memasukkan verifier pengganti."
      retry-label="Muat versi akun terbaru" @retry="refreshBasis" />
    <BaseButton v-if="completedVersion !== null && accountId" variant="tertiary" :disabled="disabled" @click="refreshBasis">Periksa versi akses terbaru</BaseButton>
    <p v-if="formError" role="alert" class="text-siris-danger">{{ formError }}</p>
    <MutationFeedback :error="mutation.error.value" :stale="false" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
  </section>
</template>
