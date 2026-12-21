<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { canPerformAction, canViewPage } from '../../shared/access/access-matrix';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { businessLabel, businessReadError, inboundHistoryLink } from '../../shared/display/business';
import { actionLabel, compactTechnicalRefs, formatDateTime, outcomeLabel, shortId } from '../../shared/display/format';
import { sessionStore } from '../../shared/session/session-context';

interface Target { key: 'batch_id' | 'run_id' | 'evidence_id'; id: string }
interface Run {
  run_id: string; stock_batch_id: string; count_batch_id: string; rule_version: string;
  stock_revision?: string | null; count_revision?: string | null; source_revision_status?: string;
}
interface EvidenceLink { evidence_id: string; status: string; stock_batch_id?: string; source_row_id?: string | null }
interface Lineage {
  run?: Run;
  batch?: { batch_id: string; kind: string; source_reference: string | null; contract_version: string | null };
  source_provenance?: string;
  evidence?: EvidenceLink | EvidenceLink[];
  evidence_has_more?: boolean;
  runs?: Run[];
  runs_has_more?: boolean;
  rows: {
    row_id: string; row_number?: number; association_status?: string; stock_source_row_id?: string | null; count_source_row_id?: string | null;
    domain_records?: { id: string; type: string; inbound_id: string | null; event_ref: string | null; is_closing?: boolean; supersedes_id?: string | null }[];
  }[];
  events: { id: string; created_at: string; action: string; outcome: string; actor_kind?: string; actor_id?: string | null }[];
  events_has_more?: boolean;
  next_cursor: string | null;
}
const props = defineProps<{ target: Target; period: { from?: string; to?: string; outcome?: string } }>();
const emit = defineEmits<{ close: []; inspect: [target: Target] }>();
const data = ref<Lineage | null>(null);
const loading = ref(false);
const error = ref('');
const heading = ref<HTMLElement | null>(null);
const evidence = computed(() => Array.isArray(data.value?.evidence) ? data.value.evidence : data.value?.evidence ? [data.value.evidence] : []);
const runs = computed(() => data.value?.run ? [data.value.run] : data.value?.runs ?? []);
const canView = (useCase: string) => canViewPage(sessionStore.state.role, useCase, sessionStore.state.mode);
const canEvidence = computed(() => canPerformAction(sessionStore.state.role, 'UC-11', 'download_evidence', sessionStore.state.mode));
const scoped = useScopeRequests(() => {
  data.value = null;
  error.value = '';
  loading.value = false;
});

