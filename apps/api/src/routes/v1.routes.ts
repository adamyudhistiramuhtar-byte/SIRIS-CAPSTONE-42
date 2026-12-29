import { Router } from 'express';
import { healthRouter } from './health.routes.js';
import { authCsrfMiddleware, authMiddleware, authRouter } from '../auth/auth.routes.js';
import { createManagementRouter } from '../auth/management.routes.js';
import { createCorrectionsRouter } from '../modules/corrections/corrections.routes.js';
import { importsRouter } from '../modules/imports/imports.routes.js';
import { auditRouter } from '../modules/audit/audit.routes.js';
import { createMetricsRouter } from '../modules/metrics/metrics.routes.js';
import { createReconciliationRouter } from '../modules/reconciliation/reconciliation.routes.js';
import { createDiscrepancyCasesRouter } from '../modules/reconciliation/discrepancy-cases.routes.js';
import { createDamageRouter } from '../modules/supplier-workflow/damage.routes.js';
import { createSupplierCasesRouter } from '../modules/supplier-workflow/supplier-cases.routes.js';
import { createRecommendationsRouter } from '../modules/supplier-workflow/recommendations.routes.js';
import { createDashboardRouter } from '../modules/analytics/dashboard.routes.js';
import { createKpiPolicyRouter } from '../modules/analytics/kpi-policy.routes.js';
import { createReportsRouter } from '../modules/analytics/reports.routes.js';
import { createInboundRouter } from '../modules/inbound/inbound.routes.js';
import { createInboundNotificationRouter } from '../modules/notification/inbound-notification.routes.js';
import { createNotificationInboxRouter } from '../modules/notification/notification-inbox.routes.js';
import { createWorkOrderRouter } from '../modules/work-order/work-order.routes.js';
import { createInventoryRouter } from '../modules/inventory/inventory.routes.js';
import { createInventoryCatalogRouter } from '../modules/inventory/inventory-catalog.routes.js';
import { getDbPool } from '../shared/db/pool.js';
import { createEvidenceRouter } from '../modules/evidence/evidence.routes.js';
import { createInboundExceptionRouter } from '../modules/exception/inbound-exception.routes.js';
import { configuredEvidenceStorage } from '../modules/evidence/evidence-runtime.js';
import { env } from '../config/env.js';

export function createV1Router() {
  const v1Router = Router();

  // Mount health routes under v1
  v1Router.use(healthRouter);
  v1Router.use(authRouter);
  v1Router.use(createManagementRouter());
  v1Router.use(importsRouter);
  v1Router.use(createCorrectionsRouter());
  v1Router.use(auditRouter);
  v1Router.use(createMetricsRouter({ authenticate: authMiddleware() }));
  v1Router.use(createInboundRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInboundNotificationRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createNotificationInboxRouter({ getPool: getDbPool, authenticate: authMiddleware(), csrf: authCsrfMiddleware() }));
  v1Router.use(createWorkOrderRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInboundExceptionRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInventoryRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInventoryCatalogRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createEvidenceRouter({
    getPool: getDbPool,
    storage: configuredEvidenceStorage(env.PRIVATE_STORAGE_ROOT),
    authenticate: authMiddleware(),
    csrf: authCsrfMiddleware(),
  }));
  v1Router.use(createReconciliationRouter({
    authenticate: authMiddleware(),
    csrf: authCsrfMiddleware(),
    getPool: getDbPool,
  }));
  v1Router.use(createDiscrepancyCasesRouter({ authenticate: authMiddleware(), csrf: authCsrfMiddleware(), getPool: getDbPool }));
  const supplierWorkflow = { authenticate: authMiddleware(), csrf: authCsrfMiddleware(), getPool: getDbPool };
  v1Router.use(createDamageRouter(supplierWorkflow));
  v1Router.use(createSupplierCasesRouter(supplierWorkflow));
  v1Router.use(createRecommendationsRouter(supplierWorkflow));
  v1Router.use(createDashboardRouter(supplierWorkflow));
  v1Router.use(createKpiPolicyRouter(supplierWorkflow));
  v1Router.use(createReportsRouter(supplierWorkflow));
  return v1Router;
}
