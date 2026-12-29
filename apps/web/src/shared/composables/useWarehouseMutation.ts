import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue';
import type { UserRole } from '@siris/contracts';
import { ApiClientError, apiClient } from '../api/client';
import { generateIdempotencyKey } from '../api/idempotency';
import { businessReadError } from '../display/business';
import { sessionScopeKey, sessionStore } from '../session/session-context';
import { confirmDialog, confirmState, settleConfirm, type ConfirmRequest } from '../ui/confirm';
import { useScopeRequests } from './useScopeRequests';

type Operation = {
  path: string;
  body: object;
  method?: 'PATCH';
  evidenceUpload?: boolean;
  params?: Record<string, string | undefined>;
  retryCodes?: readonly string[];
  confirmation?: string;
};

export function useScopedMutation<T>(role: UserRole, onSuccess: (data: T) => void, target?: () => string) {
  const pending = ref(false);
  const error = ref('');
  const stale = ref(false);
  const uncertain = shallowRef<{ run: (signal: AbortSignal) => Promise<T>; retryCodes: readonly string[] }>();
  let openConfirmation: ConfirmRequest | null = null;
  function closeConfirmation() {
    if (openConfirmation && toRaw(confirmState.request) === openConfirmation) settleConfirm(false);
    openConfirmation = null;
  }
  function reset() {
    closeConfirmation();
    pending.value = false;
    error.value = '';
    stale.value = false;
    uncertain.value = undefined;
  }
  const requests = useScopeRequests(reset);
  if (target) watch(target, () => {
    for (const channel of ['confirmation', 'mutation', 'reload']) requests.cancel(channel);
    reset();
  }, { flush: 'sync' });
  onScopeDispose(closeConfirmation);

  async function send(run: (signal: AbortSignal) => Promise<T>, retryCodes: readonly string[] = []) {
    const request = requests.start('mutation');
    pending.value = true;
    error.value = '';
    stale.value = false;
    try {
      const data = await run(request.signal);
      if (!request.current()) return;
      uncertain.value = undefined;
      onSuccess(data);
    } catch (cause) {
      if (!request.current()) return;
      if (cause instanceof ApiClientError) {
        if (cause.outcome === 'unknown' || cause.code === 'OUTCOME_UNKNOWN' || retryCodes.includes(cause.code)) {
          uncertain.value = { run, retryCodes };
          error.value = 'Hasil belum terkonfirmasi. Ulangi permintaan yang sama untuk memeriksa hasilnya.';
          return;
        }
        stale.value = cause.statusCode === 409 || cause.statusCode === 410;
      }
      uncertain.value = undefined;
      error.value = businessReadError(cause, 'permintaan operasional');
    } finally {
      if (request.current()) pending.value = false;
    }
  }

  async function submit(operation: Operation) {
    const warehouse = sessionStore.state.activeWarehouseId;
    if (!warehouse || sessionStore.state.role !== role || sessionStore.state.mode !== 'UJI' ||
      pending.value || uncertain.value) return;
    const scope = sessionScopeKey.value;
    const confirmation = requests.start('confirmation');
    pending.value = true;
    if (operation.confirmation) {
      openConfirmation = { title: 'Konfirmasi tindakan', message: operation.confirmation, confirmLabel: 'Lanjutkan' };
      const confirmed = await confirmDialog(openConfirmation);
      openConfirmation = null;
      if (!confirmed) {
        if (confirmation.current() && scope === sessionScopeKey.value) pending.value = false;
        return;
      }
    }
    if (!confirmation.current() || scope !== sessionScopeKey.value) return;
    const key = generateIdempotencyKey();
    if (!key) {
      pending.value = false;
      error.value = 'Kunci permintaan belum dapat dibuat.';
      return;
    }
    await send(async (signal) => {
      const options = {
        headers: { 'Idempotency-Key': key },
        params: operation.evidenceUpload ? undefined : { ...operation.params, warehouse_id: warehouse, mode: 'UJI' },
        responseFormat: 'envelope' as const, signal,
      };
      const response = operation.method === 'PATCH'
        ? await apiClient.patch<T>(operation.path, operation.body, options)
        : await apiClient.post<T>(operation.path, operation.body, options);
      return response.data;
    }, operation.retryCodes);
  }

  function retry() {
    if (!pending.value && uncertain.value) void send(uncertain.value.run, uncertain.value.retryCodes);
  }

  async function reloadBasis(load: () => Promise<void>) {
    if (pending.value || uncertain.value) return;
    const request = requests.start('reload');
    await load();
    if (request.current()) {
      stale.value = false;
      error.value = '';
    }
  }

  return { submit, retry, reloadBasis, pending, error, stale, unconfirmed: computed(() => !!uncertain.value) };
}

export function useWarehouseMutation<T>(onSuccess: (data: T) => void) {
  return useScopedMutation('WAREHOUSE', onSuccess);
}
