<script setup lang="ts">
import { fieldLabel, fieldValue, importKinds } from '../../shared/display/imports';
import { apiMessage, issueMessage, recoveryMessage } from '../../shared/display/messages';
import { toWibInstant } from '../../shared/display/warehouse';
import { modeLabel } from '../../shared/display/navigation';
import { computed, onMounted, onScopeDispose, ref, toRaw, watch } from 'vue';
import deliveryExamples from '../../../../../database/fixtures/uji/delivery.team-uji.json';
import { useRoute } from 'vue-router';
import { AlertCircle, CheckCircle2, CircleHelp, LoaderCircle, Upload, TriangleAlert, XCircle } from 'lucide-vue-next';
import { generateIdempotencyKey } from '../../shared/api/idempotency';
import { useScopeRequests } from '../../shared/composables/useScopeRequests';
import { ApiClientError, apiClient } from '../../shared/api/client';
import { sessionStore } from '../../shared/session/session-context';
import { confirmDialog, confirmState, settleConfirm, type ConfirmRequest } from '../../shared/ui/confirm';
import { pushToast } from '../../shared/ui/toast';
import { useAutoRefresh } from '../../shared/composables/useAutoRefresh';
import StockBalancePreview from '../../components/patterns/StockBalancePreview.vue';
import FileUploadField from '../../components/patterns/FileUploadField.vue';
import { canPerformAction } from '../../shared/access/access-matrix';
import { compactTechnicalRefs, formatDateTime, formatQuantity, formatStockPeriod, shortId, statusLabel } from '../../shared/display/format';
import type { StockPreviewCutoff, StockPreviewRow } from '../../shared/import/stock-preview-types';

type ImportKind = 'EXPECTED' | 'COMMITMENT' | 'RECEIVING' | 'STOCK' | 'COUNT';
const props = withDefaults(defineProps<{ kind?: ImportKind }>(), { kind: 'EXPECTED' });

type FixtureMetadata = {
  kind?: string;
  mode?: string;
  contract_version?: string;
  source_name?: string;
  source_reference?: string;
  source_timezone?: string;
  cutoff_id?: string;
  inventory_basis?: Record<string, unknown>;
};
type StagedBatch = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  status: 'STAGED' | 'PREVIEW_READY' | 'INVALID' | 'COMMITTED' | 'CANCELLED';
  source_hash: string;
  source_reference?: string;
  row_count: number;
};
type PreviewIssue = {
  id: string;
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  rowNumbers?: number[];
  row_numbers?: number[];
  affectedRowNumbers?: number[];
  field?: string;
};
type PersistedPreview = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  cutoff_id?: string | null;
  source_hash?: string;
  duplicate_of_batch_id?: string;
  source_coverage?: string;
  warning_groups?: { code: string; component: string; field?: string; count: number; affected_row_numbers: number[] }[];
  status: 'VALID' | 'INVALID';
  status_contract_status: 'PROPOSED';
  error_count: number;
  warning_count: number;
  row_count: number;
  issues: PreviewIssue[];
  normalized_rows: Array<{ row_number: number; normalized: Record<string, unknown> }>;
  preview_expires_at: string;
  reference_revision_status: 'SOURCE REQUIRED';
  audit_event_status: 'RECORDED' | 'SOURCE REQUIRED';
  fingerprint: string;
  preview_revision_id?: string;
  warning_set_hash?: string;
  commit_enabled: boolean;
};
type ImportHistoryItem = {
  batch_id: string;
  kind: ImportKind;
  warehouse_id: string;
  mode: 'UJI';
  status: 'STAGED' | 'PREVIEW_READY' | 'INVALID' | 'COMMITTED' | 'CANCELLED';
  preview_state: 'VALID' | 'INVALID' | null;
  row_count: number;
  source_reference: string;
  created_at: string;
};

const session = computed(() => sessionStore.state);
const route = useRoute();
const warehouseCorrection = computed(() => session.value.role === 'WAREHOUSE' && sessionStore.hasPermission('correction.request') &&
  ['RECEIVING', 'STOCK', 'COUNT'].includes(props.kind));
const purchasingCorrection = computed(() => session.value.role === 'PURCHASING' && sessionStore.hasPermission('correction.request') &&
  ['EXPECTED', 'COMMITMENT'].includes(props.kind));
const correctionImport = computed(() => (warehouseCorrection.value || purchasingCorrection.value) && route?.query.correction === 'replacement');
const correctionScopeMatches = computed(() => !correctionImport.value || route?.query.warehouse_id === session.value.activeWarehouseId);
function correctionLink(batchId?: string, replacementId?: string, committed = false) {
  return { path: purchasingCorrection.value ? '/purchasing/corrections/new' : '/corrections/new', query: { kind: props.kind, warehouse_id: session.value.activeWarehouseId,
    source_batch_id: batchId ?? (correctionImport.value ? route.query.source_batch_id : undefined),
    source_row_id: correctionImport.value ? route.query.source_row_id : undefined,
    workflow: purchasingCorrection.value && committed ? 'COMMITTED' : undefined,
    replacement_batch_id: replacementId } };
}

interface RecoveryState {
  batch_id: string;
  source_hash: string;
  outcome: string;
  allowed_actions: string[];
  reason: string;
}

const requiredColumns: Record<ImportKind, string> = {
  EXPECTED: 'source_ref, material_code, supplier_code, uom, requested_date, expected_quantity',
  COMMITMENT: 'inbound_source_ref, event_ref, event_type, promised_date, event_at',
  RECEIVING: 'inbound_source_ref, event_ref, received_quantity, uom, received_at, is_closing, closing_reference',
  STOCK: 'material_code, uom, system_quantity (atau QTY AKHIR)',
  COUNT: 'material_code, uom, is_counted, physical_quantity',
};

const tabular = ref(false);
const emptyTabularInputs = { sourceReference: '', cutoffId: '', scenario: '', population: '', at: '', revision: '', supersedesRevision: '', stockRevision: '', plannedMaterials: '' };
const inputs = ref({ ...emptyTabularInputs });
const inventoryKind = computed(() => props.kind === 'STOCK' || props.kind === 'COUNT');
type StockPeriod = { cutoff_id: string; cutoff_date: string; cutoff_time: string };
const periods = ref<StockPeriod[]>([]);
const nextPeriod = ref<string | null>(null);
const periodsLoading = ref(false);
const periodsError = ref('');
const effectiveAt = computed(() => {
  const instant = toWibInstant(inputs.value.at.trim());
  if (!instant || !Number.isFinite(Date.parse(instant))) return null;
  return new Date(instant).toISOString().replace('.000Z', 'Z');
});
const tabularMetadataError = computed(() => {
  if (!tabular.value) return '';
  const { sourceReference, cutoffId, scenario, population, at, revision, supersedesRevision, stockRevision, plannedMaterials } = inputs.value;
  if (!sourceReference.trim()) return 'Isi nomor atau rujukan berkas asal.';
  if (!inventoryKind.value) return '';
  if (!cutoffId) return 'Pilih periode stok.';
  const basisFields = [scenario, population, at, revision, ...(props.kind === 'COUNT' ? [stockRevision] : [])];
  if (!basisFields.some((value) => value.trim()) && !plannedMaterials.trim() && !supersedesRevision.trim()) return '';
  if (!basisFields.every((value) => value.trim())) return 'Lengkapi pengaturan pencocokan stok agar kedua berkas dapat dibandingkan.';
  if (!effectiveAt.value) return 'Isi tanggal dan jam data berlaku dalam WIB.';
  return '';
});
const sourceMetadata = computed<FixtureMetadata | null>(() => {
  if (!tabular.value) return fixtureMetadata.value;
  if (!file.value || tabularMetadataError.value) return null;
  const { sourceReference, cutoffId, scenario, population, revision, supersedesRevision, stockRevision, plannedMaterials } = inputs.value;
  const planned = [...new Set(plannedMaterials.split(/[,\n]/).map((code) => code.trim()).filter(Boolean))];
  return {
    source_name: file.value.name,
    source_reference: sourceReference.trim(),
    contract_version: 'proposed-0.1',
    ...(inventoryKind.value ? { cutoff_id: cutoffId.trim() } : {}),
    ...(inventoryKind.value && scenario.trim() ? { inventory_basis: {
      type: 'UJI_ALIGNED_ON_HAND', scenario_ref: scenario.trim(), population_ref: population.trim(),
      effective_at: effectiveAt.value!, revision: revision.trim(),
      ...(supersedesRevision.trim() ? { supersedes_revision: supersedesRevision.trim() } : {}),
      ...(props.kind === 'COUNT' ? { stock_revision: stockRevision.trim(), ...(planned.length ? { planned_material_codes: planned } : {}) } : {}),
    } } : {}),
  };
});
const recovery = ref<RecoveryState | null>(null);
const unknownCommit = ref(false);
let recoveryKey = '';
const issueLimit = ref(30);

