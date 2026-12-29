import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { CASE_STATES, type CaseState } from '@siris/contracts';
import { assertTransactionalWarehouseAccess, requireUseCaseActor, requireWarehouseScope } from '../../auth/data-scope.js';
import { lockCurrentSessionScope } from '../../auth/session-scope.js';
import { requireDistinctDecisionActor } from '../../domain/rules/workflow-access.js';
import { requireExpectedVersion } from '../../domain/rules/version.js';
import { executeWorkflowMutation } from '../../shared/db/workflow-mutation.js';
import { withTransaction } from '../../shared/db/transaction.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../errors/app-error.js';
import { BUSINESS_TIME_ZONE, isBusinessDate } from '../../shared/business-time.js';
import { sha256, uuid } from '../../shared/identifiers.js';
import { exactCursorTime, readCursor, writeCursor } from '../../shared/cursor.js';
import { sourceInstant } from '../import-validation/normalized-row-schemas.js';
import { hashImportValue } from '../imports/import-validation-context.js';

const scope = z.object({ warehouse_id: uuid, mode: z.literal('UJI').default('UJI') });
const date = z.string().length(10).refine(isBusinessDate);
const filters = scope.extend({ run_id: uuid.optional(), state: z.enum(CASE_STATES).optional(), assignee_id: uuid.optional(),
  from: date.optional(), to: date.optional(), limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).max(320).optional() }).strict().refine((q) => !q.from || !q.to || q.from <= q.to);
const cursorSchema = z.tuple([z.literal(1), uuid, uuid.nullable(), z.enum(CASE_STATES).nullable(), exactCursorTime, uuid]);
const filteredCursor = z.tuple([z.literal(2), sha256, exactCursorTime, uuid]);
const reason = z.string().trim().min(1).max(500).refine((value) => !value.includes('\0'));
const actionSchema = z.object({ action: z.enum(['ASSIGN','START_RESOLUTION','SUBMIT_REVIEW','RETURN_TO_INVESTIGATION','RESOLVE','REOPEN','CANCEL']),
  expected_version: z.number().int().min(1).max(2_147_483_646), reason,
  assignee_id: uuid.optional(), due_at: sourceInstant.optional(), evidence_ids: z.array(uuid).max(10).default([]),
}).strict().refine((input) => (input.action === 'ASSIGN' || (!input.assignee_id && !input.due_at)) &&
  new Set(input.evidence_ids).size === input.evidence_ids.length);
const transitions: Record<z.infer<typeof actionSchema>['action'], Partial<Record<CaseState, CaseState>>> = {
  ASSIGN: { OPEN: 'INVESTIGATING', INVESTIGATING: 'INVESTIGATING' }, START_RESOLUTION: { INVESTIGATING: 'IN_RESOLUTION' },
  SUBMIT_REVIEW: { IN_RESOLUTION: 'READY_FOR_REVIEW' }, RETURN_TO_INVESTIGATION: { READY_FOR_REVIEW: 'INVESTIGATING' },
  RESOLVE: { READY_FOR_REVIEW: 'RESOLVED' }, REOPEN: { RESOLVED: 'INVESTIGATING' },
  CANCEL: { OPEN: 'CANCELLED', INVESTIGATING: 'CANCELLED', IN_RESOLUTION: 'CANCELLED' },
};

interface CaseRow {
  id: string; state: CaseState; version: number; warehouse_id: string; mode: 'UJI'; owner_id: string;
  assignee_id: string | null; run_id: string; line_id: string; stock_line_id: string | null; count_line_id: string | null;
  occurred_at: string; updated_at: string; due_at: string | null; variance: string; material_id: string;
}

const caseProjection = `SELECT c.id::text,c.state,c.version,c.warehouse_id::text,c.mode,c.owner_id::text,c.assignee_id::text,
 l.run_id::text,l.id::text AS line_id,l.stock_line_id::text,l.count_line_id::text,l.material_id::text,l.variance::text,
 to_char(c.due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_at,
 to_char(c.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at,
 to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
 FROM resolution_cases c JOIN reconciliation_lines l ON l.id=c.reconciliation_line_id
 WHERE c.warehouse_id=$1 AND c.mode='UJI' AND c.issue='STOCK_DISCREPANCY' AND l.status='DISCREPANCY' AND l.variance<>0`;

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestError('Permintaan kasus selisih tidak valid.', 'INVALID_DISCREPANCY_CASE');
  return result.data;
}

