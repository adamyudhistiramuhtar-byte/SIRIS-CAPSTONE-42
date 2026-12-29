import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { UserRole } from '@siris/contracts';
import { allowsUjiAuthentication, env } from '../config/env.js';
import { ForbiddenError, UnauthorizedError, AppError } from '../errors/app-error.js';
import { AuthService, SESSION_COOKIE, CSRF_COOKIE } from './auth.service.js';
import type { AuthRepository } from './auth.types.js';

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.SIRIS_SESSION_COOKIE_SECURE ?? env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
    maxAge: env.SIRIS_SESSION_TTL_HOURS * 60 * 60 * 1000,
  };
}

export function clearSessionCookies(res: Response): void {
  const { maxAge: _maxAge, ...options } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
  res.clearCookie(CSRF_COOKIE, { ...options, httpOnly: false });
}

export function assertTrustedOrigin(req: Request): void {
  const origin = req.get('origin');
  if (!origin) return; // non-browser clients still require credentials and CSRF for mutation
  const allowed = env.ALLOWED_ORIGIN.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) throw new ForbiddenError('Origin permintaan tidak diizinkan.');
}

export function createRequireAuth(
  repository: AuthRepository | (() => AuthRepository),
  enabled = env.SIRIS_UJI_AUTH_ENABLED,
): RequestHandler {
  return async (req, _res, next) => {
    try {
      if (!enabled || !allowsUjiAuthentication)
        throw new AppError(
          503,
          'AUTH_DISABLED',
          'Autentikasi akun UJI tidak tersedia pada environment ini.',
        );
      const token = readCookie(req, SESSION_COOKIE);
      if (!token) throw new UnauthorizedError();
      const service = new AuthService(typeof repository === 'function' ? repository() : repository, env.SIRIS_SESSION_TTL_HOURS);
      const { session } = await service.authenticate(token);
      req.authContext = session;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.authContext) return next(new UnauthorizedError());
    if (!roles.includes(req.authContext.actor.role)) return next(new ForbiddenError());
    next();
  };
}

const useCaseRoleMap: Record<string, UserRole[]> = {
    'UC-01': ['PURCHASING'],
    'UC-02': ['PURCHASING'],
    'UC-03': ['WAREHOUSE'],
    'UC-04': ['PURCHASING', 'WAREHOUSE'],
    'UC-05': ['PURCHASING', 'WAREHOUSE'],
    'UC-06': ['PURCHASING', 'PRODUCTION'],
    'UC-07': ['PURCHASING', 'WAREHOUSE'],
    'UC-08': ['PURCHASING', 'MANAGEMENT'],
    'UC-09': ['WAREHOUSE'],
    'UC-10': ['WAREHOUSE'],
    'UC-11': ['WAREHOUSE'],
    'UC-12': ['WAREHOUSE'],
    'UC-13': ['WAREHOUSE', 'MANAGEMENT'],
    'UC-14': ['WAREHOUSE', 'MANAGEMENT'],
    'UC-15': ['WAREHOUSE'],
  };

export function isUseCaseRoleAllowed(ucId: string, role: UserRole): boolean {
  return useCaseRoleMap[ucId]?.includes(role) ?? false;
}

export function requireUseCaseAccess(ucId: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.authContext) return next(new UnauthorizedError());
    if (!isUseCaseRoleAllowed(ucId, req.authContext.actor.role))
      return next(new ForbiddenError());
    next();
  };
}

/** Pastikan gudang dari request merupakan assignment actor hasil lookup DB. */
export function requireAssignedWarehouse(
  resolveRequestedId: (req: Request) => string | undefined,
): RequestHandler {
  return (req, _res, next) => {
    if (!req.authContext) return next(new UnauthorizedError());
    const warehouseId = resolveRequestedId(req);
    if (
      !warehouseId ||
      !req.authContext.actor.warehouses.some((warehouse) => warehouse.id === warehouseId)
    ) {
      return next(new ForbiddenError('Gudang berada di luar assignment sesi.'));
    }
    next();
  };
}

export function createRequireCsrf(repository: AuthRepository): RequestHandler {
  const service = new AuthService(repository, env.SIRIS_SESSION_TTL_HOURS);
  return (req, _res, next: NextFunction) => {
    try {
      assertTrustedOrigin(req);
      const session = req.authContext;
      if (
        !session ||
        !service.verifyCsrf(session, readCookie(req, CSRF_COOKIE), req.get('x-csrf-token'))
      )
        throw new ForbiddenError('Token CSRF tidak valid.');
      next();
    } catch (error) {
      next(error);
    }
  };
}
