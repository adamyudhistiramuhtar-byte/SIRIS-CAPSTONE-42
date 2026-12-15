<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertCircle, Bell, LoaderCircle, RefreshCw, Search } from 'lucide-vue-next';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import {
  categoryLabel,
  formatDate,
  severityLabel,
  shortId,
} from '../../shared/display/format';

interface NoticeItem {
  notification_id: string;
  category: 'delivery_delay' | 'quantity_mismatch' | 'open_overdue';
  inbound_id: string;
  warehouse_id: string;
  severity: 'FINAL' | 'OPEN';
  message: string;
  source_ref?: string | null;
  supplier_code?: string | null;
  supplier_name?: string | null;
  requested_date?: string | null;
  promised_date?: string | null;
  as_of: string;
}

interface NoticeResponse {
  items: NoticeItem[];
  warehouse_id: string;
  as_of: string;
  data_status: string;
}

const warehouseId = computed(() => sessionStore.state.activeWarehouseId);
const data = ref<NoticeResponse | null>(null);
const loading = ref(false);
const error = ref('');
const query = ref('');
const categoryFilter = ref<'all' | NoticeItem['category']>('all');

const filtered = computed(() => {
  const items = data.value?.items ?? [];
  const keyword = query.value.trim().toLowerCase();
  return items.filter((item) => {
    if (categoryFilter.value !== 'all' && item.category !== categoryFilter.value) return false;
    if (!keyword) return true;
    return [item.supplier_name, item.supplier_code, item.source_ref, item.inbound_id]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(keyword));
  });
});

const summary = computed(() => {
  const items = data.value?.items ?? [];
  return {
    total: items.length,
    final: items.filter((item) => item.severity === 'FINAL').length,
    open: items.filter((item) => item.severity === 'OPEN').length,
    deliveryDelay: items.filter((item) => item.category === 'delivery_delay').length,
    quantityMismatch: items.filter((item) => item.category === 'quantity_mismatch').length,
    overdue: items.filter((item) => item.category === 'open_overdue').length,
  };
});

function messageFor(cause: unknown): string {
  if (cause instanceof ApiClientError) {
    if (cause.statusCode === 403) return 'Akses pemberitahuan pesanan masuk ditolak untuk role atau gudang sesi ini.';
    if (cause.statusCode === 401) return 'Sesi berakhir. Masuk kembali untuk memuat pemberitahuan.';
    return `${cause.message} (kode ${cause.code})`;
  }
  return 'Pemberitahuan pesanan masuk tidak dapat dimuat. Periksa koneksi API dan coba kembali.';
}

async function load() {
  if (!warehouseId.value || loading.value) {
    if (!warehouseId.value) error.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const response = await apiClient.get<NoticeResponse>('/inbound/notifications', {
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

function categoryClass(category: NoticeItem['category']): string {
  if (category === 'delivery_delay') return 'border-siris-warning bg-siris-warning-bg text-siris-warning';
  if (category === 'quantity_mismatch') return 'border-siris-danger bg-siris-danger-bg text-siris-danger';
  return 'border-siris-info bg-siris-info-bg text-siris-info';
}

function severityClass(severity: NoticeItem['severity']): string {
  return severity === 'FINAL'
    ? 'border-siris-warning bg-siris-warning-bg text-siris-warning'
    : 'border-siris-info bg-siris-info-bg text-siris-info';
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
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-bold text-siris-info">UC-05</span>
            <span class="rounded border border-siris-warning bg-siris-warning-bg px-2 py-0.5 text-xs font-semibold text-siris-warning">DATA UJI</span>
          </div>
          <h2 class="mt-3 text-xl font-semibold text-siris-ink">
            Pemberitahuan Pesanan Masuk
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-siris-muted">
            Daftar prioritas pemantauan pesanan masuk: keterlambatan pengiriman, selisih jumlah
            penerimaan, dan jadwal yang melewati tanggal kebutuhan. Pemberitahuan merupakan
            kandidat sampai data penutup diverifikasi.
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
        <dl class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Total pemberitahuan
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.total }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Sudah final
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.final }}
            </dd>
          </div>
          <div class="rounded bg-siris-canvas p-3">
            <dt class="text-xs text-siris-muted">
              Belum final
            </dt>
            <dd class="mt-1 text-lg font-semibold">
              {{ summary.open }}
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
          <span class="rounded border border-siris-warning bg-siris-warning-bg px-3 py-1 text-siris-warning">Keterlambatan: {{ summary.deliveryDelay }}</span>
          <span class="rounded border border-siris-danger bg-siris-danger-bg px-3 py-1 text-siris-danger">Selisih jumlah: {{ summary.quantityMismatch }}</span>
          <span class="rounded border border-siris-info bg-siris-info-bg px-3 py-1 text-siris-info">Melewati kebutuhan: {{ summary.overdue }}</span>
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
            <span>Kategori</span>
            <select
              v-model="categoryFilter"
              class="min-h-11 rounded border border-siris-border bg-siris-canvas px-3 text-sm text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary"
            >
              <option value="all">Semua</option>
              <option value="delivery_delay">Keterlambatan pengiriman</option>
              <option value="quantity_mismatch">Selisih jumlah penerimaan</option>
              <option value="open_overdue">Melewati tanggal kebutuhan</option>
            </select>
          </label>
        </div>

        <div
          v-if="filtered.length === 0"
          class="rounded border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
        >
          <Bell class="mx-auto mb-2 h-6 w-6 text-siris-muted" />
          {{ data.items.length === 0 ? 'Belum ada pemberitahuan pada gudang ini.' : 'Tidak ada pemberitahuan yang cocok dengan filter.' }}
        </div>
        <div
          v-else
          class="overflow-x-auto rounded border border-siris-border"
        >
          <table class="min-w-full text-left text-sm">
            <caption class="sr-only">
              Pemberitahuan pesanan masuk UJI
            </caption>
            <thead class="bg-siris-canvas text-xs uppercase text-siris-muted">
              <tr>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  No.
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
                  Referensi
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Kategori
                </th>
                <th
                  scope="col"
                  class="px-3 py-2"
                >
                  Status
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
                  class="px-3 py-2"
                >
                  Keterangan
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filtered"
                :key="item.notification_id"
                class="border-t border-siris-border align-top"
              >
                <td
                  class="px-3 py-2 font-mono text-xs"
                  :title="item.notification_id"
                >
                  {{ shortId('NTF', item.notification_id) }}
                </td>
                <td class="px-3 py-2">
                  <div class="font-medium text-siris-ink">
                    {{ item.supplier_name ?? '—' }}
                  </div>
                  <div class="text-xs text-siris-muted">
                    {{ item.supplier_code ?? '—' }}
                  </div>
                </td>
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
                  <span :class="['inline-flex rounded border px-2 py-0.5 text-xs font-semibold', categoryClass(item.category)]">
                    {{ categoryLabel(item.category) }}
                  </span>
                </td>
                <td class="px-3 py-2">
                  <span :class="['inline-flex rounded border px-2 py-0.5 text-xs font-semibold', severityClass(item.severity)]">
                    {{ severityLabel(item.severity) }}
                  </span>
                </td>
                <td class="px-3 py-2">
                  {{ formatDate(item.requested_date) }}
                </td>
                <td class="px-3 py-2">
                  {{ formatDate(item.promised_date) }}
                </td>
                <td class="px-3 py-2 text-siris-muted">
                  {{ item.message }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </section>
  </div>
</template>
