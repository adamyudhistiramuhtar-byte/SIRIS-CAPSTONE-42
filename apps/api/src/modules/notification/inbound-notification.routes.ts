import { createHash } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isUseCaseRoleAllowed } from '../../auth/auth.middleware.js';
import { appendAuditEvent } from '../../audit/audit.repository.js';
import { BadRequestError, ForbiddenError } from '../../errors/app-error.js';
import { evaluateInboundExceptions, type CommitmentEventInput, type InboundExceptionInput, type ReceivingEventInput } from '../exception/inbound-exception.js';

export interface InboundNotificationRouterDependencies {
  getPool: () => Pool;
  authenticate: RequestHandler;
}

const querySchema = z.object({
  warehouse_id: z.string().uuid(),
  mode: z.literal('UJI').default('UJI'),
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

export interface InboundNotification {
  notification_id: string;
  category: 'delivery_delay' | 'quantity_mismatch' | 'open_overdue';
  inbound_id: string;
  warehouse_id: string;
  severity: 'FINAL' | 'OPEN';
  message: string;
  source: 'inbound.exception.evaluation';
  data_status: 'CANDIDATE';
  as_of: string;
  source_ref?: string | null;
  supplier_code?: string | null;
  supplier_name?: string | null;
  requested_date?: string | null;
  promised_date?: string | null;
}

function todayJakarta(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());
}

function authorize(req: Request, warehouseId: string): void {
  const session = req.authContext;
  if (!session) throw new ForbiddenError();
  if (!isUseCaseRoleAllowed('UC-05', session.actor.role)) throw new ForbiddenError();
  if (!session.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)) {
    throw new ForbiddenError('Gudang berada di luar assignment sesi.');
  }
}

/** Turunan deterministik dari evaluasi exception yang sudah dihitung dari tabel domain. */
export function deriveInboundNotifications(
  inputs: readonly InboundExceptionInput[],
  warehouseId: string,
  asOf: string,
): InboundNotification[] {
  return evaluateInboundExceptions([...inputs]).flatMap((evaluation) => {
    const items: InboundNotification[] = [];
    for (const finalException of evaluation.final_exceptions) {
      const category = finalException.replace(/ /g, '_') as 'delivery_delay' | 'quantity_mismatch';
      const id = createHash('sha256')
        .update(JSON.stringify([category, evaluation.inbound_id, warehouseId, asOf, 'FINAL']))
        .digest('hex').slice(0, 24);
      items.push({
        notification_id: `NOTIF-${id}`, category, inbound_id: evaluation.inbound_id,
        warehouse_id: warehouseId, severity: 'FINAL',
        message: category === 'delivery_delay'
          ? 'Keterlambatan pengiriman final pada referensi inbound.'
          : 'Selisih jumlah penerimaan final pada referensi inbound.',
        source: 'inbound.exception.evaluation', data_status: 'CANDIDATE', as_of: asOf,
      });
    }
    if (evaluation.open_overdue) {
      const id = createHash('sha256')
        .update(JSON.stringify(['open_overdue', evaluation.inbound_id, warehouseId, asOf, 'OPEN']))
        .digest('hex').slice(0, 24);
      items.push({
        notification_id: `NOTIF-${id}`, category: 'open_overdue', inbound_id: evaluation.inbound_id,
        warehouse_id: warehouseId, severity: 'OPEN',
        message: 'Janji supplier lewat dari tanggal kebutuhan dan belum final.',
        source: 'inbound.exception.evaluation', data_status: 'CANDIDATE', as_of: asOf,
      });
    }
    return items;
  });
}

