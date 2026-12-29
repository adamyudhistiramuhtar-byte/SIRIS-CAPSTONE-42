# Matriks eksekusi Gate 09 — Backend UJI v2.0

Phase 08 membekukan jalur wajib untuk dieksekusi di Gate 09. Skenario dan oracle Phase 00 tetap menjadi dasar. Fixture dibuat hanya di database disposable. ACTUAL, `.xls` tanpa sumber terverifikasi, physical completion Erasoft, SOP mitra, dan FR-50 yang bersyarat dicatat sebagai ketersediaan data terpisah. [Matriks skenario G01–G12](BACKEND_GATE_TEST_MATRIX.md) · [Traceability 24 UC](TRACEABILITY_24_UC.md)

| Kelompok | UC dan bukti wajib |
| --- | --- |
| Platform G01/G02/G12 | Health/readiness, server dan shutdown worker, dependensi backend, PostgreSQL fresh canonical → UJI v2.0, upgrade legacy/replay/rerun, restore dan rollback failure, runtime grants. Empat role dan rekening M admin-only, bootstrap terbatas, revocation, cross-gudang/mode/role, tidak ada public registration, data privat dan audit tetap scoped. |
| Impor G03/G04 | UC-01/02/03/04/06/07/09/10/16. Lima adapter/stage–preview–commit, warning set, stale, simultaneous replay/cancel, invalid source, hash/baris/sheet, JSON–CSV–XLSX UJI. Order/requested/promise/receipt filter WIB independen, ORIGINAL vs CHANGE, quantity FINAL/OPEN, receipt FINAL immutable, WO cross-scope. |
| Koreksi G06 | UC-17. W/P owner domain, M scoped distinct, penolakan no grant/target lintas scope, evidence/version/fingerprint, reject/cancel/replay/race. Simpan supersession + audit + event tepat satu, recompute inbound/inventory dikerjakan worker, snapshot lama tetap stabil. |
| Inventory G05 | UC-09/10/11/12/13/14. Cutoff/pair/source eligibility, net nol dan abs sepuluh pada contoh satu UOM, zero counted, null, uncounted, mismatch dan stale. Evidence tiga target, struktur/limit/checksum, READY scope, cleanup/retry. Investigasi discrepancy nonzero dari saved run, bukti dan checker lain; case tidak mengubah sumber. |
| Supplier G07/G08 | UC-18/19/20/21/22/24. 100 order, 80 received, 5 damaged, shortage 20 dan good 75. Scope, overdelivery, PIC/communication, bukti READY, outcome dan return. P memutuskan, W melaksanakan, verifier distinct dan scoped; expected version, race, ERP ref unik sesuai scope, akhir layanan menyimpan outcome dan histori. |
| KPI dan laporan G09/G10 | UC-08/14/23 dan FR-47/48. Oracle enam supplier dan empat inventory dengan denominator/exclusions; policy maker/checker, approved temporal scope, exact fraction, rank per cohort, no policy/data menghasilkan null. Dashboard empat role, filter scoped, snapshot/export identik dengan scope dan data yang dipilih, safe CSV, rekomendasi dari temuan valid. |
| Notifikasi dan audit G11 | UC-05/15, FR-06/21/49. Commit/rollback, recipient relevan empat role, replay, expired lease, retry dan dead-letter, revoke setelah delivery, mark own tanpa mengubah kasus, scope minimum R, pre-pagination filter audit, history immutable. Catat latency aktual jika fixture/stack menyediakan ukuran. |

## Urutan Gate 09

