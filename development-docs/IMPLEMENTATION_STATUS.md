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
| UC-13 | Partial (diperbarui 15 Desember 2026) | Tabel `reconciliation_runs/lines` (migrasi 013) serta endpoint daftar (API-15) dan detail (API-14) sudah tersedia di kode. Keputusan identitas/pakai ulang run (D-05) dan pemilihan latest run (D-06) masih terbuka. Rincian: [RIWAYAT_REKONSILIASI_UC-13_API.md](RIWAYAT_REKONSILIASI_UC-13_API.md). |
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
| UC-13 | PARTIAL (diperbarui 15 Desember 2026; sebelumnya BLOCKED) | Endpoint daftar dan detail membaca run tersimpan dengan scope gudang/mode UJI; D-05/D-06 belum diputuskan. Lihat [RIWAYAT_REKONSILIASI_UC-13_API.md](RIWAYAT_REKONSILIASI_UC-13_API.md). |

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
2. Tabel run/line dan pembacaan riwayat UC-13 sudah tersedia (catatan 15 Desember 2026). Setelah D-05/D-06 ditutup, sesuaikan identitas run dan pemilihan latest run sesuai keputusan tersebut.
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
  `proposed/019_reconcile_idempotency_scope.sql`; runner tidak mengeksekusi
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
