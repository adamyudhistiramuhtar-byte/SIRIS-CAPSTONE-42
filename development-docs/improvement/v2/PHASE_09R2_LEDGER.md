# Phase 09R2 · Remediasi kontrak Management

**`BACKEND_PASSED` untuk UJI pada cakupan yang disetujui.** Detail pengawasan kasus, lookup versi untuk reset dengan izin terbatas, dan tata kelola alasan kebijakan KPI lulus gate lengkap. Prioritas eksplisit UC-22 menunggu keputusan scope.

## Kandidat dan acuan desain

| Aspek | Hasil |
| --- | --- |
| Branch dan HEAD | `development`, `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Freeze mencakup byte worktree, termasuk perubahan uncommitted. |
| Sebelum remediasi | 294 path, `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc`. Seluruh path dicocokkan dengan manifest Phase 09R sebelum edit. |
| Kandidat teruji dan beku | 298 path, `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Fingerprint sama sebelum dan sesudah gate, rerun, serta pembaruan dokumen. |
| Baseline | v2 UJI mencakup 24 UC, 50 FR, 20 NFR, dan 14 BR. Baseline awal dicatat terpisah dengan 16 UC, 29 FR, dan 14 NFR. |
| Verifikasi frontend | **NOT RUN**. Manifest 147 path frontend tetap identik selama Phase 09R2. |

[Manifest per path](backend-paths.sha256) · [Phase 13](PHASE_13_LEDGER.md) · [Acuan desain v2 §6.5, §6.6 dan Phase 13](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md>)

## Akar masalah, traceability dan resolusi

| Gap | Akar masalah dan dasar | Resolusi teruji |
| --- | --- | --- |
| A · Pengawasan kasus | Detail lama mengembalikan ringkasan Management. Jalur bukti DAMAGE memakai grant fisik Warehouse. UC-18–21/24 dan FR-24/33–38/45 menetapkan laporan terkait receipt, keputusan Purchasing, verifikasi fisik Warehouse, serta hasil dan bukti scoped untuk pengawasan Management. | Grant `damage.oversight.read` membuka proyeksi read-only atas laporan dan revisinya, sumber inbound/receipt, PIC, komunikasi, keputusan, verifikasi, retur, histori dan referensi tugas terkait. Bukti READY hanya dapat dibaca melalui kasus DAMAGE yang sama, dengan kaitan tersimpan ke laporan, aksi kasus, verifikasi atau retur. Warehouse dan Purchasing memakai workflow yang sudah ada. |
| B · Prioritas eksplisit tugas | UC-22 dan FR-39/40 menetapkan sumber, instruksi, PIC, target, bukti, dan review independen. Spesifikasi dashboard mendukung prioritas tindakan berdasarkan data. Belum ada persetujuan untuk nilai, pengurutan, pembaruan, atau arti kosong bagi prioritas tugas yang disimpan. | `SCOPE_DECISION_REQUIRED`. Field, enum, filter dan migrasi prioritas ditunda. Target, status lewat target dan workflow penugasan existing tetap tersedia. Pemilik proses perlu menetapkan apakah prioritas eksplisit dibutuhkan serta nilai, urutan, hak perubahan, dan perlakuan tugas lama. |
| C · Reset dengan izin terbatas | Endpoint reset mensyaratkan `expected_version`. Daftar akun memerlukan `account.manage`, sedangkan lookup grant memerlukan `permission.manage`. FR-23/24 mencakup sesi, izin granular, dan administrasi terotorisasi. | Lookup dengan `account.reset` menghasilkan `account_id` dan `version` untuk target yang lolos aturan reset yang sama. Server memeriksa assignment target, seluruh gudang target, grant terlindungi, dan larangan reset diri. Reset tetap memvalidasi versi, merekam audit, dan mencabut sesi lama. |
| D · Alasan kebijakan KPI | Validasi usulan tidak menerima alasan. Proyeksi histori tidak membaca `supplier_kpi_policy_decisions.reason` yang sudah tersimpan. UC-23 dan FR-21/41/42/44 serta §6.6 dan Phase 13 langkah 4 menetapkan alasan, versi, histori dan pemeriksa independen. | Usulan baru mewajibkan `proposal_reason` yang tersimpan di versi kebijakan. Daftar dan detail menyajikan alasan usulan serta alasan, identitas, dan waktu keputusan historis dari satu sumber keputusan. Kebijakan lama yang tidak mempunyai alasan usulan menampilkan `null`. Bobot, formula, target, periode efektif, snapshot, dan keputusan lama dipertahankan. |

