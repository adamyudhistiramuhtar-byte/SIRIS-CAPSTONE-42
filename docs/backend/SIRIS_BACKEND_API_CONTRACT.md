# SIRIS Backend API v1 — UJI Contract Freeze dan Frontend Handoff

Kontrak ini membekukan bentuk integrasi backend Phase 7 untuk UJI. Bentuk penuh DTO tetap mengikuti route, schema Zod, dan `packages/contracts`. [DOC-09](../../development-docs/09_API_SPECIFICATION.md) menyediakan konteks API rancangan. Jika terjadi perbedaan, gunakan perilaku runtime yang dicatat di sini dan payload dari route terkait.

## Transport dan otorisasi

- Prefix bisnis `/api/v1`. Response JSON sukses `{ data, meta: { correlation_id } }`. Endpoint error bisnis memakai `{ error: { code, message, correlation_id, details? } }`. Gunakan HTTP status bersama `error.code`. Header `X-Correlation-ID` dapat dibaca dari browser origin yang dikonfigurasi.
- Kirim cookie dengan `credentials: 'include'`. Cookie `siris_session` HttpOnly. Mutasi yang memakai sesi membutuhkan `X-CSRF-Token` dari cookie `siris_csrf`. Browser harus memakai origin yang diizinkan. Jangan mengirim actor, role atau assignment gudang sebagai identitas tepercaya.
- `warehouse_id` UUID harus berasal dari assignment sesi. Gudang yang diminta di luar assignment umumnya HTTP 403. Objek nested di luar scope umumnya HTTP 404. Role diperiksa sebelum bisnis dijalankan.
- Kuantitas persist memakai string decimal. `null` mewakili observasi atau hasil yang tidak tersedia. Business date `YYYY-MM-DD` memakai WIB. Event dapat memiliki timestamp UTC dengan presisi mikrodetik melalui field exact.
- Gunakan `cursor` hanya dengan filter yang menghasilkan `next_cursor` tersebut. Anggap token opaque dan buang saat perubahan gudang, mode, periode atau versi. Riwayat inbound dan daftar run rekonsiliasi menggunakan cursor v2. Cursor v1 lama tidak kompatibel.
- Sebagian route membalas HTTP 422 dengan `SOURCE_NOT_AVAILABLE` atau `MODE_NOT_ENABLED` untuk ACTUAL. Exception memakai HTTP 400 `MODE_NOT_ENABLED`. Impor hanya menerima metadata UJI. Perlakukan mode tertutup sebagai keadaan eksplisit.

## Auth dan probe

| Method dan path | Input | Output |
|---|---|---|
| GET `/health`, `/api/v1/health` | Publik. | 200, status `ok` dan metadata proses. Probe liveness. |
| GET `/ready` | Publik. | 200 `data.status=ready` bila runtime DB punya schema yang diperlukan dan storage UJI siap bila diaktifkan. 503 `error.code=SERVICE_NOT_READY` dengan `meta.correlation_id` saat belum siap. |
| POST `/auth/login` | `{username,password}`, origin trusted. | 200 `data.actor` dengan role/warehouses, `mode`, `expires_at`, serta kedua cookie. |
| GET `/auth/session` | Session cookie. | 200 dengan schema sesi yang sama. 401 ketika sesi tidak sah. |
| POST `/auth/logout` | Session dan CSRF. | 204 dan cookie dihapus. |

Path pendek pada tabel berikut berada di bawah `/api/v1`.

## Impor dan recovery

Purchasing berhak melakukan EXPECTED dan COMMITMENT. Warehouse berhak melakukan RECEIVING, STOCK dan COUNT. Batch operasional tetap owner scoped di gudang yang diotorisasi. UC-16 mengikuti izin kind yang memanggilnya.

| Method dan path | Input | Output |
|---|---|---|
| GET `/imports` | `kind,warehouse_id` wajib dan `limit` 1–50. | 200 `items` histori milik actor, termasuk status presentasi. |
| POST `/imports` | Multipart satu `file` CSV UTF-8, XLSX atau JSON fixture UJI, satu field `metadata` JSON. `Idempotency-Key` UUID opsional. | 201 staging baru atau 200 replay. `batch_id,kind,warehouse_id,mode,status,contract_version,source_adapter_version,source_hash,row_count` dan replay bila berlaku. |
| POST `/imports/:batchId/validation` | CSRF dan UUID batch, body kosong. | 200 revisi `VALID` atau `INVALID`. Gunakan `fingerprint,preview_revision_id,warning_set_hash,issues,warning_groups`, hitungan, dan expiry dari payload. |
| GET `/imports/:batchId/preview` | UUID batch. | 200 preview persisted. Perubahan relevan memberi state/error stale atau membutuhkan revalidasi. |
| POST `/imports/:batchId/commit` | CSRF, `Idempotency-Key` UUID dan `{preview_fingerprint,warning_set_hash?,acknowledged_warnings?}`. Kirim hash warning set revisi yang benar setelah pengguna mengonfirmasi. Array ID warning lama masih dibaca. | 200 `batch_id,state=COMMITTED,committed_count,replayed?`. Konflik 409 `PREVIEW_STALE`, `PREVIEW_CHANGED`, `BATCH_STATE_INVALID`, `WARNING_ACKNOWLEDGEMENT_OPEN` atau konflik idempotensi. Periksa `PREVIEW_EXPIRED` ketika masa berlaku habis. |
| GET `/imports/:batchId/recovery` | `source_hash` opsional. | 200 status, `outcome,allowed_actions,retry_mutation`, `UNKNOWN` memerlukan pemeriksaan hasil sebelum mutasi. |
| POST `/imports/:batchId/recovery` | CSRF, `Idempotency-Key` UUID, `{action,source_hash?}`. Aksi `REVALIDATE,NEW_UPLOAD,VALIDATE,QUERY_STATUS` mengikuti `allowed_actions`. | 200 `performed:true,preview` untuk revalidasi yang dijalankan. 202 `performed:false` untuk instruksi/status. Pada 503 `OUTCOME_UNKNOWN`, gunakan key yang sama. |
| POST `/imports/:batchId/cancellation` | CSRF, `{reason}` 1–500 karakter. | 200 state `CANCELLED` untuk batch yang eligible. Committed batch tidak dapat dibatalkan. |

