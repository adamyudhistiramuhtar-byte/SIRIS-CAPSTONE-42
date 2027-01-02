import { pageLabels } from '../display/navigation';
import type { Component } from 'vue';
import { ADMINISTRATIVE_PERMISSIONS, type DataMode, type Permission, type UserRole } from '@siris/contracts';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Boxes,
  CalendarCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  GitCompare,
  History,
  Home,
  PackageCheck,
  PackageMinus,
  PencilLine,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-vue-next';
import { canViewPage, PAGE_PERMISSIONS, type PageUcId } from './access-matrix';

export type NavStatus = 'available' | 'source-required' | 'blocked';

export interface NavItem {
  name: string;
  path: string;
  icon: Component;
  /** Kosong untuk Beranda, yang terbuka bagi semua role. */
  ucId?: PageUcId;
  access?: ScopedRouteAccess;
  /** Menjelaskan kesiapan fitur; item yang belum siap tidak boleh tampil sebagai aksi operasional. */
  status?: NavStatus;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export interface ScopedRouteAccess {
  permissions: readonly Permission[];
  managementOnly?: boolean;
  warehouseOnly?: boolean;
  roles?: readonly UserRole[];
}

export const inboxAccess = { permissions: ['notification.own.read'] } as const satisfies ScopedRouteAccess;
export const administrationAccess = { permissions: ADMINISTRATIVE_PERMISSIONS, managementOnly: true } as const;
export const accountDirectoryAccess = { permissions: ['account.manage'], managementOnly: true } as const satisfies ScopedRouteAccess;
export const administrationAuditAccess = { permissions: ['audit.admin.read'], managementOnly: true } as const satisfies ScopedRouteAccess;
export const warehouseAccess = {
  inventory: { permissions: ['inventory.sources.write'], warehouseOnly: true },
  inbound: { permissions: ['inbound.read'], warehouseOnly: true },
  cases: { permissions: ['case.read'], warehouseOnly: true },
  investigation: { permissions: ['case.investigate'], warehouseOnly: true },
  damage: { permissions: ['damage.report'], warehouseOnly: true },
  corrections: { permissions: ['correction.request'], warehouseOnly: true },
} as const satisfies Record<string, ScopedRouteAccess>;
export const inboundOrdersAccess = { permissions: ['inbound.read'], roles: ['WAREHOUSE', 'PURCHASING'] } as const satisfies ScopedRouteAccess;
export const purchasingAccess = {
  cases: { permissions: ['case.read'], roles: ['PURCHASING'] },
  followUp: { permissions: ['case.supplier_follow_up'], roles: ['PURCHASING'] },
  suppliers: { permissions: ['inbound.read'], roles: ['PURCHASING'] },
  metrics: { permissions: ['supplier.metrics.read'], roles: ['PURCHASING'] },
  tasks: { permissions: ['recommendation.respond'], roles: ['PURCHASING'] },
  corrections: { permissions: ['correction.request'], roles: ['PURCHASING'] },
} as const satisfies Record<string, ScopedRouteAccess>;
export const coordinationAccess = { permissions: ['work_order.read'], roles: ['PRODUCTION'] } as const satisfies ScopedRouteAccess;
export const managementAccess = {
  inbound: { permissions: ['supplier.metrics.read'], roles: ['MANAGEMENT'] },
  inventory: { permissions: ['reconciliation.summary.read'], roles: ['MANAGEMENT'] },
  cases: { permissions: ['dashboard.operational.read'], roles: ['MANAGEMENT'] },
  corrections: { permissions: ['revision.approve'], roles: ['MANAGEMENT'] },
  policy: { permissions: ['supplier.metrics.read'], roles: ['MANAGEMENT'] },
  tasks: { permissions: ['dashboard.operational.read'], roles: ['MANAGEMENT'] },
  reports: { permissions: ['dashboard.operational.read'], roles: ['MANAGEMENT'] },
} as const satisfies Record<string, ScopedRouteAccess>;

type HasPermission = (permission: Permission, projection?: 'ADMINISTRATIVE') => boolean;
export function canOpenScopedRoute(access: ScopedRouteAccess, role: UserRole | null, mode: DataMode, hasPermission: HasPermission) {
  return role !== null && mode === 'UJI' && (!access.managementOnly || role === 'MANAGEMENT')
    && (!access.warehouseOnly || role === 'WAREHOUSE')
    && (!access.roles || access.roles.includes(role))
    && access.permissions.some((permission) => hasPermission(permission, access.managementOnly ? 'ADMINISTRATIVE' : undefined));
}

/** Daftar menu lengkap. Tampilan per role disaring oleh getNavigationFor (§6.2). */
export const NAVIGATION_GROUPS: readonly NavGroup[] = [
  {
    title: 'Utama',
    items: [
      { name: pageLabels.home, path: '/', icon: Home },
      { name: pageLabels.notifications, path: '/notifications', icon: Bell, access: inboxAccess },
      { name: pageLabels.managementAdministration, path: '/management/administration', icon: Users, access: administrationAccess },
    ],
  },
  { title: 'Data Barang', items: [{ name: pageLabels.inventoryMaterials, path: '/inventory/materials', icon: Boxes, access: warehouseAccess.inventory }] },
  {
    title: 'Pesanan Masuk',
    items: [
      { name: pageLabels.inboundOrders, path: '/inbound/orders', icon: ClipboardList, access: inboundOrdersAccess },
      { name: pageLabels.inboundImportReference, path: '/inbound/import-reference', icon: FileSpreadsheet, ucId: 'UC-01', status: 'available' },
      { name: pageLabels.inboundImportCommitment, path: '/inbound/import-commitment', icon: CalendarCheck, ucId: 'UC-02', status: 'available' },
      { name: pageLabels.inboundImportReceiving, path: '/inbound/import-receiving', icon: PackageCheck, ucId: 'UC-03', status: 'available' },
      { name: pageLabels.inboundExceptions, path: '/inbound/exceptions', icon: AlertTriangle, ucId: 'UC-04', status: 'available' },
      { name: pageLabels.inboundNotices, path: '/inbound/notices', icon: Bell, ucId: 'UC-05', status: 'available' },
      { name: pageLabels.inboundHistory, path: '/inbound/history', icon: History, ucId: 'UC-07', status: 'available' },
      { name: pageLabels.managementInbound, path: '/management/inbound', icon: ClipboardList, access: managementAccess.inbound },
    ],
  },
  { title: 'Barang Keluar', items: [{ name: pageLabels.inventoryMovements, path: '/inventory/movements', icon: PackageMinus, access: warehouseAccess.inventory }] },
  {
    title: 'Evaluasi Pemasok',
    items: [
      { name: pageLabels.inboundMetrics, path: '/inbound/metrics', icon: BarChart3, ucId: 'UC-08', status: 'available' },
      { name: pageLabels.purchasingScorecards, path: '/purchasing/scorecards', icon: TrendingUp, access: purchasingAccess.metrics },
      { name: pageLabels.purchasingScorecards, path: '/management/scorecards', icon: TrendingUp, access: managementAccess.policy },
      { name: pageLabels.managementKpiPolicies, path: '/management/kpi-policies', icon: CalendarCheck, access: managementAccess.policy },
    ],
  },
  { title: 'Tindak Lanjut', items: [
    { name: pageLabels.purchasingSupplierCases, path: '/purchasing/supplier-cases', icon: AlertTriangle, access: purchasingAccess.cases },
    { name: pageLabels.purchasingRecommendations, path: '/purchasing/recommendations', icon: ClipboardList, access: purchasingAccess.tasks },
  ] },
  { title: 'Barang Bermasalah', items: [
    { name: pageLabels.purchasingDamageReports, path: '/purchasing/damage-reports', icon: PackageCheck, access: purchasingAccess.cases },
    { name: pageLabels.purchasingReturns, path: '/purchasing/returns', icon: PackageMinus, access: purchasingAccess.cases },
    { name: pageLabels.managementCases, path: '/management/cases', icon: AlertTriangle, access: managementAccess.cases },
  ] },
  { title: 'Pemasok', items: [{ name: pageLabels.purchasingSuppliers, path: '/purchasing/suppliers', icon: Users, access: purchasingAccess.suppliers }] },
  {
    title: 'Persediaan',
    items: [
      { name: pageLabels.inventoryImportStock, path: '/inventory/import-stock', icon: Boxes, ucId: 'UC-09', status: 'available' },
      { name: pageLabels.inventoryImportCount, path: '/inventory/import-count', icon: ClipboardList, ucId: 'UC-10', status: 'available' },
      { name: pageLabels.inventoryEvidence, path: '/inventory/evidence', icon: FileText, ucId: 'UC-11', status: 'available' },
      { name: pageLabels.inventoryReconcile, path: '/inventory/reconcile', icon: GitCompare, ucId: 'UC-12', status: 'available' },
      { name: pageLabels.inventoryHistory, path: '/inventory/history', icon: History, ucId: 'UC-13', status: 'available' },
      { name: pageLabels.inventoryDiscrepancyCases, path: '/inventory/discrepancy-cases', icon: AlertTriangle, access: warehouseAccess.cases },
      { name: pageLabels.inventoryMetrics, path: '/inventory/metrics', icon: TrendingUp, ucId: 'UC-14', status: 'available' },
      { name: pageLabels.inventoryDiscrepancyCases, path: '/management/discrepancies', icon: AlertTriangle, access: managementAccess.inventory },
    ],
  },
  { title: 'Barang Rusak', items: [
    { name: pageLabels.damageReports, path: '/damage-reports', icon: AlertTriangle, access: warehouseAccess.damage },
    { name: pageLabels.damageReportsVerification, path: '/damage-reports/verification', icon: PackageCheck, access: warehouseAccess.damage },
  ] },
  { title: 'Koreksi Data', items: [
    { name: pageLabels.corrections, path: '/corrections', icon: PencilLine, access: warehouseAccess.corrections },
    { name: pageLabels.corrections, path: '/purchasing/corrections', icon: PencilLine, access: purchasingAccess.corrections },
    { name: pageLabels.managementCorrections, path: '/management/corrections', icon: PencilLine, access: managementAccess.corrections },
  ] },
  { title: 'Tindak Lanjut Manajemen', items: [
    { name: pageLabels.managementRecommendations, path: '/management/recommendations', icon: ClipboardList, access: managementAccess.tasks },
  ] },
  {
    title: 'Data Pendukung',
    items: [
      { name: pageLabels.materialsWorkOrders, path: '/materials/work-orders', icon: Boxes, ucId: 'UC-06', status: 'available' },
      { name: pageLabels.materialsCoordination, path: '/materials/coordination', icon: ClipboardList, access: coordinationAccess },
    ],
  },
  {
    title: 'Pengawasan',
    items: [{ name: pageLabels.managementReports, path: '/management/reports', icon: FileText, access: managementAccess.reports },
      { name: pageLabels.audit, path: '/audit', icon: ShieldCheck, ucId: 'UC-15', status: 'available' }],
  },
];

export function isNavItemAvailable(item: NavItem): boolean {
  return (item.status ?? 'available') === 'available';
}

const ROLE_GROUP_TITLES: Partial<Record<UserRole, Record<string, string>>> = {
  WAREHOUSE: { 'Pesanan Masuk': 'Barang Masuk', 'Koreksi Data': 'Koreksi dan Riwayat', Pengawasan: 'Koreksi dan Riwayat' },
  PURCHASING: { 'Pesanan Masuk': 'Pengiriman', Pemasok: 'Data Pendukung', 'Koreksi Data': 'Data Pendukung', Pengawasan: 'Data Pendukung' },
  MANAGEMENT: { 'Pesanan Masuk': 'Pengiriman', 'Barang Bermasalah': 'Pengawasan', 'Koreksi Data': 'Pengawasan', 'Tindak Lanjut Manajemen': 'Pengawasan' },
  PRODUCTION: { 'Data Pendukung': 'Kebutuhan Produksi' },
};

/** Menu yang boleh tampil untuk role dan mode ini; grup tanpa item disembunyikan. */
export function getNavigationFor(role: UserRole | null, mode: DataMode, hasPermission?: HasPermission): NavGroup[] {
  const groups = new Map<string, NavItem[]>();
  for (const group of NAVIGATION_GROUPS) {
    const title = (role && ROLE_GROUP_TITLES[role]?.[group.title]) || group.title;
    const items = group.items.filter((item) => {
      if (!isNavItemAvailable(item)) return false;
      if (item.access) return hasPermission && canOpenScopedRoute(item.access, role, mode, hasPermission);
      if (!item.ucId) return true;
      return canViewPage(role, item.ucId, mode) && (!hasPermission || hasPermission(PAGE_PERMISSIONS[item.ucId]));
    });
    if (items.length) groups.set(title, [...(groups.get(title) ?? []), ...items]);
  }
  if (role === 'MANAGEMENT' && groups.has('Pengawasan')) {
    const oversight = groups.get('Pengawasan')!;
    groups.delete('Pengawasan');
    groups.set('Pengawasan', oversight);
  }
  return Array.from(groups, ([title, items]) => ({ title, items }));
}
