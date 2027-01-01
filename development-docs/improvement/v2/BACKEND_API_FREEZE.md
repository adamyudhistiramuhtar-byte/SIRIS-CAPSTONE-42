# Peta kontrak backend UJI untuk Gate 09

Kandidat akademik UJI terkini tercatat di [kontrak](BACKEND_CONTRACT.json). Fingerprint adalah SHA-256 [manifest sumber](backend-paths.sha256) dengan path terurut. Jalankan `shasum -a 256 -c development-docs/improvement/v2/backend-paths.sha256` dari root. Nilai `head` mengacu pada commit sumber backend sebelum pembaruan manifest dan UI. Bagian Phase 09 di bawah merupakan riwayat.

- UC-08 menerima kolom RECEIVING opsional `physical_delivery_ref`. Tim menggunakan waktu penerimaan final positif dengan rujukan tersebut sebagai waktu kedatangan fisik UJI. Janji pembanding harus mendahului waktu itu. Penutupan tanpa bukti tetap dikecualikan dari metrik waktu.
- UC-14 menghitung cakupan dari item stok dalam rencana COUNT. Alasan untuk nilai kosong tersedia di `unavailable_reason`. UC-17 mengulang pencarian pasangan setiap dua menit hingga lima percobaan. Jika gagal, periksa kode alasan dan lakukan rekonsiliasi dari revisi yang sesuai.
- Staging menggunakan view khusus `siris_staging_ready` yang dipasang oleh job migrasi. Runtime hanya membutuhkan SELECT pada view tersebut. Preflight memeriksa registry dan hak akses sebelum layanan mulai menerima trafik.

Route dipasang di `/api/v1` dengan sesi UJI, warehouse scoped, dan empat role existing. UUID canonical 36 karakter; referensi eksternal maksimal 128; SHA-256 digest tetap 64. Mutasi browser memakai CSRF. Workflow mutations memakai `Idempotency-Key` UUID, expected version dan state bila berlaku. Payload `{data,meta}` atau `{error}` tetap konsisten. Range date bisnis WIB dari tanggal schema yang eksplisit; timestamp tersimpan UTC mikrodetik. Raw file dan kunci evidence tidak termasuk proyeksi. Reserved direct mutation, stale, mismatch fingerprint/permission/conflict dilaporkan sebagai error terstruktur.

| UC | Entry point dan keputusan kontrak |
| --- | --- |
| 01–03, 09, 10, 16 | `/imports` beserta validate/preview/commit/issues/recovery/history/cancel existing; validasi internal. Detail Phase 02 |
| 04, 06, 07, 08 | `/inbound/orders`, `/inbound/history`, `/inbound/exceptions` dan `/summary`, `/inbound/metrics`, `/materials/work-orders`; scope dan source lineage. Detail Phase 03 |
| 05 dan 15 | `/notifications`, `/:id/read`, compatibility `/inbound/notifications`, `/audit/{events,lineage}`, admin scoped terpisah. Detail Phase 06 |
| 09–14 | `/inventory/{materials,movements,snapshots,count-sessions,reconciliation,reconciliations,discrepancy-cases,reconciliation-revisions,metrics}`, `/evidence`; pairing fingerprint dan bukti private. Detail Phase 04 |
| 17 | `/corrections` dan `/cancellation`/`review`; review M distinct mengikat preview/ack dan apply; rute apply kompatibilitas. Detail Phase 02 |
| 18–22, 24 | `/damage-reports` dengan `/dispositions`, `/return`, `/executions`, `/verifications`; `/supplier-cases` dan `/recommendations` dengan action timeline. Detail Phase 05 |
| 23, 47/48 terkait | `/management/kpi-policies`, `/analytics/scorecards`, `/dashboard`, `/management/reports/{preview,:id,:id/export}`. Detail Phase 07 |
| Lintas UC | `/auth/{login,session,logout,permissions}`, `/management/accounts` serta admin audit, existing health dan owner guards. Fondasi |

Tabel ini merangkum kontrak per workflow. Manifest di bagian akhir memuat jalur dan sumber yang berlaku pada kandidat final. Ledger

## Adendum kandidat Gate 09

- `GET /inbound/history` memproyeksikan `po_ref`, `order_date` dan `order_date_reason` dari baris EXPECTED committed dalam scope yang sama. `order_date` tetap `null` dengan `SOURCE_FIELD_UNAVAILABLE` jika sumbernya kosong. Format cursor existing tetap berlaku.
- `POST /management/reports` menerima `preview_fingerprint` opsional dari `GET /management/reports/preview`. Fingerprint yang berubah menghasilkan HTTP 409 `REPORT_PREVIEW_STALE` sebelum snapshot tersimpan. Klien yang mengirim filter saja tetap dapat mengambil snapshot terkini. Ekspor menggunakan snapshot immutable.

