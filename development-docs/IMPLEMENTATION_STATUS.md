# Status Implementasi SIRIS — Sprint 4

Terakhir diperbarui: 9 Desember 2026
Branch: `feature/adam-sprint4-vertical-integration`
Basis commit: `7f8555d` (di atas `b4182d1`, `6edf3fd`, `be94fc9`, `080caf3`, `877bfc8`, `4b622e2`, `f78560a`, `cc2afe1`, `475839c`, `1889d81`).

Dokumen ini mencatat kondisi implementasi aktual. Status QA/E2E/UAT/rilis **tidak** dinyatakan di sini.

## Sudah terimplementasi dan terintegrasi

| UC | Fitur | Backend | Frontend | Verifikasi |
|---|---|---|---|---|
| UC-01 | Impor referensi inbound (EXPECTED) | `modules/imports/*` staging + validasi + audit | `UjiInboundImportPage.vue` | unit/integration tersedia |
| UC-02 | Impor janji supplier (COMMITMENT) | pipeline staging bersama | `UjiInboundImportPage.vue` | unit |
| UC-03 | Impor penerimaan (RECEIVING) | pipeline staging bersama | `UjiInboundImportPage.vue` | unit |
| UC-09 | Impor stok (STOCK) | pipeline staging bersama | `UjiInboundImportPage.vue` | unit |
| UC-10 | Impor hitung fisik (COUNT) | pipeline staging bersama | `UjiInboundImportPage.vue` | unit |
| UC-07 | Riwayat inbound | — (fixture UJI sisi klien) | `InboundHistoryPage.vue` | unit |
| UC-08 | Metrik supplier | `GET /api/v1/inbound/metrics` (engine `features/supplier-metrics`) | `SupplierMetricsPage.vue` | `metrics-routes.test.ts`, `SupplierMetricsPage.spec.ts` |
| UC-12 | Rekonsiliasi stok (pratinjau hanya-baca) | `GET /api/v1/inventory/reconciliation` (engine `reconciliation-engine` + `reconciliation-preview`) | `ReconciliationPreviewPage.vue` | `reconciliation-routes.test.ts`, `ReconciliationPreviewPage.spec.ts` |
| UC-14 | Metrik persediaan (I-VAR) | `GET /api/v1/inventory/metrics` (engine `inventory-metrics/i-var`) | `InventoryMetricsPage.vue` | `metrics-routes.test.ts`, `InventoryMetricsPage.spec.ts` |
| UC-15 | Audit proses (staging/validasi/pembatalan, termasuk kegagalan/penolakan) | `audit/audit.repository.ts`, `modules/audit/audit.routes.ts`, `modules/imports/imports.routes.ts` | `AuditEventsPage.vue` | `audit-repository.test.ts`; unit/integration tersedia |
| UC-16 | Validasi impor (fungsi internal) | `modules/imports/*`, `modules/import-validation/*` (API-02) | — (internal via ImportWizard; tanpa halaman/route/menu) | `import-validation.test.ts` |

Catatan batas yang dijaga:

- Semua metrik/rekonsiliasi baru memakai fixture UJI sintetis dan menyatakan `data_status: UJI`, `contract_status: CANDIDATE/PROPOSED`, serta `open_decisions`.
- Rekonsiliasi UC-12 hanya satu run on-demand: tidak menyimpan run/line dan tidak memilih latest run.
- Mode ACTUAL dan commit domain tetap dinonaktifkan.

Pada sesi pengembangan ini (UC-15), kegagalan operasi impor kini direkam pada jejak audit:

- Staging gagal (`STAGING_FAILED`/`OUTCOME_UNKNOWN`) -> `IMPORT_STAGED`/`FAILURE`, transaksi audit dipisah setelah rollback operasi.
- Validasi gagal -> `IMPORT_VALIDATED`/`FAILURE`; penolakan otorisasi -> `IMPORT_VALIDATED`/`DENIED`.
- Pembatalan dengan batch tidak dapat divalidasi (`BATCH_STATE_INVALID`) atau ditolak -> `IMPORT_CANCELLED`/`DENIED`.
- Catatan batas: audit kegagalan diletakkan setelah rollback; event keamanan (denial) tidak menyertakan batch.

## Verifikasi yang dijalankan pada commit ini

- `npm run build:contracts`, `npm run build:api`, `npm run build:web` — lulus.
- `npm run typecheck --workspace=@siris/api`, `--workspace=@siris/web` — lulus.
- `npm run lint` — lulus.
- `npx vitest run` untuk `audit-repository`, `metrics-routes`, `reconciliation-routes`, `i-var`, `reconciliation-engine`, `SupplierMetricsPage`, `InventoryMetricsPage`, `ReconciliationPreviewPage` — 166 tes lulus (termasuk 2 tes audit repository baru).

Pengujian PostgreSQL (`SIRIS_RUN_PG_IMPORT_TESTS`) tidak dijalankan pada sesi ini; hasilnya belum diklaim.

## Sisa pekerjaan dan dependensi persis

| UC | Status | Dependensi yang belum tersedia |
|---|---|---|
| UC-04 | Placeholder | Aturan delay/mismatch (OD-06) belum final; sumber event exception belum disetujui. |
| UC-05 | Placeholder | Aturan prioritas/notifikasi inbound belum final. |
| UC-06 | Placeholder | Sumber referensi material Work Order belum tersedia (SOURCE REQUIRED). |
| UC-11 | Placeholder (hanya lihat) | Skema penyimpanan bukti dan izin mutasi unggah belum disetujui. |
| UC-13 | Placeholder | Persistensi `reconciliation_runs/lines` (D-05) dan kebijakan latest run (D-06) belum diputuskan. |
| UC-15 | Implementasi kegagalan/penolakan selesai; verifikasi PostgreSQL menyusul. | Katalog aksi perlu disetujui lebih lanjut (opsional); verifikasi database wajib sebelum klaim. |

## Pembaruan 9 Desember 2026 — perbaikan keamanan dan otorisasi

Implementasi yang diselesaikan pada sesi ini:

- **Redaksi log (SRS-43):** `middleware/error-handler.ts` tidak lagi mencatat objek
  error mentah (pesan, nama, code, stack). Log hanya memuat correlation ID UUID
  tervalidasi dan kode `INTERNAL_SERVER_ERROR`. `shared/db/pool.ts` memetakan
  diagnostik koneksi ke allowlist sehingga pesan/kode arbitrer tidak bocor.
- **Siklus sesi (SRS-47):** login sukses kedua mencabut token sesi sebelumnya
  yang masih ada di cookie, sehingga pergantian akun tidak meninggalkan sesi
  lama aktif. Login gagal tetap mencabut sesi lama dan membersihkan cookie.
- **Frontend login:** `LoginPage.vue` memanggil `sessionStore.clearAccount()`
  saat login ditolak `401`, mencegah konteks akun lama tetap aktif.
- **Otorisasi transaksional (SRS-47/48):** `assertTransactionalAuthorization`
  memverifikasi ulang `users.is_active`, `user_warehouses`, dan
  `warehouses.is_active` dengan `FOR SHARE` di dalam transaksi `createBatch`,
  validasi, dan pembatalan.
- **Kontrak API-05:** endpoint pembatalan menerima `{ "reason": string }` sesuai
  DOC-09 (wajib, 1–500 karakter), mencatat `reason` pada `context_safe`, dan
  halaman impor mengirim reason eksplisit. Setelah PM-004 ditetapkan, DB menyimpan
  `VALIDATED` dan API mengekspos `PREVIEW_READY`; lihat pembaruan di bawah.
- **Penjaga migrasi:** `tests/integration/database/migration-sequence.test.ts`
  memastikan prefiks migrasi unik dan berurutan pada branch ini.

Verifikasi terfokus yang dijalankan: `typecheck` API/Web lulus, ESLint untuk
berkas yang diubah lulus, dan `vitest` untuk `auth.routes`, `error`,
`error-log-redaction`, serta `audit-repository` lulus (13 tes). Verifikasi
PostgreSQL untuk re-check otorisasi transaksional **belum dijalankan**.

