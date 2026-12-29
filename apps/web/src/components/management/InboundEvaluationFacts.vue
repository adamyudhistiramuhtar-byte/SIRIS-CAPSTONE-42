<script setup lang="ts">
import { ref, watch } from 'vue';
import TableSection from '../patterns/TableSection.vue';
import type { InboundEvaluationFact } from '../../shared/api/management-contracts';
import { businessLabel } from '../../shared/display/business';
import { formatDate } from '../../shared/display/format';

const props = defineProps<{ items: InboundEvaluationFact[] }>();
const visible = ref(25);
watch(() => props.items, () => { visible.value = 25; });
</script>
<template>
  <TableSection title="Pesanan Sumber dan Kondisi Penerimaan pada Evaluasi" :has-next="items.length > visible" @next="visible += 25">
    <template #head><tr>
      <th scope="col" class="p-3">Referensi pesanan dan pemasok</th><th scope="col" class="p-3">Kebutuhan dan janji pemasok</th>
      <th scope="col" class="p-3">Penerimaan dan penutupan</th><th scope="col" class="p-3">Kondisi jumlah</th>
    </tr></template>
    <tr v-for="row in items.slice(0, visible)" :key="row.inbound_id">
      <th scope="row" class="p-3">{{ row.source_ref }}<span class="block font-normal">{{ row.supplier_code ?? 'Pemasok belum tersedia' }}</span></th>
      <td class="p-3">
        <span class="block">Kebutuhan {{ formatDate(row.requested_date) }}</span>
        <span class="block">Janji awal {{ formatDate(row.original_commitment?.promised_date) }}</span>
        <span class="block">Janji efektif {{ formatDate(row.effective_commitment?.promised_date) }}</span>
      </td>
      <td class="p-3">{{ row.lifecycle === 'FINAL' ? 'Penerimaan final' : row.active_receipt_count > 0 ? 'Terbuka dengan penerimaan tercatat' : 'Terbuka' }}
        <span class="block">{{ row.active_receipt_count }} penerimaan aktif</span>
        <span v-if="row.closing_date" class="block">Penutupan administratif {{ formatDate(row.closing_date) }}</span>
        <span v-if="row.active_receipt_refs.length" class="block text-siris-muted">{{ row.active_receipt_refs.join(', ') }}</span>
      </td>
      <td class="p-3">{{ businessLabel(row.quantity_status) }}</td>
    </tr>
    <tr v-if="!items.length"><td colspan="4" class="p-3 text-siris-muted">Belum ada fakta inbound pada cakupan evaluasi.</td></tr>
  </TableSection>
</template>