## Adendum penutupan statis backend

- `GET /inventory/discrepancy-cases` menerima `assignee_id`, `from` dan `to`. Tanggal mengikuti kejadian kasus di WIB. Filter tambahan memakai cursor yang terikat pada seluruh filter. Aksi `ASSIGN` menerima `due_at` opsional dari pengguna.
- `GET /supplier-cases?issue=DAMAGE` membuka antrean kasus kerusakan dengan referensi inbound sumber. `GET /supplier-cases/:id` memberikan `available_actions.assign` dan `available_actions.contact` untuk Purchasing yang memenuhi scope dan kepemilikan. `ASSIGN` dan `CONTACT` mengubah versi kasus. Versi laporan kerusakan dan disposisi dikelola melalui `/damage-reports`.
- `GET /damage-reports/:id` mengembalikan `case_state` dan `available_actions.return_close`. Verifikasi fisik untuk keputusan `RETURN` membuat retur `VERIFIED` dan kasus `IN_RESOLUTION`. Purchasing menutup retur ke `CLOSED` dan kasus ke `RESOLVED` dalam transaksi yang sama.
- `/dashboard` menambahkan hitungan inbound `OPEN`, OPEN terlambat, dan exception `FINAL` yang terpisah, `latest_source_commit_at`, serta `cases.priority_items` dan `tasks.priority_items` dengan jenis, ID, state, target waktu dan tautan scoped. Periode kasus memakai waktu kejadian. Daftar tugas mencerminkan penugasan terbuka saat dibaca. Work order Production dan ringkasan Management memakai periode `WORK_ORDER_RECORDED_AT` dan menunjukkan jumlah referensi serta jumlah WO dengan link inbound dari provenance committed. Risiko WO tetap `SOURCE_REQUIRED`.

`GET /inbound/history` menerima `source_batch_id` dan `source_actor_id` sebagai filter event, berdasarkan batch committed dari gudang dan mode yang sama. Keduanya terikat pada cursor saat digunakan. `material_name` menggunakan master material dalam mode yang sama, dengan `material_name_basis=CURRENT_MASTER` jika tersedia. Ketiadaan nama menghasilkan `null`.

Commit memeriksa kedaluwarsa preview `VALID` sebelum mencocokkan fingerprint. Kode `410 PREVIEW_EXPIRED` memerlukan validasi ulang. Fingerprint berbeda pada preview aktif menghasilkan `409 PREVIEW_CHANGED`. Sesuai PMD-05, preview batch ACTUAL mengembalikan `422 MODE_NOT_ENABLED` kepada pemilik yang masih memiliki scope gudang dan izin impor. Batch di luar scope mengembalikan `404 NOT_FOUND`.

Riwayat Gate 09 mencatat hasil runner lokal dan perluasan tes v2 sebelum kandidat final. Penambahan tes mempertahankan kontrak route. Bukti dan penutupan Gate 09

Fingerprint `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf` meluluskan gate fungsional awal dengan Node 22.24.0/PostgreSQL 16.6. Upgrade Zod kemudian mengganti mesin validasi. Kandidat keamanan meluluskan regresi HTTP dan workflow v2 pada versi yang sama, sebelum freeze final berikut.

## Freeze final UJI