async function load(append = false) {
  if (loading.value || (append && !data.value?.next_cursor)) return;
  const warehouse = sessionStore.state.activeWarehouseId;
  if (!warehouse) return;
  const request = scoped.start('lineage');
  const previous = append ? data.value : null;
  loading.value = true;
  error.value = '';
  try {
    const { data: result } = await apiClient.get<Lineage>('/audit/lineage', {
      params: { warehouse_id: warehouse, mode: sessionStore.state.mode, [props.target.key]: props.target.id,
        ...props.period, ...(previous?.next_cursor ? { cursor: previous.next_cursor } : {}), limit: 30 },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    data.value = previous ? { ...result, rows: [...previous.rows, ...result.rows] } : result;
  } catch (cause) {
    if (request.current()) {
      if (cause instanceof ApiClientError && cause.code === 'INVALID_CURSOR') {
        if (data.value) data.value = { ...data.value, next_cursor: null };
        error.value = 'Halaman sumber berubah. Muat ulang penelusuran.';
      } else error.value = businessReadError(cause, 'penelusuran sumber');
    }
  } finally {
    if (request.current()) loading.value = false;
  }
}
function route(path: string, idKey: string, id: string) {
  return { path, query: { [idKey]: id, warehouse_id: sessionStore.state.activeWarehouseId ?? undefined } };
}
onMounted(() => { heading.value?.focus(); void load(); });
</script>

<template>
  <section
    class="space-y-4 rounded-lg border border-siris-border bg-siris-canvas p-4"
    aria-labelledby="lineage-title"
    :aria-busy="loading"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2
        id="lineage-title"
        ref="heading"
        tabindex="-1"
        class="font-semibold"
      >
        Penelusuran sumber
      </h2>
      <button
        type="button"
        class="min-h-9 rounded-lg border border-siris-border px-3 text-sm"
        @click="emit('close')"
      >
        Tutup penelusuran
      </button>
    </div>
    <p
      v-if="loading"
      role="status"
    >
      Memuat hubungan sumber…
    </p>
    <p
      v-if="error"
      role="alert"
      class="text-sm text-siris-danger"
    >
      {{ error }}
    </p>
    <button
      v-if="error"
      type="button"
      class="rounded border border-siris-border px-3 py-2 text-sm"
      @click="load()"
    >
      Muat ulang penelusuran
    </button>
    <template v-if="data">
      <p
        v-if="data.batch"
        class="text-sm"
      >
        Batch {{ data.batch.kind }} · {{ data.batch.source_reference ?? 'Referensi belum diketahui' }} · Kontrak {{ data.batch.contract_version ?? 'belum diketahui' }}
        <span v-if="data.source_provenance === 'UNKNOWN'"> · Asal berkas belum diketahui.</span>
      </p>
      <ul
        v-if="runs.length"
        class="space-y-3 text-sm"
      >
        <li
          v-for="run in runs"
          :key="run.run_id"
          class="rounded-lg border border-siris-border bg-siris-card p-3"
        >
          <RouterLink
            v-if="canView('UC-13')"
            :to="route('/inventory/history', 'run_id', run.run_id)"
            class="font-semibold text-siris-primary underline"
          >
            Buka {{ shortId('RUN', run.run_id) }}
          </RouterLink>
          <strong v-else>{{ shortId('RUN', run.run_id) }}</strong>
          <p>Aturan {{ run.rule_version }} · {{ businessLabel(run.source_revision_status) }}</p>
          <div class="flex flex-wrap gap-3">
            <button
              type="button"
              class="min-h-9 font-semibold text-siris-primary underline"
              :title="run.stock_batch_id"
              @click="emit('inspect', { key: 'batch_id', id: run.stock_batch_id })"
            >
              Batch STOCK {{ shortId('BAT', run.stock_batch_id) }}
            </button>
            <button
              type="button"
              class="min-h-9 font-semibold text-siris-primary underline"
              :title="run.count_batch_id"
              @click="emit('inspect', { key: 'batch_id', id: run.count_batch_id })"
            >
              Batch COUNT {{ shortId('BAT', run.count_batch_id) }}
            </button>
          </div>
          <p
            v-if="run.stock_revision || run.count_revision"
            class="text-siris-muted"
          >
            Revisi STOCK {{ run.stock_revision ?? 'belum diketahui' }} · COUNT {{ run.count_revision ?? 'belum diketahui' }}
          </p>
        </li>
      </ul>
      <p
        v-if="data.runs_has_more"
        class="text-sm text-siris-muted"
      >
        API membatasi daftar run terkait. Buka riwayat rekonsiliasi untuk run lainnya.
      </p>
      <ul
        v-if="evidence.length && canEvidence"
        class="text-sm"
      >
        <li
          v-for="item in evidence"
          :key="item.evidence_id"
          class="py-1"
        >
          <RouterLink
            :to="route('/inventory/evidence', 'evidence_id', item.evidence_id)"
            class="font-semibold text-siris-primary underline"
          >
            Bukti {{ shortId('EV', item.evidence_id) }}
          </RouterLink>
          · {{ businessLabel(item.status) }}
          <span
            v-if="item.stock_batch_id"
            :title="item.stock_batch_id"
          > · Batch STOCK {{ shortId('BAT', item.stock_batch_id) }}</span>
          <span
            v-if="item.source_row_id"
            :title="item.source_row_id"
          > · Baris sumber {{ shortId('ROW', item.source_row_id) }}</span>
        </li>
      </ul>
      <p
        v-if="data.evidence_has_more && canEvidence"
        class="text-sm text-siris-muted"
      >
        Bukti terkait lainnya tersedia pada arsip bukti.
      </p>
      <div
        v-if="data.rows.length"
        class="overflow-x-auto rounded border border-siris-border bg-siris-card"
      >
        <table class="w-full min-w-[30rem] text-left text-sm">
          <caption class="sr-only">
            Hubungan baris sumber dan data domain
          </caption>
          <thead class="bg-siris-canvas">
            <tr>
              <th
                scope="col"
                class="p-2"
              >
                Baris sumber
              </th><th
                scope="col"
                class="p-2"
              >
                Hubungan data
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in data.rows"
              :key="row.row_id"
              class="border-t border-siris-border"
            >
              <th
                scope="row"
                :title="row.row_id"
                class="p-2"
              >
                {{ row.row_number != null ? `Baris ${row.row_number}` : shortId('ROW', row.row_id) }}
              </th>
              <td class="p-2">
                <ul v-if="row.domain_records?.length">
                  <li
                    v-for="record in row.domain_records"
                    :key="record.id"
                  >
                    <RouterLink
                      v-if="record.inbound_id && canView('UC-07')"
                      :to="inboundHistoryLink({ inbound_id: record.inbound_id }, sessionStore.state.activeWarehouseId)"
                      class="font-semibold text-siris-primary underline"
                    >
                      {{ record.event_ref ? compactTechnicalRefs(record.event_ref) : shortId('REC', record.id) }}
                    </RouterLink>
                    <span v-else>{{ record.event_ref ? compactTechnicalRefs(record.event_ref) : shortId('REC', record.id) }}</span>
                    · {{ record.type }}<span v-if="record.is_closing"> · Penutupan</span><span
                      v-if="record.supersedes_id"
                      :title="record.supersedes_id"
                    > · Koreksi atas {{ shortId('REC', record.supersedes_id) }}</span>
                  </li>
                </ul>
                <template v-if="data.run">
                  <span :title="row.stock_source_row_id ?? undefined">STOCK {{ row.stock_source_row_id ? shortId('ROW', row.stock_source_row_id) : 'belum diketahui' }}</span>
                  · <span :title="row.count_source_row_id ?? undefined">COUNT {{ row.count_source_row_id ? shortId('ROW', row.count_source_row_id) : 'belum diketahui' }}</span>
                </template>
                <template v-else-if="row.association_status === 'UNKNOWN'">
                  Hubungan historis belum diketahui.
                </template>
                <template v-else-if="row.association_status === 'AMBIGUOUS_ASSOCIATION'">
                  Lebih dari satu hubungan tercatat.
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="data.next_cursor"
        type="button"
        class="min-h-9 rounded border border-siris-primary px-3 text-sm text-siris-primary"
        :disabled="loading"
        @click="load(true)"
      >
        Muat baris sumber berikutnya
      </button>
      <details
        v-if="data.events.length"
        class="text-sm"
      >
        <summary class="cursor-pointer font-semibold">
          Aktivitas terkait
        </summary>
        <ul class="mt-2 space-y-1">
          <li
            v-for="event in data.events"
            :key="event.id"
          >
            {{ formatDateTime(event.created_at) }} · {{ actionLabel(event.action) }} · {{ outcomeLabel(event.outcome) }} · {{ event.actor_kind === 'SYSTEM' ? 'Sistem' : event.actor_id ? shortId('USR', event.actor_id) : 'Pelaku belum diketahui' }}
          </li>
        </ul>
        <p
          v-if="data.events_has_more"
          class="mt-1 text-siris-muted"
        >
          Gunakan filter entitas pada daftar audit untuk aktivitas lainnya.
        </p>
      </details>
    </template>
  </section>
</template>
