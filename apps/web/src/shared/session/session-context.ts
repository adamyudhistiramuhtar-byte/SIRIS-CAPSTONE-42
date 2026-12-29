/**
 * Konteks sesi sisi klien: akun, role, gudang aktif, dan mode data.
 *
 * Batas (SRS-46, baseline SRS-36 §7 butir 8 dan §8.3):
 * - UI menyimpan salinan tampilan dari sesi backend; backend tetap otoritas.
 * - Gudang aktif hanya boleh berasal dari assignment (`user_warehouses`); gudang
 *   di luar assignment ditolak.
 * - Mode ACTUAL tidak diaktifkan (izin ACTUAL belum disetujui).
 * - Perubahan akun, role, gudang, atau mode memanggil semua handler reset agar
 *   selection/cache yang tidak lagi sah dibersihkan.
 */
import { computed, reactive, readonly, ref, shallowRef } from 'vue';
import type { AuthSessionResponse, DataMode, Permission, PermissionDto, PermissionsDto, UserRole } from '@siris/contracts';
import { isUserRole } from '../access/access-matrix';
import { ApiClientError, apiClient, invalidateApiSession } from '../api/client';

export interface WarehouseAssignment {
  id: string;
  code: string;
  name: string;
}

export interface SessionContext {
  accountId: string;
  displayName: string;
  role: UserRole | null;
  warehouses: readonly WarehouseAssignment[];
  activeWarehouseId: string | null;
  mode: DataMode;
  expiresAt?: string;
}

export type ContextChangeKey = 'account' | 'role' | 'warehouse' | 'mode';

export interface ContextResetEvent {
  changed: readonly ContextChangeKey[];
  previous: Readonly<SessionContext>;
  next: Readonly<SessionContext>;
}

export type ContextResetHandler = (event: ContextResetEvent) => void;

export type SessionChangeResult =
  | { ok: true; changed: readonly ContextChangeKey[] }
  | { ok: false; reason: 'ROLE_INVALID' | 'WAREHOUSE_NOT_ASSIGNED' | 'MODE_NOT_ENABLED' };

/** Fixture hanya untuk unit test; aplikasi dimulai tanpa akun tepercaya. */
export const DEFAULT_UJI_CONTEXT: SessionContext = {
  accountId: 'uji-purchasing',
  displayName: 'yudha',
  role: 'PURCHASING',
  warehouses: [{ id: 'WH-01', code: 'WH-01', name: 'Gudang Bahan Baku' }],
  activeWarehouseId: 'WH-01',
  mode: 'UJI',
};

export const UNAUTHENTICATED_CONTEXT: SessionContext = {
  accountId: '',
  displayName: '',
  role: null,
  warehouses: [],
  activeWarehouseId: null,
  mode: 'UJI',
};