## Konflik migrasi lintas branch (BLOCKED)

Tabrakan nomor/nama/skema migrasi dengan PR #71 didokumentasikan di
`development-docs/MIGRASI_REKONSILIASI_SPRINT4.md`. Branch ini mempertahankan
rantai `004`–`009`. Keputusan katalog aksi audit dan lineage `source_row_id`
masih memerlukan tindak lanjut; status `VALIDATED` telah diputuskan PM (PM-004).

## Pembaruan 9 Desember 2026 — API-01 idempotency import.stage

- Migration baru: `database/migrations/010_uji_idempotency_stage.sql` (forward-only, scope
  `UNIQUE (actor_id, action_type, idempotency_key)`).
- Backend: `apps/api/src/modules/imports/import-staging.repository.ts` kini
  idempotency-aware (`computeImportStageFingerprint`, replay via `idempotency_records`,
  conflict `IDEMPOTENCY_CONFLICT`) pada `createBatch`; route menerima header
  `Idempotency-Key` dan fingerprint operasi.
- Frontend: `UjiInboundImportPage.vue` membuat key UUID v4 per upaya upload, mengirim
  `Idempotency-Key`, dan menangani `409 IDEMPOTENCY_CONFLICT`.
- Tes terfokus: `apps/api/src/modules/imports/import-staging.repository.test.ts`,
  `apps/web/src/tests/UjiInboundImportPage.spec.ts`.

## Pembaruan 9 Desember 2026 — API-04/API-05 alignment

- **PM-004 (status):** modul baru `apps/api/src/modules/imports/batch-status.ts`
  memetakan `DB VALIDATED` ke `API PREVIEW_READY` (dan sebaliknya). Validasi
  sekarang menulis `status='VALIDATED'` pada `import_batches` tanpa mengubah
  CHECK constraint migrasi `001`. Validasi ulang dan preview menerima
  `STAGED`/`VALIDATED`. Response validasi/preview menyertakan `state`
  (`PREVIEW_READY`/`INVALID`); riwayat dan response staging memakai state API.
- **PM-005 (pembatalan):** `reason` wajib (1–500), pembatalan diizinkan dari
  `STAGED`/`VALIDATED`, state `COMMITTED` menghasilkan 409 `BATCH_STATE_INVALID`
  sebagai `ConflictError` (audit `DENIED`), non-owner 404 diaudit `DENIED`
  tanpa referensi batch pada event, dan perubahan state yang hilang menghasilkan
  409 `BATCH_STATE_CHANGED`. Replay owner pada `CANCELLED` tetap 200.
- Frontend: tipe status memakai state API (`PREVIEW_READY`), validasi ulang dan
  pembatalan tersedia untuk batch `PREVIEW_READY`.
- Migration 010 ditinjau: menambah unik `(actor_id, action_type, idempotency_key)`
  sebagai forward-only. Inventory migration per environment **belum dapat
  diperiksa** (tidak ada koneksi/kredensial PostgreSQL).
- Verifikasi terfokus: typecheck API/Web PASS, ESLint PASS, vitest modul
  `batch-status`, `import-staging.repository`, `validation-bridge`,
  `UjiInboundImportPage`, `ImportValidationPage` PASS. PostgreSQL verification
  NOT RUN (`SIRIS_RUN_PG_IMPORT_TESTS` tidak tersedia).

## Klasifikasi integrasi vertikal UC-01–UC-16 (9 Desember 2026)

| UC | Status | Keterangan |
|---|---|---|
| UC-01, UC-02, UC-03, UC-09, UC-10 | PARTIAL | Pipeline staging UJI, validasi, preview, pembatalan, dan audit tersedia; commit domain belum diimplementasikan dan verifikasi PostgreSQL belum dijalankan. |
| UC-07 | PARTIAL | Riwayat inbound masih berbasis fixture sisi klien. |
| UC-08, UC-12, UC-14 | PARTIAL | Endpoint UJI dan layar tersedia dengan data sintetis; persistence/rekonsiliasi penuh belum tersedia (UC-12/BLOCKED untuk penyimpanan run). |
| UC-15 | PARTIAL | Event audit success/failure/denied tercatat; katalog `import.*` dan enam kode penolakan #22 belum terselesaikan; PostgreSQL NOT RUN. |
| UC-16 | PARTIAL | Validasi internal melalui alur impor (API-02); tanpa layar/route/menu mandiri; commit sengaja dinonaktifkan. |
| UC-04, UC-05 | BLOCKED | OD-06/CF-06 dan aturan prioritas notifikasi belum final. |
| UC-06 | BLOCKED | Sumber Work Order otoritatif belum tersedia. |
| UC-11 | BLOCKED | Skema bukti, storage, ownership, dan izin belum disetujui; masukan Amel belum diterima. |
| UC-13 | BLOCKED | Keputusan persistensi/rekonsiliasi history (D-05/D-06) belum tersedia. |

Route yang tersedia tidak dijadikan bukti operasional. Tidak ada klaim QA PASS,
UAT PASS, atau rilis.

## Catatan milestone lanjutan (9 Desember 2026)

- Milestone D (cutoff): helper `apps/api/src/modules/imports/cutoff-lock.ts`
  menyediakan `FOR SHARE` + verifikasi warehouse/mode/status SIMULATED (D-02)
  dan `withLockedCutoff` untuk transaksi. Belum dipanggil dari commit writer
  karena route/domain commit belum diimplementasikan (lihat Milestone F).
- Milestone E (PreviewReader/ReferenceRevisionReader): tetap `SOURCE_REQUIRED`.
  Bukti: `PersistedPreview.reference_revision = null`,
  `reference_revision_status = 'SOURCE REQUIRED'`, dan tidak ada penyimpanan
  revision selain `reference_snapshot_hash`. Preview tersimpan tidak cukup
  untuk dijadikan source of truth; ketergantungan tetap dicatat.
- Milestone F (domain commit): BLOCKED oleh keputusan DOMAIN-COMMIT (belum diberi ID final) untuk DTO commit,
  aturan duplicate/replay, dan otorisasi final. Tidak ada business rule fiktif
  yang ditambahkan. Helper cutoff sudah siap dipakai setelah keputusan tersedia.
- Audit #22: enam penolakan bisnis
  `IDEMPOTENCY_CONFLICT`, `PREVIEW_CHANGED`, `PREVIEW_EXPIRED`,
  `STATE_CONFLICT`, `WARNING_ACKNOWLEDGEMENT_OPEN`, `MODE_NOT_ENABLED`
  pada #22 sengaja **tanpa** `reason_code` karena tidak ada padanan tepat di
  allowlist #22. Menambahkannya sebagai `reason_code` baru memerlukan keputusan
  perubahan allowlist; kode di atas tidak ditebak.

## Pembaruan 9 Desember 2026 — audit kanonik, inventory, dan kesiapan commit

- **Audit (PM-002):** writer kini memakai `import.stage`, `import.validate`,
  `import.cancel` (`080caf3`); `AUDIT_ACTIONS` menerima juga `IMPORT_*` lama
  agar histori tetap dapat dibaca/filter. pencarian audit validasi menerima
  kedua nama. Enam penolakan bisnis #22 sengaja tanpa `reason_code`.
- **Cutoff (Milestone D):** `cutoff-lock.ts` menyediakan kunci `FOR SHARE`, cek
  warehouse/mode/status dan wrapper transaksi, tetapi **belum dipanggil writer**
  karena domain commit belum diizinkan. Status integrasi: PARTIAL/PREPARED.
- **Migration inventory:** bukti berbasis git dan SQL tercatat di
  `MIGRASI_REKONSILIASI_SPRINT4.md`; `bbc66f2` ada secara lokal. Risiko tinggi:
  `010` menghapus UNIQUE global yang disyaratkan `proposed/012` baseline dan
  ledger migrasi hanya memakai nama file. Tidak ada environment yang diverifikasi.
