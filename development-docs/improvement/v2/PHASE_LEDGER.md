# Ledger improvement v2.0 — SIRIS

## Phase 00 — Audit statis dan baseline lock

| Field | Handoff |
| --- | --- |
| Input | Ref `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, `origin/development` lokal `c604941`. Worktree memuat kandidat v1.0 Phase 01/02 tanpa commit. Snapshot sumber/config/input 353 path `0bc44ede2c7997effe56756f1b408c279a06ca95ffa582e4f30059d693e9bef5`. Prompt (2) v2.0 SHA-256 `333abec4ef15cc0c4228ee68755487c3448126674e605046b49fcbcdab5224d5`. Dibaca bersama AGENTS.md, README, audit historis, requirement/ledger lama, route, rules, schema, CI dan test sources. |
| Scope | UC-01–24, FR-01–50, NFR-01–20, BR-01–14 berdasar Bagian A v2.0, keputusan D2-01–12. Baseline lama UC-01–16 dipertahankan. Struktur dan redaksi final proposal, diagram, notulen dan persetujuan mitra `SOURCE_REQUIRED`. |
| Changes | [BASELINE_LOCK.md](BASELINE_LOCK.md) mencatat snapshot dan gap. [TRACEABILITY_24_UC.md](TRACEABILITY_24_UC.md) menautkan 24 UC/FR/NFR/BR dan acceptance. [RBAC_DECISION_MATRIX.md](RBAC_DECISION_MATRIX.md) memisahkan empat role dan aksi berizin. [DECISION_REGISTER.md](DECISION_REGISTER.md) mencatat keputusan/sumber dan dampak. [MIGRATION_CONTRACT_PLAN.md](MIGRATION_CONTRACT_PLAN.md) berisi DAG, schema/API/RBAC dan menu/route. [BACKEND_GATE_TEST_MATRIX.md](BACKEND_GATE_TEST_MATRIX.md) berisi spesifikasi gate. Ledger ini mencatat handoff. Semua dalam direktori `v2/` agar sejarah v1.0 tetap tersedia. |
| Output revision | Worktree dokumentasi v2.0 tanpa commit. Fingerprint enam artefak yang dicatat ledger ini `b0d076c2853e8e25700ce78dc39c9c685cde201e31a8a3c48af57a82e03a6ce9` memakai perintah di bawah. |
| Invariants | Empat role dan izin khusus Management, UC-16 internal, UC-17 distinct M, UC-18 report berbeda alur dari UC-24 verifikasi, UC-23 dua ID M. Raw/run/commitment immutable, UTC/WIB, exact decimal/per-UOM, replay reauthorize, UJI vs ACTUAL dan ERP sebagai pemilik transaksi resmi. Aspek baru berstatus target dan gap sesuai matriks. |
| Data | Fixture UJI dan dukungan format existing teridentifikasi. Workbook `.xls` mitra, source PO/release/completion, inspection, master/movement/WO ACTUAL, cutoff/population resmi dan KPI tambahan memerlukan bukti. Tidak ada penerimaan ACTUAL atau mitra pada fase ini. |
| Test status | `NOT RUN`. Inspeksi file, Git, tabel, references, manifest dan tautan lokal. Bukti audit lama diberi scope historis. Phase 09 menjadi gate backend, Phase 15 gate sistem dengan regresi backend. |
| Blockers | Proposal revisi/asli, diagram/notulen, fit-gap/ACTUAL, definisi KPI/SOP/authorization mitra dan approval rilis. Wajib UJI berikutnya mencakup eliminasi role kelima dari kandidat, positive path M reviewer UC-17 dan dua akun M untuk UC-23, serta workflow UC-18/19/20/21/22/24 dan delivery scoped. |
| Outcome | `BASELINE_LOCKED` untuk roadmap UJI v2.0. Status implementasi kandidat v1.0 tidak ditransfer ke fase v2.0. |
| Next | Phase 01 v2.0. Reuse source yang kompatibel dan harmonisasikan permission, account lifecycle, reviewer dan draft `025`–`028` sebelum memulai pekerjaan Phase 02 v2.0. |

### Cara mencocokkan identitas

Untuk input, gabungkan nama path tracked dan untracked non-ignored dalam `apps/api`, `apps/web`, `packages/contracts`, `database`, `scripts`, `tests`, `.github` dari `git ls-files -z --cached --others --exclude-standard`. Tambahkan `AGENTS.md`, `README.md`, `package.json`, `package-lock.json`, `tsconfig.base.json`, `vitest.config.ts`, `eslint.config.js`, `AUDIT-AKTUAL.md`, dan `SIRIS_Improvement_Backend_First_Phase_Prompts (2).md`. Deduplikasi dan urutkan path relatif. Hash gabungan SHA-256 mencatat setiap path UTF-8, byte NUL, digest SHA-256 biner dari isi atau literal `MISSING`, lalu byte newline. Output dihitung dari root repo dalam urutan tetap di bawah.

```sh
shasum -a 256 \
  development-docs/improvement/v2/BASELINE_LOCK.md \
  development-docs/improvement/v2/TRACEABILITY_24_UC.md \
  development-docs/improvement/v2/RBAC_DECISION_MATRIX.md \
  development-docs/improvement/v2/DECISION_REGISTER.md \
  development-docs/improvement/v2/MIGRATION_CONTRACT_PLAN.md \
  development-docs/improvement/v2/BACKEND_GATE_TEST_MATRIX.md | shasum -a 256