export function createSessionStore(initial: SessionContext = UNAUTHENTICATED_CONTEXT) {
  const state = reactive<SessionContext>({ ...initial, warehouses: [...initial.warehouses] });
  const handlers = new Set<ContextResetHandler>();
  const permissions = shallowRef<readonly PermissionDto[]>([]);
  const permissionStatus = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let permissionRequest: { controller: AbortController; pending: Promise<void> } | null = null;

  const activeWarehouse = computed(
    () => state.warehouses.find((w) => w.id === state.activeWarehouseId) ?? null,
  );

  function snapshot(): SessionContext {
    return { ...state, warehouses: [...state.warehouses] };
  }

  function notify(changed: readonly ContextChangeKey[], previous: SessionContext): void {
    if (changed.length === 0) return;
    permissionRequest?.controller.abort();
    permissionRequest = null;
    permissions.value = [];
    permissionStatus.value = 'idle';
    const event: ContextResetEvent = { changed, previous, next: snapshot() };
    handlers.forEach((handler) => handler(event));
  }

  /** Daftarkan pembersih selection/cache. Mengembalikan fungsi untuk melepas. */
  function onContextReset(handler: ContextResetHandler): () => void {
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  function diff(previous: SessionContext, next: SessionContext): ContextChangeKey[] {
    const changed: ContextChangeKey[] = [];
    if (previous.accountId !== next.accountId) changed.push('account');
    if (previous.role !== next.role) changed.push('role');
    if (previous.activeWarehouseId !== next.activeWarehouseId) changed.push('warehouse');
    if (previous.mode !== next.mode) changed.push('mode');
    return changed;
  }

  /** Terapkan akun baru (login atau pergantian akun) beserta assignment gudangnya. */
  function setAccount(next: SessionContext): SessionChangeResult {
    if (!isUserRole(next.role)) return { ok: false, reason: 'ROLE_INVALID' };
    if (next.mode !== 'UJI') return { ok: false, reason: 'MODE_NOT_ENABLED' };
    if (
      next.activeWarehouseId !== null &&
      !next.warehouses.some((w) => w.id === next.activeWarehouseId)
    ) {
      return { ok: false, reason: 'WAREHOUSE_NOT_ASSIGNED' };
    }
    const previous = snapshot();
    Object.assign(state, { ...next, warehouses: [...next.warehouses], expiresAt: next.expiresAt });
    const changed = diff(previous, snapshot());
    // Assignment gudang yang berubah juga membuat selection lama tidak sah (§8.3 butir 4).
    const assignmentChanged =
      previous.warehouses.length !== next.warehouses.length ||
      previous.warehouses.some((w, i) => w.id !== next.warehouses[i]?.id);
    if (assignmentChanged && !changed.includes('warehouse')) changed.push('warehouse');
    notify(changed, previous);
    return { ok: true, changed };
  }

  function setActiveWarehouse(warehouseId: string): SessionChangeResult {
    if (!state.warehouses.some((w) => w.id === warehouseId)) {
      return { ok: false, reason: 'WAREHOUSE_NOT_ASSIGNED' };
    }
    const previous = snapshot();
    state.activeWarehouseId = warehouseId;
    const changed = diff(previous, snapshot());
    notify(changed, previous);
    return { ok: true, changed };
  }

  function setMode(mode: DataMode): SessionChangeResult {
    if (mode !== 'UJI') return { ok: false, reason: 'MODE_NOT_ENABLED' };
    const previous = snapshot();
    state.mode = mode;
    const changed = diff(previous, snapshot());
    notify(changed, previous);
    return { ok: true, changed };
  }

  function setRole(role: UserRole): SessionChangeResult {
    if (!isUserRole(role)) return { ok: false, reason: 'ROLE_INVALID' };
    const previous = snapshot();
    state.role = role;
    const changed = diff(previous, snapshot());
    notify(changed, previous);
    return { ok: true, changed };
  }

  function clearAccount(): void {
    const previous = snapshot();
    Object.assign(state, UNAUTHENTICATED_CONTEXT, { warehouses: [], expiresAt: undefined });
    notify(diff(previous, snapshot()), previous);
  }

  function applyAuthResponse(response: AuthSessionResponse): SessionChangeResult {
    const actor = response.actor;
    const selected = actor.account_id === state.accountId
      ? actor.warehouses.find(({ id }) => id === state.activeWarehouseId)
      : undefined;
    return setAccount({
      accountId: actor.account_id,
      displayName: actor.display_name,
      role: actor.role,
      warehouses: actor.warehouses,
      activeWarehouseId: selected?.id ?? actor.warehouses[0]?.id ?? null,
      mode: response.mode,
      expiresAt: response.expires_at,
    });
  }

  function hasPermission(permission: Permission, projection?: PermissionDto['projection']): boolean {
    return permissionStatus.value === 'ready' && permissions.value.some(
      (grant) => grant.permission === permission && (!projection || grant.projection === projection),
    );
  }

  function ensurePermissions(refresh = false): Promise<void> {
    const warehouseId = state.activeWarehouseId;
    if (!state.accountId || !warehouseId || state.mode !== 'UJI') return Promise.resolve();
    if (permissionRequest) return permissionRequest.pending;
    if (!refresh && permissionStatus.value === 'ready') return Promise.resolve();

    const controller = new AbortController();
    if (permissionStatus.value !== 'ready') permissionStatus.value = 'loading';
    const pending = apiClient.get<PermissionsDto>('/auth/permissions', {
      params: { warehouse_id: warehouseId, mode: 'UJI' },
      signal: controller.signal,
      responseFormat: 'envelope',
      timeoutMs: 6000,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.warehouse_id !== warehouseId || data.mode !== 'UJI' || !Array.isArray(data.permissions)) {
        throw new Error('Cakupan izin tidak sesuai dengan gudang aktif.');
      }
      permissions.value = data.permissions;
      permissionStatus.value = 'ready';
    }).catch(() => {
      if (controller.signal.aborted) return;
      permissions.value = [];
      permissionStatus.value = 'error';
    }).finally(() => {
      if (permissionRequest?.controller === controller) permissionRequest = null;
    });
    permissionRequest = { controller, pending };
    return pending;
  }

  return {
    state: readonly(state),
    activeWarehouse,
    onContextReset,
    setAccount,
    setActiveWarehouse,
    setMode,
    setRole,
    clearAccount,
    applyAuthResponse,
    ensurePermissions,
    hasPermission,
    permissions: readonly(permissions),
    permissionStatus: readonly(permissionStatus),
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

/** Instans tunggal aplikasi. Pengujian membuat instans sendiri lewat createSessionStore. */
export const sessionStore: SessionStore = createSessionStore();
sessionStore.onContextReset(({ changed }) => {
  if (changed.includes('account')) invalidateApiSession();
});
export const sessionScopeKey = computed(() => JSON.stringify([
  sessionStore.state.accountId, sessionStore.state.role, sessionStore.state.activeWarehouseId,
  sessionStore.state.mode, sessionStore.state.warehouses.map(({ id }) => id),
  sessionStore.permissions.value.map(({ permission, projection }) => `${permission}:${projection}`).sort(),
]));

export const sessionRestoreUnavailable = ref(false);
let sessionRefresh: Promise<boolean> | null = null;

export function restoreAuthenticatedSession(onExpired = sessionStore.clearAccount): Promise<boolean> {
  if (sessionRefresh) return sessionRefresh;
  const snapshot = [sessionStore.state.accountId, sessionStore.state.expiresAt] as const;
  const stillCurrent = () => snapshot[0] === sessionStore.state.accountId && snapshot[1] === sessionStore.state.expiresAt;
  sessionRefresh = apiClient.get<AuthSessionResponse>('/auth/session', {
    timeoutMs: 4000,
    responseFormat: 'envelope',
  }).then(async ({ data }) => {
    if (!stillCurrent()) return false;
    const result = sessionStore.applyAuthResponse(data);
    sessionRestoreUnavailable.value = false;
    if (result.ok) await sessionStore.ensurePermissions(true);
    else onExpired();
    return result.ok;
  }).catch(async (error: unknown) => {
    if (!stillCurrent()) return false;
    if (error instanceof ApiClientError && error.statusCode === 401) {
      sessionRestoreUnavailable.value = false;
      onExpired();
    } else {
      sessionRestoreUnavailable.value = true;
      if (sessionStore.state.accountId) await sessionStore.ensurePermissions(true);
    }
    return false;
  }).finally(() => { sessionRefresh = null; });
  return sessionRefresh;
}
