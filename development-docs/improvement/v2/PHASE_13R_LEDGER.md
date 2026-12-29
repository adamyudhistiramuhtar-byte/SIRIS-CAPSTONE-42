# Phase 13R · Penyelesaian frontend Management

**Status UJI `IMPLEMENTED_NOT_TESTED`. Pengujian frontend `NOT RUN`.** Pengawasan kerusakan dan retur beserta bukti privat, reset kredensial dengan izin terbatas, dan tata kelola alasan kebijakan KPI telah terhubung ke kontrak Phase 09R2. Review statis tidak menemukan penghambat wajib yang tersisa. [Ledger Phase 13](PHASE_13_LEDGER.md)

## Baseline dan verifikasi freeze

| Aspek | Hasil |
| --- | --- |
| Kandidat | Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Pekerjaan terdahulu di worktree dipertahankan. |
| Backend awal | 298 path, `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. |
| Backend akhir | 298 path dengan fingerprint yang sama. Pemeriksaan mencocokkan cakupan path, hash per file, hash agregat, dan referensi antara manifest API dan skema. |
| Bukti backend Phase 09R2 | `BACKEND_PASSED` untuk UJI. Node.js 22.24.0, PostgreSQL 16.6, 597 eksekusi berhasil, nol kegagalan dan skip wajib, nol temuan audit runtime. Migrasi 039 serta backup dan restore diverifikasi pada fase backend. |
| Baseline frontend | 147 path, fingerprint `7f7c2a3799f3836adbdfc47516e80e063c8046603beee4acaf256731e745b120` sebelum Phase 13R, cocok dengan baseline yang dipertahankan Phase 09R2. |
| Cakupan persyaratan | V2 mencakup 24 UC, 50 FR, 20 NFR dan 14 BR. Baseline awal tercatat terpisah dengan 16 UC, 29 FR dan 14 NFR. |

[Master v2](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md>) · [Gate 09R2](BACKEND_GATE_REPORT.md#keputusan-phase-09r2) · [Freeze API](BACKEND_API_FREEZE.md#freeze-final-phase-09r2) · [Manifest](backend-paths.sha256) · [Kontrak](BACKEND_CONTRACT.json) · [Skema](DATABASE_SCHEMA_FREEZE.json)

## Keputusan scope UC-22

Prioritas eksplisit Low, Medium, High ditunda sebagai peningkatan opsional berdasarkan keputusan scope Phase 13R. Acceptance UC-22 dan FR-39/40 tetap mencakup penugasan Management kepada PIC Purchasing yang berwenang, instruksi, target penyelesaian, status, keterlambatan, bukti, penyerahan hasil, verifikasi independen, pengembalian untuk perbaikan, dan riwayat. Dashboard memakai antrean dan batas hasil dari server. Daftar tugas dapat difilter menurut status, kasus sumber, dan PIC. Pengurutan opsional memakai `overdue` dari API dan tanggal target terdekat pada baris yang telah dimuat. Tugas tanpa target masih terlihat. Tidak ada ambang urgensi tambahan. [Keputusan persyaratan](DECISION_REGISTER.md#keputusan-scope-prioritas-uc-22)

## Inventaris menu, halaman, dan tindakan Management

Path API relatif terhadap `/api/v1`. Gudang aktif dan mode UJI berlaku pada seluruh pembacaan domain. Kolom izin mencakup izin utama dan grant aksi yang relevan.

| Menu dan route UI | UC/FR · Kontrak dan izin | Keluaran dan aksi yang tersedia |
| --- | --- | --- |
| Dashboard `/` | UC-04/08/13/14/17/19–24, FR-04/08/21/24/31–44/47. `GET /dashboard`, `/analytics/scorecards`, `/corrections?view=review&state=REQUESTED`, `/recommendations?state=AWAITING_REVIEW`, `/management/kpi-policies`. `dashboard.operational.read` dan grant masing-masing antrean. | Periode, gudang, freshness, pemasok di bawah target, evaluasi KPI, selisih per satuan, kasus, tenggat tugas, hasil menunggu review, koreksi dan kebijakan menunggu pemeriksa. Pintasan scoped dan grafik yang memakai respons API. |
| Monitoring Inbound · Ringkasan Pengiriman `/management/inbound` | UC-04/05/07/08, FR-04/06–08/24/35/49. `GET /inbound/exceptions/summary`, `GET /management/reports/preview?kind=SUPPLIER`. `supplier.metrics.read`. | Filter periode, pemasok, material dan PO sesuai API. Ringkasan terbuka, lewat kebutuhan, final, terlambat, ketidaksesuaian, referensi sumber, janji awal/efektif dan penerimaan yang diproyeksikan. |
| Evaluasi KPI Pemasok · Kinerja Pemasok `/inbound/metrics`, Scorecard `/management/scorecards` | UC-08/23, FR-08/24/41/42/44. `GET /inbound/metrics`, `GET /analytics/scorecards`, detail kebijakan terkait. `supplier.metrics.read`. | Definisi, nilai, penyebut, coverage, target, komponen, bobot, kontribusi, versi efektif dan status evaluasi. Peringkat hanya sesuai cohort hasil server. |
| Kebijakan KPI Supplier `/management/kpi-policies[/:id]` | UC-23, FR-21/24/41/42/44. `GET/POST /management/kpi-policies`, `GET /management/kpi-policies/:id`, `POST /management/kpi-policies/:id/decision`. `supplier.metrics.read`, `kpi.config.propose`, `kpi.config.approve`. | Daftar berversi, pembanding, target, bobot, kategori, periode, alasan dan waktu usulan, checker, keputusan serta waktu. Usulkan, setujui atau tolak dengan izin dan basis yang berlaku. |
| Monitoring Persediaan · Akurasi Stok `/inventory/metrics`, Riwayat Rekonsiliasi `/inventory/history`, Riwayat Selisih Stok `/management/discrepancies[/:id]` | UC-12/13/14, FR-13–22/24/43. `GET /inventory/metrics`, `/inventory/reconciliations`, `/inventory/reconciliations/:runId`, `/inventory/discrepancy-cases` dan detail. `inventory.metrics.read` atau `reconciliation.summary.read`. | Run, cutoff, sistem/fisik, selisih per satuan, cakupan, versi, sumber dan status investigasi. Pembedaan nol, belum dihitung, di luar scope dan basis yang belum memenuhi syarat. |
| Verifikasi Koreksi Data `/management/corrections[/:id]` | UC-17, FR-21/24/31/32. `GET /corrections?view=review` dan detail, `POST /corrections/:id/review`. `revision.approve`. | Periksa versi, pembanding nilai, rujukan bukti dan warning. Reviewer independen dapat menyetujui atau menolak dengan alasan. Histori dan recompute sesuai API. |
| Monitoring Kasus dan Retur `/management/cases[/:id]` | UC-18–21/24, FR-24/33–38/45. `GET /supplier-cases` dan detail, `GET /damage-reports/:id`, `GET /management/damage-reports/:id`, `GET /workflow/evidence` serta metadata dan konten. `dashboard.operational.read`, `damage.oversight.read` dan `supplier.case.verify_evaluation` sesuai objek. | Filter jenis, status, waktu dan referensi. Laporan rusak, sumber penerimaan, PIC, histori, keputusan, verifikasi, retur dan bukti terkait. Jalur evaluasi kasus nonfisik yang diizinkan memakai `POST /supplier-cases/:id/actions`. |
| Rekomendasi Tindak Lanjut `/management/recommendations[/:id]` | UC-22, FR-21/24/39/40. `GET/POST /recommendations`, detail, `POST /recommendations/:id/actions`, bukti privat bertarget `recommendation_id`. `recommendation.assign` untuk tugas baru, `recommendation.verify` untuk pemeriksa independen. | Tugaskan Purchasing dari kasus atau temuan KPI tersimpan. Pantau target, status, hasil, bukti dan versi. Verifikasi atau kembalikan hasil untuk perbaikan. |
| Administrasi `/management/administration`, `/accounts`, `/audit` | FR-21/23/24. `GET /auth/permissions`, `GET/POST /management/accounts`, `PATCH /management/accounts/:id/access`, `GET/POST /management/accounts/:id/permissions`, `GET /management/accounts/:id/reset-target`, `POST /management/accounts/:id/reset`, `GET /management/audit`. Grant administratif granular. | Daftar dan detail scoped, provisioning, pengelolaan role/status/gudang/grant, reset serta pencabutan sesi dan histori administrasi. Lookup reset juga tersedia melalui rujukan ID akun. |
| Laporan `/management/reports[/:id]` | UC-08/13/14/22/23 pendukung, FR-08/20–24/39/44/48. `GET /management/reports/preview`, `GET/POST /management/reports`, `GET /management/reports/:id` dan `/export`. Management scoped. | Filter yang didukung, preview, simpan dengan fingerprint server, histori, ekspor CSV/JSON dari snapshot, tautan temuan yang memenuhi syarat ke tugas. |
| Notifikasi `/notifications` dan Riwayat Aktivitas `/audit` | UC-05/15 serta integrasi lintas workflow, FR-06/21/24/49. `GET /notifications`, `POST /notifications/:id/read`, `GET /audit/events` dan `/audit/lineage` sesuai proyeksi. `notification.own.read`, `notification.own.mark_read`, `audit.operational.read`. | Buka koreksi, kasus, tugas, kebijakan dan entitas lain yang diproyeksikan. Penyegaran manual, status baca, filter audit, hasil dan referensi historis. |

Menu dan URL mengikuti inventaris Phase 13 serta guard existing. Detail pengawasan dibuka dari antrean kasus, atau dari referensi laporan pada dashboard. [Traceability v2](TRACEABILITY_24_UC.md) · [Matriks akses](RBAC_DECISION_MATRIX.md#otorisasi-management-phase-09r2)

## Pengawasan dan bukti privat

- Kasus `DAMAGE` memakai `damage_report_id` dari detail kasus. Deep link laporan langsung memakai ID laporan. Frontend memeriksa ID objek, gudang dan mode pada `ManagementDamageOversightDto`, dan memeriksa hubungan kasus saat berasal dari deep link kasus. Akun tanpa grant khusus memakai ringkasan yang diizinkan. Detail menampilkan identitas dan riwayat yang tersedia, kuantitas dengan satuan, versi keputusan dan verifikasi, returan tertaut serta waktu kejadian dan statusnya.
- `case_id` dan receipt diambil dari proyeksi yang sah. Set bukti terbatas pada `evidence_associations` untuk laporan, aksi kasus, verifikasi, atau retur. Baris bukti memeriksa ID, target, gudang, mode dan status READY. Bukti disposisi serta komunikasi ditampilkan menurut versi aksi kasus yang memang ditautkan oleh server. Bukti langsung verifikasi dan retur dicantumkan menurut ID masing-masing.
- Panel bersama memanggil GET daftar, GET metadata, dan GET konten privat. File diunduh melalui blob dari respons berizin. Loading, kosong, penolakan dan kegagalan ditampilkan. Pengawasan menyediakan pembacaan saja. Grant khusus tersebut juga dapat dikelola melalui mekanisme delegasi existing dengan aturan role dan scope server.

## Reset scoped dan tata kelola KPI

- Operator dengan `account.reset` membuka panel di Administrasi. Akun dari daftar yang berizin atau ID dari rujukan administrasi diperiksa melalui `/reset-target`. Target hanya ditampilkan setelah respons yang sah. POST reset memakai `expected_version` dari lookup dan `credential_verifier` pada input tersamarkan. Jika versi berubah, operator memuat ulang basis sebelum mencoba dengan verifier baru. Outcome belum terkonfirmasi memakai ulang permintaan yang sama. Hasil menampilkan versi akses baru dan pencabutan sesi. Audit administrasi menampilkan event `account.reset.target.read` dan metadata target yang disanitasi bagi pembaca audit berizin.
- Form usulan KPI mengirim `proposal_reason` wajib dengan trim, batas 500 karakter dan penolakan NUL. Bobot, total, target, periode dan kategori mengikuti validasi kontrak. Panel histori menggunakan `proposal_reason`, `proposed_at`, `decision_reason`, `checker_id` serta `decided_at`. Riwayat lama dengan alasan `null` menampilkan “Alasan usulan belum tercatat.” Aksi keputusan tetap memakai versi, alasan, grant checker terpisah dan identitas reviewer berbeda dari pengusul. Notifikasi KPI menautkan ke kebijakan scoped melalui target `KPI_POLICY` dari server.

## Lintas role, UI dan batas data

- Warehouse mencatat laporan dan melaksanakan serta memverifikasi fisik sesuai grant dan pemisahan tugas. Purchasing mencatat komunikasi, keputusan dan retur sesuai lane, serta melaporkan hasil tugas sendiri. Management memantau proyeksi, memutuskan evaluasi nonfisik, koreksi, kebijakan dan hasil tugas sesuai grant. Production tetap pada referensi WO read-only dan notifikasi yang relevan.
- Aksi web memakai cookies/CSRF, idempotensi dan expected version dari client bersama. Request scope dibatalkan atau diabaikan saat konteks berubah. Tabel pengawasan dan administrasi memakai judul, `th scope="col"` dan pengenal baris `th scope="row"`. Histori kasus/retur menampilkan halaman lokal dari respons yang sudah dimuat. Daftar tugas, kasus, kebijakan dan bukti memakai pagination yang disediakan API. Tanggal tampil dalam WIB dan data mengikuti pembaruan server serta penyegaran manual.
- Identitas pelaku tersedia sebagai ID. Nama material mengikuti master yang diproyeksikan. Tanggal pesanan, nama pemasok, referensi karantina dan waktu retur tampil jika tercatat. Waktu kirim, konfirmasi, dan tutup retur berasal dari catatan SIRIS. Notifikasi verifikasi fisik Management berisi rujukan ringkasan gudang, sehingga tautannya menuju antrean kerusakan di gudang tersebut. Akses bukti stok dan detail operasional inbound tetap mengikuti peran dan proyeksi existing.
- Reset-only menggunakan ID rujukan. Daftar akun memerlukan `account.manage`. Penugas tanpa akses direktori dapat memakai ID akun Purchasing yang sah dan server memeriksa eligibilitasnya. KPI kualitas, ketersediaan pemasok, dampak produksi, histori atau tanggal sumber yang belum tersedia mengikuti batas data sebelumnya. Laporan beku mendukung SUPPLIER dan INVENTORY. Histori kasus dan tugas tersedia pada layar domain.

## Berkas frontend Phase 13R

| Area | Path relatif terhadap `apps/web/src` |
| --- | --- |
| Pengawasan dan bukti | `components/management/ManagementDamageOversight.vue`, `components/purchasing/WorkflowEvidencePanel.vue`, `pages/management/ManagementCasesPage.vue` |
| Administrasi scoped | `components/management/{CredentialResetPanel,ManagedAccountActions}.vue`, `pages/{AdministrationPage,AdministrationDirectoryPage}.vue` |
| Kebijakan, tugas dan dashboard | `pages/management/{ManagementKpiPoliciesPage,ManagementRecommendationsPage}.vue`, `components/management/ManagementDashboardDetails.vue` |
| Notifikasi, kontrak pembacaan dan label | `pages/NotificationsPage.vue`, `shared/api/{management-contracts,phase10-contracts}.ts`, `shared/display/{format,management}.ts` |

## Status dan handoff

Pemeriksaan statis mencocokkan 46 pasangan metode dan jalur dengan kontrak beku, serta meninjau izin, skema payload, target bukti, header tabel dan fingerprint backend. Dari baseline 147 path frontend, 13 file diperbarui dan dua komponen ditambahkan. Tes, integrasi, E2E, browser, smoke, build, lint, typecheck, server, runtime API, migrasi dan seed fase ini **NOT RUN**. Seluruh pengujian frontend tetap untuk Phase 15. Phase 14 siap dimulai setelah otorisasi terpisah. Phase 13R berhenti pada status `IMPLEMENTED_NOT_TESTED` untuk UJI.
