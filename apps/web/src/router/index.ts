import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import AppShell from '../layouts/AppShell.vue';
import HomePage from '../pages/HomePage.vue';
import LoginPage from '../pages/LoginPage.vue';
import ExpectedImportPage from '../pages/inbound/ExpectedImportPage.vue';
import CommitmentImportPage from '../pages/inbound/CommitmentImportPage.vue';
import ReceivingImportPage from '../pages/inbound/ReceivingImportPage.vue';
import StockImportPage from '../pages/inventory/StockImportPage.vue';
import CountImportPage from '../pages/inventory/CountImportPage.vue';
import InboundHistoryPage from '../pages/inbound/InboundHistoryPage.vue';
import InboundNoticesPage from '../pages/inbound/InboundNoticesPage.vue';
import SupplierMetricsPage from '../pages/inbound/SupplierMetricsPage.vue';
import WorkOrdersPage from '../pages/materials/WorkOrdersPage.vue';
import ReconciliationHistoryPage from '../pages/inventory/ReconciliationHistoryPage.vue';
import InventoryMetricsPage from '../pages/inventory/InventoryMetricsPage.vue';
import InboundExceptionsPage from '../pages/inbound/InboundExceptionsPage.vue';
import EvidenceArchivePage from '../pages/inventory/EvidenceArchivePage.vue';
import ReconciliationPreviewPage from '../pages/inventory/ReconciliationPreviewPage.vue';
import AuditEventsPage from '../pages/AuditEventsPage.vue';
import ForbiddenPage from '../pages/ForbiddenPage.vue';
import NotFoundPage from '../pages/NotFoundPage.vue';
import { sessionStore } from '../shared/session/session-context';
import { FORBIDDEN_ROUTE_NAME, installAccessGuard } from './access-guard';
import { accountDirectoryAccess, administrationAccess, administrationAuditAccess, coordinationAccess, inboxAccess, inboundOrdersAccess, managementAccess, purchasingAccess, warehouseAccess } from '../shared/access/navigation';