Bagian ini merekam kandidat Phase 09 sebelum remediasi. Hash API dan skema berikut merujuk pada salinan historis. [Freeze yang berlaku](#freeze-final-phase-09r2)

Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` dari 291 path. Scope runtime backend UJI diterima, termasuk 404 tes API dan 13 skenario v2. Runtime audit mencatat nol temuan. Residual tooling dev/CI tidak memperluas scope freeze. Keputusan Gate 09

- [BACKEND_CONTRACT.json](BACKEND_CONTRACT.json) membekukan daftar 93 metode/jalur Express, sumber DTO, boundary validasi, identitas kandidat, hash log dan hash skema. SHA-256 `097456980f36e40960323074fed5f4fa25339afa9d5bdf095a0665c424dfaa87`.
- [DATABASE_SCHEMA_FREEZE.json](DATABASE_SCHEMA_FREEZE.json) membekukan inventaris skema hasil DDL `001–023`, `025–037`, dan jurnal migrasi. SHA-256 `855205cb958f2a37af5debf9a8d425939b450835f8e4036d651a7b0d4dc936b5`. Total PK/FK dicocokkan dengan hasil restore v2. Panduan ERD dan class diagram

Setiap perubahan terhadap backend beku memerlukan fingerprint baru dan regresi gate. ACTUAL, stakeholder UAT dan produksi belum disahkan. Pembekuan ini tidak memberi otorisasi untuk memulai Phase 10.

## Freeze final Phase 09R

**`BACKEND_PASSED` untuk UJI** pada `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint `4c4169accafa736bc6991f411b5c50e8772a40f7db8756f4c464a11c147c03bc` dari 294 path. Kandidat historis ini mendasari Phase 12R. Hasil gate

| Metode dan path relatif ke `/api/v1` | Query, respons dan izin |
| --- | --- |
| `GET /corrections/sources/:batchId/rows/:rowId` | `warehouse_id`, `mode=UJI`. Purchasing pemilik batch EXPECTED/COMMITMENT committed dengan target inbound aktif. `CommittedCorrectionSourceDto` memuat `source_batch_id`, `source_row_id`, `source_reference`, `source_preview_revision_id`, `expected_source_preview_fingerprint`, `validation_version`, `kind`, scope dan `before_values` dalam format snapshot koreksi. |
| `GET /workflow/evidence` | `warehouse_id`, `mode=UJI`, tepat satu `case_id` atau `recommendation_id`, opsional `limit` 1–100 (default 50) dan `cursor`. `WorkflowEvidencePageDto` memuat `items` dan `next_cursor`. Cursor terikat pada akun, role dan scope. |
| `POST /workflow/evidence` | Query target sama. Purchasing sesuai kasus atau penugasan. Kirim satu bagian multipart `file` dengan CSRF dan `Idempotency-Key` UUID. Menerima PDF/JPEG/PNG hingga 5 MiB dengan pemeriksaan format. `201 READY` atau `202 PENDING_FINALIZE`, metadata bukti dan `replayed`. Draft finalisasi gagal dapat diketahui dari status `FAILED` pada metadata atau error upload. |
| `GET /workflow/evidence/:evidenceId` | Query target sama. `WorkflowEvidenceDto` memuat ID, nama, MIME, ukuran, status, waktu, dan referensi scope. Storage key tetap privat. |
| `GET /workflow/evidence/:evidenceId/content` | Query target sama. Unduhan attachment privat dengan integritas diverifikasi dan pemeriksaan ulang scope sebelum pengiriman. Status selain READY ditolak. |

Koreksi memakai fingerprint yang dikembalikan langsung pada `POST /corrections` dengan `workflow_kind=COMMITTED`, source batch/row serta batch pengganti sesuai rule domain existing. `replacement_preview_fingerprint` merujuk pada preview batch pengganti. Server menolak scope lain, source stale dan revisi bertentangan. Role Management dengan `revision.approve` tetap memverifikasi secara independen.

`evidence_ids` pada supplier case, dispositions, return dan recommendation actions menerima bukti READY yang sesuai relasi workflow. Untuk retur, gunakan `case_id` terhubung dari kasus damage sebagai target bukti. Workflow state, expected version dan pemisahan keputusan dari verifikasi fisik tetap berlaku. Draft bukti yang belum tertaut hanya dapat dilihat oleh pengunggah. Proyeksi reviewer bergantung pada scope dan lane review. Guard existing tetap berlaku pada `/evidence` milik Warehouse. [Matriks akses](RBAC_DECISION_MATRIX.md#otorisasi-bukti-dan-koreksi-phase-09r)

- [BACKEND_CONTRACT.json](BACKEND_CONTRACT.json) membekukan 98 metode/jalur Express, DTO, sumber validasi dan hash bukti. SHA-256 `16f6f5589eeaa8d261391c4712e699637f04ebc3b4f58b5cc541f2561cf675a1`.
- [DATABASE_SCHEMA_FREEZE.json](DATABASE_SCHEMA_FREEZE.json) membekukan 001–023 dan 025–038 serta jurnal migrasi. SHA-256 `854cbb31006dec008308dc73b319be7f7fd8a9f71521e7e10589e2bf1c4c5a40`. Restore dan katalog mengonfirmasi 246 PK/FK. Inventaris ERD dan class diagram

## Freeze final Phase 09R2

**`BACKEND_PASSED` untuk UJI** pada `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`, fingerprint `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682` dari 298 path. Section Phase 09R merekam kandidat sebelumnya. Hasil gate · [Manifest per path](backend-paths.sha256)

| Metode dan path relatif ke `/api/v1` | Query, respons dan izin |
| --- | --- |
| `GET /management/damage-reports/:id` | `warehouse_id`, `mode=UJI` (default UJI), UUID laporan. Management dengan `damage.oversight.read` di gudang tersebut. `ManagementDamageOversightDto` memuat `report`, `case`, `source`, `report_revisions`, `dispositions`, `verifications`, `returns`, `case_actions`, `follow_up_tasks` dan `evidence_associations`. `returns` menautkan versi keputusan dan membawa histori status beserta waktu transisi yang tercatat. `Cache-Control: private, no-store`. |
| `GET /supplier-cases/:id` | Ringkasan Management menambahkan `damage_report_id` hanya untuk kasus DAMAGE dengan grant `damage.oversight.read` aktif di gudang. Hubungan sebaliknya tersedia sebagai `case.id` pada proyeksi laporan. |
| `GET /workflow/evidence`, `GET /workflow/evidence/:evidenceId`, `GET /workflow/evidence/:evidenceId/content` | Pakai `warehouse_id`, `mode=UJI` dan `case_id` dari laporan. Grant Management yang sama mengizinkan metadata dan konten bukti READY dengan kaitan ke kasus, aksi kasus, laporan, verifikasi atau retur. Target bukti harus persis kasus itu atau receipt yang dilaporkan. Nama, MIME, ukuran, dan status berasal dari `WorkflowEvidenceDto`. Ketiga route mempertahankan pemeriksaan scope dan policy bukti. Unduhan memverifikasi integritas dan scope kembali sebelum mengirim attachment. |
| `GET /management/accounts/:id/reset-target` | `warehouse_id`, `mode=UJI` dan UUID akun. `account.reset`, scope untuk seluruh assignment target dan aturan grant target yang identik dengan POST reset. Mengembalikan `data: { account_id, version }` dan correlation ID. `Cache-Control: private, no-store`. Audit admin `account.reset.target.read` mencatat ID dan versi. |
| `POST /management/accounts/:id/reset` | Tetap kirim `expected_version`, `credential_verifier`, CSRF dan UUID `Idempotency-Key`. Gunakan versi hasil lookup. Konflik versi ditangani dengan baca ulang lookup sebelum memulai reset baru. |
| `POST /management/kpi-policies` | `kpi.config.propose`, gudang UJI, CSRF dan UUID `Idempotency-Key`. Tambahkan `proposal_reason` dengan 1–500 karakter setelah trim dan tanpa NUL. Field usulan ini turut mengikat idempotency hash. Bobot, kategori, target dan periode mengikuti kontrak sebelumnya. |
| `GET /management/kpi-policies` dan `GET /management/kpi-policies/:id` | Management scoped. Tambahan `proposed_at`, `proposal_reason` dan `decision_reason` pada versi kebijakan, bersama `maker_id`, `checker_id`, `decision`, dan `decided_at`. Alasan usulan lama dan keputusan yang belum dibuat dapat `null`. |
| `POST /management/kpi-policies/:id/decision` | `kpi.config.approve` dan checker berbeda ID dari maker. Tetap mengirim `expected_version`, `decision` dan `reason`. Alasan keputusan diambil dari record keputusan versi tersebut saat membaca histori. |

Penolakan scope dan objek memakai error structured existing. Detail pengawasan dan lookup reset memakai `403` untuk izin tidak memadai dan `404` untuk target yang tidak ditemukan di gudang yang diminta. Mutasi dengan versi usang memakai konflik existing. UC-22 tetap mendukung instruksi, PIC, target dan status lewat target sambil menunggu keputusan scope prioritas eksplisit. [Matriks akses](RBAC_DECISION_MATRIX.md#otorisasi-management-phase-09r2)

- [BACKEND_CONTRACT.json](BACKEND_CONTRACT.json) memuat 100 pasangan route/metode, DTO, boundary validasi dan bukti. SHA-256 `ba02bf9b07c9514ad0dbc65f81733cf40c8d54a83b97ad72d6a24259f241a0e8`.
- [DATABASE_SCHEMA_FREEZE.json](DATABASE_SCHEMA_FREEZE.json) mencatat migrasi 001–023 dan 025–039, jurnal dan skema terverifikasi. SHA-256 `bad7f69b6fa090037e94c8173fd3fe3b34373508e17257ffd422b85b7e4f65a8`.