```

## Phase 01 — Fondasi backend, schema, kontrak, auth dan RBAC

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, baseline Phase 00 v2.0 dan kandidat sumber v1.0 yang tercatat di atas. D2-02/03/04/05, RBAC v2.0 dan roadmap Phase 01–08 menjadi dependensi. |
| Scope | Auth/RBAC empat role dan izin scoped, FR-23/24, fondasi policy/struktur UC-17–24, provisioning M, audit administratif dan kontrak additive. Pertahankan UC-01–16, FR/NFR lama dan pemisahan ACTUAL/UJI. |
| Changes | `apps/api/src/auth/{account-access,management.routes,permissions,scoped-permissions,password}.ts` untuk grant/lifecycle/current scope. `apps/api/src/domain/rules/{workflow-access,correction}.ts` dan `modules/corrections/{corrections.repository,corrections.service}.ts` untuk boundary reviewer. `audit/audit.repository.ts`, `modules/audit/audit-events.repository.ts`, `shared/db/workflow-mutation.ts` dan `routes/v1.routes.ts` untuk audit/outbox/routing. `packages/contracts/src/foundation.ts`, draft 025/026/027/029/030, README, [catatan fondasi](PHASE01_FOUNDATION_NOTES.md) dan ledger ini. |
| Output revision | Worktree pada HEAD input, 21 artefak yang dicatat ledger ini dengan fingerprint `a8638ed09df1acaee6f0684920be0f544ca0f983bfd7962ab82ead7f525f5945`. |
| Invariants | Empat role; delegasi M eksplisit per gudang; self-change dan admin terakhir terlindungi, sesi dicabut saat akses berubah. Audit admin privat. Actor M reviewer UC-17 berbeda dari submitter W/P. UC-18/UC-24 dipisah di schema/action. KPI maker/checker berbeda akun. Audit/outbox/replay satu transaksi untuk mutasi admin. |
| Data dan kontrak | Grant dan workflow kandidat hanya untuk UJI. Scope diberikan server, raw sumber tidak berubah. GET `/auth/permissions`; `/management/accounts`, access/reset/permissions dan `/management/audit`; boundary review UC-17 existing. Provisioning/reset memakai verifier dari proses operator terotorisasi, tanpa plaintext password di endpoint admin. |
| Migrations | Draft `025`–`030` tetap di `proposed/`, termasuk 028 existing. 029 bergantung pada 025/027/023; 030 bergantung pada 021/023/026/027. Rantai 001–023 dipertahankan. Bila draft lama pernah diterapkan di luar runner, lakukan preflight dan forward migration terotorisasi, termasuk penanganan role legacy tanpa auto-grant atau data loss. |
| Test status | `NOT RUN`. Inspeksi statis path/import, permission SQL vs shared contracts, auth/CSRF route, audit/outbox allowlist dan Git diff. Tidak memakai DB, test, build, lint, typecheck, seed atau server. |
| Blockers dan batas | Bootstrap belum dijalankan. Phase 02 harus mengimplementasikan positive approval/rejection UC-17, legal field/evidence/reimport, apply dan recompute. Service case/retur/disposisi/verifikasi, policy scoring dan delivery mengikuti fase berikutnya. Upload bukti non-stock menunggu adaptasi target di Phase 04. ACTUAL dan persetujuan mitra mengikuti D2-06/D2-08/D2-12. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. |
| Next | Phase 02 v2.0 · pipeline impor, issue projection dan UC-17 berversi. Pakai scoped `revision.approve`, distinct actor, revalidasi/stale/replay, dan draft evidence/lineage sebelum gate. |

Fingerprint output dihitung dari root repo dalam urutan tetap ini.

```sh
shasum -a 256 \
  README.md \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/auth/account-access.ts \
  apps/api/src/auth/management.routes.ts \
  apps/api/src/auth/password.ts \
  apps/api/src/auth/permissions.ts \
  apps/api/src/auth/scoped-permissions.ts \
  apps/api/src/domain/rules/correction.ts \
  apps/api/src/domain/rules/workflow-access.ts \
  apps/api/src/modules/audit/audit-events.repository.ts \
  apps/api/src/modules/corrections/corrections.repository.ts \
  apps/api/src/modules/corrections/corrections.service.ts \
  apps/api/src/routes/v1.routes.ts \
  apps/api/src/shared/db/workflow-mutation.ts \
  database/migrations/proposed/025_phase01_account_access.sql \
  database/migrations/proposed/026_phase01_corrections_cases.sql \
  database/migrations/proposed/027_phase01_outbox_inbox_analytics.sql \
  database/migrations/proposed/029_phase01_v2_management_bootstrap.sql \
  database/migrations/proposed/030_phase01_v2_business_workflows.sql \
  development-docs/improvement/v2/PHASE01_FOUNDATION_NOTES.md \
  packages/contracts/src/foundation.ts | shasum -a 256