Pemetaan BR mengikuti keluarga aturan pada dokumen v2. A mempertahankan sumber Erasoft, read-only oversight, UOM, kuantitas dan pemisahan keputusan dari verifikasi fisik. B menjaga PIC, target, pemeriksaan independen dan histori KPI. C menjaga scope UJI, least privilege dan akuntabilitas administrasi. D menjaga histori, definisi KPI dan keputusan maker/checker. BR-14 tetap membatasi klaim kesegaran data. Redaksi per nomor BR-01–13 menunggu dokumen primer. [Traceability](TRACEABILITY_24_UC.md#penutupan-kontrak-phase-09r2) · [Keputusan scope](DECISION_REGISTER.md#keputusan-scope-prioritas-uc-22) · [OWASP tentang otorisasi per objek](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)

## Kontrak API, RBAC dan skema

| Route relatif ke `/api/v1` | Kontrak dan izin |
| --- | --- |
| `GET /management/damage-reports/:id` | Management dengan grant `damage.oversight.read` di gudang UJI yang diminta. DTO `ManagementDamageOversightDto`, termasuk `case.id` untuk lookup bukti. Query objek melalui ID laporan dan scope. |
| `GET /supplier-cases/:id` | Proyeksi ringkas Management untuk DAMAGE menambahkan `damage_report_id` bila grant khusus aktif. Semua proyeksi detail biasa mengikuti otorisasi masing-masing. |
| `GET /workflow/evidence[/:evidenceId][/content]` | `warehouse_id`, `mode=UJI`, dan `case_id` DAMAGE. Management memerlukan grant yang sama dan association READY ke kasus/receipt yang tepat. Unduhan memakai pemeriksaan integritas, pemeriksaan scope ulang dan audit privat existing. |
| `GET /management/accounts/:id/reset-target` | Management dengan `account.reset` dan otoritas atas akun target. `warehouse_id` dan `mode=UJI` wajib. DTO `AccountResetTargetDto`. Sukses mencatat `account.reset.target.read` di audit admin. |
| `POST /management/accounts/:id/reset` | Kontrak mutasi existing memakai versi dari lookup sebagai `expected_version`. CSRF, UUID idempotency key, kontrol konflik dan pencabutan sesi tetap berlaku. |
| `GET/POST /management/kpi-policies` dan `GET /management/kpi-policies/:id` | POST oleh `kpi.config.propose` mewajibkan `proposal_reason` setelah trim, 1–500 karakter dan tanpa NUL. List/detail Management scoped mengembalikan alasan serta waktu usulan, alasan keputusan, maker, checker dan waktu keputusan. |
| `POST /management/kpi-policies/:id/decision` | `kpi.config.approve`, akun Management lain, keputusan `APPROVED` atau `REJECTED`, versi dan alasan. Histori keputusan tetap immutable. |

Migrasi 039 memperluas check whitelist grant dan menambah kolom nullable `supplier_kpi_policies.proposal_reason` dengan check panjang. Tidak ada backfill alasan historis. Registry 001–023 dan 025–039 memuat 38 migrasi. Katalog UJI memverifikasi 66 tabel, dua view, 617 kolom, 66 PK, 180 FK, 49 unique constraints dan 218 checks. [Kontrak API](BACKEND_API_FREEZE.md#freeze-final-phase-09r2) · [RBAC](RBAC_DECISION_MATRIX.md#otorisasi-management-phase-09r2) · [Skema](DATABASE_SCHEMA_FREEZE.json)

## Verifikasi backend

| Pemeriksaan | Hasil kandidat final |
| --- | --- |
| Gate lengkap | `bash scripts/test-backend-release.sh gate` exit `0`. Node 22.24.0, npm 10.9.9, PostgreSQL 16.6. ESLint backend, build contracts, typecheck API, build API, API unit/integrasi, suite PostgreSQL, runtime, cleanup dan preflight lulus. |
| Eksekusi tes | 597 tes lulus pada gate utama. Nol gagal dan nol skip wajib. Filter reguler, opt-in, dan restore diperiksa bersama suite khusus yang menjalankan skenario terkait. |
| Migrasi | Fresh dan rerun 039 lulus. Upgrade 038→039 mempertahankan policy, keputusan dan grant lama. Skenario upgrade historis dan rollback DDL/jurnal ikut dijalankan. |
| Restore | Rerun verbose membandingkan 89 PK/FK dan satu file canonical, serta 246 PK/FK dan lima file pada v2. Endpoint dan replay dibaca dari database hasil restore. |
| FR-29/30 | Dry-run lima baris sintetis UJI berhasil. ACTUAL ditolak sesuai skenario. Hash input dan mapping identik. |
| Keamanan dependensi | Audit runtime exit `0`, nol temuan. Audit penuh exit `1`, 2 high dan 13 moderate yang identik dengan Phase 09R pada node dev/CI. Lockfile identik. |

Gate pertama keluar `1` pada fingerprint `f434224da39597fab8f0dd2aacbd429c9d972b7609d4cd42b1c7c9514dbe5f04`. Fixture akun Warehouse untuk reset menambah penerima yang sah pada tes isolasi notifikasi. Fixture cross-scope dipindah ke role Production, sehingga skenario reset tetap menguji batas gudang dan oracle notifikasi Warehouse tetap tepat. Seluruh gate diulang pada kandidat final. [Exit dan hash log](BACKEND_GATE_REPORT.md#keputusan-phase-09r2) · [Matriks regresi](FULL_BACKEND_GATE_MATRIX.md#regresi-phase-09r2)

## Berkas Phase 09R2

| Area | Berkas |
| --- | --- |
| Lookup reset dan audit | `apps/api/src/auth/{account-access,management.routes}.ts`, `apps/api/src/audit/audit.repository.ts` |
| Pengawasan kasus dan bukti privat | `apps/api/src/modules/supplier-workflow/{damage-oversight,damage.routes,supplier-cases.routes}.ts`, `apps/api/src/modules/evidence/{damage-oversight-associations,workflow-evidence}.ts` |
| Tata kelola KPI | `apps/api/src/modules/analytics/kpi-policy.routes.ts` |
| Kontrak bersama | `packages/contracts/src/{analytics,damage-oversight,foundation,index}.ts` |
| Migrasi dan registrasi | `database/migrations/proposed/039_phase09r2_management_oversight_governance.sql`, `scripts/migration-runner.mjs` |
| Regresi | `tests/integration/phase-v2.postgres.test.ts`, `tests/integration/database/migrations.test.ts` |
| Dokumentasi dan freeze | `PHASE_09R2_LEDGER.md`, `PHASE_LEDGER.md`, `BACKEND_GATE_REPORT.md`, `BACKEND_API_FREEZE.md`, `BACKEND_CONTRACT.json`, `DATABASE_SCHEMA_FREEZE.json`, `TRACEABILITY_24_UC.md`, `FULL_BACKEND_GATE_MATRIX.md`, `backend-paths.sha256`, `RBAC_DECISION_MATRIX.md`, `DECISION_REGISTER.md`, `DEPENDENCY_SECURITY_REPORT.md`, `ERD_CLASS_INVENTORY.md`, `ERD_UJI.md`, `CLASS_DIAGRAM_UJI.md` di `development-docs/improvement/v2`. |

## Batas data dan kelanjutan

- Pengawasan memakai fakta yang tersimpan. Tanggal pemesanan, kontak atau referensi supplier, dan tanggal pengiriman/penerimaan/penutupan retur tersedia sesuai sumber dan riwayat transisi. Nama material dari master saat ini. Waktu `SENT`, `CONFIRMED`, dan `CLOSED` adalah waktu kejadian yang dicatat di SIRIS.
- `proposal_reason` pada kebijakan sebelum 039 dapat kosong. UJI tidak membuktikan target resmi, prosedur retur mitra, atau akses ACTUAL.
- Phase 13R siap diotorisasi untuk tiga integrasi teruji. Untuk menyelesaikan kriteria prioritas eksplisit UC-22, putuskan scope lebih dulu. Phase 13 tetap `PARTIAL` menurut ledger frontend hingga integrasi dan keputusan scope ditutup.
