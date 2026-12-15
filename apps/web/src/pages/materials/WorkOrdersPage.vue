<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, ClipboardList, LoaderCircle, RefreshCw, Search } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { formatQuantity } from '../../shared/display/format';

interface WorkOrderItem {
  work_order_ref: string;
  material_code: string;
  material_name: string;
  required_quantity: string;
  uom: string;
  data_status: string;
}

interface WorkOrderResponse {
  items: WorkOrderItem[];
  warehouse_id: string;
  data_status: string;
  contract_status: string;
  source_status: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<WorkOrderResponse | null>(null);
const loading = ref(false);
const error = ref('');
const query = ref('');
const workOrderFilter = ref('all');

const workOrderRefs = computed(() => {
  const refs = new Set<string>();
  for (const item of data.value?.items ?? []) refs.add(item.work_order_ref);
  return [...refs].sort();
});

const filtered = computed(() => {
  const items = data.value?.items ?? [];
  const keyword = query.value.trim().toLowerCase();
  return items.filter((item) => {
    if (workOrderFilter.value !== 'all' && item.work_order_ref !== workOrderFilter.value) return false;
    if (!keyword) return true;
    return [item.material_code, item.material_name, item.work_order_ref]
      .some((value) => value.toLowerCase().includes(keyword));
  });
});

const summary = computed(() => {
  const items = data.value?.items ?? [];
  const materials = new Set(items.map((item) => item.material_code));
  const workOrders = new Set(items.map((item) => item.work_order_ref));
  return { rows: items.length, materials: materials.size, workOrders: workOrders.size };
});

function messageFor(cause: unknown): string {
  if (cause instanceof ApiClientError) {
    if (cause.statusCode === 403) return 'Akses kebutuhan material work order ditolak untuk role atau gudang sesi ini.';
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat kebutuhan material.';
    return `${cause.message} (kode ${cause.code})`;
  }
  return 'Kebutuhan material work order tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function load() {
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<WorkOrderResponse>('/materials/work-orders', {
      params: { warehouse_id: warehouseId.value, mode: 'UJI' },
      responseFormat: 'envelope',
    });
    data.value = response.data;
  } catch (cause) {
    data.value = null;
    error.value = messageFor(cause);
  } finally {
    loading.value = false;
  }
}

watch(warehouseId, () => { void load(); });
onMounted(() => { void load(); });
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="loading"
  >
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-06</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">DATA UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Kebutuhan Material Work Order
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Referensi kebutuhan material untuk setiap work order produksi. Data ini menjadi acuan
            penelusuran kebutuhan material terhadap ketersediaan stok gudang.
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded border border-siris-border px-4 text-sm font-semibold disabled:opacity-50"
          :disabled="loading"
          @click="load"
        >
          <LoaderCircle
            v-if="loading"
            class="h-4 w-4 animate-spin"
          />
          <RefreshCw
            v-else
            class="h-4 w-4"
          />
          {{ loading ? 'Memuat…' : 'Muat ulang' }}
        </button>
      </header>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-2 rounded border border-siris-danger bg-siris-danger-bg p-3 text-sm text-siris-danger"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />{{ error }}
      </div>

      <template v-if="data">
        <dl class="grid gap-3 text-sm sm:grid-cols-3">
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Work order
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.workOrders }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Baris kebutuhan
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.rows }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Material unik
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.materials }}
            </dd>
          </div>
        </dl>

        <div class="flex flex-wrap items-center gap-3">
          <label class="relative flex min-w-60 flex-1 items-center">
            <Search
              class="absolute left-3 h-4 w-4 text-siris-muted"
              aria-hidden="true"
            />
            <span class="sr-only">Cari material atau work order</span>
            <input
              v-model="query"
              type="search"
              class="min-h-11 w-full rounded border border-siris-border bg-siris-canvas pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-siris-primary"
              placeholder="Cari kode atau nama material"
            >
          </label>
          <label class="flex items-center gap-2 text-sm text-siris-muted">
            <span>Work order</span>
            <select
              v-model="workOrderFilter"
              class="min-h-11 rounded border border-siris-border bg-siris-canvas px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="all">Semua</option>
              <option
                v-for="workOrderRef in workOrderRefs"
                :key="workOrderRef"
                :value="workOrderRef"
              >
                {{ workOrderRef }}
              </option>
            </select>
          </label>
        </div>

        <div
          v-if="filtered.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          <ClipboardList class="mx-auto mb-2 h-6 w-6 text-siris-muted" />
          {{ data.items.length === 0 ? 'Belum ada referensi kebutuhan material work order pada gudang ini.' : 'Tidak ada kebutuhan material yang cocok dengan filter.' }}
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Kebutuhan material work order UJI
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Work order
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Kode material
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Nama material
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Kebutuhan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Satuan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status data
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filtered"
                :key="`${item.work_order_ref}-${item.material_code}`"
                class="border-t border-siris-border"
              >
                <td class="px-3 py-2 font-semibold">
                  {{ item.work_order_ref }}
                </td>
                <td class="px-3 py-2 font-mono text-xs">
                  {{ item.material_code }}
                </td>
                <td class="px-3 py-2">
                  {{ item.material_name }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatQuantity(item.required_quantity) }}
                </td>
                <td class="px-3 py-2">
                  {{ item.uom }}
                </td>
                <td class="px-3 py-2">
                  <span class="inline-flex rounded border border-siris-info bg-siris-info-bg px-2 py-0.5 text-xs font-semibold text-siris-info">
                    {{ item.data_status === 'ACTUAL' ? 'Data Aktual' : 'Data UJI' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="text-xs text-siris-muted">
          Sumber data: domain UJI gudang aktif. Mode ACTUAL belum diaktifkan.
        </p>
      </template>
    </section>
  </div>
</template>
