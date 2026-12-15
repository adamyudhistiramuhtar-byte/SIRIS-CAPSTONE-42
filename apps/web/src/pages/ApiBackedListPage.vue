<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { apiClient, ApiClientError } from '../shared/api/client';
import { sessionStore } from '../shared/session/session-context';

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
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function load(): Promise<void> {
  if (!apiPath.value || !warehouseId.value) {
    items.value = [];
    error.value = 'Rute atau gudang aktif belum tersedia.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<{ items: Row[] }>(apiPath.value, {
      params: { warehouse_id: warehouseId.value, mode: 'UJI' },
      responseFormat: 'envelope',
    });
    items.value = response.data.items ?? [];
  } catch (cause) {
    items.value = [];
    error.value = cause instanceof ApiClientError && cause.statusCode === 403
      ? 'Akses ditolak untuk role atau gudang sesi ini.'
      : 'Data tidak dapat dimuat dari API.';
  } finally {
    loading.value = false;
  }
}

watch([apiPath, warehouseId], () => { void load(); });
onMounted(() => { void load(); });
</script>

<template>
  <section
    class="mx-auto w-full max-w-6xl space-y-4"
    :aria-busy="loading"
  >
    <p
      v-if="loading"
      role="status"
      class="rounded bg-blue-50 p-3 text-sm text-blue-800"
    >
      Memuat data dari API…
    </p>
    <div
      v-if="error"
      role="alert"
      class="rounded bg-red-50 p-3 text-sm text-red-800"
    >
      {{ error }}
    </div>
    <div class="rounded border border-slate-200 bg-white p-4">
      <h2 class="mb-3 text-base font-semibold text-slate-800">
        {{ route.meta.title }}
      </h2>
      <p class="mb-3 text-sm text-slate-600">
        Data UJI dari tabel domain. {{ items.length }} baris.
      </p>
      <table
        v-if="items.length"
        class="w-full border-collapse text-left text-xs"
      >
        <thead>
          <tr>
            <th
              v-for="column in columns"
              :key="column"
              class="border-b border-slate-200 bg-slate-50 p-2 font-semibold"
            >
              {{ column }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, index) in items"
            :key="String(row.id ?? row.notification_id ?? row.run_id ?? index)"
          >
            <td
              v-for="column in columns"
              :key="column"
              class="border-b border-slate-100 p-2 align-top"
            >
              {{ cell(row[column]) }}
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-else
        class="text-sm text-slate-500"
      >
        Belum ada data UJI pada gudang ini.
      </p>
    </div>
  </section>
</template>
