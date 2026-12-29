# Ledger handoff improvement SIRIS

## Phase 00 — Audit statis, fit-gap dan baseline lock

| Field | Handoff |
| --- | --- |
| Phase | 00 · Audit statis, fit-gap dan baseline lock. |
| Input revision | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, tiga commit di depan ref lokal `origin/development` (`c604941`). Input untracked `SIRIS_Improvement_Backend_First_Phase_Prompts.md` SHA-256 `35e8359cb82f62311528ec6c5679323a1717929e70239e938e5c3e53705ec712` dan `AUDIT-AKTUAL.md` SHA-256 `af8e8b7543298b80830941218b1af7ce662bb43b1cce1e739e23362d37274cfb`. |
| Output revision | Worktree dokumentasi pada HEAD input. Identitas paket empat artefak Phase 00 yang dicatat oleh ledger ini adalah `3c2f9cbdadc3c884d22739c2522a82464862bb5c0a72388b468c431682f494ff` dengan prosedur di bawah. |
| Scope | Audit 16 UC, baseline 29 FR/14 NFR, CR-01–CR-11, struktur, data, kontrak, hak akses, migrasi dan gate. Formal requirement berstatus `SOURCE_REQUIRED`. |
| Changed files | [BASELINE_LOCK.md](BASELINE_LOCK.md) untuk revisi dan audit repositori, drift serta roadmap. [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md) untuk jalur kode dan acceptance 16 UC. [CHANGE_REQUEST_REGISTER.md](CHANGE_REQUEST_REGISTER.md) untuk prioritas, dampak, dependensi dan acceptance CR. [DECISION_REGISTER.md](DECISION_REGISTER.md) untuk fit-gap, sumber, safe default dan blocker. [PHASE_LEDGER.md](PHASE_LEDGER.md) mencatat handoff. |
| Migrations | Audit rantai top-level 001–023. Proposal di `database/migrations/proposed/024_reconcile_idempotency_scope.sql` di luar runner normal. Perubahan schema mendatang melalui migrasi additive, diverifikasi pada gate. |
| Contracts | Audit `/api/v1`, payload import kind, routes/API browser dan envelope/kode existing. Kandidat namespace dan schema dicatat sebagai usulan. Temuan format intake `.xls` terbuka untuk Phase 02. |
| Invariants | ACTUAL/UJI, gudang/role/object, source immutability, scoped replay/audit atomik, exact decimal/UOM, as-of WIB, lima jenis impor memakai UC-16 internal dan akses WO Production dipertahankan. Titik implementasi tercantum di matriks. |
| Decisions | `CONFIRMED` untuk baseline teknis saat ini. `PROPOSED` untuk CR dan desain additive. `BLOCKED` untuk formal FR/NFR, fit-gap/ACTUAL, aksi yang menunggu SOP/approval, serta publikasi dan produksi yang memerlukan bukti tambahan. |
| Testing | `NOT RUN`. Inspeksi source, konfigurasi, skema, dokumentasi, source tes dan Git. Audit lama dibaca sebagai referensi historis. |
| Status | `BASELINE_LOCKED` untuk implementasi scoped UJI. |
| Dependencies | Phase 01 memakai snapshot, matriks, backlog dan safe default ini. Pertahankan kompatibilitas kontrak/migrasi existing. Fase berikut memakai keputusan sumber/RBAC yang relevan dan menjaga capability yang bergantung approval tetap tertutup. |
| Known limitations | Bukti instalasi Erasoft mitra, redaksi resmi 29 FR/14 NFR, approval stakeholder, SOP verifikasi/case/retur, physical completion, ACTUAL dan profil gate masih terbuka. Kegagalan fixture upgrade dari audit lama perlu revalidasi pada Phase 09. |
| Next step | Phase 01 · Fondasi backend, schema, contracts dan RBAC. Phase 00 berakhir pada handoff ini sesuai aturan satu fase per eksekusi. |

Identitas paket dihitung dari output SHA-256 empat artefak berikut dalam urutan tetap dari root repositori. Ledger mencatat identitas tersebut.

```sh
shasum -a 256 development-docs/improvement/{BASELINE_LOCK,TRACEABILITY_MATRIX,CHANGE_REQUEST_REGISTER,DECISION_REGISTER}.md | shasum -a 256
```

---

## Phase 01 — Backend foundation, schema, contracts, RBAC

