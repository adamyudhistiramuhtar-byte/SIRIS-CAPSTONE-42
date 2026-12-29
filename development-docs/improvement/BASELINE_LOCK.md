# Phase 00 — Audit statis dan baseline improvement SIRIS

**Status `BASELINE_LOCKED` untuk implementasi scoped UJI.** Baseline teknis cukup untuk Phase 01. Persetujuan perubahan proses, cakupan formal FR/NFR, akses ACTUAL dan penerimaan mitra masih memerlukan bukti di [register keputusan](DECISION_REGISTER.md). Hasil Phase 00 adalah inspeksi statis dengan status pengujian `NOT RUN`.

| Rujukan | Snapshot yang diperiksa |
| --- | --- |
| Integrasi | `development` pada `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Ref lokal `origin/development` di `c604941`, tertinggal tiga commit. |
| Worktree awal | Dua berkas untracked milik pengguna, `AUDIT-AKTUAL.md` dan `SIRIS_Improvement_Backend_First_Phase_Prompts.md`. Tidak ada perubahan tracked. |
| Branch historis | `feature/backend-logic-completion` menunjuk HEAD yang sama dan `feature/sprint4-integration-readiness` pada `98db984` sudah menjadi ancestor `development`. Audit berjalan di `development`. |
| Dokumen kebutuhan | 16 UC dari PRD dan kontrak yang ditelusuri di [matriks](TRACEABILITY_MATRIX.md). Baseline tetap 29 FR dan 14 NFR. DOC-04 berisi slot administratif dengan status `SOURCE_REQUIRED` untuk ID dan redaksi resmi. |
| Otoritas bukti | `AGENTS.md` mengatur repo. Source, migrasi dan kontrak yang dipakai caller menentukan perilaku snapshot. PRD/SRS dan register keputusan menentukan status requirement. Rancangan improvement menunjukkan target. Audit sebelumnya adalah bukti historis dengan lingkup eksekusinya sendiri. |

[AGENTS.md](../../AGENTS.md) · [README](../../README.md) · [Prompt Bagian A](../../SIRIS_Improvement_Backend_First_Phase_Prompts.md) · [Audit sebelumnya](../../AUDIT-AKTUAL.md) · [SRS DOC-04](../04_SOFTWARE_REQUIREMENTS_SPECIFICATION.md)

## Komponen yang dipertahankan

| Area | Implementasi aktual | Implikasi untuk improvement |
| --- | --- | --- |
| Workspace dan API | `apps/api` Express/TypeScript/pg/Zod, `apps/web` Vue 3/Vite, `packages/contracts` untuk tipe bersama, `database/` untuk PostgreSQL. `app.ts` memasang CORS, logging/correlation dan error handler. API bisnis dipasang di `/api/v1` melalui `routes/v1.routes.ts`. | Pertahankan envelope `data`/`meta`, `correlation_id`, kode error dan perilaku endpoint existing. Health/readiness mengikuti kontrak probe. Tambahkan capability dengan DTO dan izin eksplisit. |
| Identity dan scope | `auth/*`, migrasi 001/004, `UserRole` dan `AuthSessionResponse`. Sesi cookie server-side, lookup akun aktif/assignment, CSRF dan logout revoke. Autentikasi UJI dibatasi konfigurasi dan middleware menutupnya pada environment `production`. Akun UJI disiapkan lewat `scripts/seed-uji-accounts.mjs`. | Pertahankan Purchasing, Warehouse, Production dan Management. Admin aplikasi usulan CR-05 berbeda dari role database. Publikasi endpoint administratif memerlukan keputusan provisioning, revocation dan batas izin. |
| Impor dan koreksi | `modules/imports`, `modules/import-validation`, migrasi 005–012/019–022. CSV UTF-8 dan XLSX melalui tabular adapter, serta JSON fixture khusus UJI. Tersedia batch dengan lineage, preview revision, fingerprint, acknowledgement, commit dan recovery. Migrasi 021 mendukung supersession receipt UJI yang terbatas. 022 menyimpan basis/revisi inventory. | Pertahankan lima jenis intake dan UC-16 internal. Workflow koreksi lintas domain dengan request/review belum ada. Gunakan ulang preview dan lineage, serta provenance sumber untuk revisi. |
| Inbound/WO | `modules/inbound`, `receiving`, `exception`, `notification`, `work-order`, migrasi 012/016/021. `inbound-assessment.ts` menyatukan fakta lifecycle bagi exception, history, notice dan supplier read. WO menampilkan kebutuhan material menurut sumber. | Final quantity hanya dari fakta sebanding. OPEN overdue memakai requested date. Final delay saat ini memakai `CLOSING_PROXY` UJI. Keterkaitan WO–inbound dan izin antar-role perlu bukti relevansi; ACTUAL WO tertutup. |
| Inventory/evidence/audit | `modules/count`, `inventory`, `reconciliation`, `evidence`, `audit`, serta `src/audit/audit.repository.ts`. Migrasi 013/017–018/022–023 menyimpan run/line, urutan commit, versioned basis, evidence jobs dan asosiasi audit multi-batch. | Run lama tetap merujuk sumbernya. Managed private evidence sudah ada pada tipe target yang diizinkan. Case link dan penyajian metadata sesuai role adalah ekstensi. Rekonsiliasi dan evidence dapat menautkan kedua batch melalui lineage. |
| Notifikasi dan case | `GET /inbound/notifications` membentuk notice dari evaluator scoped saat dibaca. Vue melakukan refresh di jalur existing. Inventaris skema/route belum menemukan case, case action, recipient read state, transactional outbox umum atau SSE. Evidence jobs melayani lifecycle berkas. | Pertahankan notice v1. Tambah state workflow dan inbox durable secara bertahap setelah scope, aturan transisi dan recipient ditetapkan. |
| KPI/dashboard | Supplier dan inventory punya evaluator, registry, repository dan endpoint. `HomePage.vue` merakit ringkasan endpoint per role/gudang. | Dashboard dedicated, antrean prioritas case, filtered export dan konfigurasi scorecard adalah gap. Gunakan evaluator existing dan fakta yang sama. Isi `null` ketika nilai unavailable dan sertakan coverage dan provenance. |

[Router API](../../apps/api/src/routes/v1.routes.ts) · [Auth contracts](../../packages/contracts/src/auth.ts) · [Auth/RBAC](../../apps/api/src/auth/auth.middleware.ts) · [Scope mutasi](../../apps/api/src/auth/data-scope.ts) · [Beranda](../../apps/web/src/pages/HomePage.vue) · [Router UI](../../apps/web/src/router/index.ts) · [Kontrak v1](../../docs/backend/SIRIS_BACKEND_API_CONTRACT.md)

## Konflik sumber dan keputusan baseline

| Temuan | Perlakuan Phase 00 |
| --- | --- |
| DOC-04/DOC-15 dan bagian handoff lama dirancang sebelum implementasi aktual. ID FEAT, API dan SRS di dokumen kerja adalah referensi desain/tiket. | Matriks ini memakai route/API aktual dan memelihara nomor UC. Pemetaan formal FR/NFR menunggu redaksi asli. |
| DOC-04/DOC-05 menyebut expiry preview 30 menit. Runtime mengonfigurasi TTL dan audit lama mencatat konfigurasi CI/demo yang berbeda. | Pertahankan perilaku expiry saat ini. Kunci profil target setelah pemilik proses menetapkan batas dan buktikan expiry pada gate. |
| Enum `ImportType` di contracts berisi `INBOUND_REFERENCE`, `SUPPLIER_COMMITMENT`, `RECEIVING`, `STOCK`, `PHYSICAL_COUNT`. Payload stage memakai `ImportKind` dengan `EXPECTED`, `COMMITMENT`, `RECEIVING`, `STOCK`, `COUNT`. | Gunakan istilah payload existing untuk dokumentasi endpoint, dan pertahankan enum publik jika caller masih memakai. Bedakan dua konsep secara additive pada kontrak lanjutan. |
| Bagian A menyebut CSV/XLS/XLSX sebagai baseline. Stage route, tabular adapter dan file picker hanya mendukung CSV/XLSX serta JSON fixture UJI. Binary `.xls` menerima `INVALID_FILE_TYPE` di stage. | Catat gap `.xls` untuk Phase 02. Pertahankan perilaku CSV/XLSX dan fixture UJI. Validasi workbook contoh yang sah sebelum mengklaim dukungan format XLS. |
| Catatan UI lama menyebut simpan rekonsiliasi/evidence belum efektif. Route/action code sekarang sudah memiliki mutasi UJI. Acceptance lama mendokumentasikan penggunaan. | Pertahankan aksi, scope dan toolbar existing. Detail role per UC mengikuti guard backend. UC-06 Production tetap aktif dan UC-16 berjalan dari panel bersama lima impor. |
| Rancangan baru mengusulkan role Admin, workflow koreksi dan case, serta ringkasan lintas role yang lebih luas. DOC-01/DOC-03 membatasi workflow dan integrasi tambahan. | Catat sebagai CR. Approval, raw evidence, bulk export, akses lintas role dan admin tertutup sampai kewenangan jelas. |
| PMD-17 memilih penyimpanan run menurut pasangan untuk UJI. Kode yang lebih baru membedakan basis/revisi dan latest run eligible untuk KPI. Policy backend masih mensyaratkan ownership kedua batch saat penyimpanan tertentu. | Pertahankan histori run dan eligibility saat ini. Perubahan ownership atau denominator memerlukan keputusan dan tes replay/legacy. |
| Audit historis melaporkan fixture upgrade lama gagal sebelum assertion preservasi data, setelah seed tambahan menghasilkan lebih dari satu cutoff pada scope yang sama untuk `source_ref` fixture. | Triase di gate 09 dengan fixture deterministik, pertahankan constraint dan assertion preservasi. Phase 00 belum mereproduksi. |

[Pemetaan sebelumnya](../UC_REQUIREMENT_TRACEABILITY.md) · [Aturan bisnis DOC-05](../05_BUSINESS_RULES_RBAC.md) · [Kontrak enum](../../packages/contracts/src/enums.ts) · [Schema stage](../../apps/api/src/modules/imports/staging-contract.ts) · [Keputusan Sprint 5](../PM_DECISION_REGISTER_SPRINT5_2026-12-13.md) · [Audit drift dan QA](../../AUDIT-AKTUAL.md#8-temuan-dan-kesenjangan-yang-dapat-ditelusuri)

## Rencana schema, kontrak, dan batas akses

1. Rantai migrasi kanonik repo adalah 001–023. `scripts/migration-runner.mjs` memindai `.sql` bernomor pada level teratas dan mencatat content hash di `siris_schema_migrations`. `proposed/024_reconcile_idempotency_scope.sql` di luar rantai automatic. Cocokkan nomor dan lineage dengan schema owner sebelum mengalokasikan migrasi. Terapkan perubahan additive dengan preflight, baseline legacy dan forward repair. Deployment yang gagal perlu rollback transaksi sebelum commit, rollback aplikasi ke kontrak kompatibel atau restore terotorisasi bila recovery sesudah commit menuntutnya.
2. Urutan dependensi yang diusulkan ialah identity/scope dan transaksi → koreksi dan source lineage → case/action serta link ke sumber inbound/run/evidence → durable outbox dan inbox → konfigurasi/reporting jika disetujui. Pakai FK scoped, uniqueness, version untuk compare-and-set, indeks berdasarkan scope/cursor/retry, dan grant least privilege. Pertahankan tabel sumber, janji, run dan audit lama.
3. Gunakan ulang `shared/db/transaction.ts`, `shared/db/idempotency.ts`, `shared/business-time.ts`, `shared/cursor.ts` dan `shared/quantity.ts`. Idempotency existing mengunci actor+action+key dan mengikat fingerprint ke mode/gudang/payload. Pertahankan namespace legacy. Otorisasi ulang sebelum mutasi maupun replay dan catat state, hasil, audit sukses, serta event durable pada transaksi yang sama ketika event capability siap. Failure audit mengikuti rollback. Timestamp UTC, batas hari `[awal, akhir-eksklusif)` WIB, cursor lossless dengan tie-breaker, exact decimal dan UOM terpisah.
4. Pertahankan rute `/imports`, `/inbound/history`, `/inbound/exceptions`, `/inbound/notifications`, `/inbound/metrics`, `/materials/work-orders`, `/inventory/*`, `/evidence`, `/audit` dan `/auth`. Kandidat additive `/corrections`, `/cases`, `/notifications`, `/dashboards`, `/reports` dan `/admin/accounts` tinggal di prefix API yang sama bila kompatibel. Nama final dan DTO dibekukan Phase 08. Seluruh URL browser existing tetap jadi deep link. UC-16 tetap internal.
5. Otorisasi server memeriksa session, role/capability, assignment, object dan dataset mode sebelum penyaringan, pagination, agregasi, ekspor atau stream. Warehouse memegang impor gudang dan reconciliation existing, Purchasing memegang EXPECTED/COMMITMENT, Production membaca referensi WO termasuk relasi valid ketika disetujui, Management memakai proyeksi sesuai scope. Raw evidence dan metadata privat membutuhkan izin terpisah. Tetapkan scoped 403/404, error konflik 409, invalid 400/422 sesuai kontrak existing, dan 429 untuk kebijakan rate limiting yang tervalidasi. Rate limiting belum terlihat di route login/app mount yang diperiksa. Phase 09 perlu menguji kontrol untuk login, import bounds dan jalur sensitif yang berubah. Tambahan izin harus eksplisit dan default tertutup.

[Migrasi](../../database/migrations/) · [Runner](../../scripts/migration-runner.mjs) · [Idempotency](../../apps/api/src/shared/db/idempotency.ts) · [Kontrak API](../../packages/contracts/src/api.ts) · [Boundary scope](../../apps/api/src/auth/data-scope.ts) · [Route upload](../../apps/api/src/modules/imports/imports.routes.ts) · [Adapter tabular](../../apps/api/src/modules/imports/tabular-source-adapter.ts)

## Roadmap dan syarat gate

| Phase | Fokus dan dependensi |
| --- | --- |
| 01 | Fondasi schema, RBAC, primitives dan kontrak additive dari baseline ini. |
| 02 | Intake, quality dan koreksi dengan pipeline 5 jenis serta revision/supersession. Canonical rules di fase domain berikutnya tetap dipakai. |
| 03 | Inbound facts/assessment, histori, final exception, OPEN backlog dan provenance supplier. |
| 04 | STOCK/COUNT, pairing, evidence, histori akurasi dan linkage WO yang valid. |
| 05 | Case dengan source dari Phase 03/04, tindak lanjut supplier dan workflow barang bermasalah sesuai approval. |
| 06 | Outbox, inbox, scoped delivery dan invalidasi internal dengan state dari fase sebelumnya. |
| 07 | Dashboard/report scoped, KPI, account provisioning bersyarat dan audit. |
| 08 | Closure statis dan freeze kontrak. Catat gap, migrasi dan matriks uji backend. Keluarkan `BACKEND_IMPLEMENTATION_COMPLETE_NOT_TESTED` bila scope lengkap. |
| 09 | Gate backend pada PostgreSQL UJI disposable. Fresh schema, upgrade 001–023 berisi data legacy, rollback/retry/replay, runtime privilege dan preflight, unit/integrasi/API, typecheck/lint/build terkait, koreksi, konkurensi, 5 impor, RBAC negatif, case/evidence, KPI, notification dan audit. Buktikan target PostgreSQL 16.6 yang dipakai CI atau catat blocker yang berlaku. `BACKEND_PASSED` terikat revisi dan scope UJI. |
| 10 | Shell, auth, navigasi, design system dan typed client terhadap revisi `BACKEND_PASSED`. |
| 11 | Layar Warehouse, dari impor dan stock/count sampai rekonsiliasi, evidence dan investigasi. |
| 12 | Layar Purchasing dan Production, inbound/komitmen, follow-up, scorecard bersyarat dan WO. |
| 13 | Layar Management dan administrasi sesuai otorisasi dan approval. |
| 14 | Integrasi UI/realtime, aksesibilitas statis dan matriks tes final. Keluarkan `FRONTEND_IMPLEMENTATION_COMPLETE_NOT_TESTED` jika lengkap. |
| 15 | Gate browser dan integrasi UJI untuk 16 UC, akses antar-role/gudang/mode, build/lint/typecheck serta regresi penuh backend. Defect backend membuka ulang Phase 09 untuk revisi baru sebelum sinkronisasi UI. `SYSTEM_PASSED` memerlukan bukti gate. UAT dan production release memiliki keputusan terpisah. |

Phase 00–08 dan 10–14 memakai inspeksi statis sesuai prompt. [Daftar CR dan acceptance awal](CHANGE_REQUEST_REGISTER.md) · [Workflow CI](../../.github/workflows/repository-checks.yml) · [Prompt per phase](../../SIRIS_Improvement_Backend_First_Phase_Prompts.md#bagian-b--prompt-eksekusi-per-phase)
