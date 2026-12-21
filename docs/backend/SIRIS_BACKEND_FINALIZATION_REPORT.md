# SIRIS Phase 7 — Backend Finalization Report

**Status Phase 7: PARTIAL untuk penerimaan keseluruhan. Backend layak dijadikan release candidate UJI lokal untuk scope yang diverifikasi.** Branch `feature/backend-logic-completion`. Finalisasi mencakup jalur backend 16 UC, migration integrity, recovery, dan kontrak handoff. Status ACTUAL tetap tertutup. Sumber konteks adalah AGENTS, DOC-03–05, keputusan PM, V1/V2, state Phase 0–6, SQL 001–023, dan konsumen API yang ada. `/areas/siris.md` belum ditemukan.

## Ringkasan status rilis

| Dimensi | Status | Bukti dan batas |
|---|---|---|
| A. Backend technical readiness | **UJI RELEASE CANDIDATE** | API 403 unit, 82 integrasi opt-in, 2 smoke process, dan restore lokal lulus. |
| B. Verified UJI business functionality | **VERIFIED SCOPED UJI** | Seluruh 16 UC punya bukti. UC-08 dan UC-14 parsial pada input dan definisi metrik yang belum tersedia. |
| C. Database migration | **PASSED DISPOSABLE** | Runner 001–023, replay, boundary 018–023, 001 legacy, rollback/retry/drift, dan 12 tes opt-in sebelumnya. Verifikasi lokal memakai 18.6. CI memakai 16.6 dan belum dijalankan pada branch ini. Ledger dan data shared belum diperiksa. |
| D. Security verification | **REGRESI UJI LULUS, PUBLIKASI TERBLOKIR** | 30 route privat tanpa sesi ditolak. Scope, replay, storage privat, paginasi, audit, dan privilege ledger diuji. Scanner menemukan dua pola token pada `credential.md` lokal yang di-ignore dan untracked. Validitas token tidak diperiksa. TLS, network policy dan DB release permissions masih menunggu verifikasi deployment. |
| E. Backup/restore | **PASSED UJI LOKAL** | Database tujuan berbeda dan storage baru diverifikasi. Production recovery dan RPO/RTO belum disahkan. |
| F. Requirement traceability | **PARTIAL** | 16 UC dipetakan ke kode dan bukti. Identitas dan redaksi 29 FR/14 NFR asli masih SOURCE REQUIRED. |
| G. Stakeholder business approval | **OPEN** | UAT dan persetujuan aturan sumber aktual masih diperlukan. |
| H. ACTUAL integration | **BLOCKED** | Data berwenang, coverage, definisi waktu fisik, populasi dan basis cutoff, serta akses produksi belum tersedia. |
| I. Frontend compatibility | **PARTIAL** | 31 kegagalan web ditemukan pada baseline. Handoff tersedia dan browser E2E belum dijalankan. |

## Perbaikan migrasi dan hasil preflight

Baseline opt-in direproduksi pada PostgreSQL 18.6 disposable dengan **76 lulus dan 2 gagal**. Kasus instalasi bersih mengeksekusi semua file lalu memanggil `applyAll` tanpa ledger. Kasus upgrade berangkat dari schema 001 berisi lima jenis batch legacy. Setelah upgrade dan pemeriksaan FK, kasus kedua juga memanggil ulang `applyAll` tanpa ledger. SQL 019 berkontrak versioned satu kali dan menambah `idempotency_records.warehouse_id` sebagai bagian dari penambahan metadata scope. Pada pemanggilan kedua kedua fixture sudah memiliki kolom itu. Kegagalan PostgreSQL adalah duplicate column pada replay mentah. File SQL historis 001–023 dipertahankan. [019_scoped_idempotency_metadata.sql](../../database/migrations/019_scoped_idempotency_metadata.sql)

