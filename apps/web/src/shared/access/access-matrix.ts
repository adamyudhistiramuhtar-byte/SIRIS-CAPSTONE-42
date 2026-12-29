/**
 * Matriks izin halaman UJI (SRS-36 baseline v0.1, §6.2).
 * Sumber: development-docs/MATRIK_PERMUTASI_SRS-36.md.
 *
 * Catatan batas:
 * - Hanya untuk mode UJI. Izin ACTUAL belum disetujui (§11) sehingga mode ACTUAL
 *   tidak pernah memberi akses halaman.
 * - Ini hanya penyaring tampilan (menu dan route). Backend tetap otoritas akses
 *   (PM butir C; DOC-05 L135).
 * - UC-16 adalah fungsi validasi internal bersama, bukan halaman atau menu
 *   (design.md L232/L1529; MATRIK §6.2), sehingga tidak ada di matriks halaman.
 */
import type { DataMode, Permission, UserRole } from '@siris/contracts';

export type PageUcId =
  | 'UC-01'
  | 'UC-02'
  | 'UC-03'
  | 'UC-04'
  | 'UC-05'
  | 'UC-06'
  | 'UC-07'
  | 'UC-08'
  | 'UC-09'
  | 'UC-10'
  | 'UC-11'
  | 'UC-12'
  | 'UC-13'
  | 'UC-14'
  | 'UC-15';

export type PageAction =
  | 'view'
  | 'import'
  | 'validate'
  | 'cancel'
  | 'commit'
  | 'run_reconciliation'
  | 'upload_evidence'
  | 'download_evidence';

export const USER_ROLES: readonly UserRole[] = [
  'PURCHASING',
  'WAREHOUSE',
  'PRODUCTION',
  'MANAGEMENT',
] as const;

export const ROLE_LABELS: Record<UserRole, string> = {
  PURCHASING: 'Purchasing',
  WAREHOUSE: 'Warehouse',
  PRODUCTION: 'Production',
  MANAGEMENT: 'Management',
};

/** Halaman yang diizinkan per role (§6.1 dan §10.2). */
export const PAGE_ACCESS: Record<UserRole, readonly PageUcId[]> = {
  PURCHASING: ['UC-01', 'UC-02', 'UC-04', 'UC-05', 'UC-06', 'UC-07', 'UC-08', 'UC-15'],
  WAREHOUSE: [
    'UC-03',
    'UC-04',
    'UC-05',
    'UC-07',
    'UC-09',
    'UC-10',
    'UC-11',
    'UC-12',
    'UC-13',
    'UC-14',
    'UC-15',
  ],
  PRODUCTION: ['UC-06', 'UC-15'],
  MANAGEMENT: ['UC-08', 'UC-13', 'UC-14', 'UC-15'],
};

export const PAGE_PERMISSIONS: Record<PageUcId, Permission> = {
  'UC-01': 'inbound.plan.write',
  'UC-02': 'inbound.plan.write',
  'UC-03': 'inbound.receipt.write',
  'UC-04': 'inbound.read',
  'UC-05': 'notification.own.read',
  'UC-06': 'work_order.read',
  'UC-07': 'inbound.read',
  'UC-08': 'supplier.metrics.read',
  'UC-09': 'inventory.sources.write',
  'UC-10': 'inventory.sources.write',
  'UC-11': 'inventory.evidence.access',
  'UC-12': 'reconciliation.write',
  'UC-13': 'reconciliation.summary.read',
  'UC-14': 'inventory.metrics.read',
  'UC-15': 'audit.operational.read',
};

export function pagePermission(ucId: unknown): Permission | undefined {
  return typeof ucId === 'string' && Object.prototype.hasOwnProperty.call(PAGE_PERMISSIONS, ucId)
    ? PAGE_PERMISSIONS[ucId as PageUcId] : undefined;
}

/**
 * PMD-12 (dibalik 12 Desember 2026): UC-11 dan UC-13 dibuka untuk mode UJI,
 * sehingga halaman UC-11/UC-12 tidak lagi hanya-lihat. Backend tetap memeriksa ulang.
 */
export const VIEW_ONLY_PAGES: readonly PageUcId[] = [];

/**
 * Aksi yang sudah disetujui untuk mode UJI. `commit` aktif sesuai PMD-11
 * (12 Desember 2026). `run_reconciliation`, `upload_evidence`, dan
 * `download_evidence` belum diberikan karena endpoint/izinnya belum disetujui.
 * Backend tetap memeriksa ulang seluruh aksi.
 */
const IMPORT_ACTIONS: readonly PageAction[] = ['import', 'validate', 'cancel', 'commit'];
const IMPORT_UCS: readonly PageUcId[] = ['UC-01', 'UC-02', 'UC-03', 'UC-09', 'UC-10'];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

/**
 * Apakah role boleh membuka halaman use case pada mode tertentu.
 * Mengembalikan false untuk role tak dikenal, ucId kosong atau tak terdaftar,
 * dan mode selain UJI (ACTUAL belum diberi izin).
 */
export function canViewPage(
  role: UserRole | null | undefined,
  ucId: string | null | undefined,
  mode: DataMode,
): boolean {
  if (mode !== 'UJI') return false;
  if (!role || !isUserRole(role) || !ucId) return false;
  return (PAGE_ACCESS[role] as readonly string[]).includes(ucId);
}

export function isViewOnlyPage(ucId: string | null | undefined): boolean {
  return !!ucId && (VIEW_ONLY_PAGES as readonly string[]).includes(ucId);
}

/**
 * Centralized action authorization for UI rendering and pre-request guards.
 * This never replaces backend authorization; it prevents actions that are not
 * approved or not permitted from being rendered or invoked.
 */
export function canPerformAction(
  role: UserRole | null | undefined,
  ucId: PageUcId | string | null | undefined,
  action: PageAction,
  mode: DataMode,
): boolean {
  if (!ucId || !canViewPage(role, ucId, mode) || !role || !isUserRole(role)) return false;
  if (action === 'view') return true;
  if (isViewOnlyPage(ucId)) return false;
  if (IMPORT_ACTIONS.includes(action) && IMPORT_UCS.includes(ucId as PageUcId)) {
    return (PAGE_ACCESS[role] as readonly string[]).includes(ucId);
  }
  if (action === 'run_reconciliation' && ucId === 'UC-12') {
    return (PAGE_ACCESS[role] as readonly string[]).includes(ucId);
  }
  if ((action === 'upload_evidence' || action === 'download_evidence') && ucId === 'UC-11') {
    return (PAGE_ACCESS[role] as readonly string[]).includes(ucId);
  }
  return false;
}
