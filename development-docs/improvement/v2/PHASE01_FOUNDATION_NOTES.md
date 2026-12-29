# Phase 01 v2.0 — Fondasi backend dan otorisasi

**`IMPLEMENTED_NOT_TESTED`**, pengujian `NOT RUN`. Input `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643` dan [baseline Phase 00](BASELINE_LOCK.md). Pekerjaan mencakup API, kontrak, draft SQL dan handoff.

## Empat role dan batas aksi

| Aksi | Authorization yang disiapkan |
| --- | --- |
| Role operasional | `UserRole` tetap Warehouse, Purchasing, Management dan Production. `AccountRole` sekarang alias `UserRole`. Import request W/P mengikuti kind dan scope existing, Supplier eksternal, Production tetap pada referensi WO. |
| Administrasi | Management memerlukan grant UJI eksplisit per gudang. `account.manage` untuk kelola akun, `scope.manage` untuk input assignment penuh, `account.reset` untuk rotasi verifier, `permission.manage` untuk delegasi/pencabutan, `audit.admin.read` untuk akses audit administratif. Role Management tanpa grant memperoleh akses operasional sesuai matriks. |
| Grant dan revocation | API mencegah mengubah akun sendiri, membatasi delegasi hak administratif pada permission yang sudah dimiliki di scope itu, serta memeriksa role target. Pelepasan grant yang tidak berlaku karena perubahan role, disable, atau pelepasan assignment menjaga kontinuitas admin. Satu admin penuh berarti M aktif yang memegang `account.manage`, `scope.manage` dan `permission.manage` pada gudang aktif. Mutasi yang menghilangkan admin penuh terakhir di gudang tersebut menghasilkan `LAST_AUTHORIZED_ADMIN`. |
| UC-17 | P/W pengaju sesuai domain sumber. Boundary `/corrections/:id/review` memerlukan `revision.approve` pada Management, query permintaan committed di gudang/mode yang sama, `requested_by != reviewer_id` dan `expected_version`. Hanya proyeksi minimum dibaca pada Phase 01. Penyimpanan approve/reject, verifikasi evidence/field dan apply/recompute adalah handoff Phase 02. |
| UC-18/19/20/21/22/23/24 | `workflow-access.ts` menyediakan policy terpusat untuk report vs verify, P follow-up/decide/retur, W physical verification dan M evaluation, M recommendation/P response, serta M KPI propose/approve. UC-23 draft menyimpan maker/checker berbeda ID pada policy version. Service berikutnya wajib mengambil identitas pengaju/pelaksana dari objek scoped, menerapkan `requireDistinctDecisionActor` dan SOP yang berlaku sebelum perubahan. |

[Permission matrix](../../../apps/api/src/auth/permissions.ts) · [Grant scoped](../../../apps/api/src/auth/scoped-permissions.ts) · [Policy workflow](../../../apps/api/src/domain/rules/workflow-access.ts) · [Reviewer UC-17](../../../apps/api/src/modules/corrections/corrections.service.ts)

## API, credential, dan audit

| Rute `/api/v1` | Kontrak |
| --- | --- |
| `GET /auth/permissions` | Query `warehouse_id`, `mode=UJI`; role-based dan delegated permissions dari assignment server-side. Schema grant belum ada berarti daftar izin delegasi kosong. Login/session/logout existing mempertahankan kontraknya. |
| `GET /management/accounts` | `account.manage`, query scope dan `limit/cursor`. List hanya akun di gudang tersebut. DTO mencakup assignment yang juga dapat dilihat oleh admin pemanggil. Mutasi kembali memeriksa seluruh scope akun yang terdampak. |
| `POST /management/accounts` | `account.manage` + `scope.manage` atas gudang tujuan. `username`, `display_name`, empat role, `warehouse_ids` dan `credential_verifier` scrypt. Akun baru aktif dengan assignment explicit dan tanpa grant otomatis. |
| `PATCH /management/accounts/:id/access` | `expected_version`, role/status, `warehouse_ids` opsional, `revoke_sessions` opsional. Self-change ditolak. Penggantian assignment meminta `scope.manage`; perubahan yang mencabut grant juga memeriksa `permission.manage` dan kewenangan administratif terkait. |
| `POST /management/accounts/:id/reset` | `account.reset` pada seluruh assignment yang terdampak, `expected_version` dan verifier. Target Management dengan grant yang lebih luas memerlukan kewenangan pemanggil yang sepadan. Reset dicatat dan mencabut sesi. |
| `GET/POST /management/accounts/:id/permissions` | `permission.manage` di gudang aktif. GET memuat grant target di gudang itu. POST memakai `permission`, `granted`, `expected_version`, batas role target dan delegasi hak administrator. |
| `GET /management/audit` | `audit.admin.read` dengan scope warehouse/mode dan cursor mikrodetik+UUID. Hanya event administratif, dengan proyeksi metadata yang disanitasi. UC-15 existing menyaring event administratif sebelum pagination. |

Mutasi Management memerlukan cookie session, CSRF dan UUID `Idempotency-Key`; query dan role berasal dari scope server. API onboarding/reset menerima verifier dari provisioning terkontrol yang menggunakan format `hashPassword` existing dan tidak menerima password melalui endpoint administratif. Verifier dikonsumsi penulis DB. Respons, audit, log dan replay payload menyimpan metadata akun yang aman. Request hash mempertahankan deteksi perubahan payload tanpa menyimpan ulang verifier sebagai bagian hasil. Penyerahan credential awal/reset dilakukan melalui kanal terotorisasi di luar endpoint admin. Perubahan sesi tepercaya, expiry, revocation, assignment dan scope divalidasi kembali sebelum replay; replay create juga memeriksa akses pada akun hasil saat ini. [Router](../../../apps/api/src/auth/management.routes.ts) · [Account access](../../../apps/api/src/auth/account-access.ts) · [Error redaction](../../../apps/api/src/middleware/error-handler.ts)