CLI dan dua tes yang diperbaiki menggunakan fungsi runner yang sama. Runner memegang advisory lock pada satu koneksi mulai dari inisialisasi ledger, menyimpan DDL dan ledger dalam satu transaksi per versi, lalu mengumumkan APPLIED setelah commit. Test membandingkan ledger lengkap sebelum/sesudah no-op, memeriksa index, dan tetap menguji pemetaan legacy, data, serta FK. Test tambahan memicu kegagalan setelah DDL, membuktikan tabel dan record jurnal tidak tertinggal, mengulang transaksi, dan menolak drift checksum. Provisi role menarik akses `siris_app` ke ledger. Praktik ini diuji melalui CLI provisi dan query privilege runtime. [migration-runner.mjs](../../scripts/migration-runner.mjs) · [migrations.test.ts](../../tests/integration/database/migrations.test.ts)

| Jalur | Bukti aktual |
|---|---|
| Fresh 001–023 dan rerun | CLI menerapkan 23 file. Eksekusi kedua exit 0 tanpa APPLIED. Tes memeriksa ledger, kolom, constraint dan index. |
| 001 legacy → 023 | Lima nilai `import_type` dipetakan ke kind. Relasi staging dan validasi dipertahankan. FK dan validasi kind tetap aktif. |
| 018 → 019 → 020 | Record idempotensi lama dan responsnya tetap utuh. Tiga kolom scope baru NULL untuk legacy. Setiap tahap hanya menerapkan versi setelah batas. |
| 020 → 021 → 022 | Dua receipt termasuk chronology penutup anomal tetap utuh, dua COUNT dengan material sama dan UOM berbeda tetap ada, satu run/line legacy tetap dapat dibaca tanpa pair fingerprint fiktif. |
| 022 → 023 | Metadata legacy menjadi `LEGACY_UNVERIFIED` dengan `verified_at=null`. Audit dengan batch hilang tetap disimpan. Tidak ada asosiasi batch baru yang dibuat untuk data yang tidak diketahui. |
| Preflight | Fixture reguler sengaja mencakup relasi ambigu dan data lama. Preflight melaporkan legacy expected tanpa snapshot code, input inventory tanpa basis, run scope/cutoff mismatch sintetis, dan referensi audit historis tanpa batch. Tidak ada perbaikan atau penghapusan fakta historis selama pengujian. |

## Arsitektur dan hasil regresi

Monorepo mempertahankan Express/TypeScript, PostgreSQL, kontrak bersama, dan storage privat. Middleware menetapkan sesi dan scope. Service impor, rekonsiliasi dan evidence menjalankan operasi dengan transaksi, unique constraint dan idempotensi. Evaluator domain menyajikan fakta inbound dan inventory ke exception, notification dan KPI. Worker evidence memakai job durable dan fencing, sementara I/O file berada di luar transaksi mutasi. Audit append-only dan multi-batch menghubungkan fakta bisnis ke sumber.

