<script setup lang="ts">
import { noticeAdvice } from '../../shared/display/notifications';
import { computed, ref } from 'vue';
import { canViewPage } from '../../shared/access/access-matrix';
import { useScopedCursorList } from '../../shared/composables/useScopedCursorList';
import { businessLabel, businessReadError, inboundHistoryLink } from '../../shared/display/business';
import { compactTechnicalRefs, categoryLabel, formatDate, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface NoticeItem {
  notification_id: string; category: string; severity: string; inbound_id: string;
  source_ref?: string | null; supplier_name?: string | null; supplier_code?: string | null;
  requested_date?: string | null; promised_date?: string | null;
  message: string; lifecycle?: string; time?: { basis: string }; quantity?: { status: string };
}
interface NoticeResponse { items: NoticeItem[]; total: number; as_of: string }
const asOf = ref('');
const category = ref('');
const severity = ref('');
const canTrace = computed(() => canViewPage(sessionStore.state.role, 'UC-07', sessionStore.state.mode));
const { data, error, loading, cursor, load } = useScopedCursorList<NoticeItem, NoticeResponse>({
  path: '/inbound/notifications',
  filters: () => ({ as_of: asOf.value || undefined, category: category.value || undefined, severity: severity.value || undefined }),
  reset: () => { asOf.value = ''; category.value = ''; severity.value = ''; },
  key: (item) => item.notification_id, error: (cause) => businessReadError(cause, 'pemberitahuan pesanan masuk'),
  pinDate: (response) => response.as_of,
});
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
      <label class="grid gap-1">Kategori
        <select
          v-model="category"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
          <option value="">Semua kategori</option><option value="open_overdue">Belum selesai dan terlambat</option>
          <option value="delivery_delay">Keterlambatan menurut penutupan</option><option value="quantity_mismatch">Selisih jumlah penerimaan</option>
        </select>
      </label>
      <label class="grid gap-1">Status pesanan
        <select
          v-model="severity"
          class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
        >
          <option value="">Semua status</option><option value="OPEN">Masih berjalan</option><option value="FINAL">Ditutup</option>
        </select>
      </label>
      <button
        type="submit"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
      >
        Muat pemberitahuan
      </button>
    </form>
    <p
      v-if="loading"
      role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
    >
      Memuat pemberitahuan…
    </p>
    <p
      v-if="error"
      role="alert"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      {{ error }}
    </p>
    <template v-if="data">
      <p class="text-sm text-siris-muted">
        {{ data.total }} pemberitahuan sesuai filter · Evaluasi {{ formatDate(data.as_of) }} WIB
      </p>
      <p
        v-if="!data.items.length"
        role="status" class="text-sm text-siris-muted"
      >
        Belum ada pemberitahuan untuk filter ini.
      </p>
      <ul
        v-else
        class="divide-y divide-siris-border overflow-hidden rounded-md border border-siris-border"
      >
        <li
          v-for="item in data.items"
          :key="item.notification_id"
          class="space-y-1 p-4 text-sm transition-colors hover:bg-siris-canvas"
        >
          <h2 class="font-semibold text-siris-ink">
            {{ item.category === 'delivery_delay' ? 'Keterlambatan menurut penutupan' : categoryLabel(item.category) }}
          </h2>
          <p>{{ noticeAdvice(item.category) }}</p>
          <p class="text-siris-muted">
            {{ businessLabel(item.lifecycle ?? item.severity) }} · {{ item.supplier_name ?? item.supplier_code ?? 'Pemasok belum tersedia' }} · Kebutuhan {{ formatDate(item.requested_date) }} · Janji pengiriman yang berlaku {{ formatDate(item.promised_date) }}
          </p>
          <p
            v-if="item.quantity?.status === 'NOT_COMPARABLE'"
            class="text-siris-muted"
          >
            {{ businessLabel(item.quantity.status) }}
          </p>
          <RouterLink
            v-if="canTrace"
            :to="inboundHistoryLink(item, sessionStore.state.activeWarehouseId, data.as_of)"
            class="inline-block font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
          >
            Riwayat {{ item.source_ref ? compactTechnicalRefs(item.source_ref) : shortId('INB', item.inbound_id) }}
          </RouterLink>
          <span v-else>{{ item.source_ref ? compactTechnicalRefs(item.source_ref) : shortId('INB', item.inbound_id) }}</span>
        </li>
      </ul>
      <button
        v-if="cursor"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading"
        @click="load(true)"
      >
        Muat pemberitahuan berikutnya
      </button>
    </template>
  </section>
</template>