| Field | Handoff |
| --- | --- |
| Phase | 01 · Backend foundation, schema, contracts, RBAC. |
| Input revision | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`, Phase 00 `BASELINE_LOCKED` dan draft awal Phase 01 di worktree. |
| Output revision | Worktree lokal. SHA-256 manifest 25 artefak di bawah adalah `e533a4af2305cc3ef7860a984bb4afabc8165c3793a4be6c7a1edba0bf82743e`. |
| Scope | Fondasi domain, kontrak aditif, schema draft, RBAC, scope sesi, account access, transaksi/idempotency/outbox serta proyeksi audit aman untuk UC existing dan CR terkait. |
| Changed files | `apps/api/src/auth/{account-access,auth.repository,auth.service,auth.types,permissions,session-scope}.ts` untuk role, sesi dan perubahan akses. `apps/api/src/domain/rules/{case,correction,version}.ts` untuk aturan tunggal. `apps/api/src/modules/import-validation/types.ts` dan `apps/api/src/modules/imports/{domain-commit,imports.routes,staging-contract}.ts` untuk enum, capability dan session scope. `apps/api/src/audit/audit.repository.ts`, `apps/api/src/modules/audit/audit-events.repository.ts`, dan `apps/api/src/shared/db/{idempotency,workflow-mutation}.ts` untuk audit aman dan atomic write. `packages/contracts/src/{api,enums,foundation,index}.ts` untuk kontrak aditif. `database/migrations/proposed/025`–`027` sesuai manifest untuk schema. [Catatan fondasi](PHASE01_FOUNDATION_NOTES.md) dan ledger ini untuk handoff. |
| Migrations | Draft `025`–`027` di `database/migrations/proposed/` bergantung pada baseline `001`–`023`. Usulan `024` di luar dependensi. Registrasi kandidat saat freeze Phase 08 dan eksekusi hanya di gate Phase 09. |
| Contracts | `WarehouseScope`, version/expected version, exact decimal/UOM, freshness, cursor, `AccountRole`, account access DTO, permission, case/correction DTO dan `FOUNDATION_ERROR_CODES`. Lima import kind dari enum bersama. Login UJI memakai `UserRole` empat role bisnis. |
| Invariants | Canonical role/kind/owner, revocation dan active scope lock sebelum mutasi/replay, versi akses akun, source scope/immutability, state+audit+outbox+replay atomik dan proyeksi audit administratif privat. ACTUAL tertutup. |
| Decisions | `PROPOSED` untuk first-admin, bootstrap/access policy, approval reviewer, CR-07 damage/disposition, CR-08 weights/targets, recipient dan rollout schema. Primitif admin mengelola akun bisnis dengan assignment yang eksplisit. Producing event untuk import commit dihubungkan pada Phase 02. |
| Testing | `NOT RUN`. Inspeksi statis source, SQL, kontrak, dokumentasi dan Git. Pengujian pada gate Phase 09. |
| Status | `IMPLEMENTED_NOT_TESTED` |
| Dependencies | Phase 02 menggunakan contracts, aturan koreksi, scope, executor workflow dan draft schema `026`/`027`. Phase 05 memakai case state dan Phase 06 memakai outbox dan pemeriksaan sesi per siklus. Aktivasi akun admin memerlukan kebijakan disetujui dan rute Phase 07. |
| Known limitations | Draft schema belum terdaftar di runner. Login/provisioning Admin, approval koreksi dan penyelesaian case, kondisi barang, target KPI serta ACTUAL mengikuti register keputusan. Runtime, konkurensi dan migrasi belum diverifikasi. |
| Next step | Phase 02 · Import, kualitas data, dan revisi koreksi (UC-01/02/03/09/10/15/16). |

Identitas paket Phase 01 memakai keluaran SHA-256 setiap artefak dalam urutan berikut dari root repositori. Ledger mencatat identitas paket.

```sh
shasum -a 256 \
  apps/api/src/audit/audit.repository.ts \
  apps/api/src/auth/account-access.ts \
  apps/api/src/auth/auth.repository.ts \
  apps/api/src/auth/auth.service.ts \
  apps/api/src/auth/auth.types.ts \
  apps/api/src/auth/permissions.ts \
  apps/api/src/auth/session-scope.ts \
  apps/api/src/domain/rules/case.ts \
  apps/api/src/domain/rules/correction.ts \
  apps/api/src/domain/rules/version.ts \
  apps/api/src/modules/audit/audit-events.repository.ts \
  apps/api/src/modules/import-validation/types.ts \
  apps/api/src/modules/imports/domain-commit.ts \
  apps/api/src/modules/imports/imports.routes.ts \
  apps/api/src/modules/imports/staging-contract.ts \
  apps/api/src/shared/db/idempotency.ts \
  apps/api/src/shared/db/workflow-mutation.ts \
  database/migrations/proposed/025_phase01_account_access.sql \
  database/migrations/proposed/026_phase01_corrections_cases.sql \
  database/migrations/proposed/027_phase01_outbox_inbox_analytics.sql \
  development-docs/improvement/PHASE01_FOUNDATION_NOTES.md \
  packages/contracts/src/api.ts \
  packages/contracts/src/enums.ts \
  packages/contracts/src/foundation.ts \
  packages/contracts/src/index.ts | shasum -a 256