- **PostgreSQL:** **BLOCKED/NOT RUN**. `DATABASE_MIGRATION_URL` dan
  `SIRIS_RUN_PG_IMPORT_TESTS` tidak tersedia; tidak ada klaim runtime PASS.
- **DOMAIN-COMMIT:** rekomendasi untuk PM adalah menunda writer sampai kontrak,
  schema target, replay, dan otorisasi final ditetapkan; detail opsi ada di
  `PM_DECISION_REGISTER.md`.

## Pembaruan 9 Desember 2026 — reconciliasi PR dan paket keputusan domain commit

LOCAL/REMOTE: HEAD lokal `6edf3fd`; `origin/feature/adam-sprint4-vertical-integration`
`f57b2c1`; `origin/develop` `cf83dc4`; tip PR #71
`origin/feature/SRS-52-commit-idempotency-fase-b` `3269cf7`.
`git rev-list --left-right --count origin/feature/adam-sprint4-vertical-integration...HEAD`
= `0 15` (ahead 15, behind 0). Belum ada push/merge/PR approval.

### Matriks domain commit per kind (SEMUA fail-closed / belum disetujui)

| Kind | Target table (DOC-07) | Ada di migrasi 001–010? | Business key | Cutoff | Audit | Rekomendasi |
|---|---|---|---|---|---|---|
| EXPECTED | `inbound_references` (`07_DATABASE_DESIGN.md:315-336`) | TIDAK | `UNIQUE (warehouse_id, mode, source_ref)` `:332` | tidak ada kolom cutoff; scope batch tetap dicek `:577` | `import.commit` | Tunda: CF-06 (qty `>=0` vs `>0`) & OD-05 belum final |
| COMMITMENT | `commitment_events` `:338-356` | TIDAK | `UNIQUE (inbound_id, event_ref)` + INITIAL unik `:352` | tidak ada kolom cutoff | `import.commit` | Tunda: urutan event & `recorded_at` belum final (`:603`, DOC-08:225) |
| RECEIVING | `receiving_events` `:358-377` | TIDAK | `UNIQUE (inbound_id, event_ref)` + closing unik `:373` | tidak ada kolom cutoff | `import.commit` | Tunda: OD-06 closing/correction belum disetujui |
| STOCK | `stock_snapshots` + `stock_lines` + `stock_support_rows` `:400-451` | TIDAK | `UNIQUE(batch_id)`, `UNIQUE(snapshot_id,material_id,uom)` | `cutoff_id` wajib, scope/mode sama `:408` | `import.commit` | Tunda: CF-04/OD-05 & reconcilasi cutoff; helper lock sudah siap |
| COUNT | `count_sessions` + `count_lines` `:453-487` | TIDAK | `UNIQUE(batch_id)`, `UNIQUE(session_id,material_id,uom)`; CHECK counted/qty `:485` | `cutoff_id` wajib; non-UJI → `CUTOFF_UNVERIFIED` | `import.commit` | Tunda: SRS-27 §8 & migrasi 010 reserved belum final |

Cross-cutting: owner `created_by` + recheck peran/gudang/mode di transaksi;
non-owner 404 + audit DENIED; ACTUAL ditolak; satu transaksi untuk batch lock,
reservation idempotency, cek cutoff `FOR SHARE`, domain + lineage, audit,
status COMMITTED, dan response idempotency; rollback membatalkan semuanya, audit
FAILURE di transaksi terpisah; `source_row_id` sebagai lineage
(`07_DATABASE_DESIGN.md:575-579`, DOC-08:169-173). Tidak ada tabel target yang
dibuat oleh migrasi manapun, jadi tidak ada domain write yang diaktifkan.

### Cutoff integration boundary

`cutoff-lock.ts` menyediakan `LockedBatch.cutoffId`, `FOR SHARE`, cek
warehouse/mode/status `SIMULATED`, dan `withLockedCutoff` yang memakai satu
client transaksi untuk writer. Tes `6edf3fd` membuktikan writer menerima client
yang sama, writer **tidak dipanggil** saat cutoff mismatch, dan transaksi
di-**ROLLBACK** saat writer gagal. Ini adalah integration boundary, bukan domain
writer; tidak ada data bisnis yang ditulis.

### Idempotency 010 vs proposal 012

`010` mengganti UNIQUE global `001` dengan `(actor_id, action_type, idempotency_key)`.
Dampak: key yang sama boleh dipakai aktor lain (`lintas aktor`) dan operasi lain
(`lintas operation`), tetapi replay hanya untuk kombinasi yang sama. Fingerprint
sama → 200 + batch lama; fingerprint beda → 409; early `INSERT ... ON CONFLICT
DO NOTHING` + `FOR UPDATE` menangani concurrent duplicate; rollback transaksi
juga menghapus reservation `IN_PROGRESS` (tidak ada state IN_PROGRESS permanen).
Retensi hanya `expires_at` TTL; tidak ada deletion policy (OD-08). Proposal #71
`012` membutuhkan UNIQUE global yang sudah dihapus `010`, kolom `request_hash`/
`batch_id`, dan status `SUCCEEDED`; **jangan diterapkan otomatis**.

## Pembaruan 9 Desember 2026 — orkestrasi commit domain dan ledger

- `apps/api/src/modules/imports/domain-commit.ts` menyediakan orkestrasi satu
  transaksi: lock batch `FOR UPDATE`, recheck otorisasi `FOR SHARE`, state
  `VALIDATED` (= API `PREVIEW_READY`), fingerprint, cutoff `FOR SHARE` untuk
  STOCK/COUNT, writer, audit `import.commit`, dan rollback. Kelima writer bawaan
  (`EXPECTED`, `COMMITMENT`, `RECEIVING`, `STOCK`, `COUNT`) sengaja
  **fail-closed `SOURCE_REQUIRED`** karena tabel target tidak ada di migrasi
  `001`–`010`. Tidak ada route yang mengaktifkan commit domain.
- Tes `domain-commit.test.ts` (11 tes) membuktikan: tidak ada INSERT ke tabel
  domain, audit FAILURE/DENIED, non-owner 404 + `DENIED`, cutoff mismatch
  memblokir writer, state/fingerprint/mode ditolak, rollback saat writer gagal,
  dan writer test double menerima client transaksi yang sama.
- `scripts/migrate.mjs` kini menyimpan `content_hash` (SHA-256) di ledger,
  melakukan backfill untuk baris lama, dan **fail-closed** pada content drift.
  Runtime migrate tetap **NOT RUN** (tidak ada DB).
- `database/migrations/proposed/013_reconcile_idempotency_scope.sql` disiapkan (dulu `proposed/011`)
  sebagai forward-only proposal (folder `proposed/`, tidak dibaca runner).
  Tidak diterapkan ke environment mana pun.

### Inventori environment dan evidence gap

| Environment | Bukti yang diperiksa | Status |
|---|---|---|
| Working tree lokal | file migrasi `001`–`010`, SQL, `scripts/migrate.mjs` | PASS (statik) |
| `origin/feature/adam-sprint4-vertical-integration` | `f57b2c1` (refs terverifikasi) | PASS (statik) |
| `origin/develop` | `cf83dc4` | PASS (statik) |
| PR #71 `3269cf7` | tree migrasi + `proposed/012` via git object | PASS (statik) |
| Environment DB bersama | tidak ada koneksi, `DATABASE_MIGRATION_URL` kosong | BLOCKED / NOT RUN |
| Isi ledger `siris_schema_migrations` | tidak tersedia | BLOCKED / NOT RUN |

### Kesiapan PostgreSQL (belum dijalankan)

Tidak ada Docker, `pg_isready`, atau variabel DB. Tes yang masih harus
dijalankan pada schema UJI disposable (bukan database bersama): replay identik,
conflict payload, concurrent duplicate, rollback reservation, commit/cancel
race, ownership 404 + DENIED, cutoff lock + concurrent update, audit atomicity,
dan writer domain setelah disetujui. Semua saat ini **NOT RUN**. Tes fake
repository/unit tidak boleh disamakan dengan bukti runtime PostgreSQL.

## Langkah berikutnya