function previewStateLabel(state: string | null): string {
  if (state === 'VALID') return 'Data lolos pemeriksaan';
  if (state === 'INVALID') return 'Perlu diperbaiki';
  return 'Belum diperiksa';
}

function readinessLabel(value: string | null): string {
  if (!value) return '—';
  if (value === 'SOURCE REQUIRED' || value === 'SOURCE_REQUIRED') return 'Sumber data belum tersedia';
  if (value === 'RECORDED') return 'Tercatat';
  return 'Belum diketahui';
}

function issueSeverityLabel(severity: string): string {
  if (severity === 'ERROR') return 'Kesalahan';
  if (severity === 'WARNING') return 'Peringatan';
  return 'Catatan pemeriksaan';
}
const ucForKind: Record<ImportKind, 'UC-01' | 'UC-02' | 'UC-03' | 'UC-09' | 'UC-10'> = {
  EXPECTED: 'UC-01',
  COMMITMENT: 'UC-02',
  RECEIVING: 'UC-03',
  STOCK: 'UC-09',
  COUNT: 'UC-10',
};
const file = ref<File | null>(null);
const fileError = ref('');
const fixtureMetadata = ref<FixtureMetadata | null>(null);
const batch = ref<StagedBatch | null>(null);
const idempotencyKey = ref<string>('');
const preview = ref<PersistedPreview | null>(null);
const isLoading = ref(false);
const busyAction = ref<'stage' | 'validate' | 'read' | 'cancel' | 'commit' | null>(null);
const errorMessage = ref('');
const unknownPreparation = ref(false);
const successMessage = ref('');
const historyItems = ref<ImportHistoryItem[]>([]);
const historyLoading = ref(false);
const historyError = ref('');
const historyLoaded = ref(false);
let commitSubmission: { revision: string; key: string } | null = null;
let activeConfirmation: ConfirmRequest | null = null;

function closeConfirmation() {
  if (activeConfirmation && toRaw(confirmState.request) === activeConfirmation) settleConfirm(false);
}

async function askForConfirmation(options: ConfirmRequest) {
  activeConfirmation = options;
  try {
    return await confirmDialog(options);
  } finally {
    if (activeConfirmation === options) activeConfirmation = null;
  }
}

onScopeDispose(closeConfirmation);
const scoped = useScopeRequests(resetContext);

function resetContext() {
  closeConfirmation();
  scoped.cancel('mutation');
  scoped.cancel('history');
  scoped.cancel('periods');
  periods.value = [];
  nextPeriod.value = null;
  periodsLoading.value = false;
  periodsError.value = '';
  resetImport();
  fileError.value = '';
  historyItems.value = [];
  historyLoaded.value = false;
  historyError.value = '';
  historyLoading.value = false;
  isLoading.value = false;
  busyAction.value = null;
  void loadHistory();
}

const warehouse = computed(() => session.value.warehouses.find((item) => item.id === session.value.activeWarehouseId) ?? null);
const chosenPeriod = computed(() => periods.value.find((period) => period.cutoff_id === sourceMetadata.value?.cutoff_id));
async function loadPeriods(append = false) {
  if (!warehouse.value || session.value.mode !== 'UJI') return;
  const request = scoped.start('periods');
  periodsLoading.value = true;
  periodsError.value = '';
  try {
    const { data } = await apiClient.get<{ items: StockPeriod[]; next_cursor: string | null }>('/inventory/cutoffs', {
      params: { warehouse_id: warehouse.value.id, mode: session.value.mode, cursor: append ? nextPeriod.value ?? undefined : undefined },
      signal: request.signal, responseFormat: 'envelope',
    });
    if (!request.current()) return;
    periods.value = append ? [...periods.value, ...data.items] : data.items;
    nextPeriod.value = data.next_cursor;
  } catch {
    if (request.current()) periodsError.value = 'Periode stok tidak dapat dimuat.';
  } finally {
    if (request.current()) periodsLoading.value = false;
  }
}
const canStage = computed(() =>
  Boolean(
    file.value &&
      sourceMetadata.value &&
      warehouse.value &&
      !batch.value &&
      !isLoading.value &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'import', session.value.mode),
  ),
);
const canManageBatch = computed(() =>
  Boolean(
    !unknownCommit.value &&
    (batch.value?.status === 'STAGED' || batch.value?.status === 'PREVIEW_READY' || batch.value?.status === 'INVALID') &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'validate', session.value.mode),
  ),
);
const canCancelBatch = computed(
  () => canManageBatch.value && canPerformAction(session.value.role, ucForKind[props.kind], 'cancel', session.value.mode),
);
const canCommit = computed(() =>
  Boolean(
    !correctionImport.value && batch.value &&
      preview.value?.status === 'VALID' &&
      preview.value.commit_enabled &&
      preview.value.fingerprint &&
      preview.value.preview_revision_id &&
      preview.value.warning_set_hash &&
      (unknownCommit.value || Date.parse(preview.value.preview_expires_at) > Date.now()) &&
      batch.value.status !== 'COMMITTED' && batch.value.status !== 'CANCELLED' &&
      !unknownPreparation.value &&
      canPerformAction(session.value.role, ucForKind[props.kind], 'commit', session.value.mode),
  ),
);
const orderedIssues = computed(() => [...(preview.value?.issues ?? [])].sort((left, right) =>
  Number(right.severity === 'ERROR') - Number(left.severity === 'ERROR')));
const displayedIssues = computed(() => orderedIssues.value.slice(0, issueLimit.value));
const reviewedInventoryBasis = computed(() => sourceMetadata.value?.inventory_basis);
const historySourceRef = computed(() => {
  if (inventoryKind.value) return null;
  const first = preview.value?.normalized_rows[0]?.normalized;
  const value = first?.source_ref ?? first?.inbound_source_ref;
  return typeof value === 'string' ? value : null;
});
const stockPreviewRows = computed<StockPreviewRow[]>(() => {
  if (props.kind !== 'STOCK' || !preview.value) return [];
  return preview.value.normalized_rows.map((row) => ({
    rowNumber: row.row_number,
    materialCode: String(row.normalized.material_code ?? ''),
    uom: String(row.normalized.uom ?? ''),
    availableQuantity: typeof row.normalized.available_quantity === 'string' ? row.normalized.available_quantity : null,
    systemQuantity:
      row.normalized.system_quantity === null || row.normalized.system_quantity === undefined
        ? null
        : String(row.normalized.system_quantity),
  }));
});
const stockPreviewCutoff = computed<StockPreviewCutoff | null>(() => {
  const cutoffId = preview.value?.cutoff_id;
  return cutoffId ? { cutoffId, date: chosenPeriod.value?.cutoff_date } : null;
});
const normalizedColumns = computed(() => {
  const columns = new Set<string>();
  for (const row of preview.value?.normalized_rows ?? []) {
    for (const key of Object.keys(row.normalized)) columns.add(key);
  }
  return [...columns];
});

