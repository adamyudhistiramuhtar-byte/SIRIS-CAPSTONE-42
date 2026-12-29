# Phase 09R · Remediasi terbatas kontrak backend

**Status `BACKEND_PASSED` untuk UJI.** Gate menunjukkan nol kegagalan dan nol skenario wajib yang belum dijalankan. Dua penghambat backend pada Phase 12 sudah tertutup. Lanjutkan pengawatan frontend Phase 12 setelah ada otorisasi. Pengujian frontend tetap dijadwalkan pada Phase 15. [Phase 12](PHASE_12_LEDGER.md) · [Hasil gate](BACKEND_GATE_REPORT.md#keputusan-phase-09r)

## Kandidat

| Acuan | Nilai |
| --- | --- |
| Branch dan HEAD | `development`, `b245d69cd00e59d070c9dc13a27eb202a93b4643` |
| Freeze Phase 09 | 291 path · `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` |
| Freeze Phase 09R | 294 path · `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc` |
| Lockfile | `ce9a68e887c898f31aa0372fe2e4c9c14c271836ce50ee5dd6f8f1dbe724dec2` |
| Worktree yang diuji | Gabungan path tracked dan untracked non-ignored dari scope Gate 09. Hash setiap path tersedia di `backend-paths.sha256`. Fingerprint sebelum dan sesudah gate identik. |

Baseline awal 16 UC, 29 FR dan 14 NFR tetap tercatat terpisah dari target v2 24 UC. Pemeriksaan masuk memakai ledger Phase 11–12, dokumen master v2, freeze API dan skema, matriks G01–G12, RBAC, migrasi serta tes terkait. [Dokumen master v2](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md>) · [Traceability](TRACEABILITY_24_UC.md) · [Matriks gate](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r)

## Akar masalah dan perbaikan

| UC dan FR | Akar masalah | Kontrak yang diverifikasi |
| --- | --- | --- |
| UC-17 · FR-21/31/32 | Fingerprint tersimpan pada revisi preview server. Purchasing dapat mengajukan koreksi, sementara pembacaan existing tidak memproyeksikan fingerprint committed yang diperlukan. | `GET /corrections/sources/:batchId/rows/:rowId` mengembalikan proyeksi nilai lama, referensi dan versi validasi, ID revisi dan fingerprint server untuk pemilik batch committed EXPECTED/COMMITMENT dengan cakupan aktif. Pengajuan dan verifikasi independen tetap melalui `/corrections` dan `/corrections/:id/review`. |
| UC-19 · FR-35/36 | Target upload sebelumnya hanya stock, count dan receipt. Kasus keterlambatan dapat berjalan tanpa receipt. | `GET/POST /workflow/evidence` serta GET metadata dan konten berbasis `case_id`. Komunikasi, konfirmasi dan pengajuan penyelesaian memakai ID bukti READY pada kasus yang sama melalui `/supplier-cases/:id/actions`. Review penyelesaian mengikuti jalur fisik atau evaluasi yang berizin. |
| UC-20 · FR-37 | Purchasing membutuhkan bukti pada keputusan, sedangkan bukti privat sebelumnya tersedia melalui alur Warehouse. | `POST /damage-reports/:id/dispositions` menerima bukti READY tertarget kasus sesuai opsi `RETURN`, `SEPARATE_STORAGE`, `REPLACEMENT` dan `ADDITION`. Purchasing memutuskan sesuai state dan versi. Warehouse melaksanakan dan memverifikasi fisik sesuai izin. |
| UC-21 · FR-38 | Bukti pengiriman, penerimaan supplier dan penutupan retur tidak memiliki jalur upload Purchasing. | `POST /damage-reports/:id/return` dan `/return/:returnId/actions` mengikat bukti ke kasus dan retur yang sah. Alur `SENT`, `CONFIRMED` dan `CLOSED` memakai versi retur. Penutupan tetap mensyaratkan verifikasi UC-24. Referensi ERP disediakan melalui kontrak yang ada. |
| UC-22 · FR-39/40 | Penugasan Management dapat berasal dari skor supplier dan tidak memiliki receipt yang cocok. | `GET/POST /workflow/evidence` dengan `recommendation_id` aktif memungkinkan assignee Purchasing menyerahkan hasil melalui `/recommendations/:id/actions`. Reviewer Management berizin melihat bukti hasil dan memutuskan secara independen. |

Prefix route adalah `/api/v1`. UC-17 memakai hash dari revisi preview yang immutable, termasuk setelah masa berlaku preview lewat. Server memeriksa target inbound aktif dan mengulang validasi saat mutasi. Skenario EXPECTED mencakup pengisian nilai release yang hilang, dan COMMITMENT mencakup penggantian versi aktif dengan histori yang tetap terbaca. Field yang boleh dikoreksi mengikuti kontrak domain yang sudah berlaku. Source imported, nilai lama, audit, persetujuan/penolakan dan recompute append-only dipertahankan. Tes mencakup stale fingerprint dan revisi target, replay, konflik, pemisahan pengaju dan reviewer, scope serta histori.

Bukti memakai storage dan job privat yang sudah ada. DTO memisahkan `PENDING_FINALIZE`, `READY` dan `FAILED`. Server memeriksa sesi, dataset, gudang, relasi objek, pemilik atau penanggung jawab dan state workflow. Draft yang belum tertaut hanya terlihat oleh pengunggah. Jalur review memproyeksikan bukti yang sudah dikaitkan dengan tindakan relevan. Bukti receipt lama tetap memenuhi syarat jika relasi existing sesuai. Mutasi mempertahankan CSRF, idempotensi dan expected version. Lampiran dan audit masuk dalam transaksi aksi yang sama. Unduhan memeriksa kembali izin dan integritas berkas. Izin UC-11/UC-24 tetap pada role yang berhak. [Kontrak API](BACKEND_API_FREEZE.md#freeze-final-phase-09r) · [Matriks izin](RBAC_DECISION_MATRIX.md#otorisasi-bukti-dan-koreksi-phase-09r)

## Database

Migrasi `038_phase09r_workflow_evidence.sql` terdaftar setelah 037. Empat kolom dan FK opsional menautkan bukti dan job ke kasus atau penugasan. Check constraint menjaga satu target per baris. `evidence_upload_jobs.batch_id` nullable khusus untuk dua target workflow baru. View UJI, dua indeks parsial dan trigger melindungi scope, target immutable dan asosiasi READY. Migrasi 001–037 dipertahankan. Skenario upgrade dengan baris bukti lama, pemasangan fresh, rerun dan restore PostgreSQL lulus. Katalog UJI menunjukkan 66 PK dan 180 FK. [Skema](DATABASE_SCHEMA_FREEZE.json) · [ERD dan inventaris](ERD_CLASS_INVENTORY.md)

## Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| Toolchain dan lingkungan | Node 22.24.0, npm 10.9.9, PostgreSQL 16.6 disposable, sesi dan data UJI, tanpa dotenv proyek. Terminal dengan izin loopback dipakai setelah preflight sandbox mengembalikan `EPERM`. |
| Lint, build contracts, typecheck API, build API | Lulus di `bash scripts/test-backend-release.sh gate` dengan exit 0. |
| API dan PostgreSQL | API 404, regular 79, opt-in 93, restore 1, runtime 2, cleanup 2, v2 15 lulus. Total 596 eksekusi tes lulus, termasuk skenario berulang antarsuite. Seluruh tes wajib yang difilter dipenuhi di suite khusus. |
| Backup/restore | Canonical 89 PK/FK dan 1 file. V2 246 PK/FK dan 4 file, termasuk konten bukti tugas melalui API di database hasil restore. |
| Dry-run FR-29/30 | Lima baris sintetis UJI, exit 0. Supplier cocok, ambigu dan tidak cocok masing-masing satu. Satu identifier invalid dan satu baris invalid. Fixture ACTUAL ditolak dengan exit 1. Hash input tetap sama. |
| Audit dependensi | Runtime exit 0 dan nol temuan. Audit penuh exit 1 dengan 2 high dan 13 moderate dari tooling dev/CI, sama seperti disposisi Phase 09. Wrapper yang menggabungkan audit mengembalikan 3 sesuai kondisi audit penuh. |

Gate pertama pada fingerprint `3279b8093c1e2b03e6a0d505421bf23889ec35ea13839765c0039b5dc35ac597` keluar 1 karena tiga error tipe dan satu timeout pada fixture inbox WO. Kandidat akhir memperbaiki tipe serta menjalankan skenario unggah tambahan setelah pemeriksaan inbox WO agar antrean fixture baru tidak memperpanjang waktu tunggu tes tersebut. Gate lengkap diulang pada kandidat akhir. Restore canonical dan v2 diulang dengan reporter verbose untuk mencatat hitungan file dan constraint. [Perintah, hash dan hasil lengkap](BACKEND_GATE_REPORT.md#keputusan-phase-09r)

## Berkas Phase 09R

| Area | Berkas |
| --- | --- |
| Koreksi dan sumber impor | `apps/api/src/modules/corrections/{corrections.routes,corrections.service}.ts`, `apps/api/src/modules/imports/import-staging.repository.ts` |
| Bukti dan audit | `apps/api/src/modules/evidence/{evidence-cleanup,evidence-jobs,evidence-policy,evidence.repository,evidence.routes,workflow-evidence}.ts`, `apps/api/src/modules/audit/audit-events.repository.ts` |
| Workflow supplier | `apps/api/src/modules/supplier-workflow/{damage.routes,recommendations.routes,supplier-cases.routes,workflow}.ts` |
| DTO dan migrasi | `packages/contracts/src/{import-quality,index,workflow-evidence}.ts`, `database/migrations/proposed/038_phase09r_workflow_evidence.sql`, `scripts/migration-runner.mjs` |
| Regresi | `tests/integration/phase-v2.postgres.test.ts`, `tests/integration/database/{backup-restore-fixture,migrations.test}.ts` |
| Bukti dan freeze | `PHASE_09R_LEDGER.md`, `PHASE_LEDGER.md`, `BACKEND_GATE_REPORT.md`, `BACKEND_API_FREEZE.md`, `BACKEND_CONTRACT.json`, `DATABASE_SCHEMA_FREEZE.json`, `FULL_BACKEND_GATE_MATRIX.md`, `TRACEABILITY_24_UC.md`, `RBAC_DECISION_MATRIX.md`, `DEPENDENCY_SECURITY_REPORT.md`, `ERD_CLASS_INVENTORY.md`, `ERD_UJI.md`, `CLASS_DIAGRAM_UJI.md` dalam `development-docs/improvement/v2`. |

## Batas dan kelanjutan

Phase 12 dapat dilanjutkan saat diotorisasi untuk menghubungkan layar yang tertahan dengan kontrak baru, termasuk pilih/unggah bukti dan basis versi koreksi. Status historis ledger Phase 12 tetap merekam kondisi kandidat sebelumnya. Phase 11 mempertahankan batas tanggal pemesanan, cakupan mutasi, tujuan barang keluar dan stok minimum berdasarkan sumber. Data kontak supplier yang tidak tersedia dan koordinasi FR-50 tetap bersyarat pada sumber dan scope yang sah. Pengujian dilakukan hanya terhadap UJI backend. ACTUAL, SOP mitra, UAT stakeholder dan deployment berada di luar acceptance ini. [Ledger Phase 11](PHASE_11_LEDGER.md) · [Ledger Phase 12](PHASE_12_LEDGER.md)