const warehouseInventory = () => import('../pages/warehouse/WarehouseInventoryPage.vue');
const warehouseDamage = () => import('../pages/warehouse/WarehouseDamagePage.vue');
const warehouseDamageDetail = () => import('../pages/warehouse/WarehouseDamageDetailPage.vue');
const warehouseDiscrepancy = () => import('../pages/warehouse/WarehouseDiscrepancyPage.vue');
const warehouseCorrections = () => import('../pages/warehouse/WarehouseCorrectionsPage.vue');
const warehouseCorrectionDetail = () => import('../pages/warehouse/WarehouseCorrectionDetailPage.vue');
const purchasingDamage = () => import('../pages/purchasing/PurchasingDamagePage.vue');

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginPage,
    meta: {
      title: 'Masuk — SIRIS',
      description: 'Halaman autentikasi sesi pengguna',
    },
  },
  {
    path: '/',
    component: AppShell,
    children: [
      {
        path: '',
        name: 'home',
        component: HomePage,
        meta: {
          title: 'Beranda',
          description: 'Ringkasan dan tindak lanjut untuk gudang aktif',
          role: 'Semua Role',
        },
      },
      {
        path: 'akses-ditolak',
        name: FORBIDDEN_ROUTE_NAME,
        component: ForbiddenPage,
        meta: {
          title: 'Akses Ditolak',
          description: 'Halaman tidak tersedia untuk peran atau mode saat ini',
          role: 'Semua Role',
        },
      },
      // Supplier Inbound
      {
        path: 'inbound/import-reference',
        name: 'inbound-import-reference',
        component: ExpectedImportPage,
        meta: {
          title: 'Impor Pesanan Masuk',
          description: 'Impor referensi pesanan masuk (EXPECTED) dari Erasoft',
          ucId: 'UC-01',
          sprint: 'Sprint 1 (S1-06)',
          role: 'Purchasing',
        },
      },
      {
        path: 'inbound/import-commitment',
        name: 'inbound-import-commitment',
        component: CommitmentImportPage,
        meta: {
          title: 'Impor Jadwal Pemasok',
          description: 'Impor jadwal kedatangan dan komitmen jumlah supplier (INITIAL / CHANGE)',
          ucId: 'UC-02',
          sprint: 'Sprint 2',
          role: 'Purchasing',
        },
      },
      {
        path: 'inbound/import-receiving',
        name: 'inbound-import-receiving',
        component: ReceivingImportPage,
        meta: {
          title: 'Impor Penerimaan',
          description: 'Impor data penerimaan barang fisik (RECEIVING) dari gudang',
          ucId: 'UC-03',
          sprint: 'Sprint 2',
          role: 'Warehouse',
        },
      },
      {
        path: 'inbound/exceptions',
        name: 'inbound-exceptions',
        component: InboundExceptionsPage,
        meta: {
          title: 'Pemantauan Penerimaan',
          description: 'Pemeriksaan keterlambatan pengiriman dan selisih jumlah penerimaan supplier',
          ucId: 'UC-04',
          sprint: 'Sprint 2',
          role: 'Purchasing, Warehouse',
        },
      },
      {
        path: 'inbound/notices',
        name: 'inbound-notices',
        component: InboundNoticesPage,
        meta: {
          title: 'Peringatan Pengiriman',
          description: 'Prioritas pemantauan pesanan masuk dan peringatan keterlambatan',
          ucId: 'UC-05',
          sprint: 'Sprint 2',
          role: 'Purchasing, Warehouse',
        },
      },
      {
        path: 'materials/work-orders',
        name: 'materials-work-orders',
        component: WorkOrdersPage,
        meta: {
          title: 'Kebutuhan Material WO',
          description: 'Pembacaan referensi kebutuhan material work order',
          ucId: 'UC-06',
          sprint: 'Sprint 2',
          role: 'Purchasing, Production',
        },
      },
      {
        path: 'inbound/history',
        name: 'inbound-history',
        component: InboundHistoryPage,
        meta: {
          title: 'Riwayat Pesanan Masuk',
          description: 'Penelusuran kronologis seluruh event pesanan masuk terpilih',
          ucId: 'UC-07',
          sprint: 'Sprint 2',
          role: 'Purchasing, Warehouse',
        },
      },
      {
        path: 'inbound/metrics',
        name: 'inbound-metrics',
        component: SupplierMetricsPage,
        meta: {
          title: 'Kinerja Pemasok',
          description: 'Pemantauan indikator keandalan pesanan masuk pemasok',
          ucId: 'UC-08',
          sprint: 'Sprint 2',
          role: 'Purchasing, Management',
        },
      },
      // Persediaan
      {
        path: 'inventory/import-stock',
        name: 'inventory-import-stock',
        component: StockImportPage,
        meta: {
          title: 'Impor Stok Sistem',
          description: 'Impor snapshot saldo akhir stok (QTY AKHIR) gudang',
          ucId: 'UC-09',
          sprint: 'Sprint 1 (S1-07)',
          role: 'Warehouse',
        },
      },
      {
        path: 'inventory/import-count',
        name: 'inventory-import-count',
        component: CountImportPage,
        meta: {
          title: 'Impor Hasil Opname',
          description: 'Impor hasil stok opname fisik gudang',
          ucId: 'UC-10',
          sprint: 'Sprint 2',
          role: 'Warehouse',
        },
      },
      {
        path: 'inventory/evidence',
        name: 'inventory-evidence',
        component: EvidenceArchivePage,
        meta: {
          title: 'Bukti Kartu Stok',
          description: 'Pengunggahan dan penelusuran bukti foto/dokumen kartu stok fisik',
          ucId: 'UC-11',
          sprint: 'Sprint 3',
          role: 'Warehouse',
        },
      },
      {
        path: 'inventory/reconcile',
        name: 'inventory-reconcile',
        component: ReconciliationPreviewPage,
        meta: {
          title: 'Rekonsiliasi Stok',
          description: 'Eksekusi perbandingan stok sistem dengan hitung fisik',
          ucId: 'UC-12',
          sprint: 'Sprint 2',
          role: 'Warehouse',
        },
      },
      {
        path: 'inventory/history',
        name: 'inventory-history',
        component: ReconciliationHistoryPage,
        meta: {
          title: 'Riwayat Rekonsiliasi',
          description: 'Penelusuran riwayat rekonsiliasi dan hasil selisih',
          ucId: 'UC-13',
          apiPath: '/inventory/reconciliations',
          sprint: 'Sprint 2',
          role: 'Warehouse, Management',
        },
      },
      {
        path: 'inventory/metrics',
        name: 'inventory-metrics',
        component: InventoryMetricsPage,
        meta: {
          title: 'Akurasi Stok',
          description: 'Pemantauan akurasi persediaan dan tingkat selisih stok',
          ucId: 'UC-14',
          sprint: 'Sprint 3',
          role: 'Warehouse, Management',
        },
      },
      {
        path: 'inventory/materials', name: 'warehouse-materials', component: warehouseInventory, props: { view: 'materials' },
        meta: { title: 'Daftar Barang', access: warehouseAccess.inventory },
      },
      {
        path: 'inventory/materials/:id', name: 'warehouse-material', component: warehouseInventory, props: { view: 'material' },
        meta: { title: 'Detail Barang', access: warehouseAccess.inventory },
      },
      {
        path: 'inventory/movements', name: 'warehouse-outbound', component: warehouseInventory, props: { view: 'movements' },
        meta: { title: 'Barang Keluar', access: warehouseAccess.inventory },
      },
      {
        path: 'inbound/orders', name: 'warehouse-inbound-orders', component: () => import('../pages/warehouse/WarehouseOrdersPage.vue'),
        meta: { title: 'Daftar Pesanan Masuk', access: inboundOrdersAccess },
      },
      {
        path: 'inbound/orders/:id', name: 'warehouse-inbound-order', component: () => import('../pages/warehouse/WarehouseOrderDetailPage.vue'),
        meta: { title: 'Detail Pesanan Masuk', access: inboundOrdersAccess },
      },
      {
        path: 'supplier-cases/:id', name: 'warehouse-supplier-case', component: () => import('../pages/warehouse/WarehouseSupplierCasePage.vue'),
        meta: { title: 'Tindak Lanjut Pemasok', access: warehouseAccess.cases },
      },
      {
        path: 'inventory/discrepancy-cases', name: 'warehouse-discrepancies', component: warehouseDiscrepancy, props: { view: 'list' },
        meta: { title: 'Investigasi Selisih Stok', access: warehouseAccess.cases },
      },
      {
        path: 'inventory/discrepancy-cases/new', name: 'warehouse-discrepancy-new', component: warehouseDiscrepancy, props: { view: 'new' },
        meta: { title: 'Buka Investigasi Selisih Stok', access: warehouseAccess.investigation },
      },
      {
        path: 'inventory/discrepancy-cases/:id', name: 'warehouse-discrepancy', component: warehouseDiscrepancy, props: { view: 'detail' },
        meta: { title: 'Detail Investigasi Selisih Stok', access: warehouseAccess.cases },
      },
      {
        path: 'damage-reports', name: 'warehouse-damage', component: warehouseDamage, props: { lane: 'report' },
        meta: { title: 'Barang Rusak', access: warehouseAccess.damage },
      },
      {
        path: 'damage-reports/new', name: 'warehouse-damage-new', component: warehouseDamageDetail, props: { lane: 'new' },
        meta: { title: 'Laporkan Barang Rusak', access: warehouseAccess.damage },
      },
      {
        path: 'damage-reports/:id', name: 'warehouse-damage-detail', component: warehouseDamageDetail, props: { lane: 'report' },
        meta: { title: 'Detail Laporan Barang Rusak', access: warehouseAccess.damage },
      },
      {
        path: 'damage-reports/verification', name: 'warehouse-damage-verification', component: warehouseDamage, props: { lane: 'verification' },
        meta: { title: 'Verifikasi Barang Rusak', access: warehouseAccess.damage },
      },
      {
        path: 'damage-reports/verification/:id', name: 'warehouse-damage-verification-detail', component: warehouseDamageDetail, props: { lane: 'verification' },
        meta: { title: 'Pelaksanaan dan Verifikasi Barang Rusak', access: warehouseAccess.damage },
      },
      {
        path: 'corrections', name: 'warehouse-corrections', component: warehouseCorrections,
        meta: { title: 'Koreksi Data', access: warehouseAccess.corrections },
      },
      {
        path: 'corrections/new', name: 'warehouse-correction-new', component: () => import('../pages/warehouse/WarehouseCorrectionNewPage.vue'),
        meta: { title: 'Siapkan Koreksi Data', access: warehouseAccess.corrections },
      },
      {
        path: 'corrections/:id', name: 'warehouse-correction-detail', component: warehouseCorrectionDetail,
        meta: { title: 'Detail Koreksi Data', access: warehouseAccess.corrections },
      },
      {
        path: 'purchasing/supplier-cases', name: 'purchasing-cases', component: () => import('../pages/purchasing/PurchasingCasesPage.vue'),
        meta: { title: 'Tindak Lanjut Supplier', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/supplier-cases/:id', name: 'purchasing-case-detail', component: () => import('../pages/purchasing/PurchasingCaseDetailPage.vue'),
        meta: { title: 'Riwayat dan Tindak Lanjut Kasus Pemasok', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/supplier-cases/new', name: 'purchasing-case-new', component: () => import('../pages/purchasing/PurchasingCaseNewPage.vue'),
        meta: { title: 'Buka Kasus Penyimpangan Penerimaan', access: purchasingAccess.followUp },
      },
      {
        path: 'purchasing/damage-reports', name: 'purchasing-damage', component: purchasingDamage, props: { returns: false },
        meta: { title: 'Penanganan Barang Bermasalah', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/damage-reports/:id', name: 'purchasing-damage-detail', component: warehouseDamageDetail, props: { lane: 'report', purchasing: true },
        meta: { title: 'Laporan Kerusakan dan Keputusan Disposisi', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/returns', name: 'purchasing-returns', component: purchasingDamage, props: { returns: true },
        meta: { title: 'Retur Barang', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/returns/:id', name: 'purchasing-return-detail', component: warehouseDamageDetail, props: { lane: 'report', purchasing: true, returns: true },
        meta: { title: 'Detail Retur dan Verifikasi Fisik', access: purchasingAccess.cases },
      },
      {
        path: 'purchasing/suppliers', name: 'purchasing-suppliers', component: () => import('../pages/purchasing/PurchasingSuppliersPage.vue'),
        meta: { title: 'Data Supplier', access: purchasingAccess.suppliers },
      },
      {
        path: 'purchasing/scorecards', name: 'purchasing-scorecards', component: () => import('../pages/purchasing/PurchasingScorecardsPage.vue'),
        meta: { title: 'Scorecard Pemasok', access: purchasingAccess.metrics },
      },
      {
        path: 'purchasing/recommendations', name: 'purchasing-recommendations', component: () => import('../pages/purchasing/PurchasingRecommendationsPage.vue'),
        meta: { title: 'Penugasan dari Management', access: purchasingAccess.tasks },
      },
      {
        path: 'purchasing/recommendations/:id', name: 'purchasing-recommendation-detail', component: () => import('../pages/purchasing/PurchasingRecommendationDetailPage.vue'),
        meta: { title: 'Tindak Lanjut Penugasan Management', access: purchasingAccess.tasks },
      },
      {
        path: 'purchasing/corrections', name: 'purchasing-corrections', component: warehouseCorrections, props: { purchasing: true },
        meta: { title: 'Koreksi Data Purchasing', access: purchasingAccess.corrections },
      },
      {
        path: 'purchasing/corrections/new', name: 'purchasing-correction-new', component: () => import('../pages/purchasing/PurchasingCorrectionNewPage.vue'),
        meta: { title: 'Siapkan Koreksi Data Purchasing', access: purchasingAccess.corrections },
      },
      {
        path: 'purchasing/corrections/:id', name: 'purchasing-correction-detail', component: warehouseCorrectionDetail, props: { purchasing: true },
        meta: { title: 'Detail Koreksi Data Purchasing', access: purchasingAccess.corrections },
      },
      {
        path: 'materials/coordination', name: 'production-coordination', component: () => import('../pages/materials/WorkOrderCoordinationPage.vue'),
        meta: { title: 'Koordinasi Informasi', access: coordinationAccess },
      },
      // Pengawasan
      {
        path: 'audit',
        name: 'audit',
        component: AuditEventsPage,
        meta: {
          title: 'Riwayat Aktivitas',
          description: 'Catatan aktivitas penelusuran proses impor dan rekonsiliasi',
          ucId: 'UC-15',
          sprint: 'Sprint 3',
          role: 'Warehouse',
        },
      },
      {
        path: 'notifications',
        name: 'notifications',
        component: () => import('../pages/NotificationsPage.vue'),
        meta: { title: 'Notifikasi', access: inboxAccess },
      },
      {
        path: 'management/inbound', name: 'management-inbound', component: () => import('../pages/management/ManagementInboundPage.vue'),
        meta: { title: 'Monitoring Pengiriman', access: managementAccess.inbound },
      },
      {
        path: 'management/discrepancies/:id?', name: 'management-discrepancies', component: () => import('../pages/management/ManagementDiscrepanciesPage.vue'),
        meta: { title: 'Riwayat Selisih Stok', access: managementAccess.inventory },
      },
      {
        path: 'management/scorecards', name: 'management-scorecards', component: () => import('../pages/purchasing/PurchasingScorecardsPage.vue'),
        props: { management: true }, meta: { title: 'Scorecard Pemasok', access: managementAccess.policy },
      },
      {
        path: 'management/kpi-policies/:id?', name: 'management-kpi-policies', component: () => import('../pages/management/ManagementKpiPoliciesPage.vue'),
        meta: { title: 'Kebijakan KPI Supplier', access: managementAccess.policy },
      },
      {
        path: 'management/corrections', name: 'management-corrections', component: warehouseCorrections,
        props: { review: true }, meta: { title: 'Verifikasi Koreksi Data', access: managementAccess.corrections },
      },
      {
        path: 'management/corrections/:id', name: 'management-correction', component: warehouseCorrectionDetail,
        props: { review: true }, meta: { title: 'Verifikasi dan Riwayat Koreksi', access: managementAccess.corrections },
      },
      {
        path: 'management/cases/:id?', name: 'management-cases', component: () => import('../pages/management/ManagementCasesPage.vue'),
        meta: { title: 'Monitoring Kasus Operasional', access: managementAccess.cases },
      },
      {
        path: 'management/recommendations/:id?', name: 'management-recommendations', component: () => import('../pages/management/ManagementRecommendationsPage.vue'),
        meta: { title: 'Rekomendasi dan Penugasan Tindak Lanjut', access: managementAccess.tasks },
      },
      {
        path: 'management/reports/:id?', name: 'management-reports', component: () => import('../pages/management/ManagementReportsPage.vue'),
        meta: { title: 'Laporan Management', access: managementAccess.reports },
      },
      {
        path: 'management/administration',
        name: 'management-administration',
        component: () => import('../pages/AdministrationPage.vue'),
        meta: { title: 'Administrasi', access: administrationAccess },
      },
      {
        path: 'management/administration/accounts',
        name: 'management-administration-accounts',
        component: () => import('../pages/AdministrationDirectoryPage.vue'),
        props: { view: 'accounts' },
        meta: { title: 'Daftar Akun', access: accountDirectoryAccess },
      },
      {
        path: 'management/administration/audit',
        name: 'management-administration-audit',
        component: () => import('../pages/AdministrationDirectoryPage.vue'),
        props: { view: 'audit' },
        meta: { title: 'Riwayat Administrasi', access: administrationAuditAccess },
      },
      {
        path: ':pathMatch(.*)*',
        name: 'not-found',
        component: NotFoundPage,
        meta: {
          title: 'Halaman Tidak Ditemukan',
          description: 'Alamat yang diminta tidak tersedia',
          role: 'Semua Role',
        },
      },
    ],
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

installAccessGuard(router, sessionStore);

router.afterEach((to) => {
  const pageTitle = to.meta.title as string | undefined;
  document.title = pageTitle ? `${pageTitle} — SIRIS` : 'SIRIS';
});
