import { Router } from 'express';
import { healthRouter } from './health.routes.js';
import { authCsrfMiddleware, authMiddleware, authRouter } from '../auth/auth.routes.js';
import { importsRouter } from '../modules/imports/imports.routes.js';
import { auditRouter } from '../modules/audit/audit.routes.js';
import { createMetricsRouter } from '../modules/metrics/metrics.routes.js';
import { createReconciliationRouter } from '../modules/reconciliation/reconciliation.routes.js';
import { createInboundRouter } from '../modules/inbound/inbound.routes.js';
import { createInboundNotificationRouter } from '../modules/notification/inbound-notification.routes.js';
import { createWorkOrderRouter } from '../modules/work-order/work-order.routes.js';
import { createInventoryRouter } from '../modules/inventory/inventory.routes.js';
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
  v1Router.use(importsRouter);
  v1Router.use(auditRouter);
  v1Router.use(createMetricsRouter({ authenticate: authMiddleware() }));
  v1Router.use(createInboundRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInboundNotificationRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createWorkOrderRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInboundExceptionRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
  v1Router.use(createInventoryRouter({ getPool: getDbPool, authenticate: authMiddleware() }));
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
  return v1Router;
}
