import type { Request, Response } from 'express';
import type { ApiResponse, HealthCheckData } from '@siris/contracts';
import { env } from '../config/env.js';
import { getDbPool } from '../shared/db/pool.js';
import { configuredEvidenceStorage } from '../modules/evidence/evidence-runtime.js';

const startTime = Date.now();

export function getHealth(req: Request, res: Response): void {
  const uptimeSeconds = Math.floor((Date.now() - startTime) / 1000);

  const data: HealthCheckData = {
    status: 'ok',
    service: 'SIRIS Backend API',
    version: '0.1.0',
    uptime_seconds: uptimeSeconds,
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
  };

  const response: ApiResponse<HealthCheckData> = {
    data,
    meta: {
      correlation_id: req.correlationId,
      timestamp: data.timestamp,
    },
  };

  res.status(200).json(response);
}

export async function getReadiness(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  let ready = false;
  try {
    if (!req.app.locals.draining && env.DATABASE_URL) {
      const { rows } = await getDbPool().query<{ ready: boolean }>(
        `SELECT COALESCE(has_table_privilege(to_regclass('import_batches'), 'SELECT'),false)
            AND COALESCE(has_table_privilege(to_regclass('audit_event_batches'), 'SELECT'),false)
            AND COALESCE(has_table_privilege(to_regclass('evidence_upload_jobs'), 'SELECT'),false) AS ready`,
      );
      ready = rows[0]?.ready === true;
      if (ready && env.SIRIS_DEPLOYMENT_ENV === 'staging') {
        const result = await getDbPool().query<{ ready: boolean }>(
          `SELECT ready AND NOT EXISTS (
             SELECT 1 FROM unnest($1::text[]) AS required(relation)
             WHERE NOT COALESCE(has_table_privilege(to_regclass(relation), 'SELECT'), false)
           ) AS ready FROM public.siris_staging_ready`,
          [['workflow_outbox', 'workflow_delivery_attempts', 'notification_inbox', 'correction_recompute_jobs',
            'supplier_kpi_policies', 'damage_reports', 'account_permission_grants', 'reconciliation_assessment_revisions']],
        );
        ready = result.rows[0]?.ready === true && env.SIRIS_UJI_AUTH_ENABLED &&
          env.SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED && env.SIRIS_UJI_IMPORT_MAX_BYTES > 0 &&
          env.SIRIS_UJI_PREVIEW_TTL_SECONDS > 0;
      }
      if (ready && env.SIRIS_UJI_AUTH_ENABLED) {
        const storage = configuredEvidenceStorage(env.PRIVATE_STORAGE_ROOT);
        ready = storage !== null;
        await storage?.checkReady();
      }
    }
  } catch {
    ready = false;
  }
  ready = ready && !req.app.locals.draining;
  const meta = { correlation_id: req.correlationId, timestamp: new Date().toISOString() };
  if (ready) {
    res.status(200).json({ data: { status: 'ready' }, meta });
  } else {
    res.status(503).json({ error: { code: 'SERVICE_NOT_READY', message: 'Layanan belum siap.' }, meta });
  }
}
