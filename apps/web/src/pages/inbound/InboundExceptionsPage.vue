<script setup lang="ts">
import AssessmentNote from '../../components/patterns/AssessmentNote.vue';
import { computed, inject, ref } from 'vue';
import { routeLocationKey } from 'vue-router';
import { canViewPage } from '../../shared/access/access-matrix';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessLabel, businessReadError, inboundHistoryLink } from '../../shared/display/business';
import { compactTechnicalRefs, exceptionLabel, formatDate, formatQuantity, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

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
  expected_quantity?: string | null;
  total_received?: string | null;
  uom?: string | null;
  assessment?: {
    material_id?: string | null; lifecycle: string; source_coverage: string; data_quality: string[];
    time: { basis: string; status: string }; quantity: { status: string };
  };
}
interface ExceptionResponse {
  items: ExceptionItem[];
  summary: {
    total: number; operational_exception_count?: number; not_comparable_count?: number;
    data_quality_inbound_count?: number; delivery_delay: string[]; quantity_mismatch: string[]; open_overdue: string[];
  };
  as_of: string;
  open_decisions?: string[];
}
const route = inject(routeLocationKey, null);
const routeDate = route?.query.as_of;
const asOf = ref(typeof routeDate === 'string' ? routeDate : '');
const keyword = ref('');
const finding = ref('');
const { data, error, loading, cursor, load } = useScopedCursorList<ExceptionItem, ExceptionResponse>({
  path: '/inbound/exceptions', filters: () => ({ as_of: asOf.value || undefined }),
  reset: () => { asOf.value = ''; keyword.value = ''; finding.value = ''; },
  key: (item) => item.inbound_id, error: (cause) => businessReadError(cause, 'evaluasi pesanan masuk'),
  pinDate: (response) => response.as_of,
});
const canTrace = computed(() => canViewPage(sessionStore.state.role, 'UC-07', sessionStore.state.mode));
const displayed = computed(() => (data.value?.items ?? []).filter((item) => {
  if (finding.value === 'overdue' && !item.open_overdue) return false;
  if (finding.value === 'final' && !item.final_exceptions.length) return false;
  if (finding.value === 'quality' && !item.assessment?.data_quality?.length && item.assessment?.quantity.status !== 'NOT_COMPARABLE') return false;
  const search = keyword.value.trim().toLowerCase();
  return !search || [item.source_ref, item.inbound_id, item.supplier_code, item.supplier_name, item.assessment?.material_id]
    .some((value) => value?.toLowerCase().includes(search));
}));
</script>

