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
      { name: 'Dashboard', path: '/', icon: Home },
      { name: 'Notifikasi', path: '/notifications', icon: Bell, access: inboxAccess },
    ],
  },
  { title: 'Daftar Barang', items: [{ name: 'Daftar Barang', path: '/inventory/materials', icon: Boxes, access: warehouseAccess.inventory }] },
  {
    title: 'Pesanan Masuk',
    items: [
      { name: 'Daftar Pesanan Masuk', path: '/inbound/orders', icon: ClipboardList, access: inboundOrdersAccess },
      { name: 'Impor Pesanan Masuk', path: '/inbound/import-reference', icon: FileSpreadsheet, ucId: 'UC-01', status: 'available' },
      { name: 'Impor Jadwal Pemasok', path: '/inbound/import-commitment', icon: CalendarCheck, ucId: 'UC-02', status: 'available' },
      { name: 'Impor Penerimaan', path: '/inbound/import-receiving', icon: PackageCheck, ucId: 'UC-03', status: 'available' },
      { name: 'Pemantauan Penerimaan', path: '/inbound/exceptions', icon: AlertTriangle, ucId: 'UC-04', status: 'available' },
      { name: 'Peringatan Pengiriman', path: '/inbound/notices', icon: Bell, ucId: 'UC-05', status: 'available' },
      { name: 'Riwayat Pesanan Masuk', path: '/inbound/history', icon: History, ucId: 'UC-07', status: 'available' },
      { name: 'Ringkasan Pengiriman', path: '/management/inbound', icon: ClipboardList, access: managementAccess.inbound },
    ],
  },
  { title: 'Barang Keluar', items: [{ name: 'Barang Keluar', path: '/inventory/movements', icon: PackageMinus, access: warehouseAccess.inventory }] },
  {
    title: 'Evaluasi Pemasok',
    items: [
      { name: 'Kinerja Pemasok', path: '/inbound/metrics', icon: BarChart3, ucId: 'UC-08', status: 'available' },
      { name: 'Scorecard Pemasok', path: '/purchasing/scorecards', icon: TrendingUp, access: purchasingAccess.metrics },
      { name: 'Scorecard Pemasok', path: '/management/scorecards', icon: TrendingUp, access: managementAccess.policy },
      { name: 'Kebijakan KPI Supplier', path: '/management/kpi-policies', icon: CalendarCheck, access: managementAccess.policy },
    ],
  },
  { title: 'Tindak Lanjut Supplier', items: [
    { name: 'Kasus Pemasok', path: '/purchasing/supplier-cases', icon: AlertTriangle, access: purchasingAccess.cases },
    { name: 'Tugas dari Management', path: '/purchasing/recommendations', icon: ClipboardList, access: purchasingAccess.tasks },
  ] },
  { title: 'Penanganan Barang Bermasalah', items: [
    { name: 'Laporan dan Disposisi', path: '/purchasing/damage-reports', icon: PackageCheck, access: purchasingAccess.cases },
    { name: 'Retur Barang', path: '/purchasing/returns', icon: PackageMinus, access: purchasingAccess.cases },
    { name: 'Monitoring Kasus dan Retur', path: '/management/cases', icon: AlertTriangle, access: managementAccess.cases },
  ] },
  { title: 'Pemasok', items: [{ name: 'Data Supplier', path: '/purchasing/suppliers', icon: Users, access: purchasingAccess.suppliers }] },
  {
    title: 'Persediaan',
    items: [
      { name: 'Impor Stok Sistem', path: '/inventory/import-stock', icon: Boxes, ucId: 'UC-09', status: 'available' },
      { name: 'Impor Hasil Opname', path: '/inventory/import-count', icon: ClipboardList, ucId: 'UC-10', status: 'available' },
      { name: 'Bukti Kartu Stok', path: '/inventory/evidence', icon: FileText, ucId: 'UC-11', status: 'available' },
      { name: 'Rekonsiliasi Stok', path: '/inventory/reconcile', icon: GitCompare, ucId: 'UC-12', status: 'available' },
      { name: 'Riwayat Rekonsiliasi', path: '/inventory/history', icon: History, ucId: 'UC-13', status: 'available' },
      { name: 'Investigasi Selisih Stok', path: '/inventory/discrepancy-cases', icon: AlertTriangle, access: warehouseAccess.cases },
      { name: 'Akurasi Stok', path: '/inventory/metrics', icon: TrendingUp, ucId: 'UC-14', status: 'available' },
      { name: 'Riwayat Selisih Stok', path: '/management/discrepancies', icon: AlertTriangle, access: managementAccess.inventory },
    ],
  },
  { title: 'Barang Rusak', items: [
    { name: 'Laporan Barang Rusak', path: '/damage-reports', icon: AlertTriangle, access: warehouseAccess.damage },
    { name: 'Verifikasi Barang Rusak', path: '/damage-reports/verification', icon: PackageCheck, access: warehouseAccess.damage },
  ] },
  { title: 'Koreksi Data', items: [
    { name: 'Koreksi Data', path: '/corrections', icon: PencilLine, access: warehouseAccess.corrections },
    { name: 'Koreksi Data', path: '/purchasing/corrections', icon: PencilLine, access: purchasingAccess.corrections },
    { name: 'Verifikasi Koreksi Data', path: '/management/corrections', icon: PencilLine, access: managementAccess.corrections },
  ] },
  { title: 'Tindak Lanjut Management', items: [
    { name: 'Rekomendasi Tindak Lanjut', path: '/management/recommendations', icon: ClipboardList, access: managementAccess.tasks },
  ] },
  {
    title: 'Referensi',
    items: [
      { name: 'Kebutuhan Material WO', path: '/materials/work-orders', icon: Boxes, ucId: 'UC-06', status: 'available' },
    ],
  },
  {
    title: 'Pengawasan',
    items: [{ name: 'Laporan', path: '/management/reports', icon: FileText, access: managementAccess.reports },
      { name: 'Riwayat Aktivitas', path: '/audit', icon: ShieldCheck, ucId: 'UC-15', status: 'available' }],
  },
  {
    title: 'Administrasi',
    items: [{ name: 'Administrasi', path: '/management/administration', icon: Users, access: administrationAccess }],
  },
];

