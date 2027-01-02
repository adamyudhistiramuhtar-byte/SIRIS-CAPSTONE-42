<script setup lang="ts">
import { useScopeRequests } from '../shared/composables/useScopeRequests';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { apiClient, ApiClientError } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';
import { compactTechnicalRefs } from '../shared/display/format';

type Row = Record<string, unknown>;
const route = useRoute();
const items = ref<Row[]>([]);
const loading = ref(false);
const error = ref('');
const apiPath = computed(() => String(route.meta.apiPath ?? ''));
const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const columns = computed(() => (items.value[0] ? Object.keys(items.value[0]) : []));

function cell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  return compactTechnicalRefs(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

const scoped = useScopeRequests(() => {
  items.value = [];
  loading.value = false;
  void load();
});

async function load(): Promise<void> {
  if (!apiPath.value || !warehouseId.value) {
    items.value = [];
    error.value = 'Rute atau gudang aktif belum tersedia.';
    return;
  }
  const request = scoped.start('read');
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ items: Row[] }>(apiPath.value, {
      params: { warehouse_id: warehouseId.value, mode: sessionStore.state.mode },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    items.value = response.data.items ?? [];
  } catch (cause) {
    if (!request.current()) return;
    items.value = [];
    error.value = cause instanceof ApiClientError && cause.statusCode === 403
      ? 'Akses ditolak untuk peran atau gudang sesi ini.'
      : 'Data belum dapat dimuat. Coba kembali.';
  } finally {
    if (request.current()) loading.value = false;
  }
}

watch(apiPath, () => { items.value = []; void load(); });
onMounted(() => { void load(); });
</script>

<template>
  <section
    class="mx-auto w-full max-w-6xl space-y-4"
    :aria-busy="loading"
  >
    <!-- Message Strip -->
    <p
      v-if="loading"
      role="status"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
    >
      Memuat data…
    </p>
    <div
      v-if="error"
      role="alert"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      {{ error }}
    </div>
    <div class="rounded-lg border border-siris-border bg-siris-card p-5">
      <h2 class="mb-1 text-lg font-semibold text-siris-ink">
        {{ route.meta.title }}
      </h2>
      <p class="mb-4 text-sm text-siris-muted">
        Data simulasi yang telah disimpan. {{ items.length }} baris.
      </p>
      <div
        v-if="items.length"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr>
              <th
                v-for="column in columns"
                :key="column"
                class="border-b border-siris-border bg-siris-canvas px-3 py-3 font-semibold text-siris-ink"
              >
                {{ column }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, index) in items"
              :key="String(row.id ?? row.notification_id ?? row.run_id ?? index)"
              class="transition-colors hover:bg-siris-canvas"
            >
              <td
                v-for="column in columns"
                :key="column"
                class="border-b border-siris-border px-3 py-3 align-top text-siris-ink"
              >
                {{ cell(row[column]) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-else
        class="text-sm text-siris-muted"
      >
        Belum ada data simulasi pada gudang ini.
      </p>
    </div>
  </section>
</template>