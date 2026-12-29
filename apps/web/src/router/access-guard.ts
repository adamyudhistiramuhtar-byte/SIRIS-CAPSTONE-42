import { watch } from 'vue';
import type { RouteLocationNormalized, Router } from 'vue-router';
import { canViewPage, pagePermission } from '../shared/access/access-matrix';
import { canOpenScopedRoute, type ScopedRouteAccess } from '../shared/access/navigation';
import type { SessionStore } from '../shared/session/session-context';

export const FORBIDDEN_ROUTE_NAME = 'forbidden';

export function routeNeedsScopedAccess(to: Pick<RouteLocationNormalized, 'meta'>): boolean {
  return !!to.meta.access || !!to.meta.ucId;
}

export function canRenderRoute(to: Pick<RouteLocationNormalized, 'meta'>, session: SessionStore): boolean {
  if (!routeNeedsScopedAccess(to)) return true;
  const { role, mode, activeWarehouseId } = session.state;
  if (!activeWarehouseId) return false;
  const access = to.meta.access as ScopedRouteAccess | undefined;
  if (access) return canOpenScopedRoute(access, role, mode, session.hasPermission);
  const ucId = to.meta.ucId as string;
  const permission = pagePermission(ucId);
  return !!permission && canViewPage(role, ucId, mode) && session.hasPermission(permission);
}

async function evaluate(to: RouteLocationNormalized, session: SessionStore) {
  if (to.name === 'login') return session.state.accountId ? { name: 'home', replace: true } : undefined;
  if (!session.state.accountId || !session.state.role) {
    return { name: 'login', query: { redirect: to.fullPath }, replace: true };
  }
  if (!routeNeedsScopedAccess(to)) return undefined;
  const access = to.meta.access as ScopedRouteAccess | undefined;
  if ((access?.managementOnly && session.state.role !== 'MANAGEMENT') ||
      (access?.warehouseOnly && session.state.role !== 'WAREHOUSE') ||
      (access?.roles && !access.roles.includes(session.state.role)) ||
      (to.meta.ucId && !canViewPage(session.state.role, to.meta.ucId as string, session.state.mode))) {
    return { name: FORBIDDEN_ROUTE_NAME, replace: true };
  }
  await session.ensurePermissions();
  if (!session.state.accountId) {
    return { name: 'login', query: { reason: 'session-expired', redirect: to.fullPath }, replace: true };
  }
  // Keep the destination for retry when the server or assignment is unavailable.
  if (!session.state.activeWarehouseId || session.permissionStatus.value !== 'ready') return undefined;
  if (!canRenderRoute(to, session)) return { name: FORBIDDEN_ROUTE_NAME, replace: true };
}

/**
 * Pasang route guard berbasis role/mode. Pesan penolakan tidak menyertakan
 * detail izin atau nama route yang dituju agar route terlarang tetap aman.
 * Saat role atau mode berubah, route yang sedang dibuka dievaluasi ulang.
 */
export function installAccessGuard(router: Router, session: SessionStore): () => void {
  const removeGuard = router.beforeEach((to) => evaluate(to, session));

  const stopWatch = watch(() => [
    session.state.role, session.state.mode, session.state.accountId, session.state.activeWarehouseId,
    session.permissionStatus.value, session.permissions.value,
  ] as const, async (_, __, onCleanup) => {
    let currentEvaluation = true;
    onCleanup(() => { currentEvaluation = false; });
    const current = router.currentRoute.value;
    if (!session.state.accountId || !routeNeedsScopedAccess(current)) return;
    if (session.permissionStatus.value === 'error' || session.permissionStatus.value === 'loading') return;
    const decision = await evaluate(current, session);
    if (decision && currentEvaluation && router.currentRoute.value === current) void router.replace(decision);
  });

  return () => {
    removeGuard();
    stopWatch();
  };
}