export function isNavItemAvailable(item: NavItem): boolean {
  return (item.status ?? 'available') === 'available';
}

const ROLE_GROUP_TITLES: Partial<Record<UserRole, Record<string, string>>> = {
  WAREHOUSE: { 'Pesanan Masuk': 'Barang Masuk', Persediaan: 'Rekonsiliasi Stok' },
  PURCHASING: { 'Pesanan Masuk': 'Monitoring Pengiriman' },
  MANAGEMENT: { Persediaan: 'Monitoring Persediaan', 'Evaluasi Pemasok': 'Evaluasi KPI Pemasok', 'Pesanan Masuk': 'Monitoring Inbound' },
};

/** Menu yang boleh tampil untuk role dan mode ini; grup tanpa item disembunyikan. */
export function getNavigationFor(role: UserRole | null, mode: DataMode, hasPermission?: HasPermission): NavGroup[] {
  return NAVIGATION_GROUPS.map((group) => ({
    title: (role && ROLE_GROUP_TITLES[role]?.[group.title]) || group.title,
    items: group.items.filter((item) => {
      if (!isNavItemAvailable(item)) return false;
      if (item.access) return hasPermission && canOpenScopedRoute(item.access, role, mode, hasPermission);
      if (!item.ucId) return true;
      return canViewPage(role, item.ucId, mode) && (!hasPermission || hasPermission(PAGE_PERMISSIONS[item.ucId]));
    }).map((item) => item.path === '/' && role === 'PRODUCTION' ? { ...item, name: 'Beranda' } : item),
  })).filter((group) => group.items.length > 0);
}