function resetImport() {
  file.value = null;
  tabular.value = false;
  inputs.value = { ...emptyTabularInputs };
  fixtureMetadata.value = null;
  idempotencyKey.value = '';
  resetResult();
}

function resetResult() {
  unknownCommit.value = false;
  recovery.value = null;
  recoveryKey = '';
  issueLimit.value = 30;
  commitSubmission = null;
  batch.value = null;
  preview.value = null;
  errorMessage.value = '';
  successMessage.value = '';
  unknownPreparation.value = false;
}

async function parseFixtureFile(file: File): Promise<FixtureMetadata> {
  const parsed: unknown = JSON.parse(await file.text());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Susunan berkas contoh tidak sesuai. Periksa panduan format berkas.');
  const metadata = (parsed as { metadata?: unknown }).metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Informasi berkas contoh belum lengkap.');
  const candidate = metadata as FixtureMetadata;
  if (candidate.kind !== props.kind || candidate.mode !== 'UJI' || candidate.contract_version !== 'proposed-0.1' || !candidate.source_name || !candidate.source_reference) {
    throw new Error(`Pilih berkas simulasi untuk ${importKinds[props.kind]} sesuai panduan format berkas.`);
  }
  if (['STOCK', 'COUNT'].includes(props.kind) && !candidate.cutoff_id) {
    throw new Error('Cantumkan waktu acuan stok pada berkas stok sistem dan hasil hitung fisik.');
  }
  return candidate;
}

function onFileSelected(selectedFile: File | null) {
  file.value = selectedFile;
  fixtureMetadata.value = null;
  resetResult();
  idempotencyKey.value = '';
  errorMessage.value = '';
  fileError.value = '';
  tabular.value = Boolean(selectedFile && /\.(csv|xlsx)$/i.test(selectedFile.name));
  inputs.value = { ...emptyTabularInputs, sourceReference: tabular.value && selectedFile
    ? selectedFile.name.replace(/\.(csv|xlsx)$/i, '').trim().slice(0, 128) : '' };
  if (selectedFile && inventoryKind.value && !periods.value.length && !periodsLoading.value) void loadPeriods();
  if (!selectedFile || tabular.value) return;
  parseFixtureFile(selectedFile)
    .then((candidate) => { if (file.value === selectedFile) fixtureMetadata.value = candidate; })
    .catch((error: unknown) => {
      if (file.value !== selectedFile) return;
      file.value = null;
      const message = error instanceof SyntaxError ? 'Susunan JSON tidak sesuai. Periksa kembali isi berkas.'
        : error instanceof Error && error.name === 'Error' ? error.message : 'Berkas contoh JSON tidak dapat dibaca.';
      errorMessage.value = message;
      fileError.value = message;
    });
}

function requestError(error: unknown): string {
  return apiMessage(error);
}


async function stageFixture() {
  if (!correctionScopeMatches.value) return;
  if (!canStage.value || !file.value || !sourceMetadata.value || !warehouse.value) return;
  const source = sourceMetadata.value;
  const request = scoped.start('mutation');
  isLoading.value = true;
  busyAction.value = 'stage';
  errorMessage.value = '';
  successMessage.value = '';
  batch.value = null;
  preview.value = null;
  const metadata = {
    kind: props.kind,
    warehouse_id: warehouse.value.id,
    mode: 'UJI',
    contract_version: 'proposed-0.1',
    source_name: source.source_name,
    source_reference: source.source_reference,
    ...(source.source_timezone ? { source_timezone: source.source_timezone } : {}),
    ...(source.cutoff_id ? { cutoff_id: source.cutoff_id } : {}),
    ...(source.inventory_basis ? { inventory_basis: source.inventory_basis } : {}),
  };
  const body = new FormData();
  body.set('metadata', JSON.stringify(metadata));
  body.set('file', file.value, file.value.name);
  try {
    if (!idempotencyKey.value) idempotencyKey.value = generateIdempotencyKey();
    if (!idempotencyKey.value) {
      errorMessage.value = 'Unggahan dibatalkan karena permintaan belum dapat diamankan. Muat ulang halaman.';
      return;
    }
    const response = await apiClient.post<StagedBatch>('/imports', body, {
      responseFormat: 'envelope',
      headers: { 'Idempotency-Key': idempotencyKey.value }, signal: request.signal,
    });
    if (!request.current()) return;
    unknownPreparation.value = false;
    batch.value = { ...response.data, source_reference: source.source_reference };
    successMessage.value = `Berkas siap diperiksa (${batch.value.row_count} baris).`;
    pushToast({ variant: 'success', title: 'Berkas diterima', message: 'Periksa data sebelum menyimpan.' });
    void loadHistory();
  } catch (error) {
    if (!request.current()) return;
    errorMessage.value = error instanceof ApiClientError && error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT'
      ? 'Permintaan berbeda dari proses sebelumnya. Periksa data sebelum mencoba kembali.'
      : requestError(error);
    unknownPreparation.value = error instanceof ApiClientError && error.outcome === 'unknown';
    if (unknownPreparation.value) errorMessage.value = 'Hasil unggahan belum diketahui. Periksa riwayat sebelum mengulangi unggahan yang sama.';
    pushToast({ variant: 'error', title: 'Unggahan gagal', message: errorMessage.value });
  } finally {
    if (request.current()) {
      isLoading.value = false;
      busyAction.value = null;
    }
  }
}

function storePreview(result: PersistedPreview, expectedBatch: string) {
  if (result.batch_id !== expectedBatch || !Array.isArray(result.normalized_rows) || !Array.isArray(result.issues)) {
    throw new Error('Pratinjau tidak sesuai dengan unggahan yang dipilih.');
  }
  preview.value = result;
  issueLimit.value = 30;
  recovery.value = null;
  recoveryKey = '';
  batch.value = batch.value ? { ...batch.value, status: result.status === 'VALID' ? 'PREVIEW_READY' : 'INVALID' } : null;
  if (!result.preview_revision_id || !result.warning_set_hash) {
    errorMessage.value = 'Format data telah berubah. Periksa ulang sebelum menyimpan.';
  }
}

async function validateAndReadPreview() {
  if (!batch.value || !canManageBatch.value || isLoading.value) return;
  const batchId = batch.value.batch_id;
  const path = `/imports/${encodeURIComponent(batchId)}`;
  const request = scoped.start('mutation');
  const options = { responseFormat: 'envelope' as const, signal: request.signal };
  isLoading.value = true;
  busyAction.value = 'validate';
  errorMessage.value = '';
  successMessage.value = '';
  preview.value = null;
  commitSubmission = null;
  try {
    await apiClient.post<PersistedPreview>(`${path}/validation`, undefined, options);
    if (!request.current()) return;
    busyAction.value = 'read';
    const response = await apiClient.get<PersistedPreview>(`${path}/preview`, options);
    if (!request.current()) return;
    storePreview(response.data, batchId);
    if (!errorMessage.value) successMessage.value = 'Hasil pemeriksaan berhasil dimuat kembali.';
  } catch (error) {
    if (request.current()) errorMessage.value = requestError(error);
  } finally {
    if (request.current()) {
      isLoading.value = false;
      busyAction.value = null;
    }
  }
}

