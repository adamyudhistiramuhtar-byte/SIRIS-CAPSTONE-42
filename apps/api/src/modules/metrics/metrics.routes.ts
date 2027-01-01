import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError, BadRequestError, ForbiddenError } from '../../errors/app-error.js';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import {
  toSupplierMetricsDtoCandidate,
} from '../../features/supplier-metrics/index.js';
import { RECONCILIATION_RULE_VERSION } from '../reconciliation/reconciliation-engine.js';
import { loadSupplierSourceFromDb, type SupplierSourceResult } from './domain-metrics-source.js';
import { MAX_METRIC_CUTOFFS, readInventoryEvaluation, type InventoryEvaluationInput } from './inventory-metric.repository.js';
import { projectInventoryEvaluation } from './inventory-evaluation.js';
import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';
import { metricDefinitions, INVENTORY_EVALUATION_VERSION, SUPPLIER_EVALUATION_VERSION } from './metric-registry.js';
import { evaluateSupplierPerformance } from './supplier-evaluation.js';
import { getDbPool } from '../../shared/db/pool.js';
import { uuid } from '../../shared/identifiers.js';

export interface MetricsRouterDependencies {
  authenticate: RequestHandler;
  loadSupplierSource?: (warehouseId: string) => Promise<SupplierSourceResult>;
  loadInventory?: (filter: Parameters<typeof readInventoryEvaluation>[1]) => Promise<InventoryEvaluationInput>;
}