export function createInboundNotificationRouter(dependencies: InboundNotificationRouterDependencies) {
  const router = Router();

  router.get('/inbound/notifications', dependencies.authenticate, async (req, res, next) => {
    try {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Filter notifikasi tidak valid.', 'INVALID_NOTIFICATION_QUERY');
      authorize(req, parsed.data.warehouse_id);
      const asOf = parsed.data.as_of ?? todayJakarta();
      const pool = dependencies.getPool();
      const inbound = await pool.query<{
        id: string; source_ref: string; requested_date: string; expected_quantity: string;
        supplier_code: string; supplier_name: string;
      }>(
        `SELECT ir.id::text AS id, ir.source_ref,
                to_char(ir.requested_date,'YYYY-MM-DD') AS requested_date,
                ir.expected_quantity::text AS expected_quantity,
                s.code AS supplier_code, s.name AS supplier_name
         FROM inbound_references ir JOIN suppliers s ON s.id = ir.supplier_id
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI'
         ORDER BY ir.requested_date, ir.source_ref`,
        [parsed.data.warehouse_id],
      );
      const commitments = await pool.query<CommitmentEventInput & { inbound_id: string }>(
        `SELECT ce.inbound_id::text, ce.event_ref, ce.event_type,
                to_char(ce.promised_date,'YYYY-MM-DD') AS promised_date,
                to_char(ce.event_at,'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM') AS event_at
         FROM commitment_events ce JOIN inbound_references ir ON ir.id=ce.inbound_id
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI' ORDER BY ce.event_at, ce.event_ref`,
        [parsed.data.warehouse_id],
      );
      const receipts = await pool.query<ReceivingEventInput & { inbound_id: string }>(
        `SELECT re.inbound_id::text, re.event_ref, re.received_quantity::text,
                to_char(re.received_at,'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM') AS received_at,
                re.is_closing, re.closing_reference
         FROM receiving_events re JOIN inbound_references ir ON ir.id=re.inbound_id
         WHERE ir.warehouse_id=$1 AND ir.mode='UJI' ORDER BY re.received_at, re.event_ref`,
        [parsed.data.warehouse_id],
      );
      const byInbound = <T extends { inbound_id: string }>(rows: T[]) => {
        const map = new Map<string, T[]>();
        for (const row of rows) {
          const list = map.get(row.inbound_id) ?? [];
          list.push(row); map.set(row.inbound_id, list);
        }
        return map;
      };
      const commitmentMap = byInbound(commitments.rows);
      const receiptMap = byInbound(receipts.rows);
      const inputs: InboundExceptionInput[] = inbound.rows.map((row) => ({
        inbound_id: row.id, requested_date: row.requested_date,
        expected_quantity: row.expected_quantity,
        commitment_events: (commitmentMap.get(row.id) ?? []).map(({ inbound_id: _ignored, ...event }) => event),
        receiving_events: (receiptMap.get(row.id) ?? []).map(({ inbound_id: _ignored, ...event }) => event),
        as_of: asOf,
      }));
      const inboundMeta = new Map(inbound.rows.map((row) => [row.id, row]));
      const promisedByInbound = new Map<string, string>();
      for (const row of commitments.rows) {
        promisedByInbound.set(row.inbound_id, row.promised_date);
      }
      const items = deriveInboundNotifications(inputs, parsed.data.warehouse_id, asOf).map((item) => {
        const meta = inboundMeta.get(item.inbound_id);
        return {
          ...item,
          source_ref: meta?.source_ref ?? null,
          supplier_code: meta?.supplier_code ?? null,
          supplier_name: meta?.supplier_name ?? null,
          requested_date: meta?.requested_date ?? null,
          promised_date: promisedByInbound.get(item.inbound_id) ?? null,
        };
      });
      await appendAuditEvent(pool as never, {
        actorId: req.authContext?.actor.accountId ?? 'unknown',
        warehouseId: parsed.data.warehouse_id, mode: 'UJI', batchId: null,
        action: 'notification.read', outcome: 'SUCCESS', correlationId: req.correlationId,
        contextSafe: { warehouse_id: parsed.data.warehouse_id, notification_count: items.length },
      });
      res.json({
        data: {
          items, warehouse_id: parsed.data.warehouse_id, as_of: asOf,
          data_status: 'CANDIDATE', contract_status: 'CANDIDATE', source_status: 'DB_DOMAIN',
          source: 'inbound.exception.evaluation',
        },
        meta: { correlation_id: req.correlationId },
      });
    } catch (error) { next(error); }
  });

  return router;
}
