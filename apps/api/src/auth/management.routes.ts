import { BUSINESS_USER_ROLES, DELEGATED_PERMISSIONS, type ManagedAccountDto } from '@siris/contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { ADMINISTRATIVE_AUDIT_ACTIONS, sanitizeAuditContext } from '../audit/audit.repository.js';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { exactCursorTime, readCursor, writeCursor } from '../shared/cursor.js';
import { getDbPool } from '../shared/db/pool.js';
import { withTransaction } from '../shared/db/transaction.js';
import { changeManagedPermission, createManagedAccount, readCredentialResetTarget, readManagedPermissionGrants, replaceOperationalAccountAccess, resetManagedCredential,
  type ManagementContext } from './account-access.js';
import { authCsrfMiddleware, authMiddleware } from './auth.routes.js';
import { isPasswordVerifier } from './password.js';
import { scopedPermissions } from './permissions.js';
import { lockScopedGrants, requireScopedGrant } from './scoped-permissions.js';

const uuid = z.string().uuid();
const version = z.number().int().min(1).max(2_147_483_647);
const scope = { warehouse_id: uuid, mode: z.literal('UJI') };
const pagination = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(512).optional(),
};
const warehouseIds = z.array(uuid.transform((value) => value.toLowerCase())).min(1);
const verifier = z.string().max(255).refine(isPasswordVerifier);
const createSchema = z.object({
  username: z.string().trim().min(1).max(64), display_name: z.string().trim().min(1).max(128),
  role: z.enum(BUSINESS_USER_ROLES), warehouse_ids: warehouseIds, credential_verifier: verifier,
}).strict();
const accessSchema = z.object({
  expected_version: version, role: z.enum(BUSINESS_USER_ROLES), is_active: z.boolean(),
  warehouse_ids: warehouseIds.optional(), revoke_sessions: z.boolean().optional(),
}).strict();
const permissionSchema = z.object({
  expected_version: version, granted: z.boolean(),
  permission: z.enum(DELEGATED_PERMISSIONS),
}).strict();
const resetSchema = z.object({ expected_version: version, credential_verifier: verifier }).strict();
const accountCursor = z.tuple([z.literal('management.accounts'), uuid, uuid, uuid]);
const auditCursor = z.tuple([z.literal('management.audit'), uuid, uuid, exactCursorTime, uuid]);

function parse<Schema extends z.ZodTypeAny>(schema: Schema, input: unknown): z.output<Schema> {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestError('Permintaan administrasi UJI tidak valid.', 'INVALID_MANAGEMENT_REQUEST');
  return result.data;
}

function accountContext(req: Request, input: { warehouse_id: string; mode: 'UJI' }): ManagementContext {
  const session = req.authContext;
  if (!session) throw new UnauthorizedError();
  return { scope: { ...input, warehouse_id: input.warehouse_id.toLowerCase() }, correlationId: req.correlationId,
    session: { sessionId: session.sessionId, accountId: session.actor.accountId, role: session.actor.role } };
}

function mutationContext(req: Request) {
  const key = uuid.safeParse(req.get('idempotency-key')?.trim());
  if (!key.success) throw new BadRequestError('Idempotency-Key wajib berupa UUID.', 'INVALID_IDEMPOTENCY_KEY');
  return { ...accountContext(req, parse(z.object(scope).strict(), req.query)), key: key.data.toLowerCase() };
}

