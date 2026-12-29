import { ref, shallowRef, watch } from 'vue';
import type { UserRole } from '@siris/contracts';
import { businessReadError } from '../display/business';
import { sessionStore } from '../session/session-context';
import { useScopeRequests } from './useScopeRequests';

type ResourceReader<T> = (key: string, scope: { warehouse_id: string; mode: 'UJI' }, signal: AbortSignal) => Promise<T>;

export function useScopedResource<T>(
  roles: readonly UserRole[],
  key: () => string | null,
  read: ResourceReader<T>,
  label: string,
) {
  const data = shallowRef<T | null>(null);
  const loading = ref(false);
  const error = ref('');
  const requests = useScopeRequests(() => {
    data.value = null;
    loading.value = false;
    error.value = '';
  });

  async function load() {
    requests.cancel('resource');
    const value = key();
    const warehouse = sessionStore.state.activeWarehouseId;
    data.value = null;
    error.value = '';
    loading.value = false;
    const role = sessionStore.state.role;
    if (!value || !warehouse || !role || !roles.includes(role) || sessionStore.state.mode !== 'UJI') return;
    const request = requests.start('resource');
    loading.value = true;
    try {
      const result = await read(value, { warehouse_id: warehouse, mode: 'UJI' }, request.signal);
      if (request.current()) data.value = result;
    } catch (cause) {
      if (request.current()) error.value = businessReadError(cause, label);
    } finally {
      if (request.current()) loading.value = false;
    }
  }
  watch([key, () => sessionStore.state.activeWarehouseId], (_, __, onCleanup) => {
    onCleanup(() => requests.cancel('resource'));
    void load();
  }, { immediate: true });
  return { data, loading, error, load };
}

export function useWarehouseResource<T>(key: () => string | null, read: ResourceReader<T>, label: string) {
  return useScopedResource(['WAREHOUSE'], key, read, label);
}
