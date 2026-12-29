# Phase 12R · Penyelesaian frontend Purchasing dan Production

**Status UJI `IMPLEMENTED_NOT_TESTED`. Pengujian `NOT RUN`.** Integrasi frontend untuk koreksi committed dan bukti privat Phase 09R selesai secara statis. Tidak ada penghambat wajib yang tersisa dari review sumber. Kelanjutan Phase 13 siap setelah otorisasi terpisah. [Riwayat Phase 12](PHASE_12_LEDGER.md)

## Baseline dan freeze

| Pemeriksaan | Bukti |
| --- | --- |
| Branch dan kandidat | `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, worktree termasuk pekerjaan fase sebelumnya |
| Fingerprint sebelum dan sesudah | 294 path · `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc` |
| Verifikasi statis | Daftar path Git tracked dan untracked non-ignored dalam scope freeze, hash tiap path dibandingkan dengan `/private/tmp/siris-phase09r.GfWg3abL/run2/backend-paths.sha256` dan hash agregat cocok dengan manifest Phase 09R. |
| Cakupan | Baseline awal 16 UC, 29 FR, 14 NFR. Pekerjaan mengikuti v2 dengan 24 UC, 50 FR, 20 NFR, dan 14 BR. |
| Bukti backend yang dipakai | Phase 09R `BACKEND_PASSED` untuk UJI. Node.js 22.24.0, PostgreSQL 16.6, 596 eksekusi tes backend, nol kegagalan dan skip wajib, dan nol temuan audit runtime. Migrasi 038 dan restore sudah diverifikasi pada fase backend. |

Dokumen master, ledger Phase 09R–12, gate report, kontrak API dan skema, traceability 24 UC, matriks gate dan RBAC menjadi rujukan. Prefix API `/api/v1` ditangani API client existing. [Master v2](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md>) · [Gate 09R](BACKEND_GATE_REPORT.md#keputusan-phase-09r) · [Freeze API](BACKEND_API_FREEZE.md#freeze-final-phase-09r) · [Kontrak](BACKEND_CONTRACT.json) · [Skema](DATABASE_SCHEMA_FREEZE.json) · [Matriks gate](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r) · [RBAC](RBAC_DECISION_MATRIX.md#otorisasi-bukti-dan-koreksi-phase-09r)

## Inventaris dan traceability Purchasing

Path API berikut relatif ke `/api/v1`. Role di tabel adalah Purchasing, dengan gudang aktif dan UJI. Aksi juga tunduk pada izin dan eligibilitas objek server.

| Menu dan halaman yang dipertahankan | UC dan FR v2 | API dan keluaran |
| --- | --- | --- |
| Dashboard `/` | UC-04/08/17/19–22 · FR-04/08/24/31–40/44/47 | `GET /dashboard`, `GET /inbound/orders`, `GET /corrections?view=owner&state=REQUESTED`. Periode WIB dan supplier, prioritas pesanan terbuka terlambat dan penerimaan final terlambat/kurang/lebih, kasus terbuka, tugas sendiri dan pengajuan menunggu review. Pintasan ke antrean keputusan disposisi dan retur terbuka. KPI menampilkan basis, pembilang/penyebut yang tersedia, freshness, dan pembanding periode sebelumnya dengan durasi sama dari API. Grafik tetap di dashboard. |
| Monitoring Pengiriman `/inbound/orders`, `/inbound/orders/:id`, `/inbound/exceptions`, `/inbound/history`, `/inbound/notices` | UC-01/02/04/05/07/17/19 · FR-01/02/04/06/07/24/31/35/45/49 | `GET /inbound/{orders,orders/:id,exceptions,history,notifications}`. PO/material/supplier, tanggal kebutuhan, order jika ada, janji awal dan efektif, penerimaan dan inspeksi, histori, penyimpangan final dan akses koreksi. Tautan dashboard membawa gudang, status, jenis tanggal, periode dan supplier. |
| Impor Pesanan dan Janji `/inbound/import-reference`, `/inbound/import-commitment` | UC-01/02/16/17 · FR-01/02/09–12/31/32 | `GET/POST /imports`, validasi, preview, recovery, commit, cancellation, issues. Unggah EXPECTED/COMMITMENT, staging, periksa isu, acknowledge warning, commit atau pulihkan. Mode pengganti koreksi membawa basis dan menahan commit biasa. |
| Koreksi Data `/purchasing/corrections`, `/new`, `/:id` | UC-17 · FR-21/24/31/32 | `GET /inbound/history`, `GET /corrections/sources/:batchId/rows/:rowId`, preview impor, `POST /corrections`, owner list/detail dan cancellation. History/view menampilkan keputusan Management dan status recompute dari server. |
| Tindak Lanjut Supplier `/purchasing/supplier-cases`, `/new`, `/:id` | UC-04/07/19 · FR-04/07/21/24/35/36 | `GET/POST /supplier-cases`, `GET /supplier-cases/:id`, `POST /supplier-cases/:id/actions`, scoped evidence dan pembacaan inbound/damage. Antrean, PIC, komunikasi dan konfirmasi, investigasi, penyelesaian, bukti dan hasil verifikasi. |
| Penanganan Barang Bermasalah `/purchasing/damage-reports`, `/:id` | UC-18/19/20/24 · FR-24/33–37/45 | `GET /damage-reports` dan detail, `POST /damage-reports/:id/dispositions`, detail pesanan, riwayat penerimaan, kasus dan scoped evidence. Tampilkan laporan Warehouse, kuantitas/UOM, kondisi, hasil fisik dan versi keputusan. |
| Retur Barang `/purchasing/returns`, `/:id` | UC-20/21/24 · FR-24/34/37/38 | `GET /damage-reports` dan detail, kasus, pesanan, scoped evidence, `POST /damage-reports/:id/return` dan `/return/:returnId/actions`. Antrean retur nyata dan disposisi RETURN yang menunggu referensi. Tampilkan bukti, progres dan histori tindakan yang diproyeksikan. |
| Data Supplier `/purchasing/suppliers` | UC-07/08/19 pendukung · FR-07/08/24/35/36 | `GET /inbound/orders`. Identitas supplier dari pesanan yang terlihat, tautan scoped ke pesanan dan metrik. |
| Kinerja Supplier `/inbound/metrics`, `/purchasing/scorecards` | UC-08 · FR-08/24/44 | `GET /inbound/metrics`, `GET /analytics/scorecards`. Metrik dan populasi, pengecualian, pemenuhan per UOM, periode dan scorecard berizin dengan versi kebijakan, kategori dan rank bila sah. |
| Penugasan `/purchasing/recommendations`, `/:id` | UC-22 · FR-21/24/39/40 | `GET /recommendations` dan detail, `POST /recommendations/:id/actions`, scoped evidence. Daftar tugas sendiri dengan instruksi, target, sumber dan indikator lewat target dari server. Pengerjaan dan hasil, bukti, review, alasan pengembalian dan riwayat. |
| Notifikasi `/notifications` dan Riwayat Aktivitas `/audit` | UC-05/15/17/19–22 · FR-06/21/24/31/35–40/49 | `GET /notifications`, `POST /notifications/:id/read`, `GET /audit/events`. Tautan scoped ke koreksi, kasus, laporan, retur dan tugas. Audit memakai proyeksi role, filter yang didukung dan pagination. |
| Referensi WO `/materials/work-orders` | UC-06 · FR-05/24/28 | `GET /materials/work-orders` dan tautan ke `GET /inbound/orders` bila diberi izin. |

## Detail kontrak yang dihubungkan

- **UC-17.** Kandidat dipilih dari histori sumber milik akun atau tautan batch/pesanan. GET basis committed memverifikasi baris, tipe, gudang, versi aktif, dan fingerprint yang kemudian dikirim langsung pada POST `/corrections`. EXPECTED mengisi tanggal rilis yang kosong. COMMITMENT mengusulkan event CHANGE baru untuk janji terbaru. Nilai usulan dimasukkan pada satu baris berkas pengganti yang diunggah melalui impor existing. Berkas tersebut juga menjadi bukti melalui `evidence_reference` yang harus sama dengan referensi batch pengganti. Preview dan layar perbandingan menampilkan nilai, alasan serta kelayakan. EXPECTED dapat memerlukan validasi ulang dalam konteks koreksi oleh server. Konflik dan kedaluwarsa meminta pengguna memuat basis/preview ulang, memeriksa ulang perbandingan, atau memilih versi aktif. Detail owner menampilkan versi, pembatalan yang diizinkan, keputusan, dan recompute. `POST /corrections/:id/review` tetap untuk Management independen.
- **UC-19.** `case.supplier_follow_up` dan `available_actions` membatasi catat komunikasi, referensi konfirmasi, dan `SUBMIT_REVIEW`. Resolusi setelah `IN_RESOLUTION` memerlukan minimal satu bukti READY serta jenis review fisik Warehouse atau evaluasi Management. Komunikasi eksternal dicatat lewat `CONTACT` dan dapat diberi bukti opsional. Riwayat menampilkan hasil reviewer dari API.
- **UC-20.** `supplier.disposition.decide` dan `available_actions.decide` menjadi syarat. Pilihan `RETURN`, `SEPARATE_STORAGE`, `REPLACEMENT` dan `ADDITION` dikirim bersama versi laporan, jumlah/satuan, alasan, referensi konfirmasi, bukti dan target waktu opsional. Purchasing membaca hasil Warehouse UC-24.
- **UC-21.** `supplier.return.manage` dan penanggung jawab kasus mengizinkan pencatatan referensi ERP pada keputusan RETURN aktif, lalu `SENT` dari `APPROVED`, `CONFIRMED` dari `SENT`, dan `CLOSED` saat versi retur sudah `VERIFIED` serta server mengizinkan penutupan. Versi laporan dipakai saat mencatat referensi awal. Versi retur dipakai pada transisi berikutnya. Bukti ditargetkan ke kasus damage yang sama. Status dan versi berasal dari respons server.
- **UC-22.** `recommendation.respond` hanya untuk assignee. `START` berlaku pada OPEN atau RETURNED. `SUBMIT_RESOLUTION` berlaku pada IN_PROGRESS dengan catatan, versi, dan bukti READY untuk penugasan tersebut. Riwayat ASSIGN memberi tanggal penugasan. Keterangan Management dan versi hasil yang diperiksa berasal dari aksi VERIFY atau RETURN. Aksi review dan assignment Management mengikuti Phase 13.
- **Panel bukti privat bersama.** `GET/POST /workflow/evidence`, `GET /workflow/evidence/:evidenceId` dan `GET /workflow/evidence/:evidenceId/content` memakai gudang, UJI dan tepat satu target `case_id` atau `recommendation_id`. Upload multipart menggunakan satu PDF/JPEG/PNG hingga 5 MiB melalui CSRF dan idempotensi. UI menampilkan pengiriman, pending finalisasi, READY dan FAILED serta pemeriksaan ulang status. Pemilihan dan lepas pilihan bekerja untuk READY dan lingkup aktif. Unduhan membaca blob dari endpoint berizin. Retry yang belum terkonfirmasi memakai payload dan kunci yang sama. Pergantian scope atau pelepasan komponen membatalkan dan mengabaikan respons lama. Tampilan persentase transfer tidak tersedia pada transport fetch saat ini.

## Inventaris dan traceability Production

| Menu dan halaman | UC dan FR v2 | Keluaran |
| --- | --- | --- |
| Beranda `/` | UC-06 · FR-05/24/28/47 | `GET /dashboard` untuk periode pencatatan dan material, ringkasan jumlah referensi WO, jumlah tertaut ke pesanan dan waktu sumber terakhir. Tampilkan status kosong dan tautan ke WO/notifikasi. |
| Kebutuhan Material WO `/materials/work-orders` | UC-06 · FR-05/24/28 | `GET /materials/work-orders`, baca saja. Filter referensi WO, SKU dan sumber inbound, cursor, tanggal pencatatan, jumlah, satuan dan status sumber yang ada. Hubungan inbound ditampilkan sebagai referensi pada role Production. |
| Notifikasi `/notifications` dan Riwayat Aktivitas `/audit` | UC-05/06/15 · FR-06/21/24/49 | `GET /notifications`, status baca melalui `POST /notifications/:id/read`, dan `GET /audit/events`. Navigasi notifikasi WO menandai referensi pada daftar yang dimuat. |
| Koordinasi Informasi `/materials/coordination` | UC-06 · FR-50 bersyarat | Status ketersediaan dan pintasan ke daftar WO serta notifikasi. Workflow koordinasi bergantung pada persetujuan scope dan dukungan kontrak. |

## Standar UI, RBAC dan batas data

- Judul tabel terhubung lewat `TableSection` atau penamaan semantik existing. Header kolom memakai `thead` dan `th scope="col"`. Kolom pengenal baris yang sesuai memakai `th scope="row"`. Nilai tanggal dan kuantitas memakai formatter bersama serta satuan sumber.
- Filter inbound memakai field API yang didukung, sedangkan gudang dipilih melalui session shell. Kasus dipaginasi server, lalu barang, pemasok, dan PO dicocokkan pada halaman dengan pesanan sumber yang sah. Antrean retur memakai halaman laporan dan detail retur terkait karena belum ada endpoint daftar retur tersendiri. Hasil parsial dan lanjut halaman disebutkan pada UI.
- Tanggal pemesanan, cakupan mutasi, tujuan barang keluar, stok minimum, kontak pemasok dan metrik kualitas/ketersediaan hanya dapat ditampilkan bila sumber sah tersedia. Direktori supplier saat ini merupakan proyeksi identitas dari pesanan scoped. Pembanding KPI memakai nilai dan populasi dari API. Indikator tanpa basis tetap tidak tersedia.
- Detail retur memproyeksikan status, versi, kuantitas dan referensi resmi. Tanggal kirim dan konfirmasi untuk setiap tahap serta histori status lengkap belum diproyeksikan. Histori yang ditampilkan adalah tindakan kasus tertaut dan hasil Warehouse. Tugas memakai target dan flag overdue dari server. Field prioritas tersendiri tidak diproyeksikan.
- Sumber WO belum menyediakan tanggal kebutuhan, saldo tersedia, status penerimaan rinci untuk Production, filter periode pada daftar, atau koordinasi FR-50. Tanggal pencatatan dan relasi inbound yang ada ditampilkan. Risiko produksi memerlukan sumber tambahan.
- Aksi memakai role dan izin scoped existing. Guard frontend melengkapi pemeriksaan server. Warehouse tetap menjalankan rekonsiliasi, pencatatan damage dan verifikasi fisik. Management tetap menjadi reviewer independen. Production membaca data bisnis yang diproyeksikan dan dapat menandai notifikasi miliknya telah dibaca. Scope penerimaan ini hanya UJI backend sebelumnya dan implementasi statis frontend saat ini.

## Berkas yang diubah

| Area | Berkas relatif ke `apps/web/src` |
| --- | --- |
| Panel dan alur Purchasing | `components/purchasing/{WorkflowEvidencePanel,PurchasingDamageActions,PurchasingDashboardDetails}.vue` |
| Purchasing | `pages/purchasing/{PurchasingCorrectionNewPage,PurchasingCasesPage,PurchasingCaseDetailPage,PurchasingDamagePage,PurchasingRecommendationDetailPage}.vue` |
| Dashboard, impor dan halaman bersama | `pages/HomePage.vue`, `components/patterns/ImportWorkflowPanel.vue`, `pages/warehouse/{WarehouseDamageDetailPage,WarehouseOrderDetailPage,WarehouseOrdersPage}.vue`, `pages/materials/WorkOrdersPage.vue` |
| Proyeksi API, scope request dan label | `shared/api/{purchasing-contracts,purchasing-read,warehouse-contracts}.ts`, `shared/composables/{useScopedCursorList,useWarehouseMutation}.ts`, `shared/display/purchasing.ts` |

Dokumen Phase 12 dan Phase 12R mencatat status sebelum dan sesudah integrasi. Pemeriksaan Phase 12R mencakup 42 pasangan metode/jalur terhadap 98 route beku, payload, route/izin, semantik header, diff whitespace, hash kontrak/skema, dan fingerprint backend. Tes, build, lint, typecheck, browser, server, migrasi, seed, serta verifikasi runtime API **NOT RUN**. Hentikan pekerjaan di Phase 12R. Phase 15 tetap menjadi tahap verifikasi frontend dan end-to-end.
