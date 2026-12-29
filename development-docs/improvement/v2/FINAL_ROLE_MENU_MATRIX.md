# Matriks final menu dan izin

Daftar mengikuti urutan `getNavigationFor`. Izin yang dikembalikan untuk gudang UJI aktif menyaring menu. Route tetap diverifikasi oleh guard, dan API memeriksa sesi, role, grant, objek, gudang, dan versi sesuai aksi. Tanda **bersyarat** berarti akun Management memerlukan grant tambahan.

## Warehouse

| Grup | Menu | Route | Izin |
| --- | --- | --- | --- |
| Utama | Dashboard | `/` | Sesi aktif |
| Utama | Notifikasi | `/notifications` | `notification.own.read` |
| Daftar Barang | Daftar Barang | `/inventory/materials` | `inventory.sources.write` |
| Barang Masuk | Daftar Pesanan Masuk | `/inbound/orders` | `inbound.read` |
| Barang Masuk | Impor Penerimaan | `/inbound/import-receiving` | `inbound.receipt.write` |
| Barang Masuk | Pemantauan Penerimaan | `/inbound/exceptions` | `inbound.read` |
| Barang Masuk | Peringatan Pengiriman | `/inbound/notices` | `notification.own.read` |
| Barang Masuk | Riwayat Pesanan Masuk | `/inbound/history` | `inbound.read` |
| Barang Keluar | Barang Keluar | `/inventory/movements` | `inventory.sources.write` |
| Rekonsiliasi Stok | Impor Stok Sistem | `/inventory/import-stock` | `inventory.sources.write` |
| Rekonsiliasi Stok | Impor Hasil Opname | `/inventory/import-count` | `inventory.sources.write` |
| Rekonsiliasi Stok | Bukti Kartu Stok | `/inventory/evidence` | `inventory.evidence.access` |
| Rekonsiliasi Stok | Rekonsiliasi Stok | `/inventory/reconcile` | `reconciliation.write` |
| Rekonsiliasi Stok | Riwayat Rekonsiliasi | `/inventory/history` | `reconciliation.summary.read` |
| Rekonsiliasi Stok | Investigasi Selisih Stok | `/inventory/discrepancy-cases` | `case.read` |
| Rekonsiliasi Stok | Akurasi Stok | `/inventory/metrics` | `inventory.metrics.read` |
| Barang Rusak | Laporan Barang Rusak | `/damage-reports` | `damage.report` |
| Barang Rusak | Verifikasi Barang Rusak | `/damage-reports/verification` | `damage.report` |
| Koreksi Data | Koreksi Data | `/corrections` | `correction.request` |
| Pengawasan | Riwayat Aktivitas | `/audit` | `audit.operational.read` |

## Purchasing

| Grup | Menu | Route | Izin |
| --- | --- | --- | --- |
| Utama | Dashboard | `/` | Sesi aktif |
| Utama | Notifikasi | `/notifications` | `notification.own.read` |
| Monitoring Pengiriman | Daftar Pesanan Masuk | `/inbound/orders` | `inbound.read` |
| Monitoring Pengiriman | Impor Pesanan Masuk | `/inbound/import-reference` | `inbound.plan.write` |
| Monitoring Pengiriman | Impor Jadwal Pemasok | `/inbound/import-commitment` | `inbound.plan.write` |
| Monitoring Pengiriman | Pemantauan Penerimaan | `/inbound/exceptions` | `inbound.read` |
| Monitoring Pengiriman | Peringatan Pengiriman | `/inbound/notices` | `notification.own.read` |
| Monitoring Pengiriman | Riwayat Pesanan Masuk | `/inbound/history` | `inbound.read` |
| Evaluasi Pemasok | Kinerja Pemasok | `/inbound/metrics` | `supplier.metrics.read` |
| Evaluasi Pemasok | Scorecard Pemasok | `/purchasing/scorecards` | `supplier.metrics.read` |
| Tindak Lanjut Supplier | Kasus Pemasok | `/purchasing/supplier-cases` | `case.read` |
| Tindak Lanjut Supplier | Tugas dari Management | `/purchasing/recommendations` | `recommendation.respond` |
| Penanganan Barang Bermasalah | Laporan dan Disposisi | `/purchasing/damage-reports` | `case.read` |
| Penanganan Barang Bermasalah | Retur Barang | `/purchasing/returns` | `case.read` |
| Pemasok | Data Supplier | `/purchasing/suppliers` | `inbound.read` |
| Koreksi Data | Koreksi Data | `/purchasing/corrections` | `correction.request` |
| Referensi | Kebutuhan Material WO | `/materials/work-orders` | `work_order.read` |
| Pengawasan | Riwayat Aktivitas | `/audit` | `audit.operational.read` |

