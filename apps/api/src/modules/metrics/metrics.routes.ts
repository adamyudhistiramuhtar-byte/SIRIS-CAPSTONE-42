import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { BadRequestError, ForbiddenError } from '../../errors/app-error.js';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import {
  calculateSupplierMetrics,
  toSupplierMetricsDtoCandidate,
  type SupplierMetricSource,
} from '../../features/supplier-metrics/index.js';
import { InventoryMetricsService, type MetricsActor } from '../inventory-metrics/inventory-metrics.service.js';
import { RECONCILIATION_RULE_VERSION } from '../reconciliation/reconciliation-engine.js';
import {
  loadCutoffInfoFromDb,
  loadMetricsRunHistoryFromDb,
  loadRunSummariesFromDb,
  loadSupplierSourceFromDb,
  readEnrichedRunLinesFromDb,
  readRunLinesFromDb,
  resolveCutoffIdsFromDb,
  type EnrichedRunLine,
  type SupplierSourceResult,
} from './domain-metrics-source.js';
import { getDbPool } from '../../shared/db/pool.js';

export interface MetricsRouterDependencies {
  authenticate: RequestHandler;
  loadSupplierSource?: (warehouseId: string) => Promise<SupplierSourceResult>;
  loadRunSummaries?: (warehouseId: string) => Promise<{ runs: import('../inventory-metrics/latest-run.js').RunSummary[]; source_status: 'DB_DOMAIN' }>;
  loadRunLines?: (runId: string) => Promise<readonly import('../inventory-metrics/i-var.js').IVarLineInput[]>;
  loadEnrichedRunLines?: (runId: string) => Promise<readonly EnrichedRunLine[]>;
  resolveCutoffIds?: (warehouseId: string, mode: 'ACTUAL' | 'UJI', ruleVersion: string) => Promise<string[]>;
}

