import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { configuredEvidenceStorage, startEvidenceMaintenance } from './modules/evidence/evidence-runtime.js';
import { startInboundRecompute } from './modules/inbound/inbound-recompute.js';
import { startReconciliationRecompute } from './modules/reconciliation/reconciliation-recompute.js';
import { startWorkflowDelivery } from './modules/notification/workflow-delivery.js';
import { closeDbPool, getDbPool } from './shared/db/pool.js';

const server = http.createServer(app);
let stopEvidenceMaintenance: (() => Promise<void>) | undefined;
let stopInboundRecompute: (() => Promise<void>) | undefined;
let stopReconciliationRecompute: (() => Promise<void>) | undefined;
let stopWorkflowDelivery: (() => Promise<void>) | undefined;
let shuttingDown = false;

async function shutdown(reason: string, exitCode: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.locals.draining = true;
  console.info(JSON.stringify({ event: 'API_SHUTDOWN', reason }));
  const timeout = setTimeout(() => {
    console.error(JSON.stringify({ event: 'API_SHUTDOWN_TIMEOUT' }));
    server.closeAllConnections();
    process.exit(1);
  }, 10_000).unref();
  try {
    const draining = server.listening ? new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    }) : Promise.resolve();
    const settled = await Promise.allSettled([draining, stopEvidenceMaintenance?.(), stopInboundRecompute?.(),
      stopReconciliationRecompute?.(), stopWorkflowDelivery?.()]);
    if (settled.some((result) => result.status === 'rejected')) exitCode = 1;
    await closeDbPool();
  } catch {
    console.error(JSON.stringify({ event: 'API_SHUTDOWN_FAILED' }));
    exitCode = 1;
  } finally {
    clearTimeout(timeout);
    process.exitCode = exitCode;
  }
}

server.on('error', (error: NodeJS.ErrnoException) => {
  const reason = error.code === 'EADDRINUSE' || error.code === 'EACCES' ? error.code : 'HTTP_SERVER_ERROR';
  console.error(JSON.stringify({ event: 'API_LISTEN_FAILED', reason, port: env.PORT }));
  void shutdown(reason, 1);
});
process.on('SIGTERM', () => { void shutdown('SIGTERM', 0); });
process.on('SIGINT', () => { void shutdown('SIGINT', 0); });

server.listen({
  port: env.PORT,
  host: env.SIRIS_DEPLOYMENT_ENV === 'staging' ? '127.0.0.1' : undefined,
}, () => {
  console.info(JSON.stringify({ event: 'API_LISTENING', port: env.PORT, api_prefix: env.API_PREFIX }));
  try {
    const storage = configuredEvidenceStorage(env.PRIVATE_STORAGE_ROOT);
    if (env.SIRIS_UJI_AUTH_ENABLED && env.DATABASE_URL && storage) {
      stopEvidenceMaintenance = startEvidenceMaintenance(getDbPool(), storage);
    }
    if (env.SIRIS_UJI_AUTH_ENABLED && env.DATABASE_URL) {
      stopInboundRecompute = startInboundRecompute(getDbPool());
      stopReconciliationRecompute = startReconciliationRecompute(getDbPool());
      if (env.SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED) stopWorkflowDelivery = startWorkflowDelivery(getDbPool());
    }
  } catch {
    console.error(JSON.stringify({ event: 'EVIDENCE_MAINTENANCE_START_FAILED' }));
    void shutdown('EVIDENCE_MAINTENANCE_START_FAILED', 1);
  }
});