/** Lanjutkan batch tersimpan dari riwayat agar pengguna tidak kehilangan konteks setelah muat ulang. */
async function openStagedBatch(item: ImportHistoryItem) {
  if (unknownCommit.value || unknownPreparation.value || item.warehouse_id !== warehouse.value?.id || item.mode !== session.value.mode || item.kind !== props.kind ||
      isLoading.value || !['STAGED', 'PREVIEW_READY', 'INVALID'].includes(item.status)) return;
  resetImport();
  batch.value = {
    batch_id: item.batch_id,
    kind: item.kind,
    warehouse_id: item.warehouse_id,
    mode: item.mode,
    status: item.status as StagedBatch['status'],
    source_hash: '',
    source_reference: item.source_reference,
    row_count: item.row_count,
  };
  successMessage.value = `Melanjutkan unggahan ${shortId('BAT', item.batch_id)} (${item.row_count} baris).`;
  if (!item.preview_state) return;
  const request = scoped.start('mutation');
  isLoading.value = true;
  busyAction.value = 'read';
  try {
    const response = await apiClient.get<PersistedPreview>(
      `/imports/${encodeURIComponent(item.batch_id)}/preview`,
      { responseFormat: 'envelope', signal: request.signal },
    );
    if (!request.current()) return;
    storePreview(response.data, item.batch_id);
    if (!errorMessage.value) successMessage.value = `Hasil pemeriksaan data unggahan ${shortId('BAT', item.batch_id)} dibaca kembali.`;
  } catch (error) {
    if (request.current()) errorMessage.value = requestError(error);
  } finally {
    if (request.current()) {
      isLoading.value = false;
      busyAction.value = null;
    }
  }
}

async function commitBatch() {
  if (!batch.value || !preview.value?.preview_revision_id || !canCommit.value || isLoading.value) return;
  const currentBatch = batch.value;
  const currentPreview = preview.value;
  const revision = preview.value.preview_revision_id;
  const request = scoped.start('mutation');
  isLoading.value = true;
  busyAction.value = 'commit';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    if (currentPreview.warning_count > 0 && !(await askForConfirmation({
      title: 'Simpan data simulasi?',
      message: `Pratinjau memiliki ${currentPreview.warning_count} peringatan. Simpan data dari berkas simulasi ${shortId('BAT', currentBatch.batch_id)}?`,
      confirmLabel: 'Simpan Unggahan',
      cancelLabel: 'Periksa lagi',
    }))) return;
    if (!request.current() || preview.value !== currentPreview) return;
    if (!unknownCommit.value && Date.parse(currentPreview.preview_expires_at) <= Date.now()) {
      preview.value = null;
      errorMessage.value = 'Pratinjau kedaluwarsa. Jalankan periksa ulang.';
      return;
    }
    if (commitSubmission?.revision !== revision) {
      const key = generateIdempotencyKey();
      if (!key) {
        errorMessage.value = 'Gunakan koneksi aman, lalu muat ulang halaman untuk melanjutkan.';
        return;
      }
      commitSubmission = { revision, key };
    }
    const response = await apiClient.post<{ batch_id: string; state: 'COMMITTED'; committed_count: number }>(
      `/imports/${encodeURIComponent(currentBatch.batch_id)}/commit`,
      {
        preview_fingerprint: currentPreview.fingerprint,
        ...(currentPreview.warning_count > 0 ? { warning_set_hash: currentPreview.warning_set_hash } : {}),
      },
      { responseFormat: 'envelope', headers: { 'Idempotency-Key': commitSubmission.key }, signal: request.signal },
    );
    if (!request.current()) return;
    unknownCommit.value = false;
    batch.value = { ...currentBatch, status: response.data.state };
    successMessage.value = `Data simulasi tersimpan · ${response.data.committed_count} baris · ${shortId('BAT', response.data.batch_id)}.`;
    pushToast({ variant: 'success', title: 'Data berhasil disimpan', message: `${response.data.committed_count} baris tersimpan di simulasi.` });
    void loadHistory();
  } catch (error) {
    if (!request.current()) return;
    unknownCommit.value = error instanceof ApiClientError && error.outcome === 'unknown';
    if (error instanceof ApiClientError && ['PREVIEW_STALE', 'PREVIEW_CHANGED', 'PREVIEW_EXPIRED', 'BATCH_STATE_INVALID'].includes(error.code)) {
      preview.value = null;
      commitSubmission = null;
    }
    errorMessage.value = error instanceof ApiClientError && error.outcome === 'unknown'
      ? 'Hasil penyimpanan belum diketahui. Periksa status sebelum mencoba kembali.'
      : requestError(error);
  } finally {
    if (request.current()) {
      isLoading.value = false;
      busyAction.value = null;
    }
  }
}

async function cancelBatch() {
  if (!batch.value || !canManageBatch.value || isLoading.value) return;
  const currentBatch = batch.value;
  const request = scoped.start('mutation');
  isLoading.value = true;
  busyAction.value = 'cancel';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const approved = await askForConfirmation({
      title: 'Batalkan unggahan simulasi?',
      message: `Unggahan simulasi ${shortId('BAT', currentBatch.batch_id)} akan dibatalkan. Pratinjau unggahan ini tidak dapat digunakan lagi.`,
      confirmLabel: 'Batalkan unggahan',
      cancelLabel: 'Pertahankan',
      variant: 'danger',
    });
    if (!approved || !request.current()) return;
    const response = await apiClient.post<{ batch_id: string; state: 'CANCELLED' }>(
      `/imports/${encodeURIComponent(currentBatch.batch_id)}/cancellation`,
      { reason: 'Dibatalkan oleh pengguna melalui layar impor UJI.' },
      { responseFormat: 'envelope', signal: request.signal },
    );
    if (!request.current()) return;
    batch.value = { ...currentBatch, status: response.data.state };
    preview.value = null;
    successMessage.value = 'Unggahan simulasi dibatalkan. Penyimpanan sementara tidak dapat diperiksa atau dibaca sebagai pratinjau.';
    pushToast({ variant: 'warning', title: 'Unggahan simulasi dibatalkan', message: 'Penyimpanan sementara tidak dapat diperiksa atau dibaca sebagai pratinjau.' });
    void loadHistory();
  } catch (error) {
    if (request.current()) errorMessage.value = requestError(error);
  } finally {
    if (request.current()) {
      isLoading.value = false;
      busyAction.value = null;
    }
  }
}

async function checkRecovery() {
  if (!batch.value || isLoading.value) return;
  const current = batch.value;
  const request = scoped.start('mutation');
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const { data } = await apiClient.get<RecoveryState>(`/imports/${encodeURIComponent(current.batch_id)}/recovery`, {
      params: { source_hash: current.source_hash || undefined },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current() || data.batch_id !== current.batch_id) return;
    recovery.value = data;
    successMessage.value = '';
    if (data.outcome === 'COMMITTED' || data.outcome === 'CANCELLED') {
      batch.value = { ...current, status: data.outcome };
      preview.value = null;
      unknownCommit.value = false;
      successMessage.value = data.outcome === 'COMMITTED'
        ? 'Data sudah tersimpan.'
        : 'Unggahan sudah dibatalkan.';
      void loadHistory();
    } else if (data.allowed_actions.includes('REVALIDATE') && !unknownCommit.value) {
      preview.value = null;
    }
  } catch (error) {
    if (request.current()) errorMessage.value = requestError(error);
  } finally {
    if (request.current()) isLoading.value = false;
  }
}

