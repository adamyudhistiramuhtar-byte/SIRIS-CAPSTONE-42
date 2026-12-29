# Phase 14 · Finalisasi UI/UX dan integrasi antar-role

**Status `IMPLEMENTED_NOT_TESTED` untuk UJI.** Review source dan kontrak tidak menemukan penghambat implementasi wajib tambahan. Phase 15 dapat dijalankan setelah otorisasi terpisah. Semua pengujian frontend dan sistem pada fase ini **NOT RUN**.

## Entry dan freeze

| Acuan | Hasil |
| --- | --- |
| Kandidat | Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, worktree termasuk perubahan fase sebelumnya. |
| Entry frontend | Phase 10, 11, 12R dan 13R selesai statis. Fase 12 dan 13 awal mencatat gap yang sudah ditutup pada remediasi dan kelanjutan terkait. |
| Backend Phase 09R2 | `BACKEND_PASSED` untuk UJI. Node.js 22.24.0, PostgreSQL 16.6, 597 eksekusi berhasil, nol kegagalan dan skip wajib, audit runtime nol temuan. Migrasi 039, backup dan restore tercatat di gate 09R2. |
| Fingerprint sebelum | 298 path · `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. |
| Fingerprint sesudah | 298 path · `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Cakupan dan hash setiap file, kontrak dan referensi skema cocok. |
| Cakupan | V2 mencakup 24 UC, 50 FR, 20 NFR, 14 BR dan empat role operasional. Baseline awal 16 UC, 29 FR dan 14 NFR. UC-22 memakai target dan keterlambatan yang tersedia. Prioritas eksplisit ditunda sebagai scope opsional. |

