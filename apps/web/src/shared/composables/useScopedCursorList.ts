import { onMounted, ref, shallowRef } from 'vue';
import { ApiClientError, apiClient } from '../api/client';
import { sessionStore } from '../session/session-context';
import { useScopeRequests } from './useScopeRequests';

type Query = Record<string, string | number | undefined>;
interface Page<T> { items: T[]; next_cursor?: string | null }

/** Retain the submitted filters for every page and discard requests from the previous scope. */
export function useScopedCursorList<T, R extends Page<T>>(options: {
  path: string;
  filters: () => Query;
  reset: () => void;
  key: (row: T) => string;
  error: (cause: unknown) => string;
  pinDate?: (response: R) => string | undefined;
}) {
  const data = shallowRef<R | null>(null);
  const loading = ref(false);
  const error = ref('');
  const cursor = ref<string | null>(null);
  let filters: Query = {};
  const scoped = useScopeRequests(() => {
    options.reset();
    void load();
  });

  async function load(append = false) {
    if (append && (!cursor.value || loading.value)) return;
    const request = scoped.start('list');
    const warehouse = sessionStore.state.activeWarehouseId;
    error.value = '';
    if (!append) {
      data.value = null;
      cursor.value = null;
      filters = options.filters();
    }
    if (!warehouse) {
      loading.value = false;
      error.value = 'Sesi tidak memiliki gudang aktif.';
      return;
    }
    loading.value = true;
    try {
      const { data: page } = await apiClient.get<R>(options.path, {
        params: { warehouse_id: warehouse, mode: sessionStore.state.mode, ...filters, ...(append ? { cursor: cursor.value ?? undefined } : {}) },
        responseFormat: 'envelope', signal: request.signal,
      });
      if (!request.current()) return;
      const previous: T[] = append ? data.value?.items ?? [] : [];
      const rows = new Map<string, T>(previous.map((row) => [options.key(row), row]));
      for (const row of page.items) rows.set(options.key(row), row);
      data.value = { ...page, items: [...rows.values()] };
      cursor.value = page.next_cursor ?? null;
      if (!filters.as_of && options.pinDate) filters.as_of = options.pinDate(page);
    } catch (cause) {
      if (!request.current()) return;
      if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') {
        cursor.value = null;
        error.value = 'Posisi halaman sudah berubah. Muat ulang dari halaman pertama.';
      } else {
        error.value = options.error(cause);
      }
    } finally {
      if (request.current()) loading.value = false;
    }
  }

  onMounted(() => { void load(); });
  return { data, loading, error, cursor, load };
}
