# Phase 02 — Import Quality, Issue Projection & Correction Workflow Notes

- **Tanggal:** 27 Desember 2026
- **Status:** `IMPLEMENTED_NOT_TESTED` (NO TEST POLICY — verifikasi pengujian hanya pada Gate Phase 09)
- **Baseline Input:** `development` `@ b245d69` + Phase 00 (`BASELINE_LOCKED`) + Phase 01 (`IMPLEMENTED_NOT_TESTED`)

---

## 1. Inventaris Artefak Phase 02

### Shared Contracts (`packages/contracts`)
- [import-quality.ts](../../packages/contracts/src/import-quality.ts) — kontrak `ImportDataIssueDto`, `ImportDataIssuesDto`, `CreateCorrectionRequest`, `CorrectionDetailDto`, `CorrectionDecisionRequest`, `ReviewCorrectionRequest`, `ApplyCorrectionRequest`.

### Pipeline Impor & Validasi (`apps/api/src/modules/imports` & `import-validation`)
- `apps/api/src/modules/imports/import-authorization.ts` — pemisahan kewenangan mutasi/baca per kind (Purchasing: `EXPECTED`, `COMMITMENT`; Warehouse: `RECEIVING`, `STOCK`, `COUNT`; `SYSTEM_ADMIN` ditolak pada data bisnis).
- `apps/api/src/modules/imports/import-issue-projection.ts` — proyeksi baca `GET /api/v1/imports/:batchId/issues` (`INVALID`, `MISSING`, `NOT_COUNTED`, `WARNING`, status `fixable`, `validation_issue_id`, `resolution` aman operator, tanpa mengekspos raw lintas role).
- `apps/api/src/modules/import-validation/stock-components.ts` — validasi multi-komponen `STOCK` (authoritative snapshot `QTY AKHIR` tidak dihitung ulang dari movement).
- `apps/api/src/modules/imports/xlsx-archive.ts` & `tabular-source-adapter.ts` — penanganan archive XLSX dan adapter tabular.
- `apps/api/src/modules/imports/domain-commit.ts`, `domain-writers.ts`, `import-preview.service.ts`, `import-staging.repository.ts`, `import-dependencies.ts`, `imports.routes.ts` — commit recheck scope, lock dependencies, fingerprint + `warning_set_hash`, idempotent replay, recovery/cancel idempotent.

### Correction Workflow (`apps/api/src/modules/corrections`)
- [corrections.routes.ts](../../apps/api/src/modules/corrections/corrections.routes.ts) — endpoint `/api/v1/corrections`:
  - `GET /api/v1/corrections?warehouse_id=&mode=UJI&limit=`
  - `GET /api/v1/corrections/:id?warehouse_id=&mode=UJI`
  - `POST /api/v1/corrections?warehouse_id=&mode=UJI` (header `Idempotency-Key` UUID)
  - `POST /api/v1/corrections/:id/cancellation?warehouse_id=&mode=UJI`
  - `POST /api/v1/corrections/:id/review?warehouse_id=&mode=UJI` (`APPROVED` / `REJECTED`)
  - `POST /api/v1/corrections/:id/apply?warehouse_id=&mode=UJI` (supersession atomik dengan `expected_version`, `preview_fingerprint`, `warning_set_hash`)
- `apps/api/src/modules/corrections/corrections.service.ts` & `corrections.repository.ts` — draft/committed correction workflow, optimistic version (`expected_version`), immutability raw & histori, serta coupling dengan `reconciliation.service.ts`.
- `apps/api/src/routes/v1.routes.ts` — mounting router `createCorrectionsRouter()`.

### Draft Migrasi (`database/migrations/proposed/` — BELUM DITERAPKAN)
- [028_phase02_import_workflow.sql](../../database/migrations/proposed/028_phase02_import_workflow.sql):
  - `trg_publish_uji_import_commit` pada `audit_events` (`action = 'import.commit'`, `outcome = 'SUCCESS'`) → menerbitkan event ke `workflow_outbox`.
  - `trg_guard_import_replacement_commit` pada `import_batches` → mencegah commit/cancel replacement batch yang tidak sah pada workflow `correction_requests`.
  - Grant least-privilege untuk role penulis impor yang sudah ada.

---

## 2. Pemetaan Error Codes & Invariant Statis

| Kondisi | Error Code | HTTP Status |
| --- | --- | --- |
| Permintaan koreksi / payload tidak valid | `INVALID_CORRECTION_REQUEST` | `400` |
| `Idempotency-Key` tidak berupa UUID | `INVALID_IDEMPOTENCY_KEY` | `400` |
| Sesi tidak sah / role & gudang tidak berhak | `UNAUTHORIZED` / `FORBIDDEN` | `401` / `403` |
| `expected_version` usang | `STALE_VERSION` | `409` |
| State koreksi / batch / replay tidak sesuai | `STATE_CONFLICT` / `IDEMPOTENCY_CONFLICT` / `PREVIEW_STALE` | `409` |
| Approval diperlukan sebelum apply | `APPROVAL_REQUIRED` | `403` / `409` |

---

## 3. Contoh Payload UJI Statis (Tidak Dieksekusi)

```json
{
  "workflow_kind": "COMMITTED",
  "source_batch_id": "00000000-0000-4000-8000-000000000101",
  "replacement_batch_id": "00000000-0000-4000-8000-000000000102",
  "expected_source_preview_fingerprint": "a".repeat(64),
  "replacement_preview_fingerprint": "b".repeat(64),
  "reason": "Reimpor batch UJI untuk koreksi qty penerimaan"
}
```

---

## 4. Coupling dengan Phase 03 & Phase 04

- **Phase 03 (Inbound):** Perubahan pada `domain-writers.ts` dan `corrections` mempertahankan immutability `requested_date` dan histori `commitment_events` / `receiving_events`; koreksi pasca-commit harus melalui supersession berotorisasi.
- **Phase 04 (Inventory & Reconciliation):** `reconciliation.service.ts` diselaraskan agar supersession batch `STOCK`/`COUNT` memicu evaluasi versi run baru tanpa menimpa run historis.

---

## 5. Static Invariant Checklist & Residual Blockers

- [x] Lima tipe impor (`EXPECTED`, `COMMITMENT`, `RECEIVING`, `STOCK`, `COUNT`) memakai alur `staging -> validation/preview -> warning ack -> commit/cancel/recovery` dan UC-16 tetap internal.
- [x] `GET /imports/:batchId/issues` memproyeksikan `INVALID`, `MISSING`, `NOT_COUNTED`, `WARNING` dengan `fixable` dan `resolution` aman tanpa kebocoran raw lintas role.
- [x] `corrections` memisahkan `DRAFT` dan `COMMITTED` supersession, mengunci `expected_version`, memblokir `SYSTEM_ADMIN` dari mutasi data bisnis, serta menjaga `WAREHOUSE` vs `PURCHASING` per sumber.
- [x] Draft migrasi `028_phase02_import_workflow.sql` bersifat aditif dan belum dieksekusi ke DB.
- [ ] **Residual Blockers:** Pengujian runtime, trigger `028`, dan race/idempotency DB menunggu Gate Phase 09; format `.xls` biner dan kebijakan reviewer formal koreksi untuk mode `ACTUAL` tetap menunggu keputusan stakeholder.
