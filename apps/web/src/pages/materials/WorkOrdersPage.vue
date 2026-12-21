<script setup lang="ts">
import { computed, ref } from 'vue';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessReadError } from '../../shared/display/business';
import { compactTechnicalRefs, formatDateTime, formatQuantity, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface WorkOrderItem {
  work_order_ref: string; material_code: string; material_name: string;
  required_quantity: string; uom: string; source_record_id: string; recorded_at: string;
}
interface WorkOrderResponse { items: WorkOrderItem[]; source_coverage: string; data_status: string; source_status: string }
const order = ref('');
const material = ref('');
const warehouse = computed(() => sessionStore.state.warehouses.find(({ id }) => id === sessionStore.state.activeWarehouseId));
const { data, error, loading, cursor, load } = useScopedCursorList<WorkOrderItem, WorkOrderResponse>({
  path: '/materials/work-orders',
  filters: () => ({ work_order_ref: order.value.trim() || undefined, material_code: material.value.trim() || undefined }),
  reset: () => { order.value = ''; material.value = ''; },
  key: (item) => item.source_record_id, error: (cause) => businessReadError(cause, 'kebutuhan material work order'),
});
</script>

<template>
  <section
    class="mx-auto w-full max-w-7xl space-y-5 rounded-2xl border border-siris-border bg-siris-card p-5 shadow-sm sm:p-6"
    :aria-busy="loading"
  >
    <p class="text-sm text-siris-muted">
      {{ warehouse?.name ?? 'Gudang belum dipilih' }} · Mode {{ sessionStore.state.mode }} · Kebutuhan material tercatat per work order.
    </p>
    <form
      class="flex flex-wrap items-end gap-3 text-sm"
      @submit.prevent="load()"
    >
      <label class="grid gap-1">Referensi work order
        <input
          v-model="order"
          maxlength="128"
          class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
      </label>
      <label class="grid gap-1">Kode material
        <input
          v-model="material"
          maxlength="128"
          class="min-h-9 rounded-lg border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
      </label>
      <button
        type="submit"
        class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
      >
        Terapkan filter
      </button>
    </form>
    <p
      v-if="loading"
      role="status" class="rounded-lg border border-siris-info bg-siris-info-bg px-3 py-2.5 text-sm text-siris-info"
    >
      Memuat kebutuhan material…
    </p>
    <p
      v-if="error"
      role="alert"
      class="rounded-lg border border-siris-danger bg-siris-danger-bg px-3 py-2.5 text-sm text-siris-danger"
    >
      {{ error }}
    </p>
    <template v-if="data">
      <p class="text-sm text-siris-muted">
        {{ data.source_status === 'DB_DOMAIN' ? 'Sumber catatan kebutuhan UJI' : data.source_status }}<span v-if="data.source_coverage === 'UNKNOWN'"> · Kelengkapan sumber belum diketahui</span>
      </p>
      <p
        v-if="!data.items.length"
        role="status" class="text-sm text-siris-muted"
      >
        Belum ada kebutuhan material untuk gudang dan filter ini.
      </p>
      <div
        v-else
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="w-full min-w-[36rem] text-left text-sm">
          <caption class="sr-only">
            Kebutuhan material yang tercatat
          </caption>
          <thead class="bg-siris-canvas">
            <tr>
              <th
                scope="col"
                class="p-3 font-bold text-siris-ink"
              >
                Work order
              </th><th
                scope="col"
                class="p-3 font-bold text-siris-ink"
              >
                Material
              </th><th
                scope="col"
                class="p-3 font-bold text-siris-ink"
              >
                Kebutuhan
              </th><th
                scope="col"
                class="p-3 font-bold text-siris-ink"
              >
                Referensi catatan
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in data.items"
              :key="item.source_record_id"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <th
                scope="row"
                class="p-3 font-semibold"
              >
                {{ compactTechnicalRefs(item.work_order_ref) }}
              </th><td class="p-3">
                {{ item.material_code }} · {{ item.material_name }}
              </td>
              <td class="p-3 font-semibold tabular-nums">
                {{ formatQuantity(item.required_quantity, item.uom) }}
              </td>
              <td class="p-3">
                <details>
                  <summary class="cursor-pointer">
                    {{ formatDateTime(item.recorded_at) }}
                  </summary>
                  <span
                    :title="item.source_record_id"
                    class="font-mono text-xs"
                  >{{ shortId('WO', item.source_record_id) }}</span>
                </details>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="cursor"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-2xl border border-siris-primary bg-siris-card px-4 text-sm font-semibold text-siris-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-light disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
        @click="load(true)"
      >
        Muat kebutuhan berikutnya
      </button>
    </template>
  </section>
</template>
