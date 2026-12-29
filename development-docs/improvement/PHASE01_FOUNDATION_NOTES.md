# Phase 01 — Fondasi backend, schema, contracts, dan RBAC

**Status `IMPLEMENTED_NOT_TESTED`.** Baseline `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643` dan Phase 00 `BASELINE_LOCKED`. Status eksekusi `NOT RUN`. Identitas paket perubahan ada di [ledger](PHASE_LEDGER.md#phase-01--backend-foundation-schema-contracts-rbac).

## Fondasi yang disiapkan

| Area | Implementasi statis |
| --- | --- |
| Contracts | `foundation.ts` menyediakan scope, version, exact decimal/UOM, instant berpresisi mikrodetik, freshness, pagination, permission, case/correction DTO dan account access. `api.ts` menambah `row_number` serta `current_version` pada detail error. `enums.ts` menjadi sumber tipe role bisnis dan lima import kind. `UserRole`, `ImportType` lama dan envelope existing tetap kompatibel. |
| Domain | `domain/rules/case.ts` memetakan transisi; aksi final/review tertentu menunggu SOP. `domain/rules/correction.ts` memakai izin kind impor yang sama dan ownership sumber. Approve/apply committed correction menunggu kewenangan reviewer dan sumber yang sah. `domain/rules/version.ts` memberi 409 `STALE_VERSION` dengan `current_version`. |
| RBAC dan scope | `auth/permissions.ts` menetapkan capability ceiling dan proyeksi. Import route memakainya untuk kelima kind. Commit dan mutasi recovery dari HTTP mengunci ulang sesi hidup/role/assignment aktif sebelum replay atau perubahan. Service internal legacy tanpa identitas sesi memakai cek assignment transaksi existing. Resource/query tetap memeriksa scope dan ownership. Privilege `SYSTEM_ADMIN` terbatas pada akses administratif yang diusulkan. |
| Login dan sesi | Login UJI memuat empat role bisnis. Pembuatan sesi PostgreSQL mengunci akun dan memeriksa timestamp versi akses dari pembacaan sebelum verifikasi kata sandi. Login menghasilkan 401 bila sesi sudah dicabut saat dibaca kembali. `assertCurrentSessionScope` adalah primitive recheck per siklus delivery. `activeScopedSessionSql` dapat dipakai sebagai predikat query final dengan scope tervalidasi. |
| Akses akun | `replaceOperationalAccountAccess` menerima identitas admin tepercaya dan scope UJI. Primitif mengunci akun berdasarkan UUID, memeriksa sesi serta gudang existing dan yang diminta, menolak self-change dan target admin, lalu memperbarui role/status/assignment dan versi serta mencabut sesi target dalam satu transaksi. Primitif ini mengelola akun operasional dengan setidaknya satu assignment sebelum dan sesudah mutasi. `revoke_sessions` memungkinkan pencabutan seluruh sesi tanpa mengubah assignment. Proyeksi administrative audit dikeluarkan dari query UC-15 sebelum pagination. |
| Transaksi dan outbox | `executeWorkflowMutation` menerima transaksi dan callback authorization sebelum membaca replay. Ia memakai `executeIdempotently` dengan namespace actor/action/key dan fingerprint warehouse/mode/payload. Perubahan yang mengembalikan event menyimpan audit sukses, outbox dan replay result dalam transaksi yang sama. Primitif akun memakai helper ini. Audit failure ditulis sesudah rollback bila scope sudah terotorisasi. Replay/no-op menyimpan atau mengembalikan hasil tanpa menggandakan audit sukses/event. |
| Waktu dan angka | Pakai `shared/business-time.ts` untuk tanggal bisnis Asia/Jakarta, query berbatas awal inklusif dan akhir eksklusif, `shared/cursor.ts` untuk cursor opaque dengan timestamp mikrodetik, serta `shared/quantity.ts` untuk desimal exact. Scope diterapkan pada query, dan UOM berbeda diproyeksikan terpisah. |

[Contracts](../../packages/contracts/src/foundation.ts) · [Permission matrix](../../apps/api/src/auth/permissions.ts) · [Session scope](../../apps/api/src/auth/session-scope.ts) · [Primitif akun](../../apps/api/src/auth/account-access.ts) · [Transaksi workflow](../../apps/api/src/shared/db/workflow-mutation.ts)

### Urutan lock dan replay

1. Jalur impor existing mengunci batch yang dimiliki actor, mengecek mode, lalu mengunci akun, sesi dan assignment sebelum lock idempotency. Commit merevalidasi dependencies dan fingerprint di transaksi yang sama.
2. Workflow administrasi mengunci row pengguna menurut UUID, lalu sesi/assignment dan target yang diizinkan, sebelum namespace idempotency. Mutasi memakai `expected_version` dan recheck scope berlaku juga pada replay. Sambungan yang putus dengan hasil belum pasti mengembalikan `OUTCOME_UNKNOWN` 503 agar key yang sama dapat dipakai lagi.
3. Produser fase berikutnya memakai executor hanya setelah source/resource diperiksa. Simpan event dengan satu subject serta versi bisnis. `workflow_outbox` menolak audit lintas scope dan event yang tidak memiliki audit sukses yang sesuai. Worker, inbox API dan aturan recipient termasuk Phase 06. Produser commit impor beralih ke helper ini pada Phase 02. Commit existing Phase 01 tetap dapat berjalan dengan schema kanonik 001–023.

## Schema draft dan dependensi

| Draft | Dependensi dan perubahan |
| --- | --- |
| 025 | 001/004. Menambah `users.access_version`, indeks assignment per gudang, dan menyiapkan nilai `SYSTEM_ADMIN` di constraint role. Login UJI menolak role tersebut sampai jalur provisioning administratif disahkan dan diimplementasikan. |
| 026 | Baseline 001–023, setelah 025 dalam urutan kandidat. Menambah unique scope parent batch/row, `correction_requests`, `correction_revisions`, `resolution_cases` dan `case_actions`. Koreksi dan case memiliki source immutable. Revision dan action history append-only. Condition report/disposition tetap bersyarat di Phase 05. |
| 027 | 023, 025 dan 026. Menambah referensi audit sukses scoped, `workflow_outbox`, `notification_inbox` dan `analytics_config_revisions`. Outbox mendukung subject batch, case, koreksi, atau akun. Dedup memakai scope dan versi subject. Identitas event immutable, delivery menggunakan kolom lease/retry. Inbox dedup per event/recipient. Analytics menyimpan revisi konfigurasi dengan aktivasi yang perlu approval. |

Nomor `024` tetap proposal terpisah dan bukan dependensi. Runner hanya membaca file bernomor di level atas `database/migrations/`. Seluruh draft Phase 01 berada di `proposed/`. Kandidat migrasi harus direview dan didaftarkan secara eksplisit ke rantai runner saat freeze Phase 08 sebelum dieksekusi pada Phase 09. Verifikasi fresh/upgrade terhadap 001–023, least-privilege grants, backward compatibility untuk caller lama dan ledger pada gate. Bila DDL gagal sebelum commit, runner melakukan rollback transaksi. Setelah commit, pertahankan data dan ledger melalui rollback aplikasi yang kompatibel, migrasi koreksi forward-only, atau restore yang sudah diotorisasi sesuai kondisi. Rehearsal restore hanya pada UJI disposable. [Runner](../../scripts/migration-runner.mjs) · [Draft 025](../../database/migrations/proposed/025_phase01_account_access.sql) · [Draft 026](../../database/migrations/proposed/026_phase01_corrections_cases.sql) · [Draft 027](../../database/migrations/proposed/027_phase01_outbox_inbox_analytics.sql)

## Mapping rute dan aktivasi

| Capability | Rute existing di `/api/v1` | Rencana additive |
| --- | --- | --- |
| Auth | `/auth/login`, `/auth/session`, `/auth/logout` | `/auth/permissions` kandidat, provisioning dan `/admin/accounts` Phase 07 setelah keputusan. |
| Impor/koreksi | `/imports` dengan validation, preview, commit, recovery, cancellation | `/corrections`, `/corrections/:id/review`, `/corrections/:id/apply` Phase 02. UC-16 tetap dipanggil dari kelima impor. |
| Inbound dan WO | `/inbound/history`, `/inbound/exceptions`, `/inbound/notifications`, `/inbound/metrics`, `/materials/work-orders` | Freshness, source lineage, relasi case dan WO relevan di fase domain. |
| Inventory dan evidence | `/inventory/reconciliation`, `/inventory/reconciliations`, `/inventory/snapshots`, `/inventory/count-sessions`, `/inventory/metrics`, `/evidence` | Pair scope dan link case sesuai izin di Phase 04/05. |
| Case | Sumber dari endpoint inbound dan rekonsiliasi | `/cases`, actions/transitions dan condition reports bersyarat di Phase 05. |
| Notifikasi | `/inbound/notifications` | Inbox, baca milik sendiri dan delivery di Phase 06. |
| Analitik, laporan dan audit | `/inbound/metrics`, `/inventory/metrics`, `/audit/events`, `/audit/lineage` | `/dashboards`, `/reports` dan audit admin dengan proyeksi berbeda di Phase 07. |

**Bootstrap usulan.** Pemilik identitas perlu mengesahkan bagaimana administrator pertama diverifikasi dan siapa yang menjalankan provisioning di sisi server. Tetapkan assignment eksplisit, serialisasikan bootstrap pertama, dan gunakan mekanisme hash/provisioning yang disetujui serta audit aman. Primitif Phase 01 hanya mengelola empat role bisnis, memerlukan admin yang sudah terautentikasi dan memeriksa gudang. Pengelolaan role admin, invariant admin terakhir, serta login dan endpoint administratif terautentikasi menunggu Phase 07 dan approval. Provisioning publik di luar scope. Source ACTUAL, SOP review/koreksi/damage, dan bobot/target KPI tetap mengikuti [register keputusan](DECISION_REGISTER.md).

## Checklist statis dan handoff

- [x] Enum lima kind, kontrak aditif dan aturan role/kind/owner dapat ditelusuri dari jalur backend. UI, API publik lama dan migrasi 001–023 dipertahankan.
- [x] Scope commit/replay dan recovery HTTP mengambil sesi tepercaya. Rancangan uji Phase 09 mencakup logout yang bersaing dengan mutasi, perubahan assignment atau role, disable/enable, stale version, legacy replay dan penolakan Admin pada operasi bisnis.
- [x] Primitif transaksi untuk state/audit/outbox/replay dan perubahan akun tersedia. Gate 09 harus memverifikasi rollback, dedup, kesesuaian audit/source scope, serta fresh dan upgrade schema.
- [x] Draft migrasi, urutan registrasi di freeze Phase 08, rollback/forward repair, serta mapping endpoint dan SOP yang ditahan terdokumentasi.
- [x] `NOT RUN` untuk test, aplikasi, build, lint, typecheck, seed, dan migration execution. Phase 02 memakai kontrak, izin import/correction, draft 026 dan producer contract dari Phase 01.