function writeScope(req: Request) {
  const { warehouse_id: warehouseId } = parse(scope.strict(), req.query);
  const actor = requireUseCaseActor(req, 'UC-12');
  requireWarehouseScope(actor, warehouseId);
  const key = parse(uuid, req.get('idempotency-key'));
  return { actor, warehouseId, key, sessionId: req.authContext!.sessionId, correlationId: req.correlationId };
}

async function rowOf(client: PoolClient, warehouseId: string, id: string, lock = false) {
  const { rows: [row] } = await client.query<CaseRow>(`${caseProjection} AND c.id=$2 ${lock ? 'FOR UPDATE OF c' : ''}`,
    [warehouseId, id]);
  if (!row) throw new NotFoundError('Kasus selisih UJI tidak ditemukan pada scope ini.');
  return row;
}

function summary(row: CaseRow) {
  const { id, state, version, warehouse_id, mode, run_id, line_id, occurred_at, updated_at, due_at, material_id, variance } = row;
  return { id, state, version, warehouse_id, mode, run_id, line_id, occurred_at, updated_at, due_at, material_id, variance,
    issue: 'STOCK_DISCREPANCY' as const };
}

export function createDiscrepancyCasesRouter(dependencies: { getPool: () => Pool; authenticate: RequestHandler; csrf: RequestHandler }) {
  const router = Router();
  router.get('/inventory/discrepancy-cases', dependencies.authenticate, async (req, res, next) => {
    try {
      const q = parse(filters, req.query);
      const actor = requireUseCaseActor(req, 'UC-13');
      requireWarehouseScope(actor, q.warehouse_id);
      const useFilteredCursor = !!(q.assignee_id || q.from || q.to);
      const fingerprint = hashImportValue([q.warehouse_id,q.run_id,q.state,q.assignee_id,q.from,q.to]);
      let before: readonly [string,string] | null = null;
      if (q.cursor) {
        if (useFilteredCursor) {
          const cursor = readCursor(filteredCursor, q.cursor);
          if (cursor?.[1] === fingerprint) before = [cursor[2],cursor[3]];
        } else {
          const cursor = readCursor(cursorSchema, q.cursor);
          if (cursor && cursor[1] === q.warehouse_id && cursor[2] === (q.run_id ?? null) && cursor[3] === (q.state ?? null)) {
            before = [cursor[4],cursor[5]];
          }
        }
        if (!before) throw new BadRequestError('Cursor kasus tidak sesuai scope dan filter.', 'INVALID_CURSOR');
      }
      const { rows } = await withTransaction(dependencies.getPool(), 'REPEATABLE READ', async (client) => {
        await lockCurrentSessionScope(client, { accountId: actor.accountId, sessionId: req.authContext!.sessionId, role: actor.role }, q);
        return client.query<CaseRow>(`${caseProjection}
          AND ($2::uuid IS NULL OR l.run_id=$2) AND ($3::text IS NULL OR c.state=$3)
          AND ($4::timestamptz IS NULL OR (c.updated_at,c.id)<($4::timestamptz,$5::uuid))
          AND ($6::uuid IS NULL OR c.assignee_id=$6)
          AND ($7::date IS NULL OR c.occurred_at>=($7::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
          AND ($8::date IS NULL OR c.occurred_at<(($8::date+1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}'))
          ORDER BY c.updated_at DESC,c.id DESC LIMIT $9`,
        [q.warehouse_id,q.run_id ?? null,q.state ?? null,before?.[0] ?? null,before?.[1] ?? null,
          q.assignee_id ?? null,q.from ?? null,q.to ?? null,q.limit+1]);
      });
      const items = rows.slice(0, q.limit).map(summary);
      const last = items.at(-1);
      res.json({ data: { items, next_cursor: rows.length > q.limit && last
        ? writeCursor(useFilteredCursor ? [2,fingerprint,last.updated_at,last.id]
          : [1,q.warehouse_id,q.run_id ?? null,q.state ?? null,last.updated_at,last.id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/inventory/discrepancy-cases/:id', dependencies.authenticate, async (req, res, next) => {
    try {
      const q = parse(scope.strict(), req.query);
      const actor = requireUseCaseActor(req, 'UC-13');
      requireWarehouseScope(actor, q.warehouse_id);
      const id = parse(uuid, req.params.id);
      const detail = await withTransaction(dependencies.getPool(), 'REPEATABLE READ', async (client) => {
        await lockCurrentSessionScope(client, { accountId: actor.accountId, sessionId: req.authContext!.sessionId, role: actor.role }, q);
        const row = await rowOf(client, q.warehouse_id, id);
        if (actor.role === 'MANAGEMENT') return summary(row);
        const { rows: actions } = await client.query(
          `SELECT a.case_version,a.action,a.actor_id::text,a.reason,
                  to_char(a.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at,
                  ARRAY(SELECT e.evidence_id::text FROM case_action_evidence e WHERE e.case_id=a.case_id
                    AND e.case_version=a.case_version ORDER BY e.evidence_id) AS evidence_ids
           FROM case_actions a WHERE a.case_id=$1 ORDER BY a.case_version DESC`, [id],
        );
        return { ...summary(row), owner_id: row.owner_id, assignee_id: row.assignee_id, actions };
      });
      res.json({ data: detail, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/inventory/discrepancy-cases', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const { actor, warehouseId, key, sessionId, correlationId } = writeScope(req);
      const input = parse(z.object({ line_id: uuid, reason }).strict(), req.body);
      const result = await withTransaction(dependencies.getPool(), 'READ COMMITTED', (client) => executeWorkflowMutation(
        client, { actorId: actor.accountId, warehouseId, mode: 'UJI', operation: 'case.create', key, correlationId,
          requestFields: ['STOCK_DISCREPANCY', input.line_id, input.reason], retainCompleted: true }, async () => {
          await lockCurrentSessionScope(client, { accountId: actor.accountId, sessionId, role: actor.role }, { warehouse_id: warehouseId, mode: 'UJI' });
          const { rows: [source] } = await client.query<{ stock_batch_id: string; count_batch_id: string }>(
            `SELECT sb.id::text AS stock_batch_id,cb.id::text AS count_batch_id FROM reconciliation_lines l
             JOIN reconciliation_runs r ON r.id=l.run_id JOIN stock_snapshots s ON s.id=r.stock_snapshot_id
             JOIN count_sessions c ON c.id=r.count_session_id AND c.cutoff_id=s.cutoff_id
             JOIN import_batches sb ON sb.id=s.batch_id AND sb.cutoff_id=s.cutoff_id AND sb.kind='STOCK'
             JOIN import_batches cb ON cb.id=c.batch_id AND cb.cutoff_id=c.cutoff_id AND cb.warehouse_id=sb.warehouse_id
               AND cb.mode=sb.mode AND cb.kind='COUNT'
             WHERE l.id=$1 AND r.created_by=$2 AND sb.warehouse_id=$3 AND sb.mode='UJI'
               AND sb.status='COMMITTED' AND cb.status='COMMITTED' AND l.status='DISCREPANCY' AND l.variance<>0`,
            [input.line_id, actor.accountId, warehouseId],
          );
          if (!source) throw new NotFoundError('Baris selisih run milik pengaju tidak ditemukan.');
          return source;
        }, () => false, async (source) => {
          const { rows: [created] } = await client.query<{ id: string }>(
            `INSERT INTO resolution_cases(warehouse_id,mode,reconciliation_line_id,issue,owner_id,created_by,occurred_at)
             VALUES ($1,'UJI',$2,'STOCK_DISCREPANCY',$3,$3,clock_timestamp()) ON CONFLICT DO NOTHING RETURNING id::text`,
            [warehouseId, input.line_id, actor.accountId],
          );
          if (!created) {
            const { rows: [existing] } = await client.query<CaseRow>(`${caseProjection} AND l.id=$2`,[warehouseId,input.line_id]);
            if (!existing) throw new ConflictError('Kasus belum dapat dibuka.', 'STATE_CONFLICT');
            return { result: summary(existing), change: null };
          }
          await client.query(`INSERT INTO case_actions(case_id,case_version,actor_id,action,reason,occurred_at)
            VALUES ($1,1,$2,'OPEN',$3,clock_timestamp())`, [created.id, actor.accountId, input.reason]);
          const item = await rowOf(client, warehouseId, created.id);
          return { result: summary(item), change: { subjectId: item.id, subjectVersion: item.version,
            relatedBatchIds: [source.stock_batch_id, source.count_batch_id], contextSafe: { outcome: item.state } } };
        },
      ));
      res.status(result.replayed ? 200 : 201).json({ data: { ...result.result, replayed: result.replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/inventory/discrepancy-cases/:id/actions', dependencies.authenticate, dependencies.csrf, async (req, res, next) => {
    try {
      const { actor, warehouseId, key, sessionId, correlationId } = writeScope(req);
      const id = parse(uuid, req.params.id);
      const input = parse(actionSchema, req.body);
      const evidence = [...input.evidence_ids].sort();
      const result = await withTransaction(dependencies.getPool(), 'READ COMMITTED', (client) => executeWorkflowMutation(
        client, { actorId: actor.accountId, warehouseId, mode: 'UJI', operation: 'case.action', key, correlationId,
          requestFields: [id, input.action, String(input.expected_version), input.reason, input.assignee_id ?? '', evidence,
            ...(input.due_at ? [input.due_at] : [])], retainCompleted: true },
        async () => {
          await lockCurrentSessionScope(client, { accountId: actor.accountId, sessionId, role: actor.role }, { warehouse_id: warehouseId, mode: 'UJI' });
          const row = await rowOf(client, warehouseId, id, true);
          const decision = input.action === 'RESOLVE' || input.action === 'RETURN_TO_INVESTIGATION';
          if (decision) {
            const { rows: [last] } = await client.query<{ actor_id: string }>(
              `SELECT actor_id::text FROM case_actions WHERE case_id=$1 AND action='SUBMIT_REVIEW' ORDER BY case_version DESC LIMIT 1`, [id]);
            requireDistinctDecisionActor(actor.accountId, row.owner_id);
            requireDistinctDecisionActor(actor.accountId, last?.actor_id ?? null);
          } else if (row.owner_id !== actor.accountId && (row.assignee_id !== actor.accountId ||
              ['ASSIGN','CANCEL','REOPEN'].includes(input.action))) throw new ForbiddenError();
          return row;
        }, () => false, async (row) => {
          requireExpectedVersion(input.expected_version, row.version);
          const state = transitions[input.action][row.state];
          if (!state) throw new ConflictError('Tindakan tidak tersedia pada state kasus ini.', 'STATE_CONFLICT');
          if (input.action === 'SUBMIT_REVIEW' && !evidence.length) throw new ConflictError('Bukti READY wajib tersedia.', 'SOURCE_REQUIRED');
          if (evidence.length) {
            const matched = await client.query(`SELECT e.id FROM evidence e WHERE e.storage_state='READY'
              AND (e.stock_line_id=$1 OR e.count_line_id=$3) AND e.id=ANY($2::uuid[])`, [row.stock_line_id, evidence, row.count_line_id]);
            if (matched.rowCount !== evidence.length) throw new ConflictError('Bukti READY tidak cocok dengan sumber run ini.', 'SOURCE_REQUIRED');
          }
          const assignee = input.action === 'ASSIGN' ? input.assignee_id ?? actor.accountId : row.assignee_id;
          if (input.action === 'ASSIGN') await assertTransactionalWarehouseAccess(client, assignee!, warehouseId, 'WAREHOUSE');
          await client.query(`UPDATE resolution_cases SET state=$2,version=version+1,assignee_id=$3,
            updated_at=clock_timestamp(),due_at=COALESCE($4::timestamptz,due_at) WHERE id=$1 AND warehouse_id=$5 AND mode='UJI'`,
            [id,state,assignee,input.due_at ?? null,warehouseId]);
          const version = row.version + 1;
          await client.query(`INSERT INTO case_actions(case_id,case_version,actor_id,action,reason,occurred_at)
            VALUES ($1,$2,$3,$4,$5,clock_timestamp())`, [id,version,actor.accountId,input.action,input.reason]);
          if (evidence.length) await client.query(`INSERT INTO case_action_evidence(case_id,case_version,evidence_id)
            SELECT $1,$2,id FROM unnest($3::uuid[]) AS ids(id)`, [id,version,evidence]);
          const item = await rowOf(client, warehouseId, id);
          return { result: summary(item), change: { subjectId: id, subjectVersion: version, contextSafe: { outcome: state } } };
        },
      ));
      res.json({ data: { ...result.result, replayed: result.replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });
  return router;
}