<template>
  <section
    class="mx-auto w-full max-w-7xl space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
    :aria-busy="loading"
  >
    <form
      class="flex flex-wrap items-end gap-3 text-sm"
      @submit.prevent="load()"
    >
      <label class="grid gap-1">Evaluasi per tanggal (WIB)
        <input
          v-model="asOf"
          type="date"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
      </label>
      <button
        type="submit"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
      >
        Muat evaluasi
      </button>
    </form>
    <p
      v-if="loading"
      role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
    >
      Memuat evaluasi pesanan masuk…
    </p>
    <p
      v-if="error"
      role="alert"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      {{ error }}
    </p>
    <template v-if="data">
      <div>
        <h2 class="text-base font-semibold text-siris-ink">
          Temuan per {{ formatDate(data.as_of) }} WIB
        </h2>
        <p class="text-sm text-siris-muted">
          Satu pesanan dapat muncul di beberapa kategori. Keterlambatan di sini dihitung dari tanggal penutupan pesanan.
        </p>
      </div>
      <dl class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-sm text-siris-muted">Jumlah pesanan bermasalah</dt><dd class="text-2xl font-semibold tabular-nums">
            {{ data.summary.operational_exception_count ?? '—' }}
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-sm text-siris-muted">Belum selesai dan terlambat</dt><dd class="text-2xl font-semibold tabular-nums">
            {{ data.summary.open_overdue.length }}
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-sm text-siris-muted">Keterlambatan pengiriman</dt><dd class="text-2xl font-semibold tabular-nums">
            {{ data.summary.delivery_delay.length }}
          </dd>
        </div>
        <div class="rounded-lg bg-siris-canvas p-4">
          <dt class="text-sm text-siris-muted">Selisih jumlah saat pesanan ditutup</dt><dd class="text-2xl font-semibold tabular-nums">
            {{ data.summary.quantity_mismatch.length }}
          </dd>
        </div>
      </dl>
      <p class="text-sm text-siris-muted">
        {{ data.summary.total }} pesanan masuk dievaluasi · Kualitas data {{ data.summary.data_quality_inbound_count ?? '—' }} · Jumlah tidak sebanding {{ data.summary.not_comparable_count ?? '—' }}
      </p>
      <div class="flex flex-wrap gap-3 text-sm">
        <label class="grid gap-1">Cari pada halaman yang dimuat
          <input
            v-model="keyword"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <label class="grid gap-1">Temuan pada halaman yang dimuat
          <select
            v-model="finding"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">Semua</option><option value="overdue">Belum selesai dan terlambat</option>
            <option value="final">Masalah pada penerimaan yang ditutup</option><option value="quality">Kualitas data</option>
          </select>
        </label>
      </div>
      <p
        v-if="!displayed.length"
        role="status"
        class="text-sm text-siris-muted"
      >
        {{ data.items.length ? 'Tidak ada hasil pada halaman yang dimuat.' : 'Belum ada pesanan masuk untuk tanggal evaluasi ini.' }}
      </p>
      <div
        v-else
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="w-full min-w-[46rem] text-left text-sm">
          <caption class="sr-only">
            Daftar masalah pesanan masuk
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="p-3 font-semibold text-siris-ink"
              >
                Pesanan masuk dan pemasok
              </th><th
                scope="col"
                class="p-3 font-semibold text-siris-ink"
              >
                Kebutuhan dan janji
              </th><th
                scope="col"
                class="p-3 font-semibold text-siris-ink"
              >
                Penerimaan tercatat
              </th><th
                scope="col"
                class="p-3 font-semibold text-siris-ink"
              >
                Exception dan kualitas data
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in displayed"
              :key="item.inbound_id"
              class="border-t border-siris-border align-top transition-colors hover:bg-siris-canvas"
            >
              <td class="p-3">
                <RouterLink
                  v-if="canTrace"
                  :to="inboundHistoryLink(item, sessionStore.state.activeWarehouseId, data.as_of)"
                  class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
                >
                  {{ item.source_ref ? compactTechnicalRefs(item.source_ref) : shortId('INB', item.inbound_id) }}
                </RouterLink>
                <strong v-else>{{ item.source_ref ? compactTechnicalRefs(item.source_ref) : shortId('INB', item.inbound_id) }}</strong>
                <p>{{ item.supplier_name ?? item.supplier_code ?? 'Pemasok belum tersedia' }}</p>
                <RouterLink v-if="sessionStore.hasPermission('inbound.read')"
                  :to="{ path: '/inbound/orders/' + item.inbound_id, query: { warehouse_id: sessionStore.state.activeWarehouseId, as_of: data.as_of } }"
                  class="text-sm text-siris-primary underline">Buka penerimaan dan kasus terkait</RouterLink>
                <p
                  v-if="item.assessment?.material_id"
                  class="text-xs text-siris-muted"
                  :title="item.assessment.material_id"
                >
                  Barang {{ shortId('MAT', item.assessment.material_id) }}
                </p>
              </td>
              <td class="p-3">
                Kebutuhan {{ formatDate(item.requested_date) }}<br>Janji pengiriman yang berlaku {{ formatDate(item.promised_date) }}
              </td>
              <td class="p-3">
                {{ formatQuantity(item.total_received, item.uom) }} / {{ formatQuantity(item.expected_quantity, item.uom) }}<br>
                <span class="text-siris-muted">{{ businessLabel(item.assessment?.quantity.status ?? 'UNKNOWN') }}</span>
              </td>
              <td class="p-3">
                <p class="font-semibold">
                  {{ businessLabel(item.assessment?.lifecycle ?? (item.is_final ? 'FINAL' : 'OPEN')) }}
                </p>
                <ul class="space-y-1">
                  <li v-if="item.open_overdue">
                    Terbuka melewati batas waktu barang dibutuhkan
                  </li>
                  <li
                    v-for="exception in item.final_exceptions"
                    :key="exception"
                  >
                    {{ exception === 'delivery delay' ? 'Terlambat menurut penutupan pesanan' : exceptionLabel(exception) }}
                  </li>
                  <li
                    v-if="item.assessment?.time.status === 'UNKNOWN'"
                    class="text-siris-muted"
                  >
                    Status waktu belum dapat dinilai
                  </li>
                  <li
                    v-for="quality in item.assessment?.data_quality ?? []"
                    :key="quality"
                    class="text-siris-muted"
                  >
                    {{ businessLabel(quality) }}
                  </li>
                  <li
                    v-if="item.assessment?.source_coverage === 'UNKNOWN'"
                    class="text-siris-muted"
                  >
                    Cakupan sumber belum diketahui
                  </li>
                </ul>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="cursor"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
        @click="load(true)"
      >
        Tampilkan pesanan lainnya
      </button>
      <details
        v-if="data.open_decisions?.length"
        class="text-sm text-siris-muted"
      >
        <summary class="cursor-pointer">Detail Teknis</summary><ul class="mt-2 list-inside list-disc">
          <li
            v-for="decision in data.open_decisions"
            :key="decision"
          >
            <AssessmentNote :note="decision" />
          </li>
        </ul>
      </details>
    </template>
  </section>
</template>