Metadata stage `kind,warehouse_id,mode:'UJI',contract_version,source_name,source_reference`, opsional `source_timezone`, wajib `cutoff_id` bagi STOCK/COUNT, dan `inventory_basis` bila deklarasi basis tersedia. Basis inventory menyertakan skenario, populasi, effective time, source revision, dan referensi stock revision untuk COUNT dengan pasangan eksplisit. Schema otoritatif terdapat di [staging-contract.ts](../../apps/api/src/modules/imports/staging-contract.ts) dan [inventory-basis.ts](../../apps/api/src/modules/inventory/inventory-basis.ts). Gunakan file yang sesuai version dan kind. Pending preview dari versi lama harus dimuat ulang atau divalidasi ulang sebelum mengaktifkan commit.

## Inbound, WO, metrics dan audit

| Method dan path | Role | Input dan hasil |
|---|---|---|
| GET `/inbound/exceptions` | Purchasing, Warehouse | `warehouse_id,mode?,as_of?,cursor?,limit?` hingga 200. `items,summary,next_cursor,rules_version`. Gunakan `summary.operational_exception_count` untuk total inbound unik. Waktu proxy diberi label basis. |
| GET `/inbound/notifications` | Purchasing, Warehouse | Filter exception plus `category?,severity?` dengan category `delivery_delay,quantity_mismatch,open_overdue` dan severity `FINAL,OPEN`. `items,total,next_cursor,rules_version` dengan `notification_id` stabil. |
| GET `/inbound/history` | Purchasing, Warehouse | `warehouse_id,mode?,from?,to?,as_of?,cursor?,limit?` hingga 100. `items,next_cursor` memuat referensi event, koreksi, closing, dan sumber. |
| GET `/inbound/metrics` | Purchasing, Management | `warehouse_id,mode?,as_of?,date_from?,date_to?,supplier_code?,page?,limit?` hingga 200. `metrics,s_fill,inbound_facts,population,metric_definitions,pagination,rules_version`, provenance dan completion basis. |
| GET `/materials/work-orders` | Purchasing, Production | `warehouse_id,mode?,work_order_ref?,material_code?,cursor?,limit?` hingga 100. `items,next_cursor,data_status=UJI,observation_type=MATERIAL_REQUIREMENT,source_coverage`. Tampilkan kebutuhan dan UOM. |
| GET `/inventory/metrics` | Warehouse, Management | `warehouse_id,mode?,rule_version?,cutoff_ids?,as_of?,date_from?,date_to?,search?,status?,page?,limit?` hingga 100. CSV UUID untuk `cutoff_ids`. `summary,cutoff_population,cutoff_groups,variance_items,excluded_items,run_history,pagination,metric_definitions`. |
| GET `/audit/events` | Warehouse | `warehouse_id,mode?,from?,to?,outcome?,batch_id?,action?,reason_code?,correlation_id?,entity_type?,entity_id?,limit?,cursor?,offset?`. Entity `RUN` atau `EVIDENCE` bersama ID. Pilih cursor atau offset. `events,has_more,next_cursor,next_offset`. |
| GET `/audit/events/:eventId` | Warehouse | `warehouse_id,mode?`. Satu event dengan batch IDs, actor, entity, outcome, waktu, correlation dan konteks aman. |
| GET `/audit/lineage` | Warehouse | `warehouse_id,mode?`, tepat satu `batch_id,run_id,evidence_id`, serta `from?,to?,outcome?,cursor?,limit?` hingga 100. Mengembalikan sumber, `rows`, asosiasi, evidence, event, dan cursor sesuai target. Asosiasi yang belum terbukti `UNKNOWN`. |

