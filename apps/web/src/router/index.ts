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
          description: 'Pintu masuk alur kerja dan ringkasan aktivitas gudang',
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
          title: 'Impor Referensi Pesanan Masuk',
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
          title: 'Impor Jadwal Kedatangan Supplier',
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
          title: 'Impor Penerimaan Barang',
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
          title: 'Keterlambatan dan Selisih Penerimaan',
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
          title: 'Pemberitahuan Pesanan Masuk',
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
          title: 'Kebutuhan Material Work Order',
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
          title: 'Kinerja Supplier',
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
          title: 'Impor Saldo Stok',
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
          title: 'Impor Hasil Stok Opname',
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
          title: 'Akurasi Persediaan',
          description: 'Pemantauan akurasi persediaan dan tingkat selisih stok',
          ucId: 'UC-14',
          sprint: 'Sprint 3',
          role: 'Warehouse, Management',
        },
      },
      // Pengawasan
      {
        path: 'audit',
        name: 'audit',
        component: AuditEventsPage,
        meta: {
          title: 'Riwayat Aktivitas Sistem',
          description: 'Catatan aktivitas penelusuran proses impor dan rekonsiliasi',
          ucId: 'UC-15',
          sprint: 'Sprint 3',
          role: 'Warehouse',
        },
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
