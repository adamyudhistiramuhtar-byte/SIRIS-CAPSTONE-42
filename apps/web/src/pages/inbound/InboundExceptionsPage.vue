<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, LoaderCircle, RefreshCw, Search } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import {
  exceptionLabel,
  formatDate,
  formatQuantity,
  formatSignedQuantity,
  shortId,
} from '../../shared/display/format';

interface ExceptionItem {
  inbound_id: string;
  is_final: boolean;
  final_exceptions: string[];
  open_overdue: boolean;
  source_ref?: string | null;
  supplier_code?: string | null;
  supplier_name?: string | null;
  requested_date?: string | null;
  promised_date?: string | null;
  closing_date?: string | null;
  expected_quantity?: string | null;
  total_received?: string | null;
  variance?: string | null;
  uom?: string | null;
}

interface ExceptionSummary {
  total: number;
  final: number;
  open: number;
  delivery_delay: string[];
  quantity_mismatch: string[];
  open_overdue: string[];
}

interface ExceptionResponse {
  items: ExceptionItem[];
  summary: ExceptionSummary;
  as_of: string;
  warehouse_id: string;
  data_status: 'UJI';
  contract_status: 'PROPOSED';
  open_decisions: string[];
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<ExceptionResponse | null>(null);
const loading = ref(false);
const error = ref('');
const query = ref('');
const statusFilter = ref<'all' | 'final' | 'overdue' | 'clear'>('all');

const filtered = computed(() => {
  const items = data.value?.items ?? [];
  const keyword = query.value.trim().toLowerCase();
  return items.filter((item) => {
    if (statusFilter.value === 'final' && !item.is_final) return false;
    if (statusFilter.value === 'overdue' && !item.open_overdue) return false;
    if (statusFilter.value === 'clear' && (item.is_final || item.open_overdue)) return false;
    if (!keyword) return true;
    return [item.supplier_name, item.supplier_code, item.source_ref, item.inbound_id]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(keyword));
  });
});