Untuk KPI, tampilkan `value:null` bersama `insufficient_data`, alasan eksklusi, eligibility, denominator bila berlaku, dan coverage. Pisahkan quantity per UOM. Gunakan OTD-R/OTD-C/S-LEAD unavailable jika completion fisik belum tersedia. I-COVER hanya dihitung bila declared population tersedia. Label `CANDIDATE` atau `PROPOSED` yang masih muncul menunjukkan status kontrak sumber data.

## Inventory, rekonsiliasi dan evidence

| Method dan path | Role | Input dan hasil |
|---|---|---|
| GET `/inventory/cutoffs` | Warehouse | `warehouse_id,mode?,cursor?,limit?`. Periode simulasi untuk gudang aktif, termasuk yang belum memiliki impor. `items,next_cursor`, dengan tanggal dan jam untuk ditampilkan dan ID internal untuk diteruskan ke API impor. |
| GET `/inventory/snapshots`, `/inventory/count-sessions` | Warehouse | `warehouse_id,mode?,cursor?,limit?` hingga 50. `items,next_cursor` berisi snapshot atau session scoped. QTY AKHIR menjadi system quantity, QTY TERSEDIA menjadi available quantity. |
| GET `/inventory/reconciliation` | Warehouse | `warehouse_id,mode?,cutoff_id?,stock_snapshot_id?,count_session_id?,cursor?,limit?`. IDs pasangan dikirim bersama. 200 `data.ok`: preview eligible membawa IDs, basis/revisi, fingerprint, baris dan summary. `ok:false` memuat sebab ineligible/ambiguity. Hormati cutoff/fallback yang dikembalikan. |
| POST `/inventory/reconciliations` | Warehouse | CSRF dan `Idempotency-Key` UUID. Kirim tepat `{stock_snapshot_id,count_session_id,pair_fingerprint}` dari preview eligible. 201 run baru, 200 replay atau reused. 409 `PAIR_PREVIEW_REQUIRED` bila fingerprint baru tidak tersedia, atau `PAIR_STALE` bila basis berubah. |
| GET `/inventory/reconciliations`, `/inventory/reconciliations/:runId` | Warehouse, Management | List memakai `warehouse_id,mode?,from?,to?,cursor?,limit?`. Detail memakai `mode?,cursor?,limit?`. List `items,next_cursor`. Detail run dan `lines,next_cursor` dengan status, source IDs, version dan quantities. |
| POST `/evidence` | Warehouse | CSRF dan `Idempotency-Key` UUID. Multipart tepat `stock_line_id` dan `file` PDF/JPEG/PNG ≤5 MiB. 201 `READY`, 202 `PENDING_FINALIZE` yang sudah diterima. Metadata `evidence_id,stock_line_id,stock_batch_id,status,file_name,size_bytes,media_type,verified_at,replayed`. |
| GET `/evidence`, `/evidence/:evidenceId` | Warehouse | List `warehouse_id?,mode?,limit?,cursor?`. Detail berdasarkan UUID dan scope target. Status `PENDING_FINALIZE,READY,FAILED,LEGACY_UNVERIFIED`. |
| GET `/evidence/:evidenceId/content` | Warehouse | Binary response privat sesuai MIME. Unduh hanya setelah READY, atau bila evidence legacy berhasil diverifikasi. Pending mengembalikan `EVIDENCE_NOT_READY`. |
| POST `/evidence/cleanup` | Warehouse | CSRF dan `{confirmation:'CLEANUP_UJI'}`. Cleanup yang dapat dibuktikan di gudang actor. Worker system menjalankan pemulihan orphan global. |

## Handoff yang harus lolos di frontend

1. Di `ReconciliationPreviewPage.vue`, simpan fingerprint bersama dua ID dari response preview. Aktifkan save jika `ok=true` dan `can_commit=true`. Saat `PAIR_STALE`, tampilkan perubahan basis dan minta preview ulang. Replay historis yang sudah committed dapat memiliki bentuk lama. Semua save baru menggunakan fingerprint.
2. Di `EvidenceArchivePage.vue`, tangani 202 sebagai pending dengan polling detail, hentikan saat READY/FAILED, dan aktifkan download saat READY. Untuk `EVIDENCE_IN_PROGRESS` atau `EVIDENCE_UPLOAD_UNCERTAIN`, pertahankan submission identity dan key. Setelah terkonfirmasi terminal failure, tampilkan state yang diterima.
3. Pada dashboard dan report, render NULL dan alasan yang ada. Gunakan distinct inbound total, indikator exclusion, dan rincian per UOM. WO menampilkan kebutuhan material.
4. Buang cursor dan preview yang dibentuk versi sebelumnya ketika kontrak berubah. Di workflow impor, gunakan warning hash dan revision/fingerprint terakhir. Perbarui preview saat stale atau expired sebelum retry.
5. Perubahan scope, ACTUAL unavailable, pembatasan role, validasi, dan replay telah diuji pada browser lokal UJI. CORS, cookie dan CSRF pada origin deployment masih perlu verifikasi di lingkungan tujuan. [Acceptance browser](SIRIS_PHASE_11_ACCEPTANCE.md)
