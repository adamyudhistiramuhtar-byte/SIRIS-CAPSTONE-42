# Rencana migrasi, kontrak dan dependensi v2.0

Semua perubahan dan rute ekstensi di dokumen ini direncanakan. Phase 00 memeriksa kode dan skema secara statis. Baseline, keputusan dan acceptance terhubung ke [ledger](PHASE_LEDGER.md), [register](DECISION_REGISTER.md) dan [matriks gate](BACKEND_GATE_TEST_MATRIX.md).

## Rantai skema dan kompatibilitas

| Area | Existing pada snapshot | Rencana v2.0 dan verifikasi |
| --- | --- | --- |
| Runner dan lineage | SQL root 001–023 dan `siris_schema_migrations` dengan content hash. `proposed/024_reconcile_idempotency_scope.sql` serta 025–028 di luar pemindaian project runner. | Pertahankan byte migration applied dan ledger existing. Fase 01 menginventaris draft serta deployment source, periksa applied/nomor sebelum mengedit kandidat. Kandidat yang belum applied diselaraskan sebagai draft; drift pada schema yang sudah diterapkan diselesaikan forward-only. Freeze registrasi/order Phase 08, eksekusi disposable Phase 09. |
| Account dan RBAC | `users`, `user_warehouses`, `auth_sessions` 001/004. Draft 025 menambah `access_version` dan role `SYSTEM_ADMIN`. Auth publik tetap empat role bisnis. | Capability scoped additive dengan basis akun M, admin audit dan kunci/revocation. Jangan grant ke seluruh M. Bila ada row role kelima di lingkungan terotorisasi, inventaris dahulu, putuskan mapping/quarantine sesuai owner, jaga audit/actor FKs dan compatibility sesi lama. Bootstrap hanya melalui mekanisme tepercaya. |
| Import dan koreksi | 005–022 mengatur staging, lifecycle, lineage, idempotency, preview/warning dan basis inventory. 026 draft menyimpan request/revision/replacement. 028 draft memberi guard replacement dan publikasi `import.commit` via audit. | Pertahankan hash sumber, format sukses lama dan validasi raw. Tambah version/field eligibility/evidence/policy verifier M, review state, recompute job dan constraints scoped. Perubahan canonical eligibility menghasilkan versi derived read yang baru atau invalidasi scoped. Jangan menimpa run dan KPI lama. Ketidaksiapan schema koreksi perlu error availability yang terkontrol. |
| Case, disposition, return, recommendation | Draft `resolution_cases`/`case_actions`; inbound/recon/evidence source existing. | Reuse case/action, dedicated relation/version untuk condition report, disposition, return reference, verification dan rekomendasi sesuai kebutuhan. Enforce source/scope relation, dedup, expected version dan append-only history. UC-18 dan UC-24 family linked dengan izin berbeda. |
| Events, evidence, KPI config dan report | 023 evidence jobs/cleanup/audit lineage. 027 draft `workflow_outbox`, `notification_inbox`, `analytics_config_revisions`. | Pertahankan status READY dan private target. DB guard untuk scope dan success event; tambah worker delivery/recompute, recipient scope/unique/retry dan policy version+two M approvals. Report memakai query predicate yang sama dengan chart/list; sanitasi kolom dan audit export. |

