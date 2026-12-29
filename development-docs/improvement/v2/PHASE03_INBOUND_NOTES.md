# Phase 03 — Inbound, inspeksi penerimaan, histori dan referensi WO

Status `IMPLEMENTED_NOT_TESTED` untuk implementasi backend UJI pada `development`. Scope mencakup UC-01–04, UC-06–08 dan dependensi UC-17. Pipeline dan rumus exception serta metrik supplier memakai sumber yang sama dengan fase sebelumnya. [Spesifikasi v2.0](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#phase-03--supplier-inbound-penerimaan-exception-riwayat-wo-reference>) · [Phase 02](PHASE02_IMPORT_CORRECTION_NOTES.md)

## Matriks sumber dan transisi

| Domain | Fakta dan batas sumber | Transisi UJI |
| --- | --- | --- |
| EXPECTED | Identitas `source_ref` unik dalam gudang/mode. Requested date, qty, supplier, material, UOM dan staging tetap berjejak. `order_date`, `po_ref` dan `line_ref` opsional dari baris sumber terotorisasi. Pembacaan order date yang hilang menghasilkan `null` dan `SOURCE_FIELD_UNAVAILABLE`. Nama material berasal dari master saat baca dan diberi basis `CURRENT_MASTER`. | Stage → preview → commit. Pengisian release kosong mengikuti UC-17 dan efektif sejak persetujuan. |
| COMMITMENT | `INITIAL` dipertahankan, `CHANGE` menambah event dengan waktu bisnis eksplisit. Validator memeriksa referensi, duplikat dan urutan terhadap event committed serta file baru. DDL 032 menolak timestamp yang mundur setelah lock inbound 021. Urutan dengan timestamp seri mengikuti aturan engine v2 yang sudah ada. | INITIAL → CHANGE berikutnya sampai FINAL. Status approval UC-17 dan waktu efektif dipisahkan dari event time sumber. Detail menyertakan tanggal janji sebelumnya. |
| RECEIVING | Qty eksak per UOM, beberapa receipt, marker FINAL dengan referensi resmi. `OPEN` menerima partial dan remaining, overdue terpisah. Engine hanya menetapkan SHORT/OVER/MATCH final pada qty yang comparable. Waktu FINAL yang tersedia masih merupakan `CLOSING_PROXY`. | OPEN → FINAL. Supersession yang sah sebelum FINAL memakai UC-17. Guard 021/031 menolak receipt, penutupan ganda atau perubahan yang tidak eligible. |
| Inspeksi FR-45 | Satu fakta inspeksi UJI per receipt dengan ref unik per gudang/mode, `inspected_at`, `inspection_ref`, `evidence_ref`, qty inspeksi, qty baik dan qty rusak, serta lineage dari baris receipt. Qty inspeksi positif dan paling banyak qty receipt, qty baik + qty rusak tepat sama dengan qty inspeksi. Timestamp inspeksi setidaknya timestamp receipt. | Opsional saat commit sumber RECEIVING. Fakta inspeksi bersifat append-only; inspection asli tetap terkait receipt lama setelah supersession. Detail menandai `receipt_active`. |
| WO | `work_order_materials` existing tetap sumber legacy UJI. Baris komponen `wo` pada fixture paket STOCK dapat menyertakan `required_quantity` dan opsional `inbound_source_ref`. Tautan wajib cocok gudang, mode, material dan UOM, serta tersimpan dengan hash dan ID baris sumber. Baris tanpa kuantitas dinyatakan komponen referensi sumber; tidak ada kuantitas yang disimpulkan untuk membuat kebutuhan WO. | Warehouse melakukan impor paket. Purchasing dan Production hanya membaca. Entri legacy tetap tersedia dengan indikator `LEGACY_WITHOUT_SOURCE`. Tidak ada jadwal, MRP, atau transaksi ERP. |

Adapter CSV/XLSX inbound memakai kandidat `uji-tabular/candidate-0.3`. Kolom inspeksi opsional memakai `inspection_ref`, `inspection_evidence_ref`, `inspection_at`, `inspection_inspected_quantity`, `inspection_good_quantity`, dan `inspection_damaged_quantity`. Fixture JSON mendukung object `inspection` terstruktur pada RECEIVING. Bukti inspeksi pada fase ini berupa referensi dari sumber UJI yang terotorisasi dan hash paket. FR-45 belum mengklaim file lampiran privat, laporan kerusakan UC-18, atau verifikasi fisik UC-24. File lampiran privat, prosedur mitra, sampel Erasoft ACTUAL, layout XLS biner, dan FR-50 masih menunggu prasyarat pada register dan fase masing-masing. [Register keputusan](DECISION_REGISTER.md)

## API dan kewenangan

| Rute UJI | Cakupan |
| --- | --- |
| `GET /api/v1/inbound/orders` | W/P dengan assignment gudang. Filter `inbound_id`, `item_code`, `item_name` (bagian nama), `source_ref`, `po_ref`, `supplier_code`, `status`, dan masing-masing pasangan `order_from/to`, `requested_from/to`, `promise_from/to`, `receipt_from/to`. Receipt filter memakai occurrence bisnis dari receipt aktif. Cursor dipatok pada scope, filter dan tanggal `as_of`. |
| `GET /api/v1/inbound/orders/:id` | W/P. Data order, initial/effective promise, receipt dan FINAL, inspeksi, status correction/recompute dan link kasus berdasarkan sumber/jenis/gudang. Nama, referensi, dan field yang kosong tetap dibedakan dari nilai nol. |
| `GET /api/v1/inbound/orders/:id/revisions/:correctionId` | W/P. Snapshot penilaian immutable setelah job READY, dengan waktu efektif, as-of WIB, rules version dan version koreksi. Scope harus cocok dengan kedua UUID. |
| `GET /api/v1/inbound/history` | W/P. Filter yang sama untuk memilih inbound kemudian `from/to` untuk periode event secara terpisah. Predicate berlaku sebelum limit. Cursor `occurred_at_exact` UTC mikrodetik + source row/type/event ID. Output mengaitkan batch/hash/aktor/adapter, posisi fisik bila tersedia, serta supersession receipt. Cursor lama dipertahankan untuk query tanpa filter inbound tambahan. |
| `GET /api/v1/inbound/exceptions` | W/P. Engine yang sama dengan daftar inbound. Final issue terdiri atas `DELIVERY_DELAY` / `QUANTITY_MISMATCH` dengan link case jika ada. Scope inbound+issue+gudang+mode mengikuti constraint 026. OPEN backlog tetap terpisah. Dasar tanggal dan alasan tidak eligible mengikuti fakta sumber. |
| `GET /api/v1/inbound/exceptions/summary` | W/P atau M sesuai role dan scope, berisi agregat hitungan tanpa identifier inbound. |
| `GET /api/v1/inbound/metrics` | P/M. Metrik supplier existing membaca fakta eligible live yang sama. Bukti waktu delivery fisik yang hilang tetap unavailable. |
| `GET /api/v1/materials/work-orders` | P/R dengan assignment gudang UJI. Filter WO, material dan inbound berdasarkan tautan eksplisit. Respons memiliki status ketersediaan provenance dan link. |

Date range untuk order, requested dan effective promise membandingkan tanggal bisnis. History event memakai rentang setengah terbuka dari awal hari WIB hingga awal hari setelah `to`. UUID request tetap 36 karakter. Referensi eksternal maksimal 128 karakter. Data mentah, isi file, dan jalur penyimpanan bukti tetap internal.

## Skema dan dampak koreksi

Draft `032_phase03_inbound_observations.sql` menambah inspection facts, provenance WO, assessment revisions dan indeks terkait, plus guard urutan komitmen. Prasyarat ialah canonical `001–023` dan kandidat v2.0 `025–031`. Draft tetap di luar runner. Sekuens, grants, fresh install, upgrade dengan legacy UJI, dan rollback kompatibel masuk Phase 08/09. [Rencana migrasi](MIGRATION_CONTRACT_PLAN.md)

Worker inbound berjalan sebagai bagian lifecycle API yang dikonfigurasi untuk UJI setelah schema 032 tersedia. Job `INBOUND` dipilih dengan lease dan `SKIP LOCKED`, menggunakan correction ID sebagai kunci dedup. Worker mengambil lock inbound yang sama dengan import, mematok kohort fakta pada waktu efektif koreksi dan menulis satu snapshot rule/versi + `READY` dalam satu transaksi. Gangguan DB/transaksi mendapat retry terbatas. Kegagalan terminal menghasilkan `FAILED` dan kode aman. Reader live memakai waktu event milik sumber dan menunggu batas approval untuk menampakkan koreksi pada histori as-of. Job domain `RECONCILIATION` ditangani Phase 04.

Phase 05 menggunakan pasangan `inbound_id` dan issue code untuk follow-up, serta inspection/receipt facts untuk FR-45. Phase 06 menggunakan outbox commit/review existing untuk delivery scoped dan dedup, serta status recompute untuk freshness. Phase 07 menggunakan fakta inbound dan versi tersebut untuk lineage KPI tanpa mengubah definisi eligibility.

## Acceptance dokumenter Gate 09

- EXPECTED valid dengan dan tanpa `order_date` dan PO/line. Filter order, requested, promise dan receipt harus memberi himpunan berbeda. Approval release mengubah tanggal efektif dengan requested date, qty dan sumber tetap.
- INITIAL, beberapa CHANGE berurutan, duplicate, urutan terbalik, timestamp seri, as-of sebelumnya dan FINAL. Receipt sebagian, final SHORT/OVER/MATCH, marker invalid, UOM tidak comparable, koreksi sebelum FINAL dan penolakan sesudah FINAL. Pastikan OPEN overdue dikecualikan dari final findings.
- Inspeksi qty baik + rusak, coverage parsial, rusak di atas qty receipt, referensi inspeksi duplicate, evidence/timestamp hilang, dan receipt superseded. Inspeksi tidak mengubah shortage atau lifecycle receipt.
- W/P, M aggregate, P/R WO read, role/warehouse/mode silang, link WO lintas scope, source legacy dan WO tanpa jumlah. Periksa pagination mikrodetik tie, perubahan filter cursor, dan perbatasan tengah malam WIB.
- Dua worker bersaing untuk job, lease habis, retry, history as-of sebelum/sesudah approval, serta snapshot immutable di rute scope yang tepat. Uji supplier metrics tetap hanya memakai anchor physical delivery yang eligible.

Pemeriksaan dilakukan secara statis. Test, lint, typecheck, build, migrasi, seed, worker, server, browser, curl, dan akses DB berstatus `NOT RUN`.