```

## Phase 02 — Impor UJI, kualitas data dan koreksi berversi UC-17

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, spesifikasi v2.0, baseline Phase 00, boundary `revision.approve` Phase 01 dan pipeline existing UC-16. |
| Changes | `modules/import-validation` dan `modules/imports` untuk validasi/preview/commit, lineage CSV/XLSX dan issue projection. `modules/corrections`, `domain/rules/correction.ts`, `shared/identifiers.ts` dan `packages/contracts/src/import-quality.ts` untuk workflow UC-17, ID ketat dan kontrak. `inbound-observations.repository.ts` memilih versi release as-of. Draft 031 dan `scripts/import-source-dry-run.mjs` menambah lineage efek, job dan inspeksi lokal UJI. |
| Output revision | Worktree pada HEAD input, 24 artefak dengan fingerprint `9de59b41e01dbeb97b50ec68cfae51b696af487a1ea68cae86fba00bf2b7784d`. |
| Invariants | W/P hanya mengajukan sumber miliknya dalam domain dan gudang yang sah. Management review perlu grant per gudang dan identitas berbeda. Approval mengikat bukti, versi, fingerprint dan set warning pada commit atomik dengan audit, idempotency, outbox dan job. Histori raw, keputusan dan run lama dipertahankan. |
| Data dan kontrak | UUID workflow/issue baru 36 karakter, hash 64, referensi eksternal maksimum 128. CSV/XLSX template kandidat dan JSON fixture UJI. Data issue memiliki lineage aman dan action. Koreksi menyediakan list/detail, filter WIB, cursor dan status recompute. |
| Migrations | Draft `031_phase02_v2_correction_effects.sql` diletakkan setelah 025–030 di `proposed/`. Chain canonical 001–023 tetap. Registry dan preflight mengikuti Phase 08; eksekusi UJI disposable mengikuti Phase 09. |
| Test status | `NOT RUN`. Inspeksi statis kode, call site, kontrak, DDL dan `git diff --check`. Test, build, lint, typecheck, server, curl, migrasi, seed dan dry-run tool tidak dijalankan. |
| Blockers dan batas | `SOURCE_REQUIRED` untuk `.xls` biner dan layout ACTUAL yang belum dibuktikan. Bukti UJI berbasis unggahan; verifikasi otoritas ACTUAL dan lampiran privat lanjutan mengikuti D2-03/D2-08/D2-12. Job `PENDING` sampai consumer Phase 03/04 tersedia. Jika stok direvisi, pasangan aktif dapat membutuhkan COUNT yang merujuk versi stok baru. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 02](PHASE02_IMPORT_CORRECTION_NOTES.md) |
| Next | Phase 03 v2.0 · supplier inbound, penerimaan, exception, histori dan WO reference. Gunakan revisi efektif dan job inbound Phase 02, lalu teruskan sinyal perubahan lineage ke Phase 04/06/07. |

Fingerprint output dihitung dari root repo dalam urutan tetap ini.

```sh
shasum -a 256 \
  apps/api/src/domain/rules/correction.ts \
  apps/api/src/modules/corrections/correction-eligibility.ts \
  apps/api/src/modules/corrections/corrections.repository.ts \
  apps/api/src/modules/corrections/corrections.routes.ts \
  apps/api/src/modules/corrections/corrections.service.ts \
  apps/api/src/modules/import-validation/normalized-row-schemas.ts \
  apps/api/src/modules/import-validation/types.ts \
  apps/api/src/modules/import-validation/validation-service.ts \
  apps/api/src/modules/imports/domain-commit.ts \
  apps/api/src/modules/imports/fixture-source-adapter.ts \
  apps/api/src/modules/imports/import-issue-projection.ts \
  apps/api/src/modules/imports/import-preview.service.ts \
  apps/api/src/modules/imports/import-validation-context.ts \
  apps/api/src/modules/imports/imports.routes.ts \
  apps/api/src/modules/imports/postgres-reference-snapshot.ts \
  apps/api/src/modules/imports/staging-contract.ts \
  apps/api/src/modules/imports/tabular-source-adapter.ts \
  apps/api/src/modules/imports/xlsx-archive.ts \
  apps/api/src/modules/inbound/inbound-observations.repository.ts \
  apps/api/src/shared/identifiers.ts \
  database/migrations/proposed/031_phase02_v2_correction_effects.sql \
  development-docs/improvement/v2/PHASE02_IMPORT_CORRECTION_NOTES.md \
  packages/contracts/src/import-quality.ts \
  scripts/import-source-dry-run.mjs | shasum -a 256
```

## Phase 03 — Supplier inbound, inspeksi, histori dan referensi WO

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, baseline v2.0 dan workflow/antrean koreksi Phase 02. |
| Changes | `modules/import-validation` dan `modules/imports` untuk source order/inspeksi/WO dan urutan event. `modules/inbound`, `modules/exception`, `modules/work-order` dan `packages/contracts/src/inbound.ts` untuk filter, as-of, provenance, role dan output. `inbound-recompute.ts`, lifecycle server dan draft 032 menambah snapshot hasil koreksi. Traceability dan matriks ada di catatan Phase 03. |
| Output revision | 25 artefak worktree dengan fingerprint `6a5bd55538964c18d611d58d97f4dc74be135c28d9135edd74f1235a58866e4f`. |
| Invariants | Requested dan INITIAL tetap; event CHANGE/receipt append-only; FINAL dan UOM mengikuti engine existing. Inspeksi terpisah, menjaga jumlah dan bukti sumber. WO berasal dari kuantitas eksplisit dan tautan valid; peran P/R hanya baca. |
| Data dan API | UJI. List/detail/revisi inbound, histori dengan filter tanggal independen dan lineage, exception detail W/P dan agregat M, serta WO scoped. Order date tanpa nilai eksplisit tetap null. |
| Migrations | Draft `032_phase03_inbound_observations.sql` setelah 025–031, canonical 001–023 tetap. Registry dan eksekusi menunggu Phase 08/09. |
| Test status | `NOT RUN`. Pemeriksaan statis call site, predicate sebelum pagination, schema/lineage, role, worker dan `git diff --check`. Test, build, lint, typecheck, migrasi, seed, server, worker dan browser tidak dijalankan. |
| Blockers dan batas | ACTUAL, `.xls`, physical completion anchor, SOP/lampiran privat dan FR-50 membutuhkan kontrak/sumber atau fase lanjutan. Consumer domain `RECONCILIATION` dilanjutkan di Phase 04. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 03](PHASE03_INBOUND_NOTES.md) |
| Next | Phase 04 · persediaan, rekonsiliasi, bukti, investigasi selisih dan job domain RECONCILIATION. |

Fingerprint output dihitung dari root repo dalam urutan ini.

```sh
shasum -a 256 \
  apps/api/src/modules/corrections/correction-eligibility.ts \
  apps/api/src/modules/corrections/corrections.service.ts \
  apps/api/src/modules/exception/inbound-exception.routes.ts \
  apps/api/src/modules/import-validation/normalized-row-schemas.ts \
  apps/api/src/modules/import-validation/stock-components.ts \
  apps/api/src/modules/import-validation/types.ts \
  apps/api/src/modules/import-validation/validation-service.ts \
  apps/api/src/modules/imports/domain-writers.ts \
  apps/api/src/modules/imports/import-dependencies.ts \
  apps/api/src/modules/imports/import-issue-projection.ts \
  apps/api/src/modules/imports/postgres-reference-snapshot.ts \
  apps/api/src/modules/imports/tabular-source-adapter.ts \
  apps/api/src/modules/inbound/inbound-history.repository.ts \
  apps/api/src/modules/inbound/inbound-observations.repository.ts \
  apps/api/src/modules/inbound/inbound-order-read.ts \
  apps/api/src/modules/inbound/inbound-recompute.ts \
  apps/api/src/modules/inbound/inbound.routes.ts \
  apps/api/src/modules/work-order/work-order.repository.ts \
  apps/api/src/modules/work-order/work-order.routes.ts \
  apps/api/src/server.ts \
  database/migrations/proposed/032_phase03_inbound_observations.sql \
  development-docs/improvement/v2/PHASE03_INBOUND_NOTES.md \
  development-docs/improvement/v2/TRACEABILITY_24_UC.md \
  packages/contracts/src/inbound.ts \
  packages/contracts/src/index.ts | shasum -a 256