const supplierQuery = z.object({ warehouse_id: z.string().uuid() }).strict();
const metricsQuery = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.enum(['UJI']).default('UJI'),
  rule_version: z.string().min(1).optional(),
  cutoff_ids: z.string().optional(),
  search: z.string().max(120).optional(),
  status: z.enum(['MATCHED', 'DISCREPANCY']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

function parseCutoffIds(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter((item) => item.length > 0);
}

function authorize(req: Request, ucId: string, warehouseId: string) {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed(ucId, session.actor.role)) throw new ForbiddenError();
  if (!session.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
}

function metricsActorFrom(req: Request): MetricsActor {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  return {
    actor_id: session.actor.accountId,
    role: session.actor.role,
    warehouse_ids: session.actor.warehouses.map((warehouse) => warehouse.id),
  };
}

/**
 * Route metrik UJI hanya-baca (UC-08 dan UC-14).
 *
 * Batas yang dijaga:
 * - Otorisasi server-side: role use case dan assignment gudang dari sesi tepercaya.
 * - Sumber data adalah basis data UJI; setiap respons menyatakan `data_status: 'UJI'`.
 * - Perhitungan dilakukan server-side oleh engine murni; route tidak mengarang angka
 *   dan tidak menulis ke basis data.
 */
export function createMetricsRouter(dependencies: MetricsRouterDependencies) {
  const router = Router();

  router.get('/inbound/metrics', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = supplierQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter metrik supplier tidak valid.', 'INVALID_METRICS_QUERY');
      authorize(req, 'UC-08', parsed.data.warehouse_id);

      const loaded = dependencies.loadSupplierSource
        ? await dependencies.loadSupplierSource(parsed.data.warehouse_id)
        : await loadSupplierSourceFromDb(getDbPool(), parsed.data.warehouse_id);
      const source: SupplierMetricSource = loaded.source;
      const result = calculateSupplierMetrics(source, loaded.fixture_version);
      const dto = toSupplierMetricsDtoCandidate(result, {
        generated_at: new Date().toISOString(),
        oracle_version: loaded.oracle_version,
        filter: { warehouse_id: parsed.data.warehouse_id, mode: 'UJI' },
      });

      res.json({
        data: {
          ...dto,
          source_status: loaded.source_status,
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  router.get('/inventory/metrics', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = metricsQuery.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter metrik persediaan tidak valid.', 'INVALID_METRICS_QUERY');
      const query = parsed.data;
      authorize(req, 'UC-14', query.warehouse_id);

      const ruleVersion = query.rule_version ?? RECONCILIATION_RULE_VERSION;
      let cutoffIds: string[];
      if (query.cutoff_ids !== undefined) {
        cutoffIds = parseCutoffIds(query.cutoff_ids);
        if (cutoffIds.length === 0 || !cutoffIds.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
          throw new BadRequestError('Filter metrik persediaan tidak valid.', 'INVALID_METRICS_QUERY');
        }
      } else if (dependencies.resolveCutoffIds) {
        cutoffIds = await dependencies.resolveCutoffIds(query.warehouse_id, query.mode, ruleVersion);
      } else if (dependencies.loadRunSummaries) {
        const loaded = await dependencies.loadRunSummaries(query.warehouse_id);
        cutoffIds = [...new Set(loaded.runs
          .filter((run) => run.mode === query.mode && run.rule_version === ruleVersion)
          .map((run) => run.cutoff_id))].sort();
      } else {
        cutoffIds = await resolveCutoffIdsFromDb(getDbPool(), query.warehouse_id, query.mode, ruleVersion);
      }

      const filters = {
        warehouse_id: query.warehouse_id,
        mode: query.mode,
        rule_version: ruleVersion,
        cutoff_ids: cutoffIds,
      };

      if (cutoffIds.length === 0) {
        res.json({
          data: {
            data_status: 'UJI',
            source_status: 'DB_DOMAIN',
            contract_status: 'PROPOSED',
            warehouse_id: query.warehouse_id,
            mode: query.mode,
            filters,
            metric_version: 'uji-inventory-metrics/proposed-0.1',
            summary: {
              i_exact: { numerator: 0, denominator: 0, percent: null, insufficient_data: true, eligible_cutoffs: 0 },
              i_cover: { numerator: 0, denominator: 0, percent: null, insufficient_data: true, eligible_cutoffs: 0 },
              i_repeat: { count: 0, items: [], insufficient_data: true, eligible_cutoffs: 0, selected_cutoff_ids: [] },
            },
            cutoffs: [],
            cutoff_groups: [],
            variance_items: [],
            excluded_items: [],
            run_history: [],
            groups: [],
            pagination: { page: query.page, limit: query.limit, total: 0 },
            open_decisions: INVENTORY_METRICS_OPEN_DECISIONS,
          },
          meta: { correlation_id: req.correlationId },
        });
        return;
      }

      const actor = metricsActorFrom(req);
      const service = new InventoryMetricsService({
        authorizer: { authorize: async () => true },
        catalog: {
          listRuns: async (filter) => {
            const loaded = dependencies.loadRunSummaries
              ? await dependencies.loadRunSummaries(filter.warehouse_id)
              : await loadRunSummariesFromDb(getDbPool(), filter.warehouse_id);
            return loaded.runs.filter((run) =>
              run.warehouse_id === filter.warehouse_id
              && run.mode === filter.mode
              && run.rule_version === filter.rule_version
              && filter.cutoff_ids.includes(run.cutoff_id));
          },
        },
        lines: {
          readLines: async (runId) => {
            if (dependencies.loadRunLines) return dependencies.loadRunLines(runId);
            return readRunLinesFromDb(getDbPool(), runId);
          },
        },
        logger: { error: () => undefined },
      });
      const result = await service.query(actor, filters, req.correlationId);

      const readEnriched = async (runId: string): Promise<readonly EnrichedRunLine[]> => {
        if (dependencies.loadEnrichedRunLines) return dependencies.loadEnrichedRunLines(runId);
        if (dependencies.loadRunLines) {
          const lines = await dependencies.loadRunLines(runId);
          return lines.map((line) => ({
            material_id: line.material_id,
            material_code: line.material_id,
            material_name: null,
            status: line.status,
            variance: line.variance,
            system_quantity: line.system_quantity,
            physical_quantity: line.physical_quantity,
            uom: null,
          }));
        }
        return readEnrichedRunLinesFromDb(getDbPool(), runId);
      };

      interface VarianceDto {
        material_id: string; material_code: string; material_name: string | null;
        cutoff_id: string; system_quantity: string | null; physical_quantity: string | null;
        i_var: string; uom: string | null; status: string;
      }
      interface ExcludedDto {
        material_id: string; material_code: string; material_name: string | null;
        cutoff_id: string; uom: string | null; status: string;
      }
      const varianceAll: VarianceDto[] = [];
      const excluded: ExcludedDto[] = [];
      for (const group of result.groups) {
        if (!group.latest_run_id) continue;
        const lines = await readEnriched(group.latest_run_id);
        for (const line of lines) {
          if (line.status === 'MATCHED' || line.status === 'DISCREPANCY') {
            varianceAll.push({
              material_id: line.material_id,
              material_code: line.material_code,
              material_name: line.material_name,
              cutoff_id: group.cutoff_id,
              system_quantity: line.system_quantity,
              physical_quantity: line.physical_quantity,
              i_var: line.variance ?? '0',
              uom: line.uom,
              status: line.status,
            });
          } else {
            excluded.push({
              material_id: line.material_id,
              material_code: line.material_code,
              material_name: line.material_name,
              cutoff_id: group.cutoff_id,
              uom: line.uom,
              status: line.status,
            });
          }
        }
      }

      const search = query.search?.trim().toLowerCase();
      const filtered = varianceAll.filter((item) => {
        if (query.status && item.status !== query.status) return false;
        if (!search) return true;
        return item.material_code.toLowerCase().includes(search)
          || (item.material_name ?? '').toLowerCase().includes(search);
      });
      const total = filtered.length;
      const offset = (query.page - 1) * query.limit;
      const varianceItems = filtered.slice(offset, offset + query.limit);

      let runHistory: unknown[];
      if (dependencies.loadRunSummaries) {
        const loaded = await dependencies.loadRunSummaries(query.warehouse_id);
        runHistory = loaded.runs
          .filter((run) => run.mode === query.mode && run.rule_version === ruleVersion && cutoffIds.includes(run.cutoff_id))
          .map((run) => ({
            run_id: run.run_id,
            cutoff_id: run.cutoff_id,
            rule_version: run.rule_version,
            state: run.state,
            commit_order: run.commit_order === null ? null : run.commit_order.toString(),
            created_at: null,
            valid_pairs: null,
          }));
      } else {
        runHistory = await loadMetricsRunHistoryFromDb(getDbPool(), query.warehouse_id, query.mode, ruleVersion, cutoffIds);
      }

      const cutoffs = dependencies.loadRunSummaries
        ? []
        : await loadCutoffInfoFromDb(getDbPool(), cutoffIds);

      const data = {
        data_status: 'UJI',
        source_status: 'DB_DOMAIN',
        contract_status: 'PROPOSED',
        warehouse_id: result.warehouse_id,
        mode: result.mode,
        filters,
        metric_version: 'uji-inventory-metrics/proposed-0.1',
        summary: result.summary,
        cutoffs,
        cutoff_groups: result.groups,
        variance_items: varianceItems,
        excluded_items: excluded,
        run_history: runHistory,
        groups: result.groups,
        pagination: { page: query.page, limit: query.limit, total },
        open_decisions: INVENTORY_METRICS_OPEN_DECISIONS,
      };

      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}

const INVENTORY_METRICS_OPEN_DECISIONS = [
  'D-06/OD-06: tie-break latest run ketika urutan commit seri belum ditetapkan.',
  'A.3/OD-05: alias satuan (UOM) dan kebijakan saldo negatif belum ditetapkan.',
  'Rentang cutoff I-REPEAT masih interpretasi UJI dan belum menjadi keputusan bisnis ACTUAL.',
];