const businessDate = z.string().refine(isBusinessDate);
const mode = z.enum(['UJI','ACTUAL']).default('UJI');
const supplierQuery = z.object({
  warehouse_id: uuid, mode, as_of: businessDate.optional(), date_from: businessDate.optional(),
  date_to: businessDate.optional(), supplier_code: z.string().trim().min(1).max(128).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();
const metricsQuery = z.object({
  warehouse_id: uuid,
  mode,
  rule_version: z.string().min(1).max(64).optional(),
  cutoff_ids: z.string().max(MAX_METRIC_CUTOFFS * 37).optional(),
  as_of: businessDate.optional(), date_from: businessDate.optional(), date_to: businessDate.optional(),
  search: z.string().max(120).optional(),
  status: z.enum(['MATCHED', 'DISCREPANCY']).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
const cutoffIdsSchema = z.array(uuid).min(1).max(MAX_METRIC_CUTOFFS);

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

      const query = parsed.data;
      if (query.mode !== 'UJI') throw new AppError(422, 'SOURCE_NOT_AVAILABLE', 'Sumber metrik supplier ACTUAL belum tersedia.');
      const now = new Date();
      const asOf = query.as_of ?? jakartaBusinessDate(now);
      if ((query.date_from && query.date_from > (query.date_to ?? asOf)) || (query.date_to && query.date_to > asOf)) {
        throw new BadRequestError('Periode evaluasi supplier tidak valid.', 'INVALID_METRICS_QUERY');
      }
      const loaded = dependencies.loadSupplierSource
        ? await dependencies.loadSupplierSource(query.warehouse_id)
        : await loadSupplierSourceFromDb(getDbPool(), query.warehouse_id, asOf, query.supplier_code);
      const source = query.supplier_code
        ? { ...loaded.source, inbound: loaded.source.inbound.filter((record) => record.supplier_code === query.supplier_code) }
        : loaded.source;
      const period = { asOf, from: query.date_from, to: query.date_to };
      const computed = evaluateSupplierPerformance(source, loaded.fixture_version, period, loaded.oracle_version);
      const dto = toSupplierMetricsDtoCandidate(computed.result, {
        generated_at: now.toISOString(), oracle_version: loaded.oracle_version,
        filter: { warehouse_id: query.warehouse_id, mode: 'UJI', date_from: query.date_from ?? null,
          date_to: query.date_to ?? null, supplier_code: query.supplier_code ?? null },
      });
      const offset = (query.page - 1) * query.limit;
      res.json({
        data: {
          ...dto, metrics: computed.result.metrics,
          s_fill: computed.result.s_fill.slice(offset, offset + query.limit),
          source_status: loaded.source_status,
          rules_version: SUPPLIER_EVALUATION_VERSION, as_of: asOf,
          completion_time_basis: computed.completion_time_basis, physical_delivery_status: computed.completion_time_basis === 'DOCUMENTED_UJI' ? 'DOCUMENTED_UJI' : 'UNKNOWN',
          population: computed.population, metric_definitions: metricDefinitions('supplier'),
          inbound_facts: computed.facts.slice(offset, offset + query.limit),
          pagination: { page: query.page, limit: query.limit,
            fill_group_total: computed.result.s_fill.length, inbound_fact_total: computed.facts.length },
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
      if (query.mode !== 'UJI') throw new AppError(422, 'SOURCE_NOT_AVAILABLE', 'Sumber metrik persediaan ACTUAL belum tersedia.');
      const asOf = query.as_of ?? jakartaBusinessDate(new Date());
      if ((query.date_from && query.date_from > (query.date_to ?? asOf)) || (query.date_to && query.date_to > asOf)) {
        throw new BadRequestError('Periode evaluasi persediaan tidak valid.', 'INVALID_METRICS_QUERY');
      }
      let cutoffIds: string[] | undefined;
      if (query.cutoff_ids !== undefined) {
        const parsedCutoffs = cutoffIdsSchema.safeParse(parseCutoffIds(query.cutoff_ids));
        if (!parsedCutoffs.success || new Set(parsedCutoffs.data).size !== parsedCutoffs.data.length) {
          throw new BadRequestError('Filter cutoff persediaan tidak valid.', 'INVALID_METRICS_QUERY');
        }
        cutoffIds = parsedCutoffs.data;
      }
      const domainVersion = query.rule_version ?? RECONCILIATION_RULE_VERSION;
      const filter = { warehouseId: query.warehouse_id, ruleVersion: domainVersion, cutoffIds,
        period: { asOf, from: query.date_from, to: query.date_to }, search: query.search?.trim().toLowerCase() || undefined,
        status: query.status, limit: query.limit, offset: (query.page - 1) * query.limit };
      const input = dependencies.loadInventory
        ? await dependencies.loadInventory(filter) : await readInventoryEvaluation(getDbPool(), filter);
      const projection = projectInventoryEvaluation(input);
      res.json({ data: {
        data_status: 'UJI', source_status: 'DB_DOMAIN', contract_status: 'PROPOSED',
        warehouse_id: query.warehouse_id, mode: 'UJI',
        filters: { warehouse_id: query.warehouse_id, mode: 'UJI', rule_version: domainVersion,
          cutoff_ids: input.cutoffs.map((cutoff) => cutoff.cutoff_id) },
        as_of: asOf, period: { from: filter.period.from ?? null, to: filter.period.to ?? asOf, anchor: 'CUTOFF_BUSINESS_DATE' },
        metric_version: INVENTORY_EVALUATION_VERSION, rules_version: INVENTORY_EVALUATION_VERSION,
        domain_rules_version: domainVersion, source_coverage: 'SCOPED_COMMITTED_UJI',
        metric_definitions: metricDefinitions('inventory'), summary: projection.summary,
        cutoff_population: projection.cutoff_population, cutoffs: input.cutoffs,
        cutoff_groups: projection.groups, groups: projection.groups,
        variance_items: input.details.variance_items, excluded_items: input.details.excluded_items,
        run_history: input.runHistory, run_history_total: input.historyTotal,
        pagination: { page: query.page, limit: query.limit, total: input.details.total,
          excluded_total: input.details.excluded_total },
        open_decisions: INVENTORY_METRICS_OPEN_DECISIONS,
      }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}

const INVENTORY_METRICS_OPEN_DECISIONS = [
  'Cakupan UJI memakai daftar material yang direncanakan saat impor hasil hitung.',
  'Periode baku I-REPEAT dan otoritas pemilihan sumber ACTUAL belum disahkan.',
];