function messageFor(errorValue: unknown): string {
  if (errorValue instanceof ApiClientError) {
    if (errorValue.statusCode === 403) return 'Akses keterlambatan dan selisih penerimaan ditolak untuk role atau gudang sesi ini.';
    if (errorValue.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat data keterlambatan dan selisih.';
    return `${errorValue.message} (kode ${errorValue.code})`;
  }
  return 'Data keterlambatan dan selisih penerimaan UJI tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function load() {
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<ExceptionResponse>('/inbound/exceptions', {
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
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-04</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">MODE UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Keterlambatan dan Selisih Penerimaan
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Memisahkan keterlambatan pengiriman dan selisih jumlah penerimaan yang sudah final
            dari jadwal yang melewati tanggal kebutuhan namun belum final. Pesanan masuk parsial
            tanpa penutup sah tidak dihitung final.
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
        <dl class="grid gap-3 text-sm sm:grid-cols-4">
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Total pesanan masuk
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ data.summary.total }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Sudah final
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ data.summary.final }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Masih terbuka
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ data.summary.open }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Per tanggal
            </dt>
            <dd class="mt-1 text-sm font-semibold">
              {{ formatDate(data.as_of) }}
            </dd>
          </div>
        </dl>

        <div class="flex flex-wrap gap-2 text-xs">
          <span class="rounded border border-siris-warning bg-siris-warning-bg px-3 py-1 text-siris-warning">Keterlambatan pengiriman: {{ data.summary.delivery_delay.length }}</span>
          <span class="rounded border border-siris-danger bg-siris-danger-bg px-3 py-1 text-siris-danger">Selisih jumlah penerimaan: {{ data.summary.quantity_mismatch.length }}</span>
          <span class="rounded border border-siris-info bg-siris-info-bg px-3 py-1 text-siris-info">Melewati tanggal kebutuhan: {{ data.summary.open_overdue.length }}</span>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <label class="relative flex min-w-60 flex-1 items-center">
            <Search
              class="absolute left-3 h-4 w-4 text-siris-muted"
              aria-hidden="true"
            />
            <span class="sr-only">Cari supplier atau referensi</span>
            <input
              v-model="query"
              type="search"
              class="min-h-11 w-full rounded border border-siris-border bg-siris-canvas pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-siris-primary"
              placeholder="Cari supplier atau nomor referensi"
            >
          </label>
          <label class="flex items-center gap-2 text-sm text-siris-muted">
            <span>Status</span>
            <select
              v-model="statusFilter"
              class="min-h-11 rounded border border-siris-border bg-siris-canvas px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="all">Semua</option>
              <option value="final">Sudah final</option>
              <option value="overdue">Melewati tanggal kebutuhan</option>
              <option value="clear">Tanpa exception</option>
            </select>
          </label>
        </div>

        <div
          v-if="filtered.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          {{ data.items.length === 0 ? 'Belum ada pesanan masuk pada gudang ini.' : 'Tidak ada pesanan masuk yang cocok dengan filter.' }}
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Evaluasi keterlambatan dan selisih penerimaan UJI
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Pesanan masuk
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Supplier
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Tgl. kebutuhan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Janji terakhir
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Diharapkan
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Diterima
                </th>
                <th
                  scope="col"
                  class="px-3 py-2 text-right"
                >
                  Selisih
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filtered"
                :key="item.inbound_id"
                class="border-t border-siris-border align-top"
              >
                <td class="px-3 py-2">
                  <div class="font-medium">
                    {{ item.source_ref ?? shortId('INB', item.inbound_id) }}
                  </div>
                  <div
                    class="font-mono text-xs text-siris-muted"
                    :title="item.inbound_id"
                  >
                    {{ shortId('INB', item.inbound_id) }}
                  </div>
                </td>
                <td class="px-3 py-2">
                  <div class="font-medium">
                    {{ item.supplier_name ?? '—' }}
                  </div>
                  <div class="text-xs text-siris-muted">
                    {{ item.supplier_code ?? '—' }}
                  </div>
                </td>
                <td class="px-3 py-2">
                  {{ formatDate(item.requested_date) }}
                </td>
                <td class="px-3 py-2">
                  {{ formatDate(item.promised_date) }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ item.expected_quantity ? `${formatQuantity(item.expected_quantity)} ${item.uom ?? ''}` : '—' }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatQuantity(item.total_received) }}
                </td>
                <td class="px-3 py-2 text-right tabular-nums">
                  {{ formatSignedQuantity(item.variance) }}
                </td>
                <td class="px-3 py-2">
                  <div class="flex flex-wrap gap-1">
                    <span
                      v-if="item.is_final"
                      class="inline-flex rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning"
                    >
                      Final
                    </span>
                    <span
                      v-if="item.open_overdue && !item.is_final"
                      class="inline-flex rounded border border-siris-info bg-siris-info-bg px-2 py-0.5 text-xs font-semibold text-siris-info"
                    >
                      Melewati tanggal kebutuhan
                    </span>
                    <span
                      v-for="exception in item.final_exceptions"
                      :key="exception"
                      class="inline-flex rounded border border-siris-danger bg-siris-danger-bg px-2 py-0.5 text-xs font-semibold text-siris-danger"
                    >
                      {{ exceptionLabel(exception) }}
                    </span>
                    <span
                      v-if="!item.is_final && !item.open_overdue"
                      class="inline-flex rounded border border-siris-success bg-siris-success-bg px-2 py-0.5 text-xs font-semibold text-siris-success"
                    >
                      Tidak ada exception
                    </span>
                  </div>
                  <div
                    v-if="item.is_final && !item.final_exceptions.length"
                    class="mt-1 text-xs text-siris-muted"
                  >
                    Final tanpa keterlambatan/selisih
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul class="list-inside list-disc rounded border border-siris-warning bg-siris-warning-bg p-3 text-xs text-siris-warning">
          <li
            v-for="decision in data.open_decisions"
            :key="decision"
          >
            {{ decision }}
          </li>
        </ul>
      </template>
    </section>
  </div>
</template>