async function revalidate() {
  if (!batch.value || !recovery.value?.allowed_actions.includes('REVALIDATE') || isLoading.value || unknownCommit.value) return;
  const batchId = batch.value.batch_id;
  const sourceHash = recovery.value.source_hash;
  const request = scoped.start('mutation');
  isLoading.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    if (!recoveryKey) recoveryKey = generateIdempotencyKey();
    if (!recoveryKey) {
      errorMessage.value = 'Gunakan koneksi aman, lalu muat ulang halaman untuk melanjutkan.';
      return;
    }
    const { data } = await apiClient.post<{ performed: boolean; preview?: PersistedPreview; reason: string }>(
      `/imports/${encodeURIComponent(batchId)}/recovery`,
      { action: 'REVALIDATE', source_hash: sourceHash },
      { headers: { 'Idempotency-Key': recoveryKey }, responseFormat: 'envelope', signal: request.signal },
    );
    if (!request.current()) return;
    if (data.performed && data.preview) {
      commitSubmission = null;
      storePreview(data.preview, batchId);
      if (!errorMessage.value) successMessage.value = 'Pratinjau baru tersedia. Tinjau hasil dan konfirmasi peringatannya sebelum menyimpan.';
    } else errorMessage.value = recoveryMessage(recovery.value?.outcome ?? 'UNKNOWN', recovery.value?.allowed_actions ?? []);
  } catch (error) {
    if (request.current()) errorMessage.value = requestError(error);
  } finally {
    if (request.current()) isLoading.value = false;
  }
}

async function loadHistory() {
  if (!correctionScopeMatches.value) return;
  if (!warehouse.value) {
    historyError.value = 'Sesi tidak memiliki gudang aktif.';
    return;
  }
  const request = scoped.start('history');
  historyLoading.value = true;
  historyError.value = '';
  try {
    const response = await apiClient.get<{ items: ImportHistoryItem[] }>('/imports', {
      params: { kind: props.kind, warehouse_id: warehouse.value.id, limit: 20 },
      responseFormat: 'envelope', signal: request.signal,
    });
    if (!request.current()) return;
    historyItems.value = Array.isArray(response.data.items) ? response.data.items : [];
    historyLoaded.value = true;
  } catch (error) {
    if (!request.current()) return;
    historyError.value = requestError(error);
    historyLoaded.value = false;
  } finally {
    if (request.current()) historyLoading.value = false;
  }
}

const kindCopy: Record<ImportKind, { title: string; description: string }> = {
  EXPECTED: {
    title: 'Unggah Rencana Pesanan',
    description: 'Unggah pesanan dari Erasoft sebagai acuan untuk memeriksa penerimaan barang.',
  },
  COMMITMENT: {
    title: 'Unggah Jadwal Pemasok',
    description: 'Catat janji pertama pemasok dan setiap perubahan jadwal pengiriman.',
  },
  RECEIVING: {
    title: 'Unggah Penerimaan Barang',
    description: 'Catat jumlah barang yang tiba dan waktu penerimaan di gudang.',
  },
  STOCK: {
    title: 'Unggah Data Stok Sistem',
    description: 'Gunakan saldo akhir dari sistem untuk satu waktu acuan stok.',
  },
  COUNT: {
    title: 'Unggah Hasil Hitung Fisik',
    description: 'Gunakan hasil hitung fisik dengan waktu acuan yang sama seperti data stok sistem.',
  },
};
const exampleDownload = computed(() => {
  const kind = props.kind;
  if (kind === 'STOCK' || kind === 'COUNT') return null;
  return 'data:text/csv;charset=utf-8,' + encodeURIComponent(deliveryExamples[kind].join('\r\n') + '\r\n');
});
const copy = computed(() => kindCopy[props.kind]);

watch(() => props.kind, resetContext);

onMounted(() => {
  void loadHistory();
});

useAutoRefresh(() => loadHistory());