```

---

## Phase 02 — Import, kualitas data, dan revisi koreksi (UC-01/02/03/09/10/15/16)

| Field | Handoff |
| --- | --- |
| Phase | 02 · Import, kualitas data, dan revisi koreksi (UC-01/02/03/09/10/15/16). |
| Input revision | `development` `@ b245d69` + Phase 00 (`BASELINE_LOCKED`) + Phase 01 (`IMPLEMENTED_NOT_TESTED`). |
| Output revision | Worktree lokal belum di-commit (perubahan pada `apps/api/src/modules/imports`, `import-validation`, `corrections`, `reconciliation`, `routes/v1.routes.ts`, `shared/db/workflow-mutation.ts`, `packages/contracts/src/import-quality.ts`, `database/migrations/proposed/028_phase02_import_workflow.sql`, dan `development-docs/improvement/`). |
| Scope | Pipeline 5 jenis impor UJI, validasi multi-komponen `STOCK`, proyeksi issue (`GET /imports/:batchId/issues`), workflow koreksi `DRAFT`/`COMMITTED` (`/corrections*`), outbox trigger impor (`028`), dan integrasi scope/version/idempotency. |
| Changed files | `apps/api/src/modules/corrections/{corrections.routes,corrections.service,corrections.repository}.ts`, `apps/api/src/modules/imports/{import-authorization,import-issue-projection,xlsx-archive,domain-commit,domain-writers,fixture-source-adapter,import-dependencies,import-preview.service,import-staging.repository,import-validation-context,imports.routes,inventory-source-content,postgres-reference-snapshot,staging-contract,tabular-source-adapter}.ts`, `apps/api/src/modules/import-validation/{stock-components,normalized-row-schemas,types,validation-service}.ts`, `apps/api/src/modules/reconciliation/reconciliation.service.ts`, `apps/api/src/routes/v1.routes.ts`, `apps/api/src/shared/db/workflow-mutation.ts`, `packages/contracts/src/import-quality.ts`, `database/migrations/proposed/028_phase02_import_workflow.sql`, [PHASE02_IMPORT_CORRECTIONS_NOTES.md](PHASE02_IMPORT_CORRECTIONS_NOTES.md), [PHASE_LEDGER.md](PHASE_LEDGER.md). |
| Migrations | Draft `028_phase02_import_workflow.sql` di `database/migrations/proposed/` (bergantung pada `025`–`027`; belum diterapkan). |
| Contracts | `ImportDataIssueDto`, `ImportDataIssuesDto`, `CreateCorrectionRequest`, `CorrectionDetailDto`, `ReviewCorrectionRequest`, `ApplyCorrectionRequest`; endpoint `GET /imports/:batchId/issues` dan `/corrections*`. |
| Invariants | 5 kind via UC-16 internal, authoritative `QTY AKHIR` tidak dihitung ulang dari movement, commit recheck scope & dependency lock, `expected_version` optimistic locking, immutability raw & histori, pemisahan role Purchasing vs Warehouse, serta blokir `SYSTEM_ADMIN` dari mutasi bisnis. |
| Decisions | `CONFIRMED` untuk pipeline UJI & UC-16 internal; `PROPOSED`/`BLOCKED` untuk approval koreksi formal mode ACTUAL dan dukungan `.xls` biner. |
| Testing | `NOT RUN` (mematuhi NO TEST POLICY Phase 02; pengujian terpusat pada Gate Phase 09). |
| Status | `IMPLEMENTED_NOT_TESTED` |
| Dependencies | Phase 03 menggunakan rule & immutability `domain-writers.ts` serta koreksi inbound; Phase 04 menggunakan `stock-components.ts` & coupling `reconciliation.service.ts`. |
| Known limitations | Belum dikompilasi/diuji (`NOT RUN`); migrasi `028` masih draft; `.xls` biner belum didukung. |
| Next step | Phase 03 · Supplier inbound reliability (UC-01–04, 07, 08). Phase 02 berhenti di sini. |