- **Inbound.** Requested date tetap, INITIAL dibedakan dari CHANGE, dan koreksi hanya mengganti receipt aktif. Penutup valid menetapkan FINAL. Post-FINAL ordinary mutations diblokir. Tes menghubungkan import, koreksi, closing, exception, notification, histori, KPI, dan audit, termasuk dua kategori exception dengan assessment yang identik.
- **Inventory.** QTY AKHIR dan QTY TERSEDIA terpisah. Counted zero berbeda dari NULL. Pair memeriksa gudang, mode, cutoff, basis dan revision. Preview dan POST berbagi resolver. Fingerprint mencegah pergantian basis senyap. Rekonsiliasi disimpan immutable dan variance numerik hanya dihasilkan untuk pasangan eligible. E2E mencakup dua import, preview, concurrent POST, riwayat, KPI, evidence, dan audit lineage kedua batch.
- **Query snapshot STOCK.** Load detail dua kali per snapshot diganti dengan dua query detail untuk seluruh halaman, sehingga load bisnis menggunakan tiga query walaupun halaman memuat 50 snapshot. Kedua query detail mengulang filter scope, status committed, dan relasi cutoff. Tes PostgreSQL memeriksa dua snapshot pada halaman yang sama dengan kuantitas berbeda.
- **Import integrity.** Tes API membuktikan INVALID menolak commit dan preview stale setelah dependency relevan berubah. Recovery menghasilkan revisi valid baru yang dapat di-commit. Uji existing mencakup >100 warning, referensi tak relevan, rollbacks, dan replay legacy.
- **Isolasi.** Sesi wajib pada seluruh 30 route privat. HTTP test dan review repository mencakup role, gudang, mode, nested IDs, expiry, aktivitas scope dicabut, dan cursor berikat filter. SQL memakai parameter, state, dan scoped joins. Token cursor adalah opaque bagi klien dan divalidasi struktur/scope oleh backend. Replay tetap menjalankan authorization. Secret fixture hanya dibuat melalui environment runtime. Produksi masih membutuhkan verifikasi TLS, konfigurasi proxy, hak role dan penyimpanan. [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- **Concurrency.** Tes memakai runtime PostgreSQL multi-koneksi untuk duplicate import/business key, receipt dan commitment vs closing, reconciliations, upload evidence berkunci sama, lease takeover, dan cleanup terhadap upload aktif. Fault injection mencakup rollback domain write, COMMIT response hilang, kegagalan file, pending→retry→READY, checksum berbeda, dan file hilang. Audit sukses tidak ditinggalkan oleh rollback.
- **Server.** `GET /health` liveness dipertahankan. `GET /ready` memeriksa koneksi dan privilege atas schema domain yang diperlukan, plus akses direktori evidence privat selama auth UJI hidup. Tes compiled process mencakup port conflict dan invalid port exit 1, DB unavailable dengan readiness 503, worker berjalan, request in-flight selesai setelah SIGTERM, shutdown exit 0 dan koneksi runtime kosong di `pg_stat_activity`. Batas shutdown aplikasi 10 detik. Belum ada pengukuran timeout reverse proxy di lingkungan tujuan.

## Backup dan restore

Run `bash scripts/test-backend-release.sh restore` membangun fixture API pada satu database disposable, lalu menjalankan `pg_dump --format=custom` dan `pg_restore --exit-on-error --single-transaction` ke database tujuan kosong. Keduanya berada dalam cluster test loopback yang sama dan storage tujuan berbeda. Proses fixture berjalan tanpa worker atau writer lain saat mengambil snapshot. Manifest file berisi key privat, ukuran dan checksum. Setiap file disalin dan diverifikasi sebelum menjalankan API pada storage tujuan. Prosedur ini memakai client PostgreSQL 18.6, sama dengan server test. [PostgreSQL pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) · [PostgreSQL pg_restore](https://www.postgresql.org/docs/current/app-pgrestore.html)

Restore exit 0. Sebanyak 13 tabel dibandingkan, termasuk 9 batch, 17 staging rows, 8 preview revisions, 4 inbound, 5 commitment, 4 receiving, 1 run/2 lines, 1 evidence/1 job, 34 audit/31 asosiasi dan 9 hasil idempotensi. Semua 89 primary/foreign key dibandingkan. Kedua input run dan asosiasi audit dengan ID yang sama dapat ditelusuri. API tujuan memberi assessment, histori, hasil rekonsiliasi, KPI, dan lineage yang konsisten. Replay import, reconciliation dan evidence mengembalikan hasil serta ID lama. File READY dapat diunduh dengan byte dan checksum yang sama. Restore membandingkan event historis terpisah dari audit baru yang memang dihasilkan oleh pembacaan lineage. Pemulihan backup dengan pending object, host yang hilang, dan failover multi-node belum diuji.

## Pengukuran performa

Pengamatan loopback Supertest pada macOS arm64, Node 24.21 dan PostgreSQL 18.6. Ini fixture kecil 9 batch dan 17 source rows, dengan delapan validasi, sembilan commit termasuk replay, dan dua pembacaan dari database sumber serta hasil restore. Waktu adalah wall-clock request termasuk middleware dan DB. Pasangan concurrency diukur sebagai waktu dua request selesai.

| Operasi | Sampel | Hasil ms |
|---|---:|---:|
| Import validation/preview | 8 | 4,9–20,4 |
| Import commit/replay | 9 | 4,8–55,2 |
| Exception query | 2 | 9,2–15,1 |
| Supplier metrics | 2 | 4,5–6,9 |
| Reconciliation preview / concurrent POST | 1+1 | 7,9 / 19,1 |
| Inventory metrics | 2 | 12,4–13,8 |
| Audit list / lineage page | 2+2 | 3,5–8,5 / 12,3–20,0 |
| History halaman satu event | 2 | 2,5–2,8 |
| Evidence concurrent uploads sampai READY | 1 pasangan | 75,2 |

RSS proses test 158 MiB pada titik pencatatan. Probe audit `EXPLAIN (ANALYZE, BUFFERS)` memakai `idx_audit_events_warehouse_created` dengan 20 baris, execution 0,05 ms dan tanpa disk read. Pengukuran ini mencakup satu query plan. Proyeksi evaluasi inbound memproses cohort gudang sebelum pagination response. Biaya cohort besar, saturasi worker, storage capacity dan peak memory masih perlu load test. Tidak ada ambang NFR resmi yang dipakai untuk menyatakan lulus.

## Register KPI dan keputusan terbuka

| Metric | Status final UJI | Makna dan batas |
|---|---|---|
| OTD-R, OTD-C | **BLOCKED BY SOURCE AVAILABILITY** | Requested dan effective commitment tersedia. Belum ada timestamp completion fisik berwenang, sehingga hasil NULL dengan alasan. |
| S-LEAD | **BLOCKED BY SOURCE AVAILABILITY** | Memerlukan release dan completion fisik sah. Administrative closing berfungsi sebagai waktu lifecycle. |
| Mismatch rate, S-FILL | **VERIFIED UJI** | Cohort FINAL comparable. S-FILL membatasi kontribusi per baris pada expected dan mengelompokkan UOM. |
| S-CHANGE | **VERIFIED UJI** | Event CHANGE sah terlihat dalam periode evaluasi, setelah INITIAL sah dan sebelum FINAL. |
| I-VAR, I-EXACT, I-REPEAT | **VERIFIED UJI** | Pair kanonik eligible. Variance exact per UOM, denominator exactness comparable, longitudinal distinct cutoff. |
| I-COVER | **PARTIALLY VERIFIED** | Teruji saat populasi dideklarasikan. Tanpa planned population hasil NULL dengan `UNKNOWN_PLANNED_POPULATION`. |

| Keputusan terbuka | Prioritas dan dampak | Bukti yang diperlukan sebelum penerimaan |
|---|---|---|
| Otoritas PO line/schedule, source identity, sumber coverage dan post-FINAL correction | Tinggi untuk ACTUAL. Perubahan terhadap event yang telah final bisa mengubah assessment. | Stakeholder menetapkan grain, arus koreksi, contoh closing, evidence baris, dan lineage sumber mitra. |
| Physical delivery, cohort dan definisi KPI resmi | Tinggi untuk ACTUAL. OTD-R/OTD-C/S-LEAD tidak dapat diukur. Definisi yang belum disahkan tetap **BLOCKED BY BUSINESS DEFINITION** untuk penerimaan stakeholder. | Sampel release, physical completion dan administrative closing, periode dan denominator yang disepakati, serta acceptance review BA. |
| Common stock/count basis, populasi I-COVER, designated pair, dan source revision | Tinggi untuk ACTUAL. Tanpa basis sah variance dan coverage resmi belum terbukti. | Snapshot as-of/reference, prosedur physical count, movement window, planned population, serta keputusan pemilik Warehouse. |
| Kepemilikan import batch dan key lintas gudang | Sedang untuk UJI. Behavior restrictive tetap berlaku. Actor/operation/key yang sama di gudang berbeda konflik pada jalur DB-only sesuai 019 dan replay legacy dipertahankan. | Persetujuan role matrix mengenai rekan satu gudang, namespace key, dan kebijakan migrasi legacy bila dibutuhkan. |
| Retensi, malware scanning, backup production dan archive evidence | Tinggi sebelum production. Hasil storage lokal tidak mencakup organisasi atau kebijakan penyimpanan mitra. | Kebijakan security/ops, storage dan isolation deployment, recoverability pending objects, RPO/RTO, monitoring dan restore rehearsal. |
| Temuan pola token pada workspace lokal | Tinggi untuk publikasi. Scanner mendeteksi dua pola GitHub token. Berkas `credential.md` di-ignore dan tidak tercatat pada riwayat Git lokal yang diperiksa. | Pemilik mengonfirmasi validitas dan merotasi token yang aktif, lalu menyimpan secret sesuai kebijakan organisasi. Proteksi Git menambahkan ignore eksplisit yang berlaku lintas checkout. |
| Data shared legacy dan provenance hilang | Tinggi untuk migration shared. Preflight UJI menunjukkan bentuk anomali yang dapat muncul. | Inventaris read-only, validasi lineage dan rencana perbaikan data yang disetujui. |
| Requirement IDs, target NFR, dan UAT | Tinggi untuk penerimaan formal. Cakupan backend UJI sudah teknis, FR/NFR formal masih SOURCE REQUIRED. | SRS/analisis fitur final, threshold resmi, keputusan stakeholder, dan eksekusi test representatif bersama QA. |
| Frontend dan system integration | Tinggi untuk rilis aplikasi. API UJI siap menjadi target integrasi, UI masih perlu menangani status dan bentuk payload Phase 7. | Handoff dilaksanakan, semua tes web dan browser E2E lulus di target UJI. |

## Rencana migration preflight production

1. Setelah ada otorisasi, inventaris ledger, checksum, server major version, role ownership dan privilege secara read-only. Bandingkan seluruh filename dengan chain canonical. Pastikan runtime role tidak berhak mengubah ledger.
2. Jalankan preflight inbound, inventory, import, dan evidence pada salinan disetujui. Catat nilai per scope, file references yang hilang, scope mismatch, COUNT multi-UOM, chronology, rekonsiliasi legacy, serta uncovered lineage. Setiap remediasi data perlu bukti sumber dan persetujuan.
3. Rehearsal dengan migrator yang akan dipakai, database dan storage yang terisolasi, backup berpasangan, serta uji restore. Verifikasi role aplikasi dan akses hanya setelah schema siap. Tetapkan maintenance window dan keputusan rollback/roll-forward dari hasil rehearsal serta kebijakan operasi.
4. Siapkan smoke liveness/readiness dan penerimaan UAT. Jalur normal release memakai runner resmi dan ledger. Pengujian frontend dan stakeholder dilakukan setelah handoff.

## Eksekusi dan berkas

| Perintah | Exit | Lulus / gagal / skip |
|---|---:|---|
| Baseline `npm run test:integration` dengan PostgreSQL dan opt-in aktif | 1 | 76 / 2 / 0. Dua raw SQL replay pada 019. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project api` | 0 | 403 / 0 / 0. |
| `bash scripts/test-backend-release.sh regular` | 0 | 68 / 0 / 14. Opt-in diset false. |
| `bash scripts/test-backend-release.sh opt-in` | 0 | 82 / 0 / 0. Ke-12 opt-in lama dan dua skenario migrasi baru tercakup. Suite ini mencakup ulang tes reguler. |
| `bash scripts/test-backend-release.sh restore` | 0 | 1 / 0 / 13. Menjalankan E2E yang ditargetkan, termasuk restore dan pengukuran. Kasus domain lain sengaja tidak dipilih. |
| `bash scripts/test-backend-release.sh runtime` | 0 | 2 / 0 / 0. Smoke compiled process. |
| `env ALLOWED_ORIGIN=http://localhost:5173 npm run test:unit -- --project web` | 1 | 213 / 31 / 0. Kegagalan web yang sudah muncul saat baseline, termasuk ekspektasi UI, import fixture, layout/tokens, dan rekonsiliasi. |
| `npm run lint`, `npm run typecheck`, `npm run build`, `git diff --check` | 0 | Lint 50 peringatan Vue existing, 0 error, tanpa peringatan lint baru. |
| `npm run check:repo` | 1 | Mode tracked menemukan 15 temuan indeks Git pada working tree Phase 0–7 yang belum dipublikasikan, termasuk path proposal lama dan tautan ke berkas untracked. |
| `python3 scripts/check_repository.py --workspace` | 1 | Dua temuan pola credential pada berkas lokal yang di-ignore. Tool hanya mencatat nama berkas dan lokasi. |

| Perubahan Phase 7 | Berkas |
|---|---|
| Migration runner, privilege, dan fixture | `scripts/migrate.mjs`, `scripts/migration-runner.mjs`, `scripts/provision-db-roles.mjs`, `.github/workflows/repository-checks.yml`, `tests/integration/database/migrations.test.ts`, allowlist SQL preflight pada `.gitignore` dan `scripts/check_repository.py`. |
| Auth dan runtime | `apps/api/src/auth/auth.middleware.ts`, `auth.routes.ts`, `app.ts`, `server.ts`, `config/env.ts`, `routes/index.ts`, `routes/v1.routes.ts`, `controllers/health.controller.ts`, `modules/evidence/private-evidence-storage.ts`. |
| Bukti cross-UC, recovery, runtime, dan pengukuran | `scripts/test-backend-release.sh`, `tests/integration/domain-commit.postgres.test.ts`, `tests/integration/database/backup-restore-fixture.ts`, `tests/runtime/server-lifecycle.test.mjs`. |
| Query STOCK dan regresi grouping | `apps/api/src/modules/inventory/inventory.routes.ts`, `tests/integration/reconciliation-domain.postgres.test.ts`. |
| Referensi release | Laporan ini, [matriks traceability](SIRIS_PHASE_7_TRACEABILITY.md), [kontrak API dan frontend handoff](SIRIS_BACKEND_API_CONTRACT.md), [implementation state](SIRIS_IMPLEMENTATION_STATE.md). |

## Gate finalisasi

**7 dari 8 gate terpenuhi.** Verifikasi teknis UJI sudah dapat dipakai untuk handoff. Gate temuan tinggi tetap terbuka sampai pemilik credential menutup temuan lokal.

| Gate UJI | Bukti |
|---|---|
| ✅ Dua migration failure selesai | Jalur runner CLI dan fixture di atas. |
| ✅ Seluruh 12 opt-in migration tests dijalankan | Lulus dalam suite 82/82. |
| ✅ Seluruh 16 UC punya bukti | Matriks menyatakan status subset dan source gap. |
| ⬜ Tidak ada temuan critical/high yang belum ditangani | Proteksi ledger dan readiness diperbaiki. Temuan pola token pada workspace perlu penutupan oleh pemilik sebelum publikasi. |
| ✅ Regresi security dan concurrency lulus | Scope, role, replay, database nyata, storage dan transaksi. |
| ✅ Backup/restore UJI terverifikasi | Restore ke target dan storage baru beserta replay API. |
| ✅ API contract dan handoff terdokumentasi | Kontrak UJI v1. Perbaikan aplikasi browser menunggu tahap frontend. |
| ✅ Unresolved decisions tercatat | Register di atas dengan dampak dan bukti yang diperlukan. |