Selama migration release, runner mencatat hash dan mengeksekusi DDL per transaksi. Rencana gate mencakup fresh install PG 16.6, upgrade populated legacy 018→023 lalu kandidat, rerun no-op, lacak constraints/grants/journal dan replay warisan 019. Fitur baru sebaiknya gated sampai dependency DDL lengkap. Bila gagal sebelum commit, rollback transaksi. Jika sudah commit, pertahankan data dan journal lewat rollback aplikasi kompatibel, migrasi koreksi forward-only atau restore terotorisasi yang diverifikasi dalam UJI disposable. Temuan A-01 lama menyangkut fixture yang menghasilkan dua `LEGACY-LINE` karena seed menambah cutoff. Perbaiki setup pada gate bila masih gagal, sambil mempertahankan constraint dan assertion legacy. [Runner](../../../scripts/migration-runner.mjs) · [Baseline DB](../../../database/README.md) · [Audit](../../../AUDIT-AKTUAL.md#8-temuan-dan-kesenjangan-yang-dapat-ditelusuri)

## DAG Phase 01–08

| Phase | Dependensi masuk dan output untuk fase selanjutnya |
| --- | --- |
| 01 | Baseline 00 → schema/contracts/RBAC empat role, audit administratif dan `revision.approve` scoped, lifecycle akun/revocation, lock/order/transaction/idempotency dan error semantics. Review 025–028. |
| 02 | 01 → lima impor/UC-16, adaptors/source lineage, issue read, UC-17 field policy, evidence/reimport dan distinct M approve/reject. Sediakan before/after dan event recompute. |
| 03 | 01/02 → facts inbound dan WO, histori, inspeksi, final/OPEN, scoped exception source plus case linkage contract. |
| 04 | 01/02 → master/movement/stock/count, inventory basis/pair, evidence dan immutable run/investigation. Gunakan sinyal perubahan sumber 02. |
| 05 | 01/03/04 → kasus supplier, damage, disposisi, retur, rekomendasi, verifikasi fisik dan safe projections. |
| 06 | 01–05 → event/recipient delivery, dedup/retry, scoped unread/read, audit terpadu, freshness dan manual refresh dengan polling berlabel bila dipilih. |
| 07 | 03–06 → KPI scope dan denominator, policy maker/checker, dashboard, history/filter dan laporan Management. |
| 08 | 01–07 → static closure, schema dependency/grants/freeze, kontrak aktual, fixture dan FULL_BACKEND_GATE_MATRIX. Buka Phase 09 setelah status complete yang tepat. |

## Kontrak API dan batas keamanan

- Pertahankan `/api/v1/auth/{login,session,logout}`, `/imports`, `/inbound/*`, `/materials/work-orders`, `/inventory/*`, `/evidence` dan `/audit`. Kontrak additive untuk capability dan scope hasil. API existing memakai `{data,meta}` atau `{error}`, correlation ID, pagination sesuai domain dan proses probe terpisah. UC-16 tetap internal.
- `/imports/:batchId/issues` dan `/corrections` sudah ada dalam worktree. Pastikan review/apply M terotorisasi, filter effective time, row/case evidence scope dan `pending/ready/failed` recompute. Kandidat baru `/cases`, `/dispositions`, `/returns`, `/verifications`, `/recommendations`, `/notifications`, `/scorecards`, `/dashboards`, `/reports`, `/management/accounts` atau padanan reuse. Tetapkan rute final saat Phase 08. Penamaan domain tidak memberi izin administrasi.
- Reuse `shared/business-time.ts`, `cursor.ts`, `quantity.ts`, `shared/db/{transaction,idempotency,workflow-mutation}.ts`. UTC + Asia/Jakarta, time efektif/occurred/imported terpisah, akhir eksklusif, cursor lossless dan tie-breaker. Decimal string/null dan per-UOM, tetap gunakan `null` dengan reason saat sumber atau denominator tidak tersedia.
- Mutasi membentuk actor server-side, authorizes scope/replay dan memegang lock referensi mengikuti urutan konsisten. Reread state dan versi sebelum write. State, audit sukses, replay dan event dalam transaksi yang sama. Audit kegagalan setelah rollback. Request berbeda pada key/scope clash, stale → 409, missing 404 sesuai scope, invalid 400/422, source/processor belum siap 503/kontrak existing. Filter dan proyeksi aman berlaku sampai aggregate/download/export. [Kontrak existing](../../../docs/backend/SIRIS_BACKEND_API_CONTRACT.md) · [RBAC](RBAC_DECISION_MATRIX.md)

## Rencana frontend Phase 10–14

Nama URL baru adalah kandidat. Route yang sedang dipakai dipertahankan atau diberi alias kompatibel. Semua halaman menunggu kontrak backend yang melewati Gate 09.

| Role | Menu/route yang bisa dipertahankan | Tambahan yang dipetakan |
| --- | --- | --- |
| W | `/`, `/inbound/import-receiving`, `/inbound/exceptions`, `/inbound/history`, `/inventory/import-stock`, `/inventory/import-count`, `/inventory/reconcile`, `/inventory/history`, `/inventory/evidence`, `/inventory/metrics`, `/inbound/notices`, `/audit`. | Daftar Barang dan Barang Keluar sebagai proyeksi referensi. Barang Masuk dengan inspeksi; Barang Rusak report + tab verifikasi; Koreksi Data; scoped inbox. |
| P | `/`, `/inbound/import-reference`, `/inbound/import-commitment`, `/inbound/exceptions`, `/inbound/history`, `/inbound/metrics`, `/materials/work-orders`, `/inbound/notices`. | Monitoring Pengiriman mencakup koreksi; Tindak Lanjut Supplier; Penanganan Barang Bermasalah; Retur dan Data Supplier; scoped audit/inbox. |
| M | `/`, `/inbound/metrics`, `/inventory/history`, `/inventory/metrics`. | Monitoring, Evaluasi KPI/Scorecard, Rekomendasi, Verifikasi Koreksi, Laporan, Notifikasi, Riwayat Aktivitas, sub-area Administrasi sesuai permission. |
| R | `/`, `/materials/work-orders`. | Notifikasi terkait WO dan koordinasi informasi bila FR-50 tersedia. |

Dashboard saja memuat grafik, dengan scope/periode, freshness, numerators/denominators, prioritas dan drill-down. Halaman detail memakai judul/header bisnis dan source/date filters. UI menampilkan partial/empty/stale/permission, evidence, loading/error dan akses keyboard. Menu UC-16 mandiri dan role Admin terpisah tidak masuk desain. Phase 15 mencakup 24 UC dan regresi backend pada revisi sistem. [Router UI existing](../../../apps/web/src/router/index.ts) · [Spesifikasi Phase 10–15](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#phase-10--frontend-foundation-navigation-authentication--design-system>)