1. Pakai npm workspace, versi Node terpasang yang memenuhi minimum package, dan PostgreSQL disposable. CI mematok PostgreSQL 16.6. Bila binary yang tersedia berbeda, catat versi secara eksplisit dan pisahkan hasil kompatibilitas.
2. Verifikasi backend/share dengan `npm run build:contracts`, `npm run typecheck --workspace=@siris/api`, `npm run build:api`, serta ESLint untuk backend dan contracts. Jalankan project Vitest api, terpisah dari web.
3. Jalankan `bash scripts/test-backend-release.sh regular`, `opt-in`, `restore`, `runtime`, `cleanup` dan `v2` dengan POSTGRES local binaries dan konfigurasi UJI yang dibuat script. Registrasi candidate 025–037 hanya dengan `npm run db:migrate -- --uji-v2` sesudah role provisioning canonical. Runner menyimpan content hash dan mengunci journal.
4. Tambah coverage v2 pada pengujian terarah di Gate 09. Ukur regresi legacy dan UJI v2 dengan actual PG/API, periksa worker dan preflight serta catat setiap fail/skip. Remediasi di fase gate dan ulangi suite terdampak, lalu seluruh suite mandatory pada revisi yang sama.

`bash scripts/test-backend-release.sh gate` menjalankan lint, build/typecheck backend, tes API, dan keenam suite release dalam satu eksekusi di runner yang mengizinkan socket loopback dan PostgreSQL disposable. Jalur ini hanya mencakup suite yang sudah tersedia. Lengkapi bukti untuk setiap skenario wajib pada matriks sebelum menetapkan status Gate 09.

Bukti hasil meliputi commit baseline dan fingerprint worktree, versi environment, exit code, jumlah pass/fail/skip, fixture/sumber, log aman, cloud/mitra yang tidak diakses, dan seluruh gap wajib. `BACKEND_PASSED` hanya untuk gate yang lengkap. Frontend tetap menunggu.

## Pemetaan bukti eksekusi

| Runner | Bukti yang dicocokkan ke skenario wajib |
| --- | --- |
| `gate` | Lint, build contracts, typecheck API, build API, tes di `apps/api` dan semua suite di bawah. |
| `regular` | Integrasi API/database canonical untuk impor, auth, audit, evidence, inbound, WO, metrics dan rekonsiliasi. |
| `opt-in` | Integrasi canonical dengan tes migrasi aktif, termasuk upgrade populated legacy ke kandidat, rerun, rollback DDL/journal dan repair fixture. |
| `restore` | Backup/restore fixture canonical, checkpoint API, replay, bytes evidence dan pengukuran jalur yang dicatat sebagai `UJI_PERFORMANCE`. |
| `runtime` | Lifecycle proses server, readiness, shutdown dan kondisi gagal yang dirujuk suite. |
| `cleanup` | Konsistensi cleanup evidence pada database disposable. |
| `v2` | Instalasi/rerun 025–037 dan integrasi workflow v2. Pemulihan fixture workflow memverifikasi relasi, file privat, histori rekonsiliasi, kasus selisih, inbox WO dan replay UC-17. Log UC-17 mencatat waktu dari respons approval sampai inbox pertama teramati. |

