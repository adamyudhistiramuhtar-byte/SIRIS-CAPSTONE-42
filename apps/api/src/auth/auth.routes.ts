import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { allowsUjiAuthentication, env } from '../config/env.js';
import { AppError, BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { getDbPool } from '../shared/db/pool.js';
import { PostgresAuthRepository } from './auth.repository.js';
import { AuthService, CSRF_COOKIE, SESSION_COOKIE, sha256 } from './auth.service.js';
import {
  assertTrustedOrigin,
  clearSessionCookies,
  cookieOptions,
  createRequireAuth,
  createRequireCsrf,
  readCookie,
} from './auth.middleware.js';
import type { AuthRepository } from './auth.types.js';
import type { AuthSessionResponse } from '@siris/contracts';
import type { ApiResponse } from '@siris/contracts';

const loginSchema = z
  .object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(256) })
  .strict();

export function createAuthRouter(options: { enabled: boolean; repository: () => AuthRepository }) {
  const router = Router();
  function dependencies() {
    if (!options.enabled || !allowsUjiAuthentication)
      throw new AppError(
        503,
        'AUTH_DISABLED',
        'Autentikasi akun UJI tidak tersedia pada environment ini.',
      );
    const repo = options.repository();
    return { repo, service: new AuthService(repo, env.SIRIS_SESSION_TTL_HOURS) };
  }

  router.post('/auth/login', async (req, res, next) => {
    try {
      assertTrustedOrigin(req);
      const { service } = dependencies();
      const input = loginSchema.safeParse(req.body);
      if (!input.success)
        throw new BadRequestError(
          'Nama pengguna dan kata sandi wajib diisi.',
          'INVALID_LOGIN_REQUEST',
        );
      // A successful account switch must not leave the prior browser session
      // authenticated under a different identity.
      const previousToken = readCookie(req, SESSION_COOKIE);
      let result: Awaited<ReturnType<typeof service.login>>;
      try {
        result = await service.login(input.data.username, input.data.password);
      } catch (error) {
        if (error instanceof UnauthorizedError) {
          // A failed account switch must not leave the prior browser session
          // authenticated under a different identity.
          clearSessionCookies(res);
          if (previousToken) {
            try {
              const previous = await service.authenticate(previousToken);
              await service.logout(previous.tokenHash);
            } catch (sessionError) {
              if (!(sessionError instanceof UnauthorizedError)) throw sessionError;
            }
          }
        }
        throw error;
      }
      if (previousToken && previousToken !== result.token) {
        await service.logout(sha256(previousToken));
      }
      res.cookie(SESSION_COOKIE, result.token, cookieOptions());
      res.cookie(CSRF_COOKIE, result.csrf, { ...cookieOptions(), httpOnly: false });
      const sessionResponse: AuthSessionResponse = {
        actor: {
          account_id: result.session.actor.accountId,
          username: result.session.actor.username,
          display_name: result.session.actor.displayName,
          role: result.session.actor.role,
          warehouses: result.session.actor.warehouses,
        },
        mode: 'UJI',
        expires_at: result.session.expiresAt.toISOString(),
      };
      const response: ApiResponse<AuthSessionResponse> = {
        data: sessionResponse,
        meta: { correlation_id: req.correlationId, timestamp: new Date().toISOString() },
      };
      res.json(response);
    } catch (error) {
      next(error);
    }
  });

  router.get('/auth/session', async (req, res, next) => {
    try {
      const { service } = dependencies();
      const { session } = await service.authenticate(readCookie(req, SESSION_COOKIE));
      const sessionResponse: AuthSessionResponse = {
        actor: {
          account_id: session.actor.accountId,
          username: session.actor.username,
          display_name: session.actor.displayName,
          role: session.actor.role,
          warehouses: session.actor.warehouses,
        },
        mode: 'UJI',
        expires_at: session.expiresAt.toISOString(),
      };
      const response: ApiResponse<AuthSessionResponse> = {
        data: sessionResponse,
        meta: { correlation_id: req.correlationId, timestamp: new Date().toISOString() },
      };
      res.json(response);
    } catch (error) {
      if (error instanceof UnauthorizedError) clearSessionCookies(res);
      next(error);
    }
  });

  router.post('/auth/logout', async (req, res, next) => {
    try {
      const { service } = dependencies();
      const { tokenHash, session } = await service.authenticate(readCookie(req, SESSION_COOKIE));
      assertTrustedOrigin(req);
      if (!service.verifyCsrf(session, readCookie(req, CSRF_COOKIE), req.get('x-csrf-token'))) {
        throw new AppError(403, 'CSRF_INVALID', 'Token CSRF tidak valid.');
      }
      await service.logout(tokenHash);
      clearSessionCookies(res);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

const postgresRepository = () => new PostgresAuthRepository(getDbPool());
export const authRouter = createAuthRouter({
  enabled: env.SIRIS_UJI_AUTH_ENABLED,
  repository: postgresRepository,
});

export function authMiddleware(): RequestHandler {
  return createRequireAuth(postgresRepository);
}

export function authCsrfMiddleware(): RequestHandler {
  return (req, res, next) => createRequireCsrf(postgresRepository())(req, res, next);
}