```

## Phase 04 — Persediaan, rekonsiliasi, bukti dan investigasi

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, keluaran Phase 03 dan job koreksi Phase 02. |
| Changes | Inventory catalog, movement dan detail COUNT. Filter histori/run/line, guard supersession, consumer revisi rekonsiliasi, workflow kasus selisih, perluasan bukti privat STOCK/COUNT/RECEIPT dan audit. Daftar artefak di bawah. |
| Output revision | 19 artefak dengan fingerprint `f9441f237a555f166218cfb1eabd1bf705e4bbf8d1aca783bf0c35278bbfa81a`. |
| Migrations | Draft 033–034 mengikuti canonical 001–023 dan draft 025–032. Status UJI; eksekusi menunggu gate. |
| Invariants | Pair terikat basis/cutoff dan fingerprint, jumlah eksak per UOM, evidence READY scoped dan sumber run lama immutable. Investigasi kasus selisih tidak mengubah stok; orang yang mengusulkan dan memeriksa berbeda. |
| Test status | `NOT RUN`. Hanya inspeksi statis dan `git diff --check`. |
| Blockers | ACTUAL, format biner `.xls`, lot/lokasi/minimum/konversi dan SOP formal menunggu sumber. Job rekonsiliasi menunggu pasangan aligned jika revisi stok belum memiliki COUNT kompatibel. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 04](PHASE04_INVENTORY_NOTES.md) |
| Next | Phase 05 · UC-18/19/20/21/22/24, workflow supplier, laporan kerusakan dan verifikasi fisik. |

```sh
shasum -a 256 \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/modules/evidence/evidence-jobs.ts \
  apps/api/src/modules/evidence/evidence-policy.ts \
  apps/api/src/modules/evidence/evidence.repository.ts \
  apps/api/src/modules/evidence/evidence.routes.ts \
  apps/api/src/modules/import-validation/stock-components.ts \
  apps/api/src/modules/inventory/inventory-catalog.routes.ts \
  apps/api/src/modules/inventory/inventory.routes.ts \
  apps/api/src/modules/reconciliation/discrepancy-cases.routes.ts \
  apps/api/src/modules/reconciliation/reconciliation-history.repository.ts \
  apps/api/src/modules/reconciliation/reconciliation-pair.repository.ts \
  apps/api/src/modules/reconciliation/reconciliation-recompute.ts \
  apps/api/src/modules/reconciliation/reconciliation.routes.ts \
  apps/api/src/routes/v1.routes.ts \
  apps/api/src/server.ts \
  apps/api/src/shared/db/workflow-mutation.ts \
  database/migrations/proposed/033_phase04_inventory_cases.sql \
  database/migrations/proposed/034_phase04_private_evidence_targets.sql \
  development-docs/improvement/v2/PHASE04_INVENTORY_NOTES.md | shasum -a 256
```

## Phase 05 — Workflow supplier, damage, disposisi, retur dan rekomendasi

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, inbound Phase 03, evidence Phase 04 dan grant scoped Phase 01. |
| Changes | Kasus, komunikasi, laporan/revisi damage, disposisi, pelaksanaan, retur, UC-24 verifikasi terpisah, dan rekomendasi sumber kasus. Rute `/damage-reports`, `/supplier-cases`, `/recommendations`, audit/outbox atomik. |
| Output revision | 9 artefak dengan fingerprint `a38604ab2e84bf31abd0aed499567c1e0ffd22e7d2368a1d109429b27dc2fec0`. |
| Migrations | Draft 035 sesudah 025–034 dan canonical 001–023, masih di luar runner. |
| Invariants | W/P/M mempunyai jalur berbeda, case dan keputusan berversi, proof READY exact source, verifikasi fisik sesudah eksekusi dan oleh akun berbeda. |
| Test status | `NOT RUN`. Inspeksi statis dan `git diff --check`. |
| Blockers dan handoff | Data ACTUAL/SOP belum diverifikasi. Phase 06 membawa event ke inbox. Rekomendasi berbasis fakta KPI mengikuti Phase 07. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 05](PHASE05_SUPPLIER_WORKFLOW_NOTES.md) |
| Next | Phase 06 · dispatch outbox, inbox scoped, audit dan freshness. |

```sh
shasum -a 256 \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/modules/supplier-workflow/damage.routes.ts \
  apps/api/src/modules/supplier-workflow/recommendations.routes.ts \
  apps/api/src/modules/supplier-workflow/supplier-cases.routes.ts \
  apps/api/src/modules/supplier-workflow/workflow.ts \
  apps/api/src/routes/v1.routes.ts \
  apps/api/src/shared/db/workflow-mutation.ts \
  database/migrations/proposed/035_phase05_supplier_workflow.sql \
  development-docs/improvement/v2/PHASE05_SUPPLIER_WORKFLOW_NOTES.md | shasum -a 256
```

## Phase 06 — Event, inbox empat role dan audit

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, event/audit dan scope dari Phase 01–05. |
| Changes | Draft 036, dispatcher lease/dedup/backoff, inbox owned `GET` dan mark-read, status job/freshness, filter/proyeksi audit empat role. |
| Output revision | 11 artefak dengan fingerprint `4c10c46029d36415bcd56e92112d3a5340331c4f3d239b49e338d65efe89998c`. |
| Migrations | Draft 036 mengikuti canonical 001–023 dan draft 025–035. Runtime delivery opt-in UJI. |
| Test status | `NOT RUN`. Inspeksi statis dan `git diff --check`. |
| Blockers dan batas | Latency tidak diukur. Linked WO/ERP ACTUAL dan FR-50 mengikuti bukti sumber D2. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 06](PHASE06_EVENTS_AUDIT_NOTES.md) |
| Next | Phase 07 · policy maker/checker KPI, dashboard empat role, filtering dan laporan Management. |

```sh
shasum -a 256 \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/auth/permissions.ts \
  apps/api/src/config/env.ts \
  apps/api/src/modules/audit/audit-events.repository.ts \
  apps/api/src/modules/audit/audit.routes.ts \
  apps/api/src/modules/notification/notification-inbox.routes.ts \
  apps/api/src/modules/notification/workflow-delivery.ts \
  apps/api/src/routes/v1.routes.ts \
  apps/api/src/server.ts \
  database/migrations/proposed/036_phase06_notifications_audit.sql \
  development-docs/improvement/v2/PHASE06_EVENTS_AUDIT_NOTES.md | shasum -a 256