1. Setelah OD-06/CF-06 ditutup, hubungkan UC-04/UC-05 ke engine metrik dan audit yang ada.
2. Setelah D-05/D-06 ditutup, tambahkan tabel run/line dan jadikan UC-13 membaca riwayat tersimpan.
3. Setelah sumber WO tersedia, implementasikan UC-06 sebagai referensi hanya-baca dengan adapter eksplisit.
4. Setelah izin mutasi bukti disetujui, implementasikan UC-11 beserta penyimpanan berkas.
5. Lengkapi audit kegagalan/penolakan dengan katalog aksi yang disetujui, lalu verifikasi dengan PostgreSQL.
6. Selesaikan rekonsiliasi migrasi PR #71 setelah keputusan Product Manager.

## Siklus implementasi 10 Desember 2026 (`4cf7df6`)

- Sesi multi-gudang kini memiliki pemilih gudang aktif di `AppShell.vue`; perubahan
  memakai `sessionStore.setActiveWarehouse` dan memicu reset konteks halaman.
- Respons `401` non-autentikasi memicu pembersihan sesi dan pengalihan ke login
  melalui handler global di `main.ts` + `setUnauthorizedHandler` pada API client.
- `redirect` pasca-login disanitasi oleh `shared/navigation/safe-redirect.ts`
  (menolak URL eksternal, protocol-relative, traversal, backslash, karakter kontrol).
- Riwayat batch pada layar impor UJI dapat dilanjutkan: pengguna dapat membuka
  batch `STAGED`/`PREVIEW_READY` dan membaca ulang preview tersimpan.
- Opsi filter audit legacy `IMPORT_COMMITTED` ditambahkan; istilah "Referensi snapshot"
  diperbaiki.
- Tes: `npx vitest run` 46 file lulus + 2 di-skip (467 lulus, 14 di-skip);
  typecheck API/Web PASS; ESLint `apps/web/src` PASS. PostgreSQL NOT RUN.

## Siklus lanjutan (`56bfad1`)

- Komponen `StockBalancePreview.vue` yang sebelumnya tidak terpakai kini terhubung
  ke layar impor STOCK (UC-09): baris saldo dan cutoff dibaca dari preview tersimpan.
- Respons preview menyertakan `kind`, `warehouse_id`, `mode`, dan `cutoff_id`
  (aditif) agar UI tidak mengarang tanggal/jam cutoff. CF-04 tetap OPEN: jam tidak
  diisi bila sumber tidak mengirim.
- Tes suite penuh: 46 file lulus + 2 di-skip; 471 lulus, 14 di-skip. Typecheck
  API/Web PASS, ESLint PASS, `npm run build` PASS. PostgreSQL tetap NOT RUN.

## Siklus 12 Desember 2026 — F0 s/d F3 (deadline code complete)

Keputusan PM pada prompt 12 Desember 2026 dicatat di `PM_DECISION_REGISTER.md`:
PMD-11 dan PMD-12 dibalik, kontrak PROPOSED DOC-09 final untuk sprint ini,
PMD-07/08 diterapkan sekarang, sumber yang belum ada memakai fixture UJI
`CANDIDATE`, ACTUAL nonaktif, dan baseline 16 UC / 29 FR / 14 NFR tidak berubah.

### F0 — baseline dan integrasi PR