## Management

| Grup | Menu | Route | Izin |
| --- | --- | --- | --- |
| Utama | Dashboard | `/` | Sesi aktif |
| Utama | Notifikasi | `/notifications` | `notification.own.read` |
| Monitoring Inbound | Ringkasan Pengiriman | `/management/inbound` | `supplier.metrics.read` |
| Evaluasi KPI Pemasok | Kinerja Pemasok | `/inbound/metrics` | `supplier.metrics.read` |
| Evaluasi KPI Pemasok | Scorecard Pemasok | `/management/scorecards` | `supplier.metrics.read` |
| Evaluasi KPI Pemasok | Kebijakan KPI Supplier | `/management/kpi-policies` | `supplier.metrics.read` |
| Penanganan Barang Bermasalah | Monitoring Kasus dan Retur | `/management/cases` | `dashboard.operational.read` |
| Monitoring Persediaan | Riwayat Rekonsiliasi | `/inventory/history` | `reconciliation.summary.read` |
| Monitoring Persediaan | Akurasi Stok | `/inventory/metrics` | `inventory.metrics.read` |
| Monitoring Persediaan | Riwayat Selisih Stok | `/management/discrepancies` | `reconciliation.summary.read` |
| Koreksi Data | Verifikasi Koreksi Data | `/management/corrections` | `revision.approve` · bersyarat |
| Tindak Lanjut Management | Rekomendasi Tindak Lanjut | `/management/recommendations` | `dashboard.operational.read` |
| Pengawasan | Laporan | `/management/reports` | `dashboard.operational.read` |
| Pengawasan | Riwayat Aktivitas | `/audit` | `audit.operational.read` |
| Administrasi | Administrasi | `/management/administration` | `account.manage`, `account.reset`, `scope.manage`, `permission.manage`, `audit.admin.read` · bersyarat |

## Production

| Grup | Menu | Route | Izin |
| --- | --- | --- | --- |
| Utama | Beranda | `/` | Sesi aktif |
| Utama | Notifikasi | `/notifications` | `notification.own.read` |
| Referensi | Kebutuhan Material WO | `/materials/work-orders` | `work_order.read` |
| Pengawasan | Riwayat Aktivitas | `/audit` | `audit.operational.read` |

## Aksi dan tujuan anak yang dibatasi

| Role | Pembatasan aksi dan subarea |
| --- | --- |
| Warehouse | Import penerimaan, stok dan hitung fisik memakai izin domain. Rekonsiliasi memakai `reconciliation.write`. Investigasi memerlukan `case.investigate` untuk membuka kasus. Verifikasi barang rusak memerlukan `damage.verify` dan verifikasi fisik kasus supplier memakai `supplier.case.verify_physical`, dengan pemisahan pelaksana/pemeriksa. |
| Purchasing | `inbound.plan.write` untuk EXPECTED/COMMITMENT, `case.supplier_follow_up` untuk tindakan kasus, `supplier.disposition.decide` dan `supplier.return.manage` untuk keputusan/retur yang sah, serta `recommendation.respond` untuk tugas sendiri. |
| Management | `revision.approve`, `supplier.case.verify_evaluation`, `damage.oversight.read`, `recommendation.assign`, `recommendation.verify`, `kpi.config.propose` dan `kpi.config.approve` masing-masing dibatasi per gudang dan aksi. Oversight kerusakan hanya baca. `account.manage` membuka daftar akun, `account.reset` membuka lookup dan reset target, `scope.manage` untuk scope sesuai otoritas, `permission.manage` untuk grant, dan `audit.admin.read` membuka audit administratif. |
| Production | Referensi WO dan histori/notifikasi yang diproyeksikan sesuai izin. URL `/materials/coordination` memberi keadaan informatif jika dibuka langsung. Menu operasional permintaan koordinasi menunggu data, izin dan kontrak FR-50. |

Dashboard, shortcut, rujukan audit dan link notifikasi membuka route yang sesuai target dan izin saat ini. Expand/collapse sidebar memakai satu tujuan aktif terdekat. Rincian route tanpa menu sendiri tersedia pada inventaris halaman. [Inventaris halaman](FINAL_FRONTEND_PAGE_INVENTORY.md) · [Matriks RBAC](RBAC_DECISION_MATRIX.md)