Cocokkan setiap acceptance G01–G12 dengan assertion dan hasil aktual. Suite dedicated menjadi bukti untuk skenario opt-in yang dilewati oleh invokasi lain. Bekukan kontrak pada fingerprint yang lulus setelah semua skenario wajib terverifikasi, termasuk pemulihan workflow v2 serta bukti kompatibilitas Node 22/PostgreSQL 16.6. [Perintah runner terotorisasi](BACKEND_GATE_REPORT.md#handoff-eksekusi-phase-09-pada-runner-terotorisasi)

Pada rerun setelah remediasi, cocokkan G02/G03 dengan `422 MODE_NOT_ENABLED` sebelum pencabutan scope dan `404 NOT_FOUND` sesudah pencabutan, serta `410 PREVIEW_EXPIRED` ketika commit menunjuk fingerprint yang lebih lama dan preview aktif telah kedaluwarsa. Kedua skenario ada di suite PostgreSQL `regular` dan `opt-in`. Jalankan gate lengkap agar bukti `restore`, `runtime`, `cleanup` dan `v2` berlaku pada kandidat yang sama. [Temuan Terminal](BACKEND_GATE_REPORT.md#gate-09-dari-terminal-terotorisasi-dan-remediasi)

Rerun Terminal meluluskan regresi impor G02/G03 dan masih mencatat enam kegagalan autentikasi pada suite API. Pada kandidat dengan konfigurasi UJI terisolasi, periksa status login dan validasi payload untuk G02 serta keluaran `UJI_RESTORE_VERIFIED` dari kedua profil untuk G12. [Status dan bukti](BACKEND_GATE_REPORT.md#rerun-terminal-dan-isolasi-konfigurasi)

## Bukti lokal dan penutupan

Runner lokal untuk kandidat `cdebf7126d55c0a8dce0a2638a9115569dcd41cb5cde4cf45a8af7b9e1f125b7` keluar dengan kode `0`. Tes migrasi yang dilewati oleh `regular` lulus di `opt-in`. Tujuh tes yang dilewati kedua suite integrasi lulus di `v2`. Setelah perluasan coverage, suite v2 lulus 12 dari 12 pada kandidat `a4505cbd8bb13e64fd00fb08a008e88a6519ee4c8c04e1d71195af7aaef1196a`. [Hasil lokal](BACKEND_GATE_REPORT.md#gate-lokal-lulus) · [Rerun v2](BACKEND_GATE_REPORT.md#rerun-v2-dan-penutupan-gap)

| Gate | Bukti eksekusi lokal | Bukti wajib yang masih terbuka pada pencocokan |
| --- | --- | --- |
| G01 | Install canonical dan v2, rerun, fixture populated legacy 018–023, rollback DDL/journal, grants dan lifecycle runtime. | Eksekusi pada Node 22 dan PostgreSQL 16.6. |
| G02 | Tujuh tes route auth, lintas role dan scope, provisioning/reset/disable, sesi kedaluwarsa dan tercabut, bootstrap, penolakan self-grant serta register publik. | Assertion `LAST_AUTHORIZED_ADMIN` dan preservasi izin/sesi setelah transaksi ditolak telah ditambahkan. Runtime menunggu gate penuh. |
| G03 | Lima jenis import, CSV/XLSX, warning, fingerprint dan expiry, rollback, duplicate key dan replay. Dry-run FR-29/30 memverifikasi agregat, redaksi serta input yang utuh. | Rerun regresi gate. |
| G04 | Histori janji/penerimaan, konkurensi closing, tanggal PO bersumber, exception, work order dan scope Production. | Tes filter janji/penerimaan pada batas WIB telah ditambahkan. Runtime menunggu gate penuh. FR-50 tetap bersyarat. |
| G05 | Cutoff, UOM, counted zero, kasus selisih, evidence, retry/cleanup dan preservasi run. Oracle denominator I-EXACT/I-COVER dan null tersedia di `inventory-latest-metrics.test.ts`. Net 0/abs 10, I-REPEAT dan pasangan eligible diuji di `reconciliation-domain.postgres.test.ts`. Lifecycle evidence, checksum serta penolakan akses sebelum READY diuji di `evidence-lifecycle.postgres.test.ts`. | Rerun regresi gate. |
| G06 | Approval, rejection dan cancellation dengan hasil sumber yang benar, penolakan review tanpa izin, replay concurrent, recompute inbound/persediaan dan inbox. | Rerun regresi gate. |
| G07 | Kasus 80 diterima/5 rusak/75 baik, overdelivery 110 diterima/5 rusak, kuantitas melebihi batas ditolak, komunikasi dan review fisik supplier. | Rerun regresi gate. |
| G08 | Disposisi retur, konfirmasi, eksekusi, penolakan self-verification, verifikasi dan close terpaut. Ketiga opsi non-retur, versi disposisi, verifikasi dan rekomendasi lulus. | Rerun regresi gate. |
| G09 | Oracle supplier/persediaan, maker/checker, validasi bobot, persetujuan dengan izin dan scorecard. | Periode kedua, overlap, stale/replay, pemilihan kebijakan menurut periode dan preservasi snapshot historis telah ditambahkan. Runtime menunggu gate penuh. |
| G10 | Dashboard empat role, Production minimum, persamaan preview/snapshot/ekspor JSON, CSV scoped dan penolakan ekspor role asing. | Rerun regresi gate. |
| G11 | Dedup, rollback stale, retry, konkurensi worker, dead letter, read-state per recipient, penolakan akses inbox setelah pencabutan gudang dan audit lineage. | Rerun regresi gate. |
| G12 | 404 tes API, lint/build/typecheck, lifecycle, pengukuran fixture dan restore canonical/v2. | Rerun gate lengkap pada fingerprint terbaru dengan Node 22 dan PostgreSQL 16.6. |

Kandidat `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf` dibekukan untuk gate. Lint, build dan typecheck lulus. Preflight toolchain pada sesi sebelum eksekusi Terminal berhenti dengan exit `2`. [Hasil pembekuan](BACKEND_GATE_REPORT.md#pembekuan-kandidat-untuk-gate-penuh)

## Hasil fungsional terverifikasi dan gate keamanan

Gate penuh pada kandidat fungsional `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`, Node 22.24.0/PostgreSQL 16.6, berakhir dengan exit `0`. Cakupan berlaku untuk UC dan FR pada [traceability](TRACEABILITY_24_UC.md) dan NFR/BR backend UJI pada spesifikasi. Bukti untuk kelompok wajib ditautkan ke suite atau oracle berikut.

| Kelompok | Bukti fungsional dari eksekusi terverifikasi |
| --- | --- |
| G01 | Migrasi canonical dan v2, populated legacy 018–023, rerun, rollback DDL/journal, grants dan runtime lifecycle. |
| G02 | Tes autentikasi HTTP, role/scope, provisioning dan revocation, bootstrap, pemisahan grant, serta perlindungan administrator terakhir dengan rollback izin dan sesi target tetap valid. |
| G03 | Lima impor dan validasi, cancel, lineage, rollback, konflik/replay, expiry, CSV/XLSX. Dry-run FR-29/30 pada fixture sintetis memiliki bukti lokal terpisah. |
| G04 | Tanggal order aktual dari sumber, histori janji/penerimaan, batas WIB, closing bersamaan, exception dan tautan WO scoped. FR-50 tetap bersyarat sumber. |
| G05 | Algoritme rekonsiliasi, populasi/denominator, exact quantity per UOM, evidence READY dan checksum, kasus selisih dan histori immutable. |
| G06 | Approval/reject/cancel, rerun concurrent, lineage immutable, recompute dan restore hasil. |
| G07 | Inspeksi kerusakan dan batas kuantitas termasuk overdelivery, assignment dan komunikasi kasus supplier. |
| G08 | Retur dan tiga disposisi non-retur, versi, eksekusi, verifikasi dan penutupan. Rekomendasi Management melalui Purchasing. |
| G09 | Oracle supplier dan persediaan, maker/checker, bobot, periode KPI kedua, overlap, replay dan kebijakan historis/snapshot. |
| G10 | Dashboard empat role, privasi dan scope, preview/snapshot identik dengan ekspor JSON, ekspor CSV dan denial lintas role. |
| G11 | Outbox, rollback, lease retry, concurrency, dedup, dead letter, audit dan scope inbox yang dicabut. Observasi UC-17 76 ms. |
| G12 | 404 tes API, 93 integrasi opt-in, 13 tes v2, lifecycle, lint/typecheck/build dan dua profil restore. Seluruh skip terencana pada invokasi lain memiliki eksekusi di suite relevan. |

Hasil fungsional awal berlaku pada lockfile yang dicatat di manifest. Kandidat keamanan `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` mengganti validator dan test tooling. Percobaan sandbox berhenti pada bind loopback. Terminal terotorisasi kemudian meluluskan seluruh gate pada kandidat yang sama. [Manifest awal](BACKEND_GATE_REPORT.md#gate-fungsional-node-22-dan-postgresql-166)

## Acceptance final pada kandidat keamanan

**`BACKEND_PASSED` untuk UJI** pada fingerprint `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff`. Gate lengkap keluar `0` pada Node 22.24.0 dan PostgreSQL 16.6. Matriks fungsional G01–G12 di atas terkonfirmasi ulang pada kandidat ini. Cakupan lintas kelompok mengikat UC-01–24 serta FR, NFR dan BR yang berlaku pada backend UJI. [Keputusan final](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji) · [Traceability](TRACEABILITY_24_UC.md)

| Kelompok | Assert dan bukti pada kandidat final |
| --- | --- |
| G01 | Canonical dan v2 dipasang dan diulang. Seluruh 17 tes migrasi opt-in lulus, termasuk histori upgrade, rollback/journal dan least-privilege. |
| G02 | Route auth, RBAC dan revocation lulus. V2 mencakup `LAST_AUTHORIZED_ADMIN` dengan preservasi grant dan sesi setelah penolakan. |
| G03 | Tes domain commit, preview, CSV/XLSX dan rollback/replay diulang. Bukti FR-29/30 berasal dari dry-run fixture sintetis terhadap skrip yang sama; gate perubahan dependensi mempertahankan skrip tersebut. |
| G04 | Tanggal PO, provenance, WO dan exception diulang. Tes WIB memisahkan filter janji dari receipt di kedua sisi tengah malam. |
| G05 | Tes rekonsiliasi, denominator, UOM, preservasi run, evidence, checksum dan cleanup lulus. Restore memulihkan bukti canonical dan v2. |
| G06 | Approval berbeda aktor, rejection/cancellation, replay dan recompute berada di 13 tes v2 yang lulus. |
| G07 | Keputusan inspeksi, batas quantity terhadap receipt dan overdelivery, bukti serta histori supplier teruji. |
| G08 | Retur dan opsi penyimpanan terpisah, penggantian dan penambahan lulus dengan kontrol versi serta verifikasi eksekusi. |
| G09 | Oracle metrik dan kebijakan KPI dua periode lulus, termasuk penolakan overlap, stale/replay dan lookup historis. |
| G10 | Dashboard empat role, preview dan snapshot, cakupan warehouse, ekspor JSON/CSV dan penolakan lintas role lulus. |
| G11 | Pengiriman setelah approval, lease/retry/dedup, penolakan inbox setelah pencabutan scope dan audit lineage lulus. Observasi UC-17 77 ms pada fixture. |
| G12 | Seluruh suite dan build/lint/typecheck lulus. Tes yang disaring oleh `regular`, `opt-in` dan `restore` lulus saat dijalankan pada suite yang sesuai. Audit runtime memuat nol temuan. |

Batas hasil meliputi workflow UJI yang diuji. FR-50, format XLS mitra, data ACTUAL, UAT stakeholder, produksi dan acceptance antarmuka Phase 15 memiliki bukti atau keputusan terpisah. Temuan tooling dev/CI tetap dicatat sebagai residual. [Keamanan dependensi](DEPENDENCY_SECURITY_REPORT.md#audit-registry-final-dan-disposisi-risiko)

## Regresi Phase 09R

Gate G01–G12 diulang secara penuh pada fingerprint 294 path `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc`. Skenario sebelumnya tetap tercakup. Tambahan dan perubahan assertion ada di bawah. [Exit code dan jumlah tes](BACKEND_GATE_REPORT.md#keputusan-phase-09r)

| Gate | Oracle remediasi dan bukti |
| --- | --- |
| G01, G12 | Node 22.24.0/Pg 16.6, fresh/rerun dan upgrade 037→038 dengan bukti lama yang tetap identik, rollback DDL/journal, lint/typecheck/build, runtime dan preflight. Restore v2 membandingkan 246 PK/FK dan empat file, termasuk unduhan bukti tugas dari API hasil restore. |
| G02, G05 | Uji sesi dan role yang salah, scope gudang berbeda, mode ACTUAL, kasus dan tugas yang tidak terkait, reviewer yang tidak berhak, siklus PENDING/FAILED, checksum dan unduhan privat. Endpoint Warehouse tetap menolak Purchasing. |
| G03, G06 | PostgreSQL v2 menguji GET sumber EXPECTED/COMMITMENT oleh Purchasing berhak, koreksi dan approval independen, sumber asli dan histori, fingerprint salah/stale, role dan scope salah, replay/konflik dan audit. Dry-run FR-29/30 diulang dengan fixture sintetis. |
| G07, G08 | Pembuktian pada kasus tanpa receipt, komunikasi dan resolusi dengan evidence, keputusan damage berversi dan alur retur berbukti, eksekusi/verifikasi Warehouse, hasil tugas dan review independen. Pengujian mencakup asosiasi/audit hasil, penolakan bukti invalid dan mutasi yang tidak berhak. |
| G04, G09–G11 | Grup regresi existing dijalankan kembali. Perubahan UC-17 memicu outbox, inbox dan recompute sesuai state; verifikasi verbose mengamati inbox setelah approval. |

## Regresi Phase 09R2

Gate G01–G12 diulang pada fingerprint 298 path `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Gate utama mencatat 597 eksekusi sukses, nol gagal dan nol skip wajib. Semua bukti PostgreSQL berikut berjalan dengan runtime role terbatas. [Hasil dan hash log](BACKEND_GATE_REPORT.md#keputusan-phase-09r2)

| Gate | Oracle dan hasil terverifikasi |
| --- | --- |
| G01 | Fresh dan rerun 039, upgrade canonical dan 038→039, preservasi kebijakan, keputusan dan grant lama, serta rollback DDL dan journal. Katalog PostgreSQL mengonfirmasi kolom nullable dan kedua check yang terdampak. |
| G02 | Lookup reset hanya untuk grant yang tepat, metadata tepat dua field, penolakan reset diri, target luar gudang, akun dengan grant terlindungi, mode lain, akses grant akun dan perubahan role/scope. Reset dengan versi sah mencabut sesi target. Replay dan stale version teruji. |
| G03–G06 | Regresi import/commit, delivery, rekonsiliasi, bukti private lifecycle, koreksi committed dan recompute terulang. Dry-run FR-29/30 UJI/ACTUAL terulang menggunakan fixture sintetis. |
| G02, G05, G07, G08 | Detail Management teruji untuk sumber, nilai tanggal kosong, revisi laporan, histori kontak/keputusan, verifikasi fisik, return state dan waktu transisi tersimpan. GET ditolak untuk role/grant, objek, gudang dan dataset yang tidak tepat. Bukti READY yang tidak terasosiasi tetap tertutup termasuk bukti dari receipt yang sama. Management ditolak saat upload, memutuskan disposisi, mengubah retur atau melakukan verifikasi fisik. Workflow W/P lama terulang. |
| G07, G08 | Workflow tugas existing menguji PIC Purchasing, penyerahan bukti dan verifikasi independen. Prioritas eksplisit menunggu keputusan scope. |
| G09, G10 | Alasan usulan hilang, kosong atau melebihi batas ditolak. Uji idempotency termasuk konflik saat alasan berbeda. Pemeriksa melihat usulan, mengesahkan atau menolak dengan histori alasan, aktor dan waktu. Self-approval, reviewer tidak sah, overlap dan versi stale ditolak. Scorecard historis serta snapshot dan export JSON/CSV terulang. |
| G11 | Audit lookup versi/reset, bukti privat, lease/retry/dedup/dead letter dan inbox terulang. Rerun verbose mengamati inbox setelah approval UC-17 dalam 78 ms pada fixture. |
| G12 | Lint, build contracts/API, typecheck backend, runtime lifecycle, preflight, backup/restore canonical dan v2. Audit runtime nol temuan. |