Bootstrap pertama tersedia sebagai prosedur SQL invoker dengan `EXECUTE` dicabut dari `PUBLIC` dan role runtime yang ditemukan melalui ACL. Pemilik schema menjalankannya tersendiri sesudah mengesahkan akun Management aktif, assignment gudang UJI dan correlation reference. Kandidat SQL menginstal prosedur tanpa memanggilnya. Bootstrap mencatat versi akun, revocation, audit sistem dan outbox dalam transaksi yang sama. Hak business approval tetap grant eksplisit berbeda. Tidak ada route register/bootstrap. [Draft bootstrap](../../../database/migrations/proposed/029_phase01_v2_management_bootstrap.sql)

## Skema dan kerja berikutnya

```mermaid
erDiagram
    users ||--o{ user_warehouses : assigned
    users ||--o{ auth_sessions : authenticates
    user_warehouses ||--o{ account_permission_grants : scopes
    import_batches ||--o{ correction_requests : source
    correction_requests ||--o{ correction_revisions : preserves
    receiving_events ||--o{ damage_reports : source
    damage_reports ||--o{ resolution_cases : caseSource
    resolution_cases ||--o{ case_actions : records
    damage_reports ||--o{ disposition_versions : decision
    disposition_versions ||--o{ supplier_return_tracks : tracks
    disposition_versions ||--o{ damage_verifications : verifies
    resolution_cases ||--o{ management_recommendations : supports
    evidence ||--o{ workflow_evidence_links : references
    supplier_kpi_policies ||--o{ supplier_kpi_policy_components : includes
    analytics_config_revisions ||--o{ supplier_kpi_policy_components : suppliesMetric
    supplier_kpi_policies ||--o| supplier_kpi_policy_decisions : checkerDecision
    audit_events ||--o| workflow_outbox : accompanies
    workflow_outbox ||--o{ notification_inbox : delivered
```

| Draft | Dependensi dan perubahan |
| --- | --- |
| `025` | 001/004. Candidate empat role, `access_version`, table grant, FK assignment, role guard dan indeks scope. Validasi constraint gagal aman bila lingkungan tak terdaftar ternyata berisi role kelima. Tidak melakukan auto-map/delete. |
| `026` dan `027` | Reuse `correction_requests`/revisions, case/action/audit/outbox. Tambah slot source damage pada case dan FK final di 030. Outbox mengenali aksi akun v2 dan menjaga audit scope/success/version. |
| `028` existing | Trigger durable event untuk import commit dan guard replacement. Draft dipertahankan dari kandidat sebelumnya; implementasi koreksi v2 bergantung pada review/apply Phase 02 dan perubahan recompute yang akan direncanakan. |
| `029` | 025/027 dan audit kanonik 023. Bootstrap dengan izin owner terkontrol, grant runtime terbatas, dan revocation. |
| `030` | 021/023/026/027. Relasi receipt→damage, case contacts, versi disposisi, retur/actions, physical verification, recommendation/action, bukti privat terkait scope, supplier KPI policy/component/category/checker decision. Histori versi/aksi append-only. Eligibility, perhitungan kuantitas, proof requirements, weighted score dan rollout state tetap dilaksanakan oleh service domain terkait. |

Draft `025`–`030` masih di `proposed/`. Pemeriksaan ini berangkat dari runner kanonik 001–023. Bila suatu lingkungan ternyata telah mencatat versi draft sebelumnya, inventaris journal/role/grants secara terotorisasi dan siapkan migrasi forward yang tersendiri tanpa mengganti hash file historis atau memberi izin baru otomatis. Setelah freeze Phase 08, Gate 09 memverifikasi fresh, upgrade, grants, rollback/restore disposable dan no-op rerun. [Workflow draft](../../../database/migrations/proposed/030_phase01_v2_business_workflows.sql) · [Runner](../../../scripts/migration-runner.mjs)

## Checklist statis dan keterbatasan

- [x] Empat role dan grant terpisah dapat ditelusuri dari shared contracts, draft schema, router, guard dan query. Grant Management biasa nol kecuali diberi eksplisit. Izin disimpan per gudang dan mode UJI.
- [x] Mutasi lifecycle lock global administrasi → user terurut → grant/session/assignment → idempotency. State/audit/replay/outbox ditulis atomik, dengan audit kegagalan terpisah jika authorization sudah dilakukan. `access_version`, revocation dan `updated_at` mikrodetik melindungi sesi dari perubahan akses yang bersaing dengan login.
- [x] Data governance, exact decimal/UOM, WIB/UTC dan cursor existing direuse. Scope dan sumber historis dipertahankan. Migrations kanonik tidak diubah.
- [x] UC-17 boundary dan fitur Phase 03–07 memiliki policy dan struktur. Positif approve/reject/apply UC-17, recompute, private upload target untuk bukti non-stock, workflow state penuh dan event delivery menunggu fase masing-masing. Evidence link 030 saat ini menunjuk evidence READY yang sudah ada dari stock lineage; Phase 04 perlu membuka source target yang sah per workflow.
- [x] `NOT RUN` untuk test, build, lint, typecheck, server, seed dan migrasi. Phase 02 berikutnya memakai grant `revision.approve`, pemisahan actor dan existing koreksi, serta menutup approval/revision/recompute. ACTUAL dan SOP mitra tetap mengikuti register keputusan.
