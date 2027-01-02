import type { UserRole, DataMode } from '@siris/contracts';

export const ROLE_LABELS: Record<UserRole, string> = {
  PURCHASING: 'Pembelian',
  WAREHOUSE: 'Gudang',
  PRODUCTION: 'Produksi',
  MANAGEMENT: 'Manajemen',
};

export function modeLabel(mode: DataMode | null | undefined): string {
  return mode === 'UJI' ? 'Data Simulasi' : mode === 'ACTUAL' ? 'Data Operasional' : 'Jenis data belum tersedia';
}

export const pageLabels = {
  home: 'Beranda',
  notifications: 'Notifikasi',
  managementAdministration: 'Pengelolaan Akun',
  inventoryMaterials: 'Daftar Barang',
  inboundOrders: 'Daftar Pesanan Masuk',
  inboundImportReference: 'Unggah Rencana Pesanan',
  inboundImportCommitment: 'Unggah Jadwal Pemasok',
  inboundImportReceiving: 'Unggah Penerimaan Barang',
  inboundExceptions: 'Masalah Penerimaan',
  inboundNotices: 'Peringatan Pengiriman',
  inboundHistory: 'Riwayat Pesanan',
  managementInbound: 'Ringkasan Pengiriman',
  inventoryMovements: 'Barang Keluar',
  inboundMetrics: 'Statistik Kinerja Pemasok',
  purchasingScorecards: 'Penilaian Kinerja Pemasok',
  managementKpiPolicies: 'Pengaturan Penilaian Pemasok',
  purchasingSupplierCases: 'Masalah Pemasok',
  purchasingRecommendations: 'Tugas dari Manajemen',
  purchasingDamageReports: 'Penanganan Barang Rusak',
  purchasingReturns: 'Pengembalian Barang',
  managementCases: 'Pemantauan Masalah dan Pengembalian',
  purchasingSuppliers: 'Data Pemasok',
  inventoryImportStock: 'Unggah Data Stok Sistem',
  inventoryImportCount: 'Unggah Hasil Hitung Fisik',
  inventoryEvidence: 'Bukti Kartu Stok',
  inventoryReconcile: 'Bandingkan Stok',
  inventoryHistory: 'Riwayat Perbandingan Stok',
  inventoryDiscrepancyCases: 'Tindak Lanjut Selisih Stok',
  inventoryMetrics: 'Akurasi Stok',
  damageReports: 'Laporan Barang Rusak',
  damageReportsVerification: 'Pemeriksaan Barang Rusak',
  corrections: 'Koreksi Data',
  managementCorrections: 'Pemeriksaan Koreksi Data',
  managementRecommendations: 'Tugas Perbaikan',
  materialsWorkOrders: 'Kebutuhan Bahan Produksi',
  materialsCoordination: 'Koordinasi Kebutuhan Bahan',
  managementReports: 'Laporan',
  audit: 'Riwayat Aktivitas',
} as const;