```

## Phase 07 — KPI, scorecard, dashboard dan laporan

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, metric registry existing dan output Phase 01–06. |
| Changes | KPI immutable maker/checker, scorecards exact, dashboard empat role, preview/snapshot/export laporan, dan rekomendasi dengan source finding. |
| Output revision | 18 artefak dengan fingerprint `0def4386f8aaf9498ddb8ae876cf9ad821be93263aa5d5c82b511763436e0097`. |
| Migrations | Draft 037 mengikuti canonical 001–023 dan draft 025–036; DDL menunggu Phase 09. |
| Test status | `NOT RUN`. Inspeksi statis dan `git diff --check`. |
| Blockers dan batas | Physical completion/defect, metrik kondisional, SOP dan ACTUAL membutuhkan sumber terverifikasi. |
| Outcome | `IMPLEMENTED_NOT_TESTED`. [Catatan Phase 07](PHASE07_ANALYTICS_NOTES.md) |
| Next | Phase 08 · registry UJI, static closure, contract freeze dan matriks Gate 09. |

```sh
shasum -a 256 \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/modules/analytics/analytics-read.ts \
  apps/api/src/modules/analytics/dashboard.routes.ts \
  apps/api/src/modules/analytics/kpi-policy.routes.ts \
  apps/api/src/modules/analytics/reports.routes.ts \
  apps/api/src/modules/analytics/scorecard.ts \
  apps/api/src/modules/audit/audit-events.repository.ts \
  apps/api/src/modules/audit/audit.routes.ts \
  apps/api/src/modules/metrics/domain-metrics-source.ts \
  apps/api/src/modules/metrics/inventory-metric.repository.ts \
  apps/api/src/modules/supplier-workflow/recommendations.routes.ts \
  apps/api/src/modules/supplier-workflow/workflow.ts \
  apps/api/src/routes/v1.routes.ts \
  apps/api/src/shared/db/workflow-mutation.ts \
  database/migrations/proposed/037_phase07_analytics_reports.sql \
  development-docs/improvement/v2/PHASE07_ANALYTICS_NOTES.md \
  packages/contracts/src/analytics.ts \
  packages/contracts/src/index.ts | shasum -a 256
```

## Phase 08 — Finalisasi statis dan readiness backend

| Field | Handoff |
| --- | --- |
| Input | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, output Phase 00–07 dan jalur scope UJI. |
| Changes | Registry eksplisit canonical + 025–037 di `scripts/migration-runner.mjs`, flag disposable `--uji-v2` di `scripts/migrate.mjs`, suite `v2` pada skrip release, kontrak statis dan matriks gate. |
| Output revision | Backend scope SHA-256 `ee47e54f62e33d567576f7de29aff8a3195289cfbd5d67b7d070014b971b1978` dari daftar nama ditambah digest file terurut pada API, contracts, migrations, skrip gate, dan suite backend. |
| Test status | `NOT RUN`. Baca source/DDL/tests/config serta `git diff --check`; tanpa build, typecheck, lint, migration execution, seed, browser, DB atau server. |
| Outcome | `BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED`. [Readiness](BACKEND_READINESS.md) · [Kontrak statis](BACKEND_API_FREEZE.md) · [Matriks Gate](FULL_BACKEND_GATE_MATRIX.md) |
| Next | Gate 09 · eksekusi backend pada disposable UJI, coverage dan remediasi. Frontend tetap tertutup sampai hasilnya sah. |

## Pemeriksaan ulang Phase 00–08 sebelum Gate 09

Branch aktif `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, tiga commit di depan ref lokal `origin/development`. Worktree sudah memuat implementasi kandidat Phase 01–08, termasuk perubahan dan file baru yang dipertahankan. Hash spesifikasi v2.0 cocok dengan Phase 00. Baseline 16 UC/29 FR/14 NFR dipertahankan bersama target tambahan UJI 24 UC/50 FR/20 NFR. Dokumen primer mitra belum tersedia di repo dan batas ACTUAL tetap berlaku.

Pemeriksaan statis memeriksa kembali routing, cakupan empat role, ledger dan kontrak, registry migrasi, serta sumber tes. `git diff --check` berhasil. Belum ada pengujian dari pemeriksaan ulang ini. Identitas awal gate mencakup 290 path dari `apps/api`, `packages/contracts`, `database`, `scripts`, `tests`, `.github`, `package.json`, `package-lock.json`, `tsconfig.base.json`, `vitest.config.ts`, dan `eslint.config.js` dengan algoritme Phase 00. SHA-256 `589c3825c3a5411f727873469b8f5d96057b3f06b90a93ac3e11e2c5163d7388`.

## Phase 09 — Gate backend UJI

| Field | Handoff |
| --- | --- |
| Input | Kandidat Phase 00–08 v2.0 pada branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. |
| Changes | Administrasi dengan grant minimum, field sumber tanggal PO inbound, guard snapshot laporan, validasi target migrasi disposable dan regression coverage. Rincian file tercatat pada [laporan gate](BACKEND_GATE_REPORT.md). |
| Output revision | SHA-256 backend 290 path `25f749bf3d99eaabc0a3782c7dbc7bf0bc54e026ee1cdde359824c7fdbfc910b`. |
| Test status | Build contracts, typecheck dan build API, lint serta 33 tes guard/urutan berhasil. Project API mencatat 406 lulus, 32 gagal pada socket loopback dan 64 dilewati. Enam suite release berhenti sebelum setup cluster. |
| Outcome | `BLOCKED`. Lokal menolak socket loopback dan shared memory PostgreSQL. Migrasi, API/worker dan skenario UJI wajib menunggu pelaksanaan. |
| Next | Lanjutkan Gate 09 di lingkungan disposable yang bisa menjalankan PostgreSQL dan HTTP. Phase 10 menunggu gate lulus. |

