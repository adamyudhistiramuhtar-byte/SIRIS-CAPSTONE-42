<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { InboundOrderDto } from '@siris/contracts';
import BaseButton from '../../components/primitives/BaseButton.vue';
import ContentState from '../../components/patterns/ContentState.vue';
import MutationFeedback from '../../components/warehouse/MutationFeedback.vue';
import { apiClient } from '../../shared/api/client';
import type { SupplierCaseRow } from '../../shared/api/purchasing-contracts';
import { useScopedMutation } from '../../shared/composables/useWarehouseMutation';
import { useScopedResource } from '../../shared/composables/useWarehouseResource';
import { SUPPLIER_ISSUES } from '../../shared/display/purchasing';
import { toWibInstant } from '../../shared/display/warehouse';
import { sessionStore } from '../../shared/session/session-context';

const route = useRoute();
const router = useRouter();
const warehouse = computed(() => sessionStore.state.activeWarehouseId);
const issue = computed(() => route.query.issue === 'DELIVERY_DELAY' || route.query.issue === 'QUANTITY_MISMATCH' ? route.query.issue : null);
const inboundId = computed(() => route.query.warehouse_id === warehouse.value && typeof route.query.inbound_id === 'string' ? route.query.inbound_id : null);
const { data, loading, error, load } = useScopedResource(['PURCHASING'], () => inboundId.value, async (id, params, signal) => {
  const { data: order } = await apiClient.get<InboundOrderDto & { warehouse_id: string; mode: 'UJI' }>('/inbound/orders/' + encodeURIComponent(id), {
    params, responseFormat: 'envelope', signal,
  });
  if (order.warehouse_id !== params.warehouse_id || order.mode !== 'UJI' || order.inbound_id !== id) throw new Error('Cakupan pesanan berubah.');
  return order;
}, 'pesanan sumber kasus');
const finding = computed(() => data.value?.final_issues.find((item) => item.issue === issue.value));
const reason = ref('');
const due = ref('');
const mutation = useScopedMutation<SupplierCaseRow>('PURCHASING', (item) => {
  void router.replace({ path: '/purchasing/supplier-cases/' + item.id, query: { warehouse_id: item.warehouse_id } });
});
function submit() {
  if (!data.value || !issue.value || !finding.value || finding.value.case_id || !reason.value.trim() ||
    !sessionStore.hasPermission('case.supplier_follow_up')) return;
  void mutation.submit({
    path: '/supplier-cases',
    body: { inbound_id: data.value.inbound_id, issue: issue.value, reason: reason.value.trim(), due_at: toWibInstant(due.value) },
    confirmation: 'Tindak lanjuti masalah penerimaan pada pesanan yang sudah ditutup ini?',
  });
}
</script>

<template>
  <section class="space-y-4">
    <RouterLink to="/inbound/orders" class="font-semibold text-siris-primary underline">Kembali ke pesanan masuk</RouterLink>
    <ContentState v-if="loading" state="loading" message="Memuat masalah penerimaan barang…" />
    <ContentState v-else-if="error" state="error" :message="error" retry-label="Muat ulang" @retry="load" />
    <ContentState v-else-if="!finding" state="unavailable" message="Pilih masalah penerimaan pada pesanan yang sudah ditutup di gudang ini." />
    <RouterLink v-else-if="finding.case_id" :to="{ path: '/purchasing/supplier-cases/' + finding.case_id, query: { warehouse_id: warehouse } }"
      class="block text-siris-primary underline">Buka kasus yang sudah tercatat</RouterLink>
    <form v-else-if="data && issue" class="space-y-3 rounded-xl border border-siris-border bg-siris-card p-4" @submit.prevent="submit">
      <h2 class="font-bold">{{ data.source_ref }} · {{ SUPPLIER_ISSUES[issue] }}</h2>
      <fieldset :disabled="mutation.pending.value || mutation.unconfirmed.value" class="grid gap-3">
        <label class="grid gap-1 font-semibold">Alasan membuka kasus
          <textarea v-model.trim="reason" required maxlength="500" rows="3" class="rounded border border-siris-border px-2" />
        </label>
        <label class="grid gap-1 font-semibold">Target tindak lanjut (WIB, opsional)
          <input v-model="due" type="datetime-local" class="min-h-9 rounded border border-siris-border px-2">
        </label>
      </fieldset>
      <BaseButton type="submit" :loading="mutation.pending.value" :disabled="mutation.unconfirmed.value || mutation.stale.value">Buka kasus</BaseButton>
    </form>
    <MutationFeedback :error="mutation.error.value" :stale="mutation.stale.value" :pending="mutation.pending.value" :unconfirmed="mutation.unconfirmed.value" @retry="mutation.retry" />
    <BaseButton v-if="mutation.stale.value" variant="secondary" @click="mutation.reloadBasis(load)">Muat ulang penyimpangan</BaseButton>
  </section>
</template>