export function createManagementRouter() {
  const router = Router();
  const authenticate = authMiddleware();
  const csrf = authCsrfMiddleware();

  router.get('/auth/permissions', authenticate, async (req, res, next) => {
    try {
      const actor = req.authContext?.actor;
      if (!actor) throw new UnauthorizedError();
      const context = accountContext(req, parse(z.object(scope).strict(), req.query));
      const data = await withTransaction(getDbPool(), 'READ COMMITTED', async (client) => {
        const grants = await lockScopedGrants(client, context.session, context.scope, false);
        return scopedPermissions(actor.role, actor.warehouses, context.scope, grants);
      });
      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/management/accounts', authenticate, async (req, res, next) => {
    try {
      const { limit, cursor, ...requestedScope } = parse(z.object({ ...scope, ...pagination }).strict(), req.query);
      const context = accountContext(req, requestedScope);
      const { warehouse_id: warehouseId } = context.scope;
      const actorId = context.session.accountId;
      const after = cursor && readCursor(accountCursor, cursor);
      if (cursor && (!after || after[1] !== actorId || after[2] !== warehouseId)) {
        throw new BadRequestError('Cursor administrasi tidak sesuai scope.', 'INVALID_CURSOR');
      }
      const rows = await withTransaction(getDbPool(), 'READ COMMITTED', async (client) => {
        await requireScopedGrant(client, context.session, context.scope, 'account.manage');
        return (await client.query<ManagedAccountDto>(
          `SELECT u.id::text AS account_id, u.username, u.full_name AS display_name, u.role, u.is_active,
                  u.access_version AS version, ARRAY(
                    SELECT a.warehouse_id::text FROM user_warehouses a
                    JOIN account_permission_grants g ON g.warehouse_id=a.warehouse_id
                      AND g.user_id=$1 AND g.mode='UJI' AND g.permission='account.manage'
                    JOIN warehouses w ON w.id=a.warehouse_id AND w.is_active
                    WHERE a.user_id=u.id ORDER BY a.warehouse_id
                  ) AS warehouse_ids
           FROM users u JOIN user_warehouses visible ON visible.user_id=u.id AND visible.warehouse_id=$2
           WHERE u.role=ANY($3::text[]) AND ($4::uuid IS NULL OR u.id>$4)
           ORDER BY u.id LIMIT $5`,
          [actorId, warehouseId, BUSINESS_USER_ROLES, after ? after[3] : null, limit + 1],
        )).rows;
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      res.json({ data: { ...context.scope, items: page, next_cursor: rows.length > limit && last
        ? writeCursor(['management.accounts', actorId, warehouseId, last.account_id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/management/audit', authenticate, async (req, res, next) => {
    try {
      const { limit, cursor, ...requestedScope } = parse(z.object({ ...scope, ...pagination }).strict(), req.query);
      const context = accountContext(req, requestedScope);
      const { warehouse_id: warehouseId } = context.scope;
      const actorId = context.session.accountId;
      const after = cursor && readCursor(auditCursor, cursor);
      if (cursor && (!after || after[1] !== actorId || after[2] !== warehouseId)) {
        throw new BadRequestError('Cursor audit administratif tidak sesuai scope.', 'INVALID_CURSOR');
      }
      const rows = await withTransaction(getDbPool(), 'READ COMMITTED', async (client) => {
        await requireScopedGrant(client, context.session, context.scope, 'audit.admin.read');
        return (await client.query<{ id: string; actor_id: string | null; action: string; outcome: string;
          context_safe: Record<string, unknown>; correlation_id: string; created_at: string }>(
          `SELECT id::text, actor_id::text, action, outcome, context_safe, correlation_id::text,
                  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM audit_events WHERE warehouse_id=$1 AND mode='UJI' AND action=ANY($2::text[])
             AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid))
           ORDER BY audit_events.created_at DESC,id DESC LIMIT $5`,
          [warehouseId, ADMINISTRATIVE_AUDIT_ACTIONS, after ? after[3] : null, after ? after[4] : null, limit + 1],
        )).rows;
      });
      const page = rows.slice(0, limit).map((row) => ({ ...row, context_safe: sanitizeAuditContext(row.context_safe) }));
      const last = page.at(-1);
      res.json({ data: { ...context.scope, items: page, next_cursor: rows.length > limit && last
        ? writeCursor(['management.audit', actorId, warehouseId, last.created_at, last.id]) : null },
      meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/management/accounts/:id/permissions', authenticate, async (req, res, next) => {
    try {
      const context = accountContext(req, parse(z.object(scope).strict(), req.query));
      const data = await readManagedPermissionGrants(getDbPool(), context, parse(uuid, req.params.id).toLowerCase());
      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/management/accounts', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await createManagedAccount(getDbPool(), mutationContext(req), parse(createSchema, req.body));
      res.status(replayed ? 200 : 201).json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.patch('/management/accounts/:id/access', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await replaceOperationalAccountAccess(getDbPool(), mutationContext(req),
        parse(uuid, req.params.id).toLowerCase(), parse(accessSchema, req.body));
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.get('/management/accounts/:id/reset-target', authenticate, async (req, res, next) => {
    try {
      const context = accountContext(req, parse(z.object(scope).strict(), req.query));
      const targetId = parse(uuid, req.params.id).toLowerCase();
      const data = await readCredentialResetTarget(getDbPool(), context, targetId);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ data, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/management/accounts/:id/reset', authenticate, csrf, async (req, res, next) => {
    try {
      const input = parse(resetSchema, req.body);
      const { result, replayed } = await resetManagedCredential(getDbPool(), mutationContext(req),
        parse(uuid, req.params.id).toLowerCase(), input.expected_version, input.credential_verifier);
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  router.post('/management/accounts/:id/permissions', authenticate, csrf, async (req, res, next) => {
    try {
      const { result, replayed } = await changeManagedPermission(getDbPool(), mutationContext(req),
        parse(uuid, req.params.id).toLowerCase(), parse(permissionSchema, req.body));
      res.json({ data: { ...result, replayed }, meta: { correlation_id: req.correlationId } });
    } catch (error) { next(error); }
  });

  return router;
}