[Master v2](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md>) · [Desain SIRIS](../../../design.md) · [Gate 09R2](BACKEND_GATE_REPORT.md#keputusan-phase-09r2) · [Freeze API](BACKEND_API_FREEZE.md#freeze-final-phase-09r2) · [Manifest](backend-paths.sha256) · [Kontrak](BACKEND_CONTRACT.json) · [Skema](DATABASE_SCHEMA_FREEZE.json) · [Matriks gate](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r2) · [Keputusan scope](DECISION_REGISTER.md#keputusan-scope-prioritas-uc-22)

## Halaman, route dan menu

**48 komponen halaman terpasang dan 64 route yang merender halaman.** Repositori memiliki 50 file halaman, termasuk dua komponen tanpa route aktif. Router mendeklarasikan 65 record termasuk AppShell. Login merupakan satu route pra-login. Lima route ID opsional mencakup tampilan daftar dan detail dalam satu record. Keempat dashboard memakai route yang sama dan proyeksi berbeda.

| Role | Route pascalogin sesuai izin | Route operasional | Komponen halaman unik pascalogin | Tujuan sidebar |
| --- | ---: | ---: | ---: | ---: |
| Warehouse | 32 | 30 | 25 | 20 |
| Purchasing | 28 | 26 | 26 | 18 |
| Management | 20 | 15 | 19 | 15 |
| Production | 7 | 4 | 7 | 4 |

Hitungan lintas role dapat bertumpang tindih. Route pascalogin mencakup keadaan ditolak dan tidak ditemukan, serta halaman bersyarat/granular. Kolom operasional mengecualikan dua keadaan tersebut, subarea administrasi, dan halaman informasi FR-50. Hitungan Management mencakup route yang tersedia ketika grant terkait dimiliki. [Inventaris route dan file](FINAL_FRONTEND_PAGE_INVENTORY.md) · [Menu per role dan izin](FINAL_ROLE_MENU_MATRIX.md)

## Perubahan implementasi

- Shell menampilkan nama dashboard menurut peran dan satu tujuan sidebar aktif yang paling spesifik. Detail verifikasi barang rusak dan histori berbasis kasus menandai menu induk yang tepat. Drawer mobile memisahkan fokus dari header dan konten di belakangnya, kembali ke pemicu saat ditutup, dan menutup ketika viewport kembali ke mode desktop. Navigation search, guard role/gudang, expiry, logout dan pemulihan izin memakai alur existing.
- Peringatan Pengiriman mempunyai nama sendiri di samping inbox Notifikasi. Referensi WO Production tetap tampil. URL informasi Koordinasi tetap dapat dibuka dalam scope sesuai, dengan status bersyarat. Menu operasional FR-50 menunggu dukungan kontrak dan persetujuan sumber.
- Daftar Pesanan Masuk mempertahankan filter yang diterapkan dalam query URL dan meneruskannya ke tautan kembali dari detail saat gudang cocok. Jenis tanggal terpisah dari filter as-of. Pagination melanjutkan cursor server dengan filter yang sama. Antrean kasus dan retur menyebut cakupan pencocokan pada halaman yang telah dimuat.
- Tabel bersama menyediakan judul, wilayah overflow yang dapat difokuskan, angka tabular, dan pengumuman loading. Riwayat kejadian inbound mendapat caption dan header baris. Filter tanggal menandai rentang salah dengan struktur error terkait field. Dialog konfirmasi dapat digulir pada layar pendek. Validasi responsive, fokus, kontras dan pembaca layar masuk rencana Phase 15.
- Dashboard menampilkan periode, sumber/freshness dan data belum tercatat. Istilah metrik supplier dan selisih stok diperjelas pada judul/label utama. Hasil impor memakai bahasa penyimpanan yang mencerminkan respons server, dengan tautan rekonsiliasi atau histori sesuai izin. Panel bukti Purchasing dan Warehouse memakai status finalisasi yang konsisten serta tetap tunduk pada kelayakan READY, target dan otorisasi.
- Peninjauan silang mengaitkan penerimaan dan histori, rekonsiliasi dan investigasi, laporan rusak → disposisi/retur → verifikasi/oversight, koreksi → persetujuan → revisi, serta evaluasi KPI → penugasan/hasil. Reviewer fisik kasus pemasok di Warehouse kini dapat membaca bukti pengajuan pada lane yang diizinkan sebelum memutuskan. Tautan notifikasi memakai target server serta proyeksi role yang tersedia. Aksi administratif tetap memakai grant per tindakan, termasuk lookup reset-only. [Alur antar-role](FINAL_CROSS_ROLE_WORKFLOWS.md)

## Berkas frontend Phase 14

| Area | Berkas relatif terhadap `apps/web/src` |
| --- | --- |
| Shell dan navigasi | `layouts/AppShell.vue`, `router/index.ts`, `shared/access/navigation.ts`, `pages/HomePage.vue` |
| Pola UI bersama dan impor | `components/patterns/{BusinessDateFilters,ConfirmDialog,ImportWorkflowPanel,TableSection}.vue` |
| Bukti, istilah bisnis dan metrik | `components/purchasing/WorkflowEvidencePanel.vue`, `components/warehouse/TargetEvidencePanel.vue`, `shared/display/{business,management,purchasing}.ts`, `pages/inventory/InventoryMetricsPage.vue` |
| Inbound, review Warehouse dan antrean Purchasing | `pages/inbound/InboundHistoryPage.vue`, `pages/warehouse/{WarehouseOrdersPage,WarehouseOrderDetailPage,WarehouseSupplierCasePage}.vue`, `shared/inbound/inbound-history.ts`, `pages/purchasing/{PurchasingCasesPage,PurchasingDamagePage}.vue` |

## Cakupan dan batas

- Semua 24 UC terhubung ke route, izin, aksi, data, FR dan kontrak yang berlaku. UC-16 tetap tertanam dalam alur impor. FR-29/30 ditangani tooling internal dan masuk rencana verifikasi. FR-46 bergantung cakupan data movement. FR-50 menunggu scope dan data/kontrak yang sah.
- Tanggal pesanan, kontak, waktu retur, mutu/denominator KPI, saldo minimum, tujuan barang keluar, kebutuhan WO serta angka risiko hanya mengikuti sumber yang sah. Bukti stok dan data operasi rinci mengikuti izin yang sesuai. Null dibedakan dari nol dan data yang belum dapat dihitung. Data, SOP, fit-gap, ACTUAL dan klaim nilai bisnis mitra memerlukan bukti tersendiri. Phase 14 menginspeksi desain dan source tanpa mengukur dampak atau kepatuhan WCAG.
- Target 14 BR ditelusuri ke keluarga aturan v2. BR-14 dirujuk eksplisit. Redaksi resmi per nomor BR-01–13 tetap `SOURCE_REQUIRED` sesuai baseline. Matriks Phase 15 memisahkan kesiapan teknis UJI, sumber kondisional, validasi stakeholder dan ACTUAL.
- Tidak ada implementasi wajib yang dinilai terblokir pada cakupan backend UJI yang disetujui. Freeze tetap berlaku. Semua tes, build, lint, typecheck, browser, screenshot, accessibility testing, server, verifikasi API runtime, migrasi dan seed **NOT RUN**.

## Artefak handoff Phase 15

- [FINAL_FRONTEND_PAGE_INVENTORY.md](FINAL_FRONTEND_PAGE_INVENTORY.md) · route, komponen, menus, form, modal, drawer, aksi, API dan status.
- [FINAL_ROLE_MENU_MATRIX.md](FINAL_ROLE_MENU_MATRIX.md) · susunan menu aktual dan syarat izin.
- [FINAL_UI_UC_TRACEABILITY.md](FINAL_UI_UC_TRACEABILITY.md) · pemetaan 24 UC dan FR yang berlaku.
- [FINAL_CROSS_ROLE_WORKFLOWS.md](FINAL_CROSS_ROLE_WORKFLOWS.md) · enam alur bisnis, hubungan objek dan batas peran.
- [FINAL_UI_BUSINESS_VALUE.md](FINAL_UI_BUSINESS_VALUE.md) · masalah, input, proses, output, aksi dan bukti yang perlu dikumpulkan.
- [PHASE_15_TEST_MATRIX.md](PHASE_15_TEST_MATRIX.md) · skenario UJI, FR, NFR, BR dan kebutuhan sumber/stakeholder, semuanya belum dieksekusi.
- [FINAL_SCREENSHOT_CAPTURE_PLAN.md](FINAL_SCREENSHOT_CAPTURE_PLAN.md) · tangkapan setiap route per role yang sesuai dan keadaan penting, seluruhnya belum diambil.

Phase 14 berhenti pada implementasi statis. Phase 15 siap setelah otorisasi untuk menjalankan full-system gate pada kandidat yang sama.
