# SIRIS — Verifikasi integrasi sistem Phase 11

Rujukan adalah [kontrak API v1](SIRIS_BACKEND_API_CONTRACT.md), [matriks backend dan guard database](SIRIS_PHASE_7_TRACEABILITY.md), [keputusan terbuka dan register KPI](SIRIS_BACKEND_FINALIZATION_REPORT.md#register-kpi-dan-keputusan-terbuka), [PRD DOC-03](../../development-docs/03_PRODUCT_REQUIREMENTS_DOCUMENT.md), [SRS DOC-04](../../development-docs/04_SOFTWARE_REQUIREMENTS_SPECIFICATION.md), dan [perilaku bisnis DOC-05](../../development-docs/05_BUSINESS_RULES_RBAC.md). `/areas/siris.md` belum ditemukan.

## Baseline dan investigasi cleanup

Baseline yang dijalankan ulang menghasilkan 681 unit lulus, terdiri dari 278 web dan 403 API. Suite PostgreSQL baseline menghasilkan 82 lulus. Phase 10 sebelumnya mencatat satu kegagalan `hanya system worker menghapus yatim global yang berusia lebih dari 24 jam`. Keluaran berisi dua audit SUCCESS dengan korelasi yang sama. Baris tambahan memiliki warehouse, sedangkan klaim yatim yang diharapkan memiliki scope global.

Sejumlah suite menggunakan direktori storage berbeda sementara `evidence_cleanup_claims` berada di database yang sama. `cleanupEvidence` membaca semua klaim yang belum selesai untuk worker global. Saat fixture lain meninggalkan klaim `UNOBSERVED` dari rotasi staging, storage root yang salah membaca hasil “objek tidak ditemukan”. Penyelesaian klaim menulis audit tambahan meskipun hitungan file yang terhapus tetap satu. Pengujian ulang dengan klaim berbeda yang dibuat sebelum sweep memunculkan assertion yang sama secara deterministik.

Fixture cleanup sekarang memperoleh schema klaim tersendiri per root pada database disposable. Tabel fixture memakai constraint, indeks, foreign key dan role runtime. Tes mempertahankan assertion satu audit global dan menambahkan pemeriksaan bahwa klaim di root lain tetap outstanding. File lama memakai margin 25 jam, file baru tetap terlindungi, dan acknowledgement yang hilang masih diuji pada transaksi nyata. Worker, policy 24 jam, lock, lease, fencing, dan API produksi menggunakan implementasi yang sama. [Tes cleanup](../../tests/integration/evidence-cleanup.postgres.test.ts)

## Verifikasi browser 16 UC

Evidence browser menggunakan [suite Playwright](../../apps/web/tests/backend-v1.smoke.mjs) dengan Vite, HTTP API Express aktual, PostgreSQL disposable dan private storage. Nomor `B11-xx` adalah ID pengujian. Referensi test dan detail implementasi backend mengikuti [matriks Phase 7](SIRIS_PHASE_7_TRACEABILITY.md). Semua endpoint berawalan `/api/v1`.

| ID | UC, tujuan, modul web | Prasyarat dan tindakan | Bukti API dan hasil yang diverifikasi UI/persistence | Batas bisnis |
|---|---|---|---|---|
| B11-01 | UC-01 · EXPECTED · ImportWorkflowPanel | Purchasing, gudang A, XLSX dengan dua referensi | Staging 201, preview VALID, commit 200, status COMMITTED dan requested date tetap | Grain sumber produksi belum disahkan |
| B11-02 | UC-02 · Komitmen · ImportWorkflowPanel | Referensi inbound ada. Impor INITIAL dan CHANGE dalam dua XLSX | Dua promised date terpisah di histori dan tabel `commitment_events` | Otoritas janji ACTUAL belum disahkan |
| B11-03 | UC-03 · Receiving · ImportWorkflowPanel | Warehouse memilih inbound, impor penerimaan, koreksi, penutup, lalu ajukan mutasi biasa | OPEN 40/100, sisa 60, koreksi 8→10, FINAL SHORT; preview post-FINAL ditolak | Koreksi setelah FINAL dan bukti fisik tetap terbuka |
| B11-04 | UC-04 · Exception · InboundExceptionsPage | Buka dari dashboard setelah closing | Total distinct dari `GET /inbound/exceptions`, exception waktu tetap terpisah dari kuantitas tidak sebanding | Tenggat berbasis penutupan administratif UJI |
| B11-05 | UC-05 · Notifikasi · InboundNoticesPage | Terapkan kategori keterlambatan dengan keyboard | Filter menuju API dan tautan menggunakan inbound dan tanggal evaluasi yang sesuai | Proyeksi baca, status baca persisten belum tersedia |
| B11-06 | UC-06 · WO · WorkOrdersPage | Purchasing pada viewport mobile, muat halaman lanjut dan filter referensi serta material | Cursor aktual, 30 PCS, ACTUAL unavailable | Kebutuhan material tersedia sebagai catatan |
| B11-07 | UC-07 · Histori · InboundHistoryPage | Buka inbound dari exception dan ubah tanggal evaluasi | Referensi koreksi dan 8 KG sebelum koreksi tetap terlihat. Cursor lintas scope ditolak | Histori live berdasarkan kejadian |
| B11-08 | UC-08 · Supplier KPI · SupplierMetricsPage | Purchasing setelah penutupan | Metrik fisik belum tersedia dan backlog tetap ditampilkan | OTD-R, OTD-C, S-LEAD source-blocked |
| B11-09 | UC-09 · STOCK · ImportWorkflowPanel | Warehouse, cutoff bersama, XLSX dan CSV pada fixture terpisah | QTY AKHIR 10, QTY TERSEDIA 7, normalisasi identik, revisi stale perlu pemulihan, batch committed | Basis dan revisi sumber ACTUAL terbuka |
| B11-10 | UC-10 · COUNT · ImportWorkflowPanel | Warehouse, XLSX, populasi belum dideklarasikan | Counted zero tampil 0 dan uncounted tampil belum dihitung. Commit persisted | Populasi COUNT resmi terbuka |
| B11-11 | UC-11 · Evidence · EvidenceArchivePage | Warehouse dan baris STOCK, PNG valid, gangguan finalisasi terkontrol | HTTP 202, pending dan unduh ditolak, worker retry, READY, checksum unduhan cocok, satu audit sukses | Storage produksi, retensi, dan scanning terbuka |
| B11-12 | UC-12 · Rekonsiliasi · ReconciliationPreviewPage | STOCK dan COUNT sebanding, cutoff terbaru tidak lengkap | Fallback eksplisit, POST memakai kedua ID dan fingerprint; klik ganda menghasilkan satu run | Basis ACTUAL terbuka |
| B11-13 | UC-13 · Histori run · ReconciliationHistoryPage | Buka run tersimpan melalui tautan lalu revisi STOCK | Detail dari ID yang tepat, status superseded dan nilai historis tetap tersedia | Run historis mengikuti provenance yang tersedia |
| B11-14 | UC-14 · Inventory KPI · InventoryMetricsPage | Buka metrik dari run yang eligible | Net 0 KG, absolut 10 KG, dua material berselisih, PCS terpisah. I-COVER unavailable. Run lama keluar dari pilihan kanonik | I-COVER membutuhkan declared population |
| B11-15 | UC-15 · Audit sumber · AuditEventsPage dan AuditLineagePanel | Warehouse, telusuri batch EXPECTED dan run | Event commit, source row dan inbound; dua input STOCK/COUNT dan tautan bukti | Provenance legacy bisa unknown |
| B11-16 | UC-16 · Validasi internal · ImportWorkflowPanel | Periksa format, duplikat, 110 warning, preview stale dan respons commit putus | Input invalid tidak committed, missing acknowledgement ditolak, revisi baru ditinjau, retry memakai key dan hasil yang sama | Validasi mengikuti kontrak sumber UJI |

Register SRS menyebut 29 FR dan 14 NFR sebagai slot administratif **SOURCE REQUIRED**. ID asli, acceptance criteria formal, dan threshold NFR belum tersedia. Keterlacakan 16 UC mengacu pada aturan bisnis terdokumentasi dan evidence teknis. Persetujuan stakeholder dicatat melalui [skenario UAT](SIRIS_PHASE_11_UAT.md).

## Hasil pengujian aktual

Node.js 24.21.0, npm 11.19.0, PostgreSQL 18.6 lokal, Chrome 159 headless, dan Vite. Runner membuat cluster, database `siris_ci`, akun UJI dan private storage disposable. PostgreSQL 16.6 adalah target CI terdokumentasi. Bukti lokal memakai 18.6.

| Perintah | Exit dan hasil |
|---|---|
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --reporter=dot` | Exit 0. 278 web dan 403 API lulus. 0 gagal, 0 skip. |
| `SIRIS_CLEANUP_RUNS=8 bash scripts/test-backend-release.sh cleanup` | Exit 0. Delapan eksekusi berurutan, masing-masing 2 lulus. Reproduksi deterministik sebelum perbaikan exit 1 dengan 1 gagal dan 1 lulus. |
| `bash scripts/test-backend-release.sh opt-in` | Exit 0. 82 lulus, 0 gagal, 0 skip. Termasuk semua 12 opt-in migration tests dan tes cleanup yang juga dijalankan terpisah. |
| `bash scripts/test-backend-release.sh restore` | Exit 0. Satu tes dipilih dan lulus, 13 di luar filter. Restore pada target kedua memeriksa 13 tabel, 89 PK/FK, hasil API, lineage, idempotency replay dan file evidence. |
| `bash scripts/test-backend-release.sh runtime` | Exit 0. Dua skenario proses lulus. Health/readiness, SIGTERM, terminasi worker, pelepasan koneksi, konflik port dan gagal koneksi DB diperiksa. |
| `env SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' bash scripts/test-backend-release.sh frontend` | Exit 0 pada dua cluster disposable yang berbeda. Run pertama juga menggunakan `SIRIS_UAT_EXPORT_DIR` untuk menghasilkan dataset demo. |
| `npm run lint` | Exit 0. 95 peringatan format Vue pada revisi working tree yang diperiksa. Peringatan berada di berkas di luar perubahan Phase 11. |
| `npm run typecheck` | Exit 0 pada contracts, API dan web. |
| `npm run build` dan `git diff --check` | Exit 0. Build memproduksi bundle web dan output kompilasi backend. |
| `python3 scripts/check_repository.py --tracked` | Exit 1. Ada 15 temuan tata kelola working tree, yaitu referensi berkas yang belum tracked atau sedang dipindah. Pemeriksaan tidak melaporkan pola rahasia. |

Migrasi 001–023 berhasil pada cluster baru dan checkpoint upgrade 018–023 mempertahankan fakta sintetis. Rerun runner adalah no-op untuk migrasi yang sudah tercatat. Hasil preflight setelah suite merefleksikan data sintetis yang sengaja memasukkan basis yang belum diketahui dan referensi legacy yang tidak lengkap. Pemeriksaan ini belum mencakup shared database. Fitur runtime/API, test opt-in, dan restore menggunakan PostgreSQL nyata. Hasil pengulangan memiliki cakupan yang tumpang tindih dengan suite utama.

## Perubahan dan batas penerimaan

| Area | Berkas dan hasil |
|---|---|
| Keyboard pada dialog commit | Fokus awal menuju Batal. Tab dan Shift+Tab tetap di dalam dialog. Escape menutup dan fokus kembali ke tombol pembuka. Tombol commit bertahan selama loading dengan aksi disabled. [ConfirmDialog](../../apps/web/src/components/patterns/ConfirmDialog.vue), [ImportWorkflowPanel](../../apps/web/src/components/patterns/ImportWorkflowPanel.vue) |
| Cleanup dan fixture import | Storage root mendapatkan schema klaim terisolasi pada tes. Builder XLSX sintetis dipakai oleh browser dan integrasi tabular. [Cleanup](../../tests/integration/evidence-cleanup.postgres.test.ts), [runner](../../scripts/test-backend-release.sh), [tes XLSX](../../tests/integration/tabular-import.postgres.test.ts), [builder](../../tests/fixtures/synthetic-xlsx.mjs) |
| Acceptance browser | Pengujian memakai HTTP dan PostgreSQL aktual. Pengendali gangguan worker hanya diload child process tes dan file gate berada di storage UJI. [Suite Chrome](../../apps/web/tests/backend-v1.smoke.mjs), [hook UJI](../../apps/web/tests/evidence-finalization.test-hook.mjs) |
| Data dan persetujuan | Grain sumber ACTUAL, otoritas koreksi setelah FINAL, definisi physical delivery, populasi COUNT, batch ownership, dan key lintas gudang tetap mengikuti [register keputusan](SIRIS_BACKEND_FINALIZATION_REPORT.md#register-kpi-dan-keputusan-terbuka). |
| Keamanan rilis | Revocation dan rotation perlu bukti pemilik. Storage produksi, retensi, malware scanning, backup operasional, shared DB dan otorisasi ACTUAL masih terbuka. Hasil scan tracked memiliki batas cakupan dan belum menutup gate. |

Untuk UAT gunakan [panduan dan skenario](SIRIS_PHASE_11_UAT.md). Kolom hasil pengamat dan persetujuan tetap terbuka untuk stakeholder. API v1 memakai kontrak yang dibekukan pada Phase 7.

## Acceptance browser, XLSX, evidence dan hasil bisnis

Semua B11-01–B11-16 memiliki status **lulus browser UJI** untuk skenario per tabel. Purchasing, Warehouse, Production dan Management login dengan akun terpisah. Suite memeriksa akses langsung, warehouse yang ditarik izinnya, cursor lintas gudang, unauthorized replay, error ACTUAL sesuai endpoint, late response dari gudang sebelumnya, dan redirect setelah sesi dicabut. Run pengembangan sebelumnya menemukan assertion yang menangkap respons daftar awal sebelum filter atau pagination aktif. Final suite menunggu respons dengan parameter yang diminta dan menunggu daftar notifikasi selesai dimuat sebelum memulai aksi keyboard. [Suite browser](../../apps/web/tests/backend-v1.smoke.mjs)

Kelima jenis impor melewati upload workbook XLSX yang dihasilkan, preview dan commit pada browser. Fixture menguji skala desimal, tanggal, referensi material, missing header, duplikat, format tidak didukung, 110 warning dan acknowledgment wajib. STOCK dalam XLSX dan CSV menghasilkan baris persisten yang sama pada dua fixture gudang. COUNT membedakan nol dan nilai NULL. Bentuk workbook teruji memakai worksheet pertama dan mengikuti parser yang ada.

Evidence benar-benar mengembalikan HTTP 202 dan menyimpan `PENDING_FINALIZE`. UI menunjukkan menunggu finalisasi, tombol unduh nonaktif, dan API menolak unduhan dini dengan `EVIDENCE_NOT_READY`. Hook storage UJI memicu satu kegagalan sebelum worker melakukan retry. Database mencatat dua upaya, satu evidence READY dan satu audit sukses. Byte hasil unduh mempunyai checksum SHA-256 yang sama dengan upload dan metadata. Tes komponen melengkapi bukti untuk FAILED, pembatalan polling ketika scope berubah, unmount dan batas polling. Skenario pencabutan sesi dan pergantian gudang juga diuji pada browser di luar upload yang sedang pending. Pergantian aktif ke ACTUAL belum tersedia. [Tes komponen evidence](../../apps/web/src/tests/EvidenceArchivePage.spec.ts)

| Golden case | Bukti UI, API dan database yang diperiksa |
|---|---|
| A · Koreksi | Histori menampilkan 10 KG setelah penggantian dan 8 KG sebelum koreksi. Referensi receipt asal tetap terlihat. |
| B · Parsial | Inbound kedua tetap OPEN dengan 40 dari 100 L dan sisa 60 L. Inbound pertama menjadi FINAL dengan SHORT setelah penutupan. |
| C · Exception independen | Fixture legacy sintetis mempunyai penerimaan beda UOM. API menilai kuantitas `NOT_COMPARABLE` dan UI tetap menampilkan keterlambatan berdasarkan penutupan. Impor baru dengan UOM tersebut ditolak. |
| D · Selisih inventory | SQL mengonfirmasi −5 dan +5 KG. UI menampilkan net 0 KG, absolut 10 KG, dua material berselisih, dan memisahkan PCS. |
| E · Populasi COUNT | I-COVER menyampaikan keterbatasan karena populasi planned belum dideklarasikan. |
| F · Physical delivery | Riwayat menyebut waktu fisik belum terverifikasi. Supplier KPI menampilkan nilai belum tersedia dan mempertahankan informasi backlog. |
| G · Revisi sumber | Disimpan satu run. Setelah STOCK versi kedua diimpor, detail tetap memiliki variance asli dan menandai `SUPERSEDED_SOURCE`. API menandai run lama keluar dari pilihan metrik kanonik. |

Verifikasi representatif mencakup 390, 768, 1280 dan 1440 px pada kebutuhan WO tanpa overflow dokumen. Filter dapat dipakai lewat keyboard. Label, status teks, aksi unduh, fokus awal dialog, containment Tab, Escape, dan pemulihan fokus diuji. Kontras label WO terhadap latar terukur 13,90:1. Cakupan ini terbatas pada layar, kontrol, dan viewport yang diuji. Audit WCAG menyeluruh masih belum dilakukan.

## Pengukuran lokal

Run Chrome pertama yang lulus memakai 15 batch persisten, 112 inbound, 52 baris kebutuhan WO dan satu run. API RSS pada akhir run sekitar 133 MiB. Angka merupakan satu observasi loopback. Waktu HTTP dihitung hingga body diterima. Waktu evidence hingga READY mencakup jeda retry worker dan polling UI.

| Operasi | Pengukuran |
|---|---:|
| Staging XLSX | 3–16 ms |
| Pembacaan preview lima jenis impor | 3–5 ms |
| Commit impor | 4–33 ms |
| Preview dan POST rekonsiliasi | 7 ms dan 10 ms |
| Filter notifikasi dan WO | 3 ms masing-masing |
| Lineage run | 28 ms |
| Evidence diterima dan tampil READY setelah retry | 20 ms dan 4.406 ms |

Threshold NFR, ukuran data operasional, dan RPO/RTO perlu konfirmasi sumber resmi. Pengukuran kapasitas, beban kontinu dan resource peak belum dilakukan.

## Klasifikasi rilis

| Area | Status | Cakupan |
|---|---|---|
| A · Backend technical | PASSED | Unit, PostgreSQL opt-in dan lifecycle dalam UJI lokal. |
| B · Frontend technical | PASSED | Unit/komponen, build, typecheck, lint tanpa error, dan skenario Chrome yang dicantumkan. |
| C · Browser E2E | PASSED | 16 UC pada alur representatif UJI. Pengujian off-scope dan sesi menggunakan aksi browser dan API aktual. |
| D · Fungsi operasional UJI | PASSED | Golden case dan workflow yang dipetakan, dengan keterbatasan sumber KPI yang dinyatakan. |
| E · Keterlacakan requirement | PARTIAL | 16 UC dipetakan. Identitas 29 FR dan 14 NFR resmi belum tersedia. |
| F · Migrasi database | PASSED | Fresh install, upgrade, rerun dan preflight pada PostgreSQL 18.6 disposable. PostgreSQL 16.6 dan shared DB masih memerlukan verifikasi untuk target rilisnya. |
| G · Evidence storage dan recovery | PASSED | Filesystem privat UJI, cleanup, HTTP 202, retry dan restore. Storage dan kebijakan produksi masih terbuka. |
| H · Credential gate | BLOCKED | Bukti rotation dan revocation belum tersedia. |
| I · Kesiapan UAT | PASSED | Dataset sintetis, panduan, dan skenario siap diajukan. |
| J · Penerimaan stakeholder | NOT VERIFIED | Pengamatan UAT dan sign-off belum dilakukan. |
| K · Integrasi ACTUAL | BLOCKED | Sumber, otorisasi dan basis perbandingan belum terverifikasi. |
| L · Deployment produksi | BLOCKED | Gate kredensial, kebijakan produksi, shared DB, dan persetujuan masih terbuka. |

Status Phase 11 **PARTIAL** secara keseluruhan. Demo dan pengajuan UAT siap untuk cakupan UJI yang dibuktikan.

## Final acceptance gate

- [x] Intermittent cleanup failure diinvestigasi dan diatasi melalui isolasi fixture.
- [x] Browser E2E mencakup seluruh 16 UC pada fixture UJI.
- [x] XLSX acceptance mencakup kelima kontrak impor yang didukung.
- [x] Evidence HTTP 202 sampai READY lulus di browser dengan file aktual.
- [x] Hasil golden scenario UI, API, dan database konsisten.
- [x] Regression frontend, backend, dan migrasi lokal lulus.
- [x] Accessibility dan responsive diperiksa pada layar dan interaksi yang dicantumkan.
- [x] Skenario UAT dan dataset demo tersedia.
- [x] Batas bisnis dan keputusan terbuka terdokumentasi.
- [ ] Pemilik telah membuktikan credential revocation dan rotation.