Percobaan lanjutan menambah mode `gate` di runner release. SHA-256 backend `50213593f492e1a1d8208b5b59a70aadfc210663fe8e432e61e51f637d62323c` untuk 290 path. Lint, build contracts, typecheck dan build API berhasil pada kandidat ini. Runtime tetap `BLOCKED` pada socket loopback dan shared memory PostgreSQL. [Bukti percobaan lanjutan](BACKEND_GATE_REPORT.md#percobaan-lanjutan-pada-runner-lokal)

## Penutupan statis lanjutan Phase 04–08

| Area | Handoff |
| --- | --- |
| Phase 04 · FR-43 | `discrepancy-cases.routes.ts` menambah filter PIC dan tanggal WIB, target waktu eksplisit, cursor terkait filter, dan penguncian sesi saat list/detail. |
| Phase 05 · UC-18/19/20/21/22/24 | `supplier-cases.routes.ts` membuka tindak lanjut Purchasing pada kasus DAMAGE existing. `damage.routes.ts` mengikat kronologi, verifikasi fisik dan penutupan retur. `workflow.ts` dan `recommendations.routes.ts` mengikat bukti ke sumber yang tersedia. |
| Phase 06 · UC-15/NFR-17 | `workflow.ts` mencatat kegagalan mutasi setelah rollback ketika resource sudah terotorisasi, memakai kode aman dan tanpa outbox kegagalan. Status transaksi yang belum diketahui tetap dilaporkan sebagai `OUTCOME_UNKNOWN`. |
| Phase 07 · FR-47 | `dashboard.routes.ts`, `work-order.repository.ts` dan `packages/contracts/src/analytics.ts` menyediakan prioritas kasus/tugas, freshness dari commit sumber dan proyeksi WO bertaut sumber. |
| Phase 08 · Identitas | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, SHA-256 backend 290 path `548b5ce5f43361c53ec393421d01a72524555d74428cef327c2c10a05dbdf958`. Kontrak kandidat dicatat pada [adendum](BACKEND_API_FREEZE.md#adendum-penutupan-statis-backend). |
| Status | `IMPLEMENTED_NOT_TESTED` untuk penutupan statis ini. Inspeksi kode, constraint, scope, cursor, dan `git diff --check`. Test, build, lint, typecheck, migration, seed, worker dan server `NOT RUN` pada revisi ini. |
| Handoff | Gate 09 tetap prasyarat Phase 10 dan perlu dijalankan pada kandidat ini setelah penutupan logic backend. ACTUAL dan data/SOP kondisional tetap memerlukan sumber dan persetujuan. |

## Audit penyelesaian Phase 00–15 v2.0

Audit `development` menggunakan HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, worktree aktif, kontrak, migrasi, dan ledger v2.0. Dokumentasi Sprint 4 dan baseline lama menjadi bukti historis 16 UC/29 FR/14 NFR. Target v2.0 memakai 24 UC/50 FR/20 NFR dan BR-01–14. Sumber primer mitra belum teridentifikasi dalam repo.

| Phase | Status saat audit | Bukti atau prasyarat |
| --- | --- | --- |
| 00 | `BASELINE_LOCKED` | [Baseline dan konflik sumber](BASELINE_LOCK.md), [RBAC](RBAC_DECISION_MATRIX.md), [traceability](TRACEABILITY_24_UC.md). |
| 01 | `IMPLEMENTED_NOT_TESTED` | Empat role, provisioning M dan grant, draft 025–030. [Fondasi](PHASE01_FOUNDATION_NOTES.md) |
| 02 | `IMPLEMENTED_NOT_TESTED` | Lima jenis impor, kualitas, review UC-17 dan job. [Impor dan koreksi](PHASE02_IMPORT_CORRECTION_NOTES.md) |
| 03 | `IMPLEMENTED_NOT_TESTED` | Inbound, inspeksi, histori/filter sumber, WO dan recompute. [Inbound](PHASE03_INBOUND_NOTES.md) |
| 04 | `IMPLEMENTED_NOT_TESTED` | Stok/COUNT, bukti, rekonsiliasi dan kasus selisih. [Inventory](PHASE04_INVENTORY_NOTES.md) |
| 05 | `IMPLEMENTED_NOT_TESTED` | Supplier, damage, disposisi, retur, rekomendasi dan verifikasi fisik. [Workflow](PHASE05_SUPPLIER_WORKFLOW_NOTES.md) |
| 06 | `IMPLEMENTED_NOT_TESTED` | Outbox, inbox scoped dan audit. [Event dan audit](PHASE06_EVENTS_AUDIT_NOTES.md) |
| 07 | `IMPLEMENTED_NOT_TESTED` | Kebijakan KPI, scorecard, dashboard dan laporan. [Analytics](PHASE07_ANALYTICS_NOTES.md) |
| 08 | `BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED` | Menutup filter lineage dan nama material di `inbound.routes.ts` / `inbound-history.repository.ts`. SHA-256 backend 290 path `0a167a06df529640dadd0eca4eeab342789379fb9059b71341af6789805f769b`. [Readiness](BACKEND_READINESS.md) |
| 09 | `BACKEND_PASSED` untuk UJI | Kandidat final lulus pada Node 22/PostgreSQL 16.6; audit runtime nol temuan. API dan skema dibekukan. [Keputusan final](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji) · [Keamanan](DEPENDENCY_SECURITY_REPORT.md) |
| 10 | `IMPLEMENTED_NOT_TESTED` | Fondasi Vue, sesi dan izin scoped, dashboard empat peran, notifikasi dan area Administrasi. [Ledger Phase 10](PHASE_10_LEDGER.md) |
| 11 | `NOT_STARTED` | Menunggu handoff Phase 10 untuk Warehouse. |
| 12 | `NOT_STARTED` | Menunggu handoff Phase 11 untuk Purchasing dan Production. |
| 13 | `NOT_STARTED` | Menunggu handoff Phase 12 untuk Management. |
| 14 | `NOT_STARTED` | Menunggu handoff Phase 13 untuk integrasi frontend. |
| 15 | `NOT_STARTED` | Menunggu readiness frontend Phase 14 dan revisi backend yang lulus. |

Phase 08 selesai secara statis pada scope UJI yang tercatat. Skenario ulang Gate 09 harus menguji filter actor/batch lintas scope dan cursor, termasuk kombinasi dengan filter PO/tanggal. Jalur ACTUAL dan sumber bersyarat mengikuti [register keputusan](DECISION_REGISTER.md).

Gate 09 menambah assertion PostgreSQL pada `tests/integration/phase-v2.postgres.test.ts` untuk filter sumber histori, akses Purchasing pada kasus DAMAGE, dan pemisahan verifikasi fisik dengan penutupan retur. SHA-256 kandidat gate `6cdb550ccc7f998d1874240b5a514442aca51a56edf344fb0ace0b8baeb6bc81`. Hasil project API 406 lulus, 32 gagal pada `EPERM`, dan 64 dilewati. Gate tetap `BLOCKED` sampai PostgreSQL, migrasi dan HTTP dapat dijalankan di lingkungan UJI disposable.

Gate 09 lanjutan menambah cakupan delivery, expiry lease, dead letter, dua worker, read-state per recipient dan notifikasi Production bertaut WO. SHA-256 backend 290 path `c81b8bd05abff14291a7f8f0306f4f32cefb657672989dd203a949302d1ec522`. Lint, typecheck dan build berhasil. Project API mencatat 406 lulus, 32 gagal pada `EPERM` dan 65 dilewati. Phase 10–15 masih menunggu `BACKEND_PASSED`. [Eksekusi terbaru](BACKEND_GATE_REPORT.md#gate-09-setelah-penambahan-cakupan-delivery)

Pemeriksaan 29 Desember 2026 WIB mencocokkan HEAD, fingerprint kandidat, lockfile, runner release dan hash log terakhir. Status tetap `BLOCKED` dengan hasil runtime 406 lulus, 32 gagal pada `EPERM`, dan 65 dilewati dari eksekusi yang tercatat. Runner yang sama tidak digunakan ulang. Perintah di [handoff runner terotorisasi](BACKEND_GATE_REPORT.md#handoff-eksekusi-phase-09-pada-runner-terotorisasi) memeriksa kandidat, mencatat versi dan menyimpan hasil. Berhenti setelah keputusan Phase 09. Phase 10 memerlukan gate lulus dan otorisasi eksplisit.

Terminal terotorisasi kemudian menjalankan suite PostgreSQL dan HTTP. `regular` dan `opt-in` masing-masing memiliki dua kegagalan yang sama. `restore`, `runtime`, `cleanup` dan `v2` berhasil pada cuplikan run sebelum remediasi. Remediasi memperbaiki urutan cek expiry commit dan cakupan regresi ACTUAL sesuai PMD-05. Fingerprint kandidat 290 path `8e74bedbea4ebea4e4748a9526cf2ab71ffa2b2c537be955471c1fa976e99766`. Lint, typecheck, build dan 31 tes terarah lulus. Gate lengkap masih menunggu rerun Terminal. [Bukti dan hasil](BACKEND_GATE_REPORT.md#gate-09-dari-terminal-terotorisasi-dan-remediasi)

Rerun Terminal berikutnya meluluskan kedua regresi impor, termasuk seluruh 79 tes `regular` dan 93 tes `opt-in` yang dijalankan. Suite API meluluskan 398 tes dan gagal pada enam tes autentikasi. Runner mengunci origin, mode dan prefix sebelum suite API, serta mengisolasi dotenv. Suite v2 menambah pemulihan workflow melalui database disposable dengan revalidasi API dan replay UC-17. Kandidat terbaru menggunakan fingerprint 290 path `cdebf7126d55c0a8dce0a2638a9115569dcd41cb5cde4cf45a8af7b9e1f125b7`. Lint, typecheck, build, 37 tes terarah dan pemeriksaan origin tanpa socket lulus. Status `BLOCKED` menunggu rerun lengkap pada kandidat ini, bukti restore v2 dan kompatibilitas Node 22/PostgreSQL 16.6. [Hasil dan remediasi](BACKEND_GATE_REPORT.md#rerun-terminal-dan-isolasi-konfigurasi)

Eksekusi Terminal setelah isolasi konfigurasi selesai dengan exit `0` pada kandidat `cdebf7126d55c0a8dce0a2638a9115569dcd41cb5cde4cf45a8af7b9e1f125b7`. Log lengkap memuat 404 tes API lulus, tujuh tes v2 lulus, pemulihan canonical dan v2, serta notifikasi UC-17 teramati dalam 73 ms. Kandidat lanjutan `a4505cbd8bb13e64fd00fb08a008e88a6519ee4c8c04e1d71195af7aaef1196a` menambah lima skenario integrasi G06/G07/G08 serta assertion G10/G11. Lint lulus dan Vitest mendata 12 skenario. Runtime skenario baru, kompatibilitas Node 22/PostgreSQL 16.6 dan bukti acceptance penuh masih terbuka. [Log dan hasil](BACKEND_GATE_REPORT.md#gate-lokal-lulus) · [Matriks](FULL_BACKEND_GATE_MATRIX.md#bukti-lokal-dan-penutupan)

Rerun v2 pada kandidat `a4505cbd8bb13e64fd00fb08a008e88a6519ee4c8c04e1d71195af7aaef1196a` meluluskan 12 dari 12 tes, verifikasi restore 242 PK/FK dan dua file evidence, serta observasi UC-17 73 ms. Dry-run FR-29/30 lulus pada fixture sintetis lokal. Kandidat terkini `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf` menambah skenario G02/G04/G09. Lint dan daftar 13 skenario berhasil. Gate penuh pada kandidat terkini dan versi CI masih diperlukan sebelum pembekuan kontrak atau izin Phase 10. [Rerun v2 dan penutupan gap](BACKEND_GATE_REPORT.md#rerun-v2-dan-penutupan-gap)

Kandidat eksekusi dibekukan pada HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643` dan fingerprint 290 path `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`. Lint, build, typecheck, daftar 13 skenario dan pemeriksaan diff lulus. Preflight versi keluar `2` karena Node lokal 24.21.0. Versi PostgreSQL lokal 18.6 juga di luar toolchain CI yang diminta. Status tetap `BLOCKED`. Batch runtime selanjutnya adalah gate penuh pada Node 22 dan PostgreSQL 16.6 dengan pemeriksaan fingerprint sebelum dan sesudah gate. [Bukti dan handoff](BACKEND_GATE_REPORT.md#pembekuan-kandidat-untuk-gate-penuh)

Gate fungsional `PASSED` pada fingerprint awal `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`. Manifest, exit, log dan checksum diperiksa. Node 22.24.0/npm 10.9.9/PostgreSQL 16.6, exit gate dan log `0`, 404 tes API dan 13 tes v2 lulus, dua profil restore terverifikasi dan UC-17 teramati 76 ms. Tes dengan filter/opt-in berjalan pada suite khusus. [Gate fungsional](BACKEND_GATE_REPORT.md#gate-fungsional-node-22-dan-postgresql-166)

Remediasi Zod, cross-spawn, Vitest/Tinypool, dan ws menghasilkan kandidat `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dengan 291 path, termasuk manifest dev tooling web. Arsip scope kandidat fungsional tersimpan privat. Pada kandidat keamanan lint, typecheck/build dan 373 tes tanpa listener lulus. Gate runtime berhenti pada `EPERM` loopback, dan dua audit baru berhenti pada `ENOTFOUND` registry. Status akhir `BLOCKED` sampai kandidat keamanan memperoleh gate penuh dan hasil/disposisi audit. Phase 10 tidak dimulai. [Laporan keamanan](DEPENDENCY_SECURITY_REPORT.md)

### Final acceptance Phase 09

| Field | Keputusan dan bukti |
| --- | --- |
| Input | `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dari 291 path. |
| Suite | Gate Node 22.24.0/PostgreSQL 16.6 lulus dengan exit `0`. 404 API, 79 regular, 93 opt-in, 1 restore, 2 runtime, 2 cleanup, dan 13 v2 lulus. Seluruh skip terencana memiliki run yang lulus pada suite tujuan. |
| Keamanan | Runtime audit memiliki total nol. Audit penuh memiliki dua high dan 13 moderate pada tooling dev/CI. Disposisi teknis dibatasi pada backend UJI. |
| Perubahan penutupan | Dokumentasi dan inventaris saja. API, schema, kode dan lockfile tetap sama dengan fingerprint yang diuji. Freeze memuat 93 metode/jalur API, 66 tabel dan 242 PK/FK. |
| Outcome | `BACKEND_PASSED` untuk UJI. ACTUAL, UAT stakeholder dan produksi tetap belum disahkan. |
| Next | Berhenti setelah Phase 09. Phase 10 berstatus `NOT_STARTED` dan memerlukan otorisasi eksplisit. |

[Laporan final](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji) · [Disposisi dependensi](DEPENDENCY_SECURITY_REPORT.md#audit-registry-final-dan-disposisi-risiko) · [Freeze kontrak dan skema](BACKEND_API_FREEZE.md#freeze-final-uji)

### Phase 10 · Fondasi frontend

Fondasi Vue 3 selesai secara statis pada backend beku yang sama. Pengujian dan eksekusi frontend ditunda ke Phase 15. Phase 11 menunggu instruksi eksplisit. [Implementasi, matriks route dan handoff](PHASE_10_LEDGER.md)

### Phase 11 · Warehouse frontend

`IMPLEMENTED_NOT_TESTED` untuk UJI pada fingerprint Phase 09 yang sama. Inventaris mencakup sembilan menu Warehouse, aksi, pemetaan UC/FR/API dan batas sumber. Phase 12 menunggu otorisasi eksplisit. [Ledger Phase 11](PHASE_11_LEDGER.md)

### Phase 12 · Purchasing dan Production

`BLOCKED` untuk cakupan penuh. Alur Purchasing dan Production yang didukung diimplementasikan secara statis dengan backend beku yang sama. Review Phase 09 dibuka untuk pengajuan koreksi committed Purchasing, workflow yang membutuhkan bukti dan proyeksi pendukung master/retur. Phase 13 belum dimulai. [Ledger Phase 12](PHASE_12_LEDGER.md)

## Phase 09R · Remediasi kontrak dari Phase 12

`BACKEND_PASSED` untuk UJI pada fingerprint 294 path `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc`. Koreksi committed Purchasing UC-17 dan bukti privat scoped untuk UC-19–22 tersedia. Gate penuh berhasil dengan Node 22.24.0 dan PostgreSQL 16.6, dengan nol kegagalan dan nol skip wajib. Phase 12 dapat dilanjutkan setelah otorisasi. [Ledger Phase 09R](PHASE_09R_LEDGER.md)

## Phase 09R2 · Remediasi kontrak dari Phase 13

`BACKEND_PASSED` untuk UJI pada fingerprint 298 path `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Detail pengawasan kasus, lookup versi reset dan histori alasan kebijakan KPI lulus bersama seluruh gate backend. Prioritas eksplisit UC-22 menunggu keputusan scope. Phase 13R menunggu otorisasi. [Ledger Phase 09R2](PHASE_09R2_LEDGER.md) · [Freeze](BACKEND_API_FREEZE.md#freeze-final-phase-09r2)

## Phase 13R · Penyelesaian frontend Management

`IMPLEMENTED_NOT_TESTED` untuk UJI pada freeze 298 path Phase 09R2. Kontrak pengawasan kasus, bukti, reset scoped, dan tata kelola KPI telah terhubung. Prioritas eksplisit UC-22 ditunda sebagai scope opsional. Phase 14 siap setelah otorisasi. [Ledger Phase 13R](PHASE_13R_LEDGER.md)

## Phase 14 · Finalisasi UI/UX dan alur antar-role

`IMPLEMENTED_NOT_TESTED` untuk UJI pada freeze 298 path Phase 09R2. Inventaris mencatat 64 route yang merender halaman dan 48 komponen halaman terpasang. Semua 24 UC dipetakan ke interface, izin dan aksi. Rencana uji serta screenshot Phase 15 disiapkan melalui review statis. Eksekusi verifikasi Phase 15 menunggu otorisasi. [Ledger Phase 14](PHASE_14_LEDGER.md)