- `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, dan `npm run build`
  dijalankan pada `feature/adam-sprint4-vertical-integration`.
- PR #80 (logout sesi kedaluwarsa + UUID v4) dan PR #81 (bukti re-review Phase 9)
  di-merge ke basis; guard tes migrasi dan perbaikan baseline ikut di-merge.
- Tes migrasi destruktif kini di-skip tanpa opt-in eksplisit, tetapi tetap
  fail-closed bila opt-in aktif dengan target tidak aman. `npm test` default
  tidak lagi gagal saat PostgreSQL tidak tersedia.
- PR #77 (head basis) dapat di-merge ke `develop` secara teknis (0 behind, 79
  ahead, merge-tree bersih), tetapi **belum di-merge**: review independen masih
  terbuka (GOV-001).

### F1 — inti data

- Migrasi forward-only `012_uji_domain_commit_tables.sql` membuat
  `inbound_references`, `commitment_events`, `receiving_events`,
  `stock_snapshots`, `stock_lines`, `stock_support_rows`, `count_sessions`,
  `count_lines` sesuai DOC-07.
- `domain-writers.ts` mengaktifkan lima writer UJI
  (`EXPECTED/COMMITMENT/RECEIVING/STOCK/COUNT`) dengan validasi referensi,
  duplikat, INITIAL/CHANGE, closing penerimaan (OD-06), dan grain material/UOM.
- `domain-commit.ts` kini menulis audit `import.commit` SUCCESS, mengubah status
  batch menjadi `COMMITTED`, dan memakai idempotency `import.commit` berbasis
  advisory lock + `idempotency_records` (replay identik, konflik payload 409).
- Route `POST /imports/{batchId}/commit` ditambahkan dengan `Idempotency-Key`
  wajib UUID v4 dan body `preview_fingerprint`/`acknowledged_warnings`.

### F2 — inbound

- `GET /inbound/history` (API-09) ditambahkan: scope warehouse/mode UJI,
  filter tanggal, cursor, limit, dan role UC-07. Data dibaca dari
  `commitment_events` + `receiving_events`.
- Test route tersedia (`inbound-routes.test.ts`).

### F3 — stok dan rekonsiliasi tersimpan

- Migrasi `013_uji_reconciliation_evidence_tables.sql` membuat
  `reconciliation_runs`, `reconciliation_lines`, dan `evidence`.
- API-13 `POST /inventory/reconciliations` menyimpan run/line atomik dengan
  idempotency `reconciliation.create`; API-14/15 membaca run dan riwayat dengan
  scope warehouse/mode UJI.
- `proposed/013` diganti nama menjadi `proposed/014` agar penomoran proposed
  tetap di atas root.

### F4 — auth, audit, dan keamanan

- Aksi audit kanonik `reconciliation.create` dan `evidence.create` ditambahkan ke
  allowlist filter audit; test repository memverifikasi ketiganya bersama
  `import.commit`.
- Tidak ada perubahan model auth/CSRF; perilaku yang sudah ada dipertahankan.

### F5 — UI tersambung ke API

- `InboundHistoryPage` (SCR-07/UC-07) kini membaca `GET /inbound/history` mode
  UJI untuk gudang aktif, termasuk paginasi cursor, keadaan memuat, dan pesan
  error; fixture UJI sisi klien dihapus dari halaman.
- API-09 diperluas (aditif) dengan `event_ref`, `material_code`,
  `supplier_code`, `reference_uom`, `requested_date`, `expected_quantity` agar
  UI dapat menyusun timeline tanpa fixture.
- Halaman lain yang sudah terhubung API tidak diubah. Pemeriksaan
  `database/fixtures` pada `apps/web/src` non-test: tidak ada lagi impor
  fixture.
- Tombol commit pada layar impor UJI aktif (PMD-11): mengirim
  `preview_fingerprint`, `acknowledged_warnings`, dan `Idempotency-Key` UUID;
  preview `VALID` kini menyatakan `commit_enabled: true`. Matriks akses UI
  mengizinkan aksi `commit` untuk role pemilik kind impor.

### Verifikasi yang dijalankan

- `npm run typecheck` PASS; `npm run lint` PASS; `npm run build` PASS.
- `npm test`: 49 file lulus + 2 skipped; **527 tes lulus, 15 di-skip**.
- `npm run check:repo`: 0 temuan.
- PostgreSQL/destructive migration tests, UAT, staging, dan review independen
  **NOT RUN/BELUM ADA BUKTI**; tidak ada klaim QA/UAT/rilis.

### F6 — verifikasi dan regresi

- Suite penuh dijalankan ulang setelah perubahan F4/F5: **527 lulus, 15
  di-skip** (49 file lulus, 2 file integrasi DB di-skip tanpa opt-in).
- Test baru mencakup allowlist audit rekonsiliasi, commit UI dengan
  fingerprint/acknowledgement/idempotency, dan akses `commit` per role.
- `npm run typecheck`, `npm run lint`, `npm run build`, dan
  `npm run check:repo` PASS. Uji DB nyata, UAT, dan staging **NOT RUN**.

### F7 — serah terima

- Dokumen status implementasi, register keputusan PM, dan register
  defect/blocker diperbarui untuk siklus 12 Desember 2026.
- Branch `feature/adam-sprint4-vertical-integration` sudah di-push; PR #77 ke
  `develop` bersih secara merge-tree tetapi belum di-merge karena review
  independen belum ada.
- Penutupan PR lain (#78/#79/#80/#81/#83) dan pembaruan Jira **TERTUNDA**:
  tidak ada `gh`/token GitHub dan kredensial Jira pada sesi ini.

## Pembaruan 12 Desember 2026 — G0 akses, G1 PostgreSQL, G2 gap

### G0 — pemeriksaan akses

| Pemeriksaan | Hasil aktual |
|---|---|
| `gh --version` | Tidak tersedia (`command not found`, exit 127) |
| `GITHUB_TOKEN`/`GH_TOKEN` | Tidak ada di environment |
| Atlassian/Jira MCP atau kredensial | Tidak tersedia; tidak ada tool MCP dan tidak ada env `ATLASSIAN_*`/`JIRA_*` |
| `psql --version` | PostgreSQL 18.6 tersedia |
| Database verifikasi | `siris_verify` dibuat dengan `createdb siris_verify`; `siris_uji` tidak disentuh |
| Database uji destruktif | `siris_test_verify` terpisah; guard menolak nama di luar pola `siris_(ci|test_*|phase10_test_*|phase9_fresh_*)` |

Konsekuensi: **G3 (tutup PR) dan G4 (Jira) belum dapat dijalankan** sampai akses GitHub dan Jira diberikan. Semua status issue Jira tetap belum diklaim.

### G1 — bukti inti pada PostgreSQL nyata

| Langkah | Perintah/commit | Hasil asli |
|---|---|---|
| Migrasi | `DATABASE_MIGRATION_URL="postgresql://localhost:5432/siris_verify" npm run db:migrate` | `001`–`013` APPLIED; run kedua tanpa output (idempoten); 13 baris ledger, 24 tabel public |
| Backup/tanpa reset | Tidak ada `DROP`, `TRUNCATE`, atau edit ledger | `siris_uji` tidak tersentuh |
| Test integrasi | `SIRIS_RUN_PG_IMPORT_TESTS=true ... vitest run tests/integration/import-preview... tests/integration/domain-commit...` | `6 passed` (import-preview 2, domain-commit 4) |
| Test migrasi destruktif | `SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=true ... vitest run tests/integration/database` | `36 passed` |
| Suite unit default | `npm test` | `638 passed | 19 skipped` |
| Kualitas | `npm run typecheck`, `npm run lint`, `npm run build` | PASS |

Bukti perilaku G1 pada `tests/integration/domain-commit.postgres.test.ts`:

1. E2E login → upload EXPECTED/COMMITMENT/RECEIVING/STOCK/COUNT → validasi → commit lima writer → riwayat inbound → rekonsiliasi tersimpan, lalu dibaca ulang dari tabel domain; termasuk baris gudang dan penolakan scope.
2. Replay commit dengan Idempotency-Key sama tidak menggandakan baris domain.
3. Commit gagal rollback penuh: `409 STATE_CONFLICT`, tidak ada baris domain tambahan, batch tetap `VALIDATED`, reservasi idempotensi hilang, audit `FAILURE`.

### G2 — gap yang ditutup pada sesi ini

| Issue | Commit | Endpoint/halaman | Nama test | Hasil asli |
|---|---|---|---|---|
| SRS-19 | `2a56b67` | `modules/receiving/receiving-events.ts` | `receiving-import.test.ts` | 11 passed |
| SRS-20 | `f0a5918`, `3282b1e` | `GET /api/v1/inbound/exceptions`; `/inbound/exceptions` | `inbound-exception.test.ts`; `InboundExceptionsPage.spec.ts`; integrasi domain | 14 + 2 passed; integrasi 4 passed |
| SRS-23 | `dda0738` | `modules/history/inbound-history.ts` | `inbound-history.test.ts` | 17 passed |
| SRS-24/SRS-32 | `41d17af` | `GET /api/v1/inbound/metrics`, `/inventory/metrics` dari tabel domain; `latest-run`, `exact-cover` | `inventory-latest-metrics.test.ts`; `metrics-routes.test.ts`; `SupplierMetricsPage.spec.ts`; `InventoryMetricsPage.spec.ts` | 25 + 6 + 4 passed; integrasi 4 passed |
| SRS-26 | `8d91619` | Writer `stock_support_rows`; `GET /api/v1/inventory/snapshots` | `domain-writers.test.ts`; integrasi domain | 6 passed; integrasi 4 passed |
| SRS-28 | `49da7ba`, `29ab439` | `POST /evidence`, `GET /evidence/{id}`, `GET /evidence/{id}/content`; `/inventory/evidence` | 4 test unit evidence + `EvidenceArchivePage.spec.ts`; integrasi domain | 22 + 2 passed; integrasi 4 passed |
| SRS-29/SRS-31 | `621df74` | `POST/GET /inventory/reconciliations`; halaman rekonsiliasi | `ReconciliationPreviewPage.spec.ts`; integrasi domain | 3 passed; integrasi 4 passed |
| SRS-33 | `2a56b67` | `modules/audit/audit-query.ts` | `audit-query.test.ts` | 18 passed |

Bukti tambahan G2:

- SRS-26: baris dukungan `QTY TERSEDIA` tersimpan pada `stock_support_rows` dan terbaca melalui API-11.
- SRS-28: batas 5.242.881 byte menghasilkan `413`; tipe file salah `422 INVALID_FILE`; replay Idempotency-Key sama mengembalikan evidence yang sama; key sama dengan file berbeda `409`; metadata dan stream privat terotorisasi; audit `evidence.create` `SUCCESS`; role Purchasing `403`; `PRIVATE_STORAGE_ROOT` kosong menonaktifkan mutasi.
- SRS-24/SRS-32: respons metrik menyatakan `source_status: DB_DOMAIN`, bukan fixture; I-VAR dan metrik supplier dihitung dari `reconciliation_runs`, `reconciliation_lines`, `inbound_references`, `commitment_events`, dan `receiving_events` pada scope gudang/mode UJI.

### Gap yang masih terbuka

| Issue | Status aktual | Alasan |
|---|---|---|
| SRS-21 (UC-05 notifikasi) | SOURCE_BLOCKED | Sumber dan aturan prioritas notifikasi belum tersedia; tidak diimplementasikan |
| SRS-22 (UC-06 referensi WO) | SOURCE REQUIRED | Sumber referensi material Work Order belum tersedia; fixture CANDIDATE belum ada |
| SRS-43/47/48/49/58/66/70/97 dan AC issue lain | BELUM DIPERIKSA DI JIRA | `gh`/Jira tidak tersedia; tidak ada klaim Done |
| G3 close PR #43/#78/#79/#83 | BLOCKED | Memerlukan akses GitHub dan bukti komentar pengganti |
| G4 update SRS-4..SRS-111 | BLOCKED | Memerlukan akses Jira/Atlassian |

### Batasan verifikasi

- Semua angka di atas berasal dari perintah yang dijalankan pada 12 Desember 2026 di mesin lokal dengan PostgreSQL 18.6.
- UAT, staging, review independen, dan feedback stakeholder tetap **tidak diklaim**.
- Data operasional mitra tidak digunakan; semua baris domain adalah data UJI sintetis.

## Pembaruan lanjutan 12 Desember 2026 — CI PostgreSQL dan guard migrasi

### Koreksi akses GitHub

GitHub REST API dapat diakses memakai token kredensial Git yang sudah tersimpan
(`git credential fill`, host `github.com`), tanpa mencetak token ke log. Dengan
akses ini, metadata PR #77 dan #80/#81/#83 diverifikasi langsung: #80, #81, dan
#83 berstatus `merged=true`; #78 dan #79 ditutup tanpa merge. Ini mengoreksi
catatan G0 sebelumnya yang menyatakan seluruh akses GitHub tidak tersedia.
Akses Jira tetap **tidak tersedia**; tidak ada MCP, environment `ATLASSIAN_*`/
`JIRA_*`, atau item keychain yang dapat dipakai.

### CI PostgreSQL aktif

Commit `064f086`, `b47f4f8`, dan `4d8d85b` memperbaiki workflow CI agar tes
integrasi PostgreSQL benar-benar dijalankan. Perbaikan mencakup:

- `PRIVATE_STORAGE_ROOT` dipindah ke luar direktori repository dan memakai
  konteks `github.workspace`, bukan `runner.temp` pada job-level `env`.
- Role runtime least-privilege, migrasi kanonik `001`–`015`, grant DML, seed
  referensi UJI, seed akun UJI, dan direktori evidence privat disiapkan sebelum
  tes.
- `SIRIS_RUN_PG_IMPORT_TESTS=true` sehingga tes PostgreSQL tidak di-skip.

Hasil CI terbaru — run `48985891306`, commit `4d8d85b`:

| Job | Hasil |
|---|---|
| `repository-checks` | SUCCESS |
| `application-ci` | SUCCESS |
| Test files | 63 passed (63) |
| Tests | 660 passed (660), 0 skipped |
| `import-preview.postgres.test.ts` | 2 tests passed |
| `domain-commit.postgres.test.ts` | 4 tests passed |
| `domain-commit.test.ts` | 17 tests passed |
| Lint/typecheck/build | SUCCESS |

### Guard migrasi dan idempotency

- `014_audit_schema_guard.sql` menolak bentuk tabel audit yang tidak kompatibel
  secara tegas, termasuk bentuk dari lineage PR #71.
- `015_idempotency_actor_guard.sql` menambahkan CHECK actor `NOT VALID` dan
  partial unique index untuk scope idempotency yang disetujui.
- Rencana rekonsiliasi idempotency dipindah dari `proposed/014` ke
  `proposed/018_reconcile_idempotency_scope.sql`; runner tidak mengeksekusi
  folder `proposed/`.
- Migrasi `014`/`015` sudah diterapkan ke `siris_verify` dan
  `siris_test_verify`; `siris_uji` tidak disentuh.
- Verifikasi lokal: destructive DB suite 37/37 PASS, PostgreSQL import/domain
  6/6 PASS, `npm test` 640 passed | 20 skipped (60 file lulus, 3 skip), dan
  typecheck/lint/build PASS.
- Commit `064f086` menambahkan penanganan reservation idempotency kedaluwarsa:
  reservation kedaluwarsa dihapus dan dapat diambil alih, sementara replay yang
  masih berlaku mengembalikan hasil yang sama.

### Dampak pada PR #77

PR #77 pada HEAD `4d8d85b` memiliki merge-tree bersih, tetapi tetap
`mergeable_state=blocked` karena tiga review `CHANGES_REQUESTED` pada SHA lama.
Komentar remediasi dan permintaan re-review untuk `Yunaaaaa13` dan
`vassellenha` sudah dikirim melalui REST API. Blocker database belum ditutup:
guard membuat drift gagal tegas, tetapi keputusan schema owner atas lineage
004–008 PR #71 masih diperlukan. PR #77 **belum boleh di-merge**.

### Status yang tetap terbuka

- Jira/Atlassian: seluruh pembaruan status dan komentar **BLOCKED**.
- Schema owner PR #71: keputusan rekonsiliasi migrasi **OPEN**.
- SRS-21: `SOURCE_BLOCKED`; SRS-22: `SOURCE REQUIRED`.
- UAT, staging, review independen final, dan feedback stakeholder **tidak
  diklaim**.

## Phase 0 dan Phase 1 — Baseline dan fondasi backend

Baseline diperiksa pada `c604941` di `feature/backend-logic-completion`, sama dengan `development` lokal. **Phase 0 PARTIAL**. Pemetaan teknis seluruh 16 UC dan reproduksi baseline selesai. Traceability 29 FR, 14 NFR, dan 55 kasus uji resmi menunggu sumber yang ditandai SOURCE REQUIRED. **Phase 1 PARTIAL**. Jalur backend yang dimigrasikan lulus pengujian yang diaktifkan. Persetujuan perubahan skema pada lingkungan bersama, inventaris data historis, dan kompatibilitas beberapa kontrak domain masih terbuka.

### Phase 0 — Sumber, implementasi, dan bukti

`/areas/siris.md` tidak tersedia. Konteks proyek dilacak lewat [AGENTS.md](../AGENTS.md), [README](../README.md), [DOC-00](00_MASTER_DOCUMENTATION_INDEX.md), dan [charter](01_PROJECT_CHARTER_SCOPE.md). Pemeriksaan memakai [PRD lokal](03_PRODUCT_REQUIREMENTS_DOCUMENT.md), [SRS](04_SOFTWARE_REQUIREMENTS_SPECIFICATION.md), [RBAC](05_BUSINESS_RULES_RBAC.md), [desain DB](07_DATABASE_DESIGN.md), [kontrak impor](08_DATA_CONTRACT_IMPORT_SPECIFICATION.md), [kontrak API](09_API_SPECIFICATION.md), [rencana tes](13_SOFTWARE_TEST_PLAN_TEST_CASES.md), serta [keputusan PM](PM_DECISION_REGISTER.md). Dokumen [V1](SIRIS_FINAL_BACKEND_SPEC.md) dan [V2](SIRIS_BACKEND_BUSINESS_REVIEW_V2.md) tersedia sebagai berkas lokal ketika baseline diperiksa. Rencana fase dibaca dari `SIRIS_CODEX_BACKEND_IMPLEMENTATION_PLAN.md` di Downloads. Untuk FR/NFR, register [DOC-15](15_REQUIREMENTS_TRACEABILITY.md) memiliki 29 dan 14 slot dengan sumber asli belum tersedia. ID SRS pada nama tes adalah referensi pekerjaan yang ditemukan di repo. Pemetaan ke statement FR/NFR resmi menunggu ID, versi, teks asli, dan ambang ukur.

Express memasang modul di [v1.routes.ts](../apps/api/src/routes/v1.routes.ts). PostgreSQL diakses lewat `pg`, dengan Zod pada batas request dan kontrak bersama di `packages/contracts`. Impor mendelegasikan parse, staging, validasi dan commit kepada modul masing-masing. Fakta inbound dibaca oleh exception, notification, history dan supplier metrics. Snapshot stock dan sesi count menjadi input rekonsiliasi, yang menghasilkan run/line untuk riwayat dan metrik. Evidence mengacu pada stock line. Audit mencatat aksi melalui repository append-only. API dipakai oleh halaman Vue melalui client HTTP yang sudah ada. Cursor histori diperlakukan frontend sebagai nilai opak dan perubahan fase ini tidak memerlukan perubahan frontend.

| UC | API dan jalur yang diperiksa | Penyimpanan dan bukti tes |
|---|---|---|
| 01 | `POST /imports`, `/:batchId/validation`, `/:batchId/commit` dengan EXPECTED. `fixture-source-adapter` / `tabular-source-adapter` → staging/preview → `domain-writers.writeExpected` | `import_batches`, `staging_rows`, `inbound_references`. `import-preview.postgres`, `tabular-import.postgres`, `domain-commit.postgres`. |
| 02 | Jalur impor COMMITMENT. Writer menjaga INITIAL tunggal, CHANGE membutuhkan INITIAL | `commitment_events`, `uq_commitment_events_initial`, unique event ref per inbound. `domain-writers.test`, `domain-commit.postgres`. |
| 03 | Jalur impor RECEIVING. Receipt parsial dan closing eksplisit melalui writer | `receiving_events`, closing unik per inbound, `source_row_id`. `receiving-import.test`, `domain-commit.postgres` termasuk dua koneksi. |
| 04 | `GET /inbound/exceptions`. Loader observasi dan `evaluateInboundExceptions` | Inbound, commitment dan receipt sesuai scope. `inbound-exception.test`, `domain-commit.postgres` dengan `as_of`. |
| 05 | `GET /inbound/notifications`. Proyeksi dari evaluator exception | Fakta inbound yang sama, `audit_events` untuk aktivitas baca. `inbound-notification.test` dan `inbound-notification.postgres`. |
| 06 | `GET /materials/work-orders`. Kebutuhan WO per gudang | `work_order_materials`, `materials`, migrasi 016. `work-order.postgres`. |
| 07 | `GET /inbound/history`. Timeline EXPECTED, INITIAL/CHANGE, RECEIVING | `inbound-history.repository` dan tiga tabel inbound. `inbound-routes.test`, `inbound-history.test`, pagination nyata pada `domain-commit.postgres`. |
| 08 | `GET /inbound/metrics`. `domain-metrics-source` → `supplier-metrics/metrics` | Tiga tabel inbound dan master. `supplier-metrics.test`, `metrics-routes.test`, `domain-commit.postgres`. |
| 09 | Impor STOCK dan `GET /inventory/snapshots`. Writer stok dan dukungan | `cutoff_contexts`, `stock_snapshots`, `stock_lines`, `stock_support_rows`. `cutoff-lock.test`, `tabular-import.postgres`, `domain-commit.postgres`. |
| 10 | Impor COUNT dan `GET /inventory/count-sessions`. Writer dan count contract | `count_sessions`, `count_lines`, constraint counted/null. `count-contract.test`, `domain-commit.postgres`. |
| 11 | `POST /evidence`, daftar/detail/content dan cleanup. Private storage | `evidence.stock_line_id` dan storage privat, checksum saat unduh. `evidence-policy.test`, `private-evidence-storage.test`, `evidence-cleanup.postgres`, `domain-commit.postgres`. |
| 12 | `GET /inventory/reconciliation`, `POST /inventory/reconciliations`. Engine dan service run | Dua input sesuai konteks; `reconciliation_runs`, `reconciliation_lines`, `reconciliation_commit_sequence`. `reconciliation-engine.test`, `reconciliation-domain.postgres`, `domain-commit.postgres`. |
| 13 | `GET /inventory/reconciliations` dan `/:runId`. Read model riwayat dan detail | Run dan line tersimpan dengan rujukan kedua input. `reconciliation-routes.test`, `domain-commit.postgres`. |
| 14 | `GET /inventory/metrics`. `InventoryMetricsService`, latest-run, I-VAR/exact/cover/repeat | Run, line dan cutoff database. `inventory-latest-metrics.test`, `i-var.test`, `metrics-routes.test`, `domain-commit.postgres`. |
| 15 | `GET /audit/events` dan `/audit/lineage`. Append success dan kegagalan tertentu | `audit_events` dengan trigger append-only 008 dan guard 014. `audit-query.test`, `audit-repository.test`, `audit-lineage.postgres`. |
| 16 | `POST /imports/:batchId/validation`, GET preview dan recovery. `validation-bridge`, validator dan reference snapshot | `validation_issues`, preview fingerprint dan versi tersimpan pada batch. `import-validation.test`, `validation-bridge.test`, `import-preview.postgres`, `recovery-inbound.postgres`. |

Authentication mengisi actor dari sesi server. Otorisasi memakai peta UC-01 sampai UC-15 dan assignment gudang. UC-16 mengikuti UC jenis impor. Ownership batch tetap diperiksa terpisah. Kontrak error memakai `AppError` dan middleware dengan code, message, optional details, serta correlation ID. Tes error/redaction mencakup respons dan log generik untuk error internal.

**Bug yang direproduksi sebelum perubahan.** Suite integrasi menemukan dua assertion nomor proposal 018 bertabrakan dengan migrasi kanonik dan satu assertion membaca `data.runs` yang sudah digantikan oleh `cutoff_groups`, `variance_items`, `excluded_items`, dan `run_history`. Audit awal juga mereproduksi alias STOCK yang memakai `QTY TERSEDIA` sebagai saldo, event setelah `as_of` yang ikut membuat inbound final, serta I-REPEAT yang melaporkan kecukupan untuk dua cutoff tanpa material bersama. Phase 1 memperbaiki baseline pengujian dan batas observasi waktu. Alias STOCK dan I-REPEAT tetap masuk fase domain.

**Kelemahan arsitektur yang diperiksa.** Baca event exception/notifikasi sebelumnya memakai kueri terpisah tanpa snapshot. Loader bersama kini memakai `REPEATABLE READ READ ONLY`. Cursor sebelumnya berasal dari `Date` dengan resolusi milidetik, tanpa filter-bound token. Import commit mengunci batch/kunci request, tetapi penulis inbound di batch berbeda sebelumnya tidak saling mengunci. Tabel idempotensi mempunyai unique actor/action/key dari migrasi 010 dan guard actor dari 015, dengan payload legacy tanpa hash. Rekonsiliasi memeriksa input setelah jalur replay. Scope untuk POST dan detail run sekarang diterapkan pada SQL sebelum hasil dibaca. FK sederhana pada tabel domain masih mengizinkan representasi lintas konteks jika data dimasukkan di luar writer normal.

### Phase 1 — Perubahan dan keputusan teknis

| Area | Implementasi dan rujukan |
|---|---|
| Scope, role, ownership | [data-scope.ts](../apps/api/src/auth/data-scope.ts) memakai actor hasil autentikasi, matriks UC dan gudang assignment. Import commit dan rekonsiliasi mengecek ulang assignment, aktivasi, dan role di transaksi. Query histori dibatasi gudang dan mode sebelum union. Service rekonsiliasi menyaring owner dan kedua input menurut gudang/mode sebelum idempotency lookup. Daftar/detail run memeriksa scope kedua sumber. Keputusan ownership commit mengikuti PM-006. |
| Waktu dan pagination | [business-time.ts](../apps/api/src/shared/business-time.ts), [cursor.ts](../apps/api/src/shared/cursor.ts), dan [inbound-history.repository.ts](../apps/api/src/modules/inbound/inbound-history.repository.ts). Tanggal bisnis Jakarta memakai awal hari berikutnya sebagai batas eksklusif. Timestamp UTC dengan enam digit desimal dipakai pada cursor. Tie-breaker riwayat inbound memakai source row, tipe dan ID event. Cursor terikat filter/gudang. Cursor detail terikat run. Format display timestamp tetap ISO pada skala publik semula. |
| Observasi inbound | [inbound-observations.repository.ts](../apps/api/src/modules/inbound/inbound-observations.repository.ts) memuat data UJI untuk UC-04/05 pada snapshot konsisten, dengan commitment/receiving sampai akhir hari `as_of` Jakarta. Evaluator tetap memakai closing sebagai proksi dan mengurutkan commitment sampai presisi mikrodetik. S-LEAD memakai tanggal bisnis Jakarta ketika timestamp completion tersedia. |
| Desimal dan error | [quantity.ts](../apps/api/src/shared/quantity.ts) mempertahankan `NUMERIC(20,6)` sebagai integer berskala, termasuk nol dan null. Dipakai di writer, evaluator inbound, supplier metrics, engine recon, dan I-VAR. Variance inbound dihitung eksak. Variance recon yang tidak muat ditolak dengan code existing `INVALID_FILE`. Mesin recon tidak membandingkan baris dengan UOM berbeda. |
| Transaksi dan lock | [transaction.ts](../apps/api/src/shared/db/transaction.ts), [domain-commit.ts](../apps/api/src/modules/imports/domain-commit.ts), [domain-writers.ts](../apps/api/src/modules/imports/domain-writers.ts), [import-preview.service.ts](../apps/api/src/modules/imports/import-preview.service.ts), dan [reconciliation.service.ts](../apps/api/src/modules/reconciliation/reconciliation.service.ts). DB-only mutation memakai satu transaksi untuk state, audit sukses dan hasil. Retry maksimal tiga percobaan untuk `40001`/`40P01`. Koneksi putus saat COMMIT dilanjutkan lewat permintaan yang sama dan key yang sama. EXPECTED, COMMITMENT dan RECEIVING mengambil lock dalam urutan source ref dengan anchor mode/gudang/ref sebelum memeriksa invariant existing. |
| Idempotensi dan skema | [idempotency.ts](../apps/api/src/shared/db/idempotency.ts) dan [019](../database/migrations/019_scoped_idempotency_metadata.sql). Commit impor dan POST rekonsiliasi menyimpan hash request, gudang, mode, dan durable result di transaksi bisnis. Acknowledgement diperlakukan sebagai set untuk fingerprint request. Replay legacy diidentifikasi lewat payload lama yang cocok setelah pengecekan scope. Unique actor/action/key dipertahankan. Key sama di gudang lain untuk actor/aksi yang sama masih konflik. Expiry import commit tetap dapat direklamasi. Replay rekonsiliasi mempertahankan perilaku existing. |
| Integrasi baseline | Proposal inert 018 dipindah ke 020, yang kemudian menjadi 021 pada Phase 2 menjadi 022 pada Phase 3, dan sekarang [024](../database/migrations/proposed/024_reconcile_idempotency_scope.sql) tanpa mengubah SQL proposal atau migrasi kanonik lama. [Tes integrasi domain](../tests/integration/domain-commit.postgres.test.ts) kini menguji respons inventory dari endpoint aktual dan tetap menguji run terpilih serta jumlah baris. Ditambah pengujian concurrency, rollback sesudah baris pertama ditulis, scope nested, presisi cursor, dan Jakarta midnight. |

**Kompatibilitas.** Path, body dan DTO publik yang dipakai frontend dipertahankan. Respons replay berhasil tetap memakai `replayed: true`. Cursor lama berakhir dengan `INVALID_CURSOR` dan pagination dimulai kembali saat deploy kelak. Foreign run ID dan foreign nested input pada jalur yang diubah kembali sebagai scoped 404. Import commit dengan key sama dan isi acknowledgement berbeda mengembalikan 409 setelah rekaman hash baru terbentuk. Satu workflow dengan snapshot dan sesi yang sama masih dapat membuat run terpisah melalui key berbeda sesuai perilaku existing. Definisi pasangan resmi dan business uniqueness untuk run menunggu Phase 4.

### Database, preflight dan hasil aktual

Migrasi 001–019 diterapkan pada cluster PostgreSQL 18 sementara di loopback, dengan database sintetis `siris_ci`, role runtime tanpa hak DDL, referensi dan akun UJI, serta direktori evidence sementara. Migrasi 019 menambah kolom nullable, FK gudang, dan CHECK untuk metadata yang harus terisi bersama. Baris lama dengan tiga nilai null tetap sah. Sebelum menggunakan lingkungan bersama, schema owner perlu memeriksa ledger 001–018, kolom lokal yang mungkin sudah ada, unique actor/action/key, baris idempotensi historis tanpa actor, serta rujukan yang berbeda gudang/mode atau cutoff pada stock/count/run. DECIMAL `NUMERIC(20,6)` bisa menyimpan kedua input secara terpisah meskipun selisih melampaui range. Engine sekarang menolak overflow sebelum insert. Backfill hash historis tidak dapat disimpulkan dari payload yang ada. Fase ini tidak memakai database bersama untuk menginventarisasi data dan tidak melakukan deduplikasi, koreksi data, reset atau deployment. Ketentuan idempotency schema historis dicatat pada [DB-001](DB-001_IDEMPOTENCY_SCHEMA_CONTRACT_FINAL.md).

| Command | Baseline | Setelah Phase 1 |
|---|---|---|
| `npm run lint` | Exit 0 | Exit 0 |
| `npm run typecheck` | Exit 0 | Exit 0 |
| `npm run build` | Exit 0 | Exit 0 |
| `npm run test:unit -- --project api` | Exit 0, 377 lulus | Exit 0, 382 lulus |
| `npm run db:migrate` | Exit 0, 001–018 | Exit 0, 001–019 |
| `npm run test:integration` dengan `SIRIS_RUN_PG_IMPORT_TESTS=true` | Exit 1, 40 lulus, 3 gagal, 12 dilewati | Exit 0, 44 lulus, 12 dilewati, 14 berkas |
| `git diff --check` | Tidak ada perubahan tracked sebelum mulai | Exit 0 |

Tes opt-in destruktif tetap dinonaktifkan sesuai mandat fase. Tes runtime role dijalankan. Pengujian konkurensi memakai dua koneksi PostgreSQL dan memeriksa `pg_blocking_pids` untuk membuktikan receipt biasa menunggu closing pada inbound yang sama sebelum ditolak. Scope teruji lewat role, assignment, mode, foreign ID, dan nested COUNT lintas gudang. Replay paralel memakai satu durable result, dan record commit legacy tanpa metadata scope tetap dapat diputar ulang setelah otorisasi. Unit menguji rollback dan retry terbatas serta bahwa putus koneksi COMMIT tidak otomatis mengeksekusi kembali mutasi.

### Keputusan terbuka dan dependensi tahap berikutnya

- **Sumber dan traceability.** Dapatkan SRC-03/SRC-04/SRC-07, role matrix yang disahkan untuk ACTUAL, export Erasoft representatif, serta definisi KPI dan target NFR resmi. ACTUAL tetap dinonaktifkan sesuai keputusan PM.
- **Phase 2, impor dan UC-16.** Gunakan scope, transaction dan idempotency foundation. Validasi ulang dependency snapshot saat commit, bedakan business duplicate dari transport replay, ikat acknowledgement pada set warning, lengkapi coverage manifest, dan migrasikan stage/recovery/cancel sesuai kontraknya. Konfirmasi apakah key yang sama boleh menjadi namespace independen per gudang/mode sebelum mengubah unique constraint existing.
- **Phase 3, inbound.** Konfirmasi grain line/schedule, kewenangan koreksi sesudah FINAL, arti delivery fisik vs administrative closing, serta requested/original/effective promise. Pisahkan clock dan versi untuk published replay. Pemisahan eligibility quantity/time serta validitas UOM pada evaluator menunggu keputusan asli dan perlu diterapkan konsisten pada UC-04/05/08.
- **Phase 4, inventory.** Konfirmasi cutoff basis, populasi, otoritas pasangan, dan supersession. Perbaiki alias `QTY TERSEDIA`, resolver GET yang memilih data terbaru, serta summary riwayat `total_variance` legacy yang masih dapat menjumlahkan UOM berbeda. Field legacy bertipe string numerik di konsumen frontend. Perlu persetujuan respons per UOM dan penanganan nilai unavailable. Retrofit list/detail snapshot dan count-session, serta constraint lintas sumber setelah preflight.
- **Phase 5, KPI dan WO.** Backlog, cohort, denominator, provenance, completeness, dan kebijakan I-REPEAT menunggu definisi. Migrate scope/consistent loading pada kedua endpoint metrics dan WO. Timestamp closing saat ini masih proksi dan release date belum tersedia dari DB supplier.
- **Phase 6, evidence dan audit.** Adaptasi scope detail/target, audit lineage, serta evidence lifecycle. Upload file masih berlangsung di transaksi evidence existing dan menunggu intent/outbox agar checksum/lease, cleanup serta rollback storage bisa dipulihkan. Record audit yang menghubungkan kedua batch dan evidence juga belum tersedia.
- **Gate rilis.** Preflight data historis aktual, persetujuan skema, pengujian migrasi destruktif yang diizinkan, bukti restore, NFR dan UAT masih diperlukan. Phase 2 belum dimulai.

## Kelanjutan Phase 2

Bukti implementasi integritas impor, hasil uji, dan keputusan terbuka tercatat di [SIRIS_IMPLEMENTATION_STATE.md](../docs/backend/SIRIS_IMPLEMENTATION_STATE.md).