</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl space-y-6"
    :aria-busy="isLoading"
  >
    <p v-if="correctionImport" role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink">
      {{ correctionScopeMatches ? 'Periksa berkas pengganti, lalu kembali ke pengajuan koreksi.' : 'Pengajuan ini berasal dari gudang lain. Pilih gudang asal sebelum melanjutkan.' }}
    </p>
    <template v-if="correctionScopeMatches">
    <section class="space-y-5 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <div>
        <h2 class="text-lg font-semibold text-siris-ink">
          {{ copy.title }}
        </h2>
        <p class="mt-1 text-sm text-siris-muted">
          {{ copy.description }}
        </p>
      </div>

      <div v-if="exampleDownload && !correctionImport && !batch" class="flex flex-wrap items-center gap-2 text-sm">
        <a :href="exampleDownload" :download="`uji-${props.kind.toLowerCase()}.csv`" class="font-semibold text-siris-primary underline">
          Unduh contoh CSV simulasi
        </a>
        <span class="text-siris-muted">Urutan simulasi 1–4 Februari 2026 · Pesanan → Jadwal → Penerimaan</span>
      </div>
      <FileUploadField
        :id="`berkas-${props.kind.toLowerCase()}`"
        :model-value="file"
        label="Berkas sumber"
        accept=".json,.csv,.xlsx"
        format-note="CSV UTF-8, lembar pertama XLSX, atau JSON simulasi."
        :error="fileError"
        :disabled="isLoading || unknownPreparation || unknownCommit"
        @update:model-value="onFileSelected"
      />

      <p class="text-sm text-siris-muted">
        {{ importKinds[props.kind] }} · {{ warehouse?.name ?? 'Gudang belum dipilih' }} · Data simulasi
      </p>
      <details class="rounded-md border border-siris-border p-3 text-sm">
        <summary class="cursor-pointer font-semibold">
          Panduan Format Berkas
        </summary>
        <p class="mt-2 break-words">
          Kolom wajib CSV dan XLSX · {{ requiredColumns[props.kind] }}
        </p>
        <p v-if="['EXPECTED', 'COMMITMENT', 'RECEIVING'].includes(props.kind)">
          Simpan tanggal sebagai teks YYYY-MM-DD. Waktu kejadian memakai ISO 8601 dengan zona waktu, misalnya 2026-10-21T11:00:00+07:00.
        </p>
        <p v-if="props.kind === 'COMMITMENT'">Gunakan INITIAL untuk janji pertama dan CHANGE untuk perubahan jadwal.</p>
        <p v-if="props.kind === 'RECEIVING'">
          Isi physical_delivery_ref dengan referensi bukti jika received_at mencatat kedatangan fisik terakhir.
          Gunakan hanya saat pesanan ditutup dengan jumlah positif. Kosongkan jika hanya mencatat penutupan pesanan tanpa kedatangan fisik.
        </p>
        <p v-if="props.kind === 'STOCK'">
          QTY TERSEDIA opsional dan dicatat terpisah dari saldo sistem.
        </p>
        <p v-if="props.kind === 'COUNT'">
          Kosongkan physical_quantity jika barang belum dihitung. Nol berarti sudah dihitung.
        </p>
      </details>
      <fieldset
        v-if="tabular && !batch"
        :disabled="isLoading || unknownPreparation || unknownCommit"
        class="grid gap-3 rounded-md border border-siris-border p-3 text-sm sm:grid-cols-2"
      >
        <legend class="px-1 font-semibold">
          Informasi berkas
        </legend>
        <label class="grid gap-1">
          Nomor atau rujukan berkas asal (wajib)
          <input
            v-model="inputs.sourceReference"
            maxlength="128"
            required
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
        </label>
        <label
          v-if="inventoryKind"
          class="grid gap-1"
        >
          Periode stok
          <select
            v-model="inputs.cutoffId"
            aria-label="Periode stok"
            required
            :disabled="periodsLoading"
            class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
          >
            <option value="">{{ periodsLoading ? 'Memuat periode…' : 'Pilih periode stok' }}</option>
            <option
              v-for="period in periods"
              :key="period.cutoff_id"
              :value="period.cutoff_id"
            >
              {{ formatStockPeriod(period.cutoff_date, period.cutoff_time) }}
            </option>
          </select>
        </label>
        <div
          v-if="inventoryKind && (periodsError || nextPeriod || (!periodsLoading && !periods.length))"
          class="sm:col-span-2"
        >
          <p
            v-if="periodsError"
            role="alert" class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
          >
            {{ periodsError }}
          </p>
          <button
            v-if="periodsError || nextPeriod"
            type="button"
            :disabled="periodsLoading"
            class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
            @click="loadPeriods(Boolean(nextPeriod))"
          >
            {{ periodsError ? 'Coba muat lagi' : 'Muat periode lain' }}
          </button>
          <p v-else>
            Belum ada periode stok untuk gudang ini.
          </p>
        </div>
        <details
          v-if="inventoryKind"
          class="sm:col-span-2"
        >
          <summary class="cursor-pointer font-semibold">
            Pengaturan pencocokan stok
          </summary>
          <p class="my-2 text-siris-muted">
            Isi bagian ini jika saldo stok dan hasil hitung fisik akan dibandingkan.
          </p>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1">Kode kelompok pembandingan<input
              v-model="inputs.scenario"
              maxlength="128"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label class="grid gap-1">Kode daftar barang yang dihitung<input
              v-model="inputs.population"
              maxlength="128"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label class="grid gap-1">Tanggal dan Jam Data Berlaku (WIB)<input
              v-model="inputs.at"
              type="datetime-local" step="1"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label class="grid gap-1">Versi data<input
              v-model="inputs.revision"
              maxlength="128"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label v-if="warehouseCorrection" class="grid gap-1">Versi data sebelumnya (untuk koreksi)<input
              v-model="inputs.supersedesRevision"
              maxlength="128"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label
              v-if="props.kind === 'COUNT'"
              class="grid gap-1"
            >Versi data stok sistem<input
              v-model="inputs.stockRevision"
              maxlength="128"
              class="min-h-9 rounded-md border border-siris-border bg-siris-card px-3 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
            ></label>
            <label
              v-if="props.kind === 'COUNT'"
              class="grid gap-1 sm:col-span-2"
            >
              Kode barang dalam daftar barang yang dihitung (opsional, pisahkan dengan koma atau baris baru)
              <textarea
                v-model="inputs.plannedMaterials"
                rows="2"
                class="w-full rounded-md border border-siris-border bg-siris-card px-3 py-2 text-sm text-siris-ink hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary"
              />
            </label>
          </div>
        </details>
        <p
          v-if="!sourceMetadata && !unknownPreparation"
          class="text-siris-muted sm:col-span-2"
        >
          {{ tabularMetadataError }}
        </p>
      </fieldset>

      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-siris-border pt-4">
        <p class="text-sm text-siris-muted">
          Unggah berkas, periksa hasilnya, lalu simpan data.
        </p>
        <button
          type="button"
          class="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!canStage"
          @click="stageFixture"
        >
          <LoaderCircle
            v-if="busyAction === 'stage'"
            class="h-4 w-4 animate-spin"
            aria-hidden="true"
          />
          <Upload
            v-else
            class="h-4 w-4"
            aria-hidden="true"
          />
          {{ busyAction === 'stage' ? 'Mengunggah…' : unknownPreparation ? 'Coba ulang unggah yang sama' : 'Unggah untuk diperiksa' }}
        </button>
      </div>

      <dl
        v-if="sourceMetadata"
        class="grid gap-3 rounded-md border border-siris-border bg-siris-canvas p-4 text-sm sm:grid-cols-3"
      >
        <div>
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
            Sumber data
          </dt>
          <dd class="mt-1 font-medium text-siris-ink">
            {{ sourceMetadata.source_name }}
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">
            Nomor atau rujukan berkas asal
          </dt>
          <dd class="mt-1 font-medium text-siris-ink">
            {{ compactTechnicalRefs(sourceMetadata.source_reference ?? '') }}
          </dd>
        </div>
      </dl>
      <details v-if="sourceMetadata" class="break-all text-sm text-siris-muted">
        <summary class="cursor-pointer">Detail Teknis</summary>
        Versi format data {{ sourceMetadata.contract_version }}
      </details>
    </section>

    <section
      v-if="batch && batch.status !== 'COMMITTED' && batch.status !== 'CANCELLED'"
      class="space-y-3 rounded-lg border border-siris-border bg-siris-card p-4 text-sm"
    >
      <p
        v-if="unknownCommit"
        role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink"
      >
        Periksa status penyimpanan sebelum mengganti atau memeriksa ulang unggahan.
      </p>
      <button
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="isLoading"
        @click="checkRecovery"
      >
        Periksa status unggahan
      </button>
      <p
        v-if="recovery"
        role="status" class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
      >
        {{ recoveryMessage(recovery.outcome, recovery.allowed_actions) }}
      </p>
      <button
        v-if="recovery?.allowed_actions.includes('REVALIDATE') && !unknownCommit"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="isLoading"
        @click="revalidate"
      >
        Periksa ulang unggahan
      </button>
    </section>

    <!-- Message Strip -->
    <div
      v-if="errorMessage"
      role="alert"
      class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
    >
      <AlertCircle
        class="mt-0.5 h-4 w-4 shrink-0"
        aria-hidden="true"
      /><span>{{ errorMessage }}</span>
    </div>
    <div
      v-if="successMessage"
      role="status"
      class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-success bg-siris-success-bg px-4 py-3 text-sm text-siris-ink"
    >
      <CheckCircle2
        class="mt-0.5 h-4 w-4 shrink-0"
        aria-hidden="true"
      /><span>{{ successMessage }}</span>
    </div>
    <div
      v-if="unknownPreparation"
      role="alert"
      class="rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink"
    >
      Periksa riwayat atau ulangi unggahan yang sama. Berkas dan informasi unggahan tetap tersedia.
    </div>

    <section
      v-if="batch"
      class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p class="text-xs text-siris-muted">
            Unggahan yang Sedang Diproses
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <span class="font-mono text-sm font-semibold text-siris-ink">{{ shortId('BAT', batch.batch_id) }}</span>
            <span class="rounded bg-siris-info-bg px-2 py-0.5 text-xs font-semibold text-siris-info">{{ statusLabel(batch.status) }}</span>
          </div>
          <p
            v-if="batch.source_reference"
            class="mt-1 text-xs text-siris-muted"
          >
            Rujukan {{ compactTechnicalRefs(batch.source_reference) }}
          </p>
          <p class="mt-1 text-xs text-siris-muted">
            {{ batch.row_count }} baris
          </p>
        </div>
      </div>

      <div class="flex flex-col gap-3 border-t border-siris-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-primary px-4 text-sm font-semibold text-[var(--button-primary-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:bg-siris-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isLoading || !canManageBatch"
            @click="validateAndReadPreview"
          >
            <LoaderCircle
              v-if="busyAction === 'validate' || busyAction === 'read'"
              class="h-4 w-4 animate-spin"
              aria-hidden="true"
            />
            <span v-if="busyAction === 'validate'">Memeriksa data…</span><span v-else-if="busyAction === 'read'">Membaca pratinjau…</span><span v-else>Periksa data</span>
          </button>
          <button
            type="button"
            class="inline-flex min-h-9 items-center rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isLoading || unknownCommit"
            @click="resetImport"
          >
            Unggah Data Baru
          </button>
        </div>
        <button
          v-if="canCancelBatch"
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-lg border border-siris-danger bg-siris-danger-bg px-4 text-sm font-semibold text-siris-danger focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-danger focus-visible:ring-offset-2 enabled:hover:underline disabled:cursor-not-allowed disabled:opacity-50 sm:justify-self-end"
          :disabled="isLoading"
          @click="cancelBatch"
        >
          <LoaderCircle
            v-if="busyAction === 'cancel'"
            class="h-4 w-4 animate-spin"
            aria-hidden="true"
          />
          <XCircle
            v-else
            class="h-4 w-4"
            aria-hidden="true"
          />
          {{ busyAction === 'cancel' ? 'Membatalkan…' : 'Batalkan unggahan simulasi' }}
        </button>
      </div>
    </section>

    <section class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Riwayat Unggahan
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            Unggahan saya untuk jenis data dan gudang yang dipilih.
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-9 items-center rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="historyLoading"
          @click="loadHistory"
        >
          {{ historyLoading ? 'Memuat…' : 'Muat riwayat unggahan' }}
        </button>
      </header>
      <div
        v-if="historyError"
        role="alert"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
      >
        {{ historyError }}
      </div>
      <div
        v-else-if="historyLoading && !historyLoaded"
        role="status"
        class="flex items-center gap-2 text-sm text-siris-muted"
      >
        <LoaderCircle
          class="h-4 w-4 animate-spin"
          aria-hidden="true"
        /> Memuat riwayat unggahan…
      </div>
      <div
        v-else-if="historyLoaded && historyItems.length === 0"
        role="status"
        class="rounded-md border border-dashed border-siris-border bg-siris-canvas p-6 text-center text-sm text-siris-muted"
      >
        Belum ada unggahan untuk filter ini.
      </div>
      <div
        v-else-if="historyItems.length"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Riwayat Unggahan
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Dibuat
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Rujukan simulasi
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Status unggahan
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Pemeriksaan data
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Nomor unggahan
              </th>
              <th
                scope="col"
                class="px-4 py-3 text-right font-semibold"
              >
                Tindakan
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in historyItems"
              :key="item.batch_id"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="whitespace-nowrap px-4 py-3 text-siris-ink">
                {{ formatDateTime(item.created_at) }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ compactTechnicalRefs(item.source_reference) }}
              </td>
              <td class="px-4 py-3 tabular-nums text-siris-ink">
                {{ item.row_count }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ statusLabel(item.status) }}
              </td>
              <td class="px-4 py-3 text-siris-muted">
                {{ previewStateLabel(item.preview_state) }}
              </td>
              <td
                class="px-4 py-3 font-mono text-xs text-siris-ink"
                :title="item.batch_id"
              >
                {{ shortId('BAT', item.batch_id) }}
              </td>
              <td class="px-4 py-3 text-right">
                <button
                  type="button"
                  class="inline-flex min-h-7 items-center rounded-md border border-siris-border bg-siris-card px-3 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="isLoading || !['STAGED', 'PREVIEW_READY', 'INVALID'].includes(item.status)"
                  @click="openStagedBatch(item)"
                >
                  {{ item.preview_state ? 'Lihat hasil pemeriksaan' : 'Lanjutkan' }}
                </button>
                <RouterLink v-if="(warehouseCorrection || purchasingCorrection) && !correctionImport && item.status !== 'CANCELLED'"
                  :to="correctionLink(item.batch_id, undefined, item.status === 'COMMITTED')" class="ml-2 text-sm font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Tinjau untuk koreksi</RouterLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section
      v-if="preview"
      class="space-y-4 rounded-lg border border-siris-border bg-siris-card p-5 sm:p-6"
      aria-live="polite"
    >
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold text-siris-ink">
            Hasil Pemeriksaan Data
          </h2>
          <p class="mt-1 text-sm text-siris-muted">
            {{ preview.preview_revision_id ? 'Hasil pemeriksaan tersimpan.' : 'Hasil pemeriksaan belum tersedia.' }}
          </p>
        </div>
        <span
          class="rounded-md border px-3 py-1 text-sm font-semibold"
          :class="preview.status === 'VALID' ? 'border-siris-success bg-siris-success-bg text-siris-success' : 'border-siris-danger bg-siris-danger-bg text-siris-danger'"
        >{{ statusLabel(preview.status) }}</span>
      </header>
      <div class="grid gap-3 sm:grid-cols-4">
        <div class="rounded-md bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Baris
          </div>
          <strong class="mt-1 block text-2xl font-semibold text-siris-ink">{{ preview.row_count }}</strong>
        </div>
        <div class="rounded-md bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Kesalahan
          </div>
          <strong
            class="mt-1 block text-2xl font-semibold"
            :class="preview.error_count > 0 ? 'text-siris-danger' : 'text-siris-ink'"
          >{{ preview.error_count }}</strong>
        </div>
        <div class="rounded-md bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Peringatan
          </div>
          <strong
            class="mt-1 block text-2xl font-semibold"
            :class="preview.warning_count > 0 ? 'text-siris-warning' : 'text-siris-ink'"
          >{{ preview.warning_count }}</strong>
        </div>
        <div class="rounded-md bg-siris-canvas p-4 text-sm">
          <div class="text-xs text-siris-muted">
            Kedaluwarsa
          </div>
          <strong class="mt-2 block text-sm font-semibold text-siris-ink">{{ formatDateTime(preview.preview_expires_at) }}</strong>
        </div>
      </div>
      <div class="grid gap-2 sm:grid-cols-2">
        <p class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink">
          <TriangleAlert
            class="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />Revisi rujukan: {{ readinessLabel(preview.reference_revision_status) }}.
        </p>
        <p class="flex items-start gap-2 rounded-md border border-siris-border border-l-4 border-l-siris-warning bg-siris-warning-bg px-4 py-3 text-sm text-siris-ink">
          <CircleHelp
            class="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />Catatan aktivitas: {{ readinessLabel(preview.audit_event_status) }}.
        </p>
      </div>
      <p
        v-if="preview.error_count"
        role="status"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-danger bg-siris-danger-bg px-4 py-3 text-sm text-siris-ink"
      >
        Terdapat {{ preview.error_count }} kesalahan. Perbaiki baris yang ditandai, lalu unggah kembali berkas sebelum menyimpan.
      </p>
      <p
        v-if="preview.duplicate_of_batch_id"
        class="rounded-md border border-siris-border border-l-4 border-l-siris-info bg-siris-info-bg px-4 py-3 text-sm text-siris-ink"
      >
        Duplikat unggahan {{ shortId('BAT', preview.duplicate_of_batch_id) }}.
      </p>
      <details
        v-if="preview.warning_groups?.length"
        class="rounded-md border border-siris-border p-3 text-sm"
      >
        <summary class="cursor-pointer font-semibold">
          Ringkasan {{ preview.warning_count }} peringatan
        </summary>
        <ul class="mt-2 space-y-1">
          <li
            v-for="group in preview.warning_groups"
            :key="`${group.code}-${group.component}-${group.field}`"
          >
            {{ group.count }} peringatan<span v-if="group.field"> pada {{ fieldLabel(group.field) }}</span>
            · {{ issueMessage(group.code, 'WARNING') }}
          </li>
        </ul>
      </details>
      <div
        v-if="displayedIssues.length"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Kesalahan dan Peringatan
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Tingkat
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Kolom Data
              </th>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Pesan
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="issue in displayedIssues"
              :key="issue.id"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="px-4 py-3 font-semibold text-siris-ink">
                {{ issueSeverityLabel(issue.severity) }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ (issue.affectedRowNumbers ?? issue.rowNumbers ?? issue.row_numbers ?? []).join(', ') || '—' }}
              </td>
              <td class="px-4 py-3 font-mono text-xs text-siris-ink">
                {{ issue.field ? fieldLabel(issue.field) : 'Seluruh baris' }}
              </td>
              <td class="px-4 py-3 text-siris-ink">
                {{ issueMessage(issue.code, issue.severity) }}
                <details class="mt-1 break-words text-xs">
                  <summary class="cursor-pointer">Detail Teknis</summary>
                  {{ issue.code }} · {{ issue.field }} · {{ issue.message }}
                </details>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-else
        class="rounded-md border border-siris-border bg-siris-canvas p-4 text-sm text-siris-muted"
      >
        Tidak ada masalah yang ditemukan.
      </p>
      <button
        v-if="orderedIssues.length > issueLimit"
        type="button"
        class="inline-flex min-h-9 items-center gap-2 rounded-md border border-siris-border bg-siris-card px-4 text-sm font-semibold text-siris-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-primary focus-visible:ring-offset-2 enabled:hover:border-siris-primary enabled:hover:text-siris-primary disabled:cursor-not-allowed disabled:opacity-50"
        @click="issueLimit += 30"
      >
        Tampilkan rincian berikutnya ({{ displayedIssues.length }}/{{ orderedIssues.length }})
      </button>
      <dl
        v-if="inventoryKind"
        class="grid gap-3 rounded-lg bg-siris-canvas p-4 text-sm sm:grid-cols-3"
      >
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Gudang dan jenis data</dt><dd class="mt-1 font-medium text-siris-ink">{{ warehouse?.name ?? 'Tidak tersedia' }} · {{ modeLabel(preview.mode) }}</dd></div>
        <div>
          <dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Unggahan asal</dt>
          <dd class="mt-1 font-medium text-siris-ink" :title="preview.batch_id">
            {{ shortId('BAT', preview.batch_id) }}
          </dd>
        </div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Periode stok</dt><dd class="mt-1 font-medium text-siris-ink">{{ chosenPeriod ? formatStockPeriod(chosenPeriod.cutoff_date, chosenPeriod.cutoff_time) : 'Mengikuti berkas sumber' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Versi data</dt><dd class="mt-1 font-medium text-siris-ink">{{ reviewedInventoryBasis?.revision ?? 'Tidak tersedia pada layar ini' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Waktu efektif sumber</dt><dd class="mt-1 font-medium text-siris-ink">{{ reviewedInventoryBasis?.effective_at ? formatDateTime(String(reviewedInventoryBasis.effective_at)) : 'Tidak tersedia' }}</dd></div>
        <div><dt class="text-[0.6875rem] font-medium uppercase tracking-wider text-siris-muted">Cakupan data dan dasar</dt><dd class="mt-1 font-medium text-siris-ink">{{ reviewedInventoryBasis?.population_ref ?? 'Belum terverifikasi' }}</dd></div>
      </dl>
      <p
        v-if="inventoryKind"
        class="text-sm text-siris-muted"
      >
        Saat stok dibandingkan, sistem juga memeriksa daftar barang dan versi data.
      </p>
      <div
        v-if="props.kind === 'COUNT' && preview.normalized_rows.length"
        class="overflow-x-auto"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Observasi hitung fisik
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="p-3 font-semibold"
              >
                Barang
              </th><th
                scope="col"
                class="p-3 font-semibold"
              >
                Satuan
              </th><th
                scope="col"
                class="p-3 font-semibold"
              >
                Observasi fisik
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in preview.normalized_rows"
              :key="row.row_number"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="p-3">
                {{ row.normalized.material_code }}
              </td>
              <td class="p-3">
                {{ row.normalized.uom }}
              </td>
              <td class="p-3">
                {{ row.normalized.is_counted === false ? 'Belum dihitung' : row.normalized.physical_quantity == null
                  ? 'Observasi tidak tersedia' : formatQuantity(String(row.normalized.physical_quantity)) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="text-sm text-siris-muted">
          Barang yang tidak tercantum dalam berkas ini belum dapat dinilai.
        </p>
      </div>
      <StockBalancePreview
        v-if="props.kind === 'STOCK'"
        :rows="stockPreviewRows"
        :cutoff="stockPreviewCutoff"
        mode="UJI"
        :row-count="preview.row_count"
        title="Pratinjau data stok tersimpan"
      />
      <details v-if="preview.normalized_rows.length && !inventoryKind" class="text-sm text-siris-muted">
        <summary class="cursor-pointer">Detail Teknis</summary>
        <p>Kolom berkas · {{ normalizedColumns.join(', ') }}</p>
        <p>Nomor unggahan {{ preview.batch_id }}</p>
      </details>
      <div
        v-if="preview.normalized_rows.length && !inventoryKind"
        class="overflow-x-auto rounded-lg border border-siris-border"
      >
        <table class="min-w-full text-left text-sm">
          <caption class="sr-only">
            Data Setelah Pemeriksaan
          </caption>
          <thead class="bg-siris-canvas text-[0.6875rem] uppercase tracking-wider text-siris-muted">
            <tr>
              <th
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                Baris
              </th>
              <th
                v-for="key in normalizedColumns"
                :key="key"
                scope="col"
                class="px-4 py-3 font-semibold"
              >
                {{ fieldLabel(key) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in preview.normalized_rows"
              :key="row.row_number"
              class="border-t border-siris-border transition-colors hover:bg-siris-canvas"
            >
              <td class="px-4 py-3 text-siris-ink">
                {{ row.row_number }}
              </td>
              <td
                v-for="key in normalizedColumns"
                :key="key"
                class="px-4 py-3 text-siris-ink"
              >
                {{ fieldValue(key, row.normalized[key]) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-siris-border pt-4">
        <p v-if="!correctionImport && batch?.status !== 'COMMITTED'" class="max-w-xl text-sm text-siris-muted">
          {{ canCommit ? 'Tinjau hasil sebelum menyimpan.' : 'Penyimpanan tersedia setelah pratinjau memenuhi syarat.' }}
        </p>
        <RouterLink v-if="correctionImport && correctionScopeMatches && batch && batch.status !== 'COMMITTED' && batch.status !== 'CANCELLED'"
          :to="correctionLink(undefined, batch.batch_id)" class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Tinjau unggahan ini di Koreksi Data</RouterLink>
        <RouterLink
          v-if="batch?.status === 'COMMITTED' && historySourceRef && sessionStore.hasPermission('inbound.read')"
          :to="{ name: 'inbound-history', query: { source_ref: historySourceRef, warehouse_id: session.activeWarehouseId } }"
          class="font-medium text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary"
        >
          Buka riwayat {{ historySourceRef }}
        </RouterLink>
        <RouterLink v-if="batch?.status === 'COMMITTED' && inventoryKind && sessionStore.hasPermission('reconciliation.write')"
          :to="{ path: '/inventory/reconcile', query: { warehouse_id: session.activeWarehouseId } }"
          class="font-semibold text-siris-primary hover:underline focus:outline-none rounded focus-visible:ring-2 focus-visible:ring-siris-primary">Buka perbandingan stok</RouterLink>
        <!-- Aksi akhir bergaya Positive (hijau), membedakannya dari aksi Emphasized lain -->
        <button
          v-if="canCommit"
          type="button"
          class="inline-flex min-h-9 items-center gap-2 rounded-lg bg-siris-success px-4 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-siris-success focus-visible:ring-offset-2 enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isLoading"
          @click="commitBatch"
        >
          <LoaderCircle
            v-if="busyAction === 'commit'"
            class="h-4 w-4 animate-spin"
            aria-hidden="true"
          />
          <CheckCircle2
            v-else
            class="h-4 w-4"
            aria-hidden="true"
          />
          {{ unknownCommit ? 'Ulangi penyimpanan yang sama' : 'Simpan data simulasi' }}
        </button>
      </div>
    </section>
    </template>
  </div>
</template>
