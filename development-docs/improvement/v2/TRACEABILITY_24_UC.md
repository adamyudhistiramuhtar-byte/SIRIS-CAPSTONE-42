# Traceability v2.0 — UC-01–24 dan requirement

W = Warehouse, P = Purchasing, M = Management, R = Production. API relatif terhadap `/api/v1`. Path `modules/` berada di `apps/api/src/`. Status **SUDAH ADA**, **PARSIAL**, **BELUM**, dan **BLOCKED DATA** pada bagian baseline merujuk hasil inspeksi awal. Kolom FR memakai Bagian A v2.0. Hasil eksekusi final backend UJI berada pada matriks acceptance; redaksi dan prioritas resmi proposal tetap mengikuti sumber aslinya. [Sumber acuan](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#3-traceability-24-uc-nomor-target>) · Acceptance final

## Kandidat UJI V2

Target tim mencakup 24 UC, 50 FR, 20 NFR dan 14 BR. Baseline awal 16 UC, 29 FR dan 14 NFR dipertahankan sebagai konteks historis. [Kontrak backend](BACKEND_CONTRACT.json) mengidentifikasi sumber yang diuji dan [alur lintas peran](FINAL_CROSS_ROLE_WORKFLOWS.md) menghubungkan masalah, tindakan dan skenario UJI. Status pada checkpoint sebelumnya berlaku untuk kandidat saat itu.

UC-08 mensyaratkan bukti fisik untuk indikator waktu kedatangan. UC-14 memisahkan cakupan dari kecocokan dan pengulangan. UC-17 menandai kegagalan jika pasangan belum ditemukan setelah lima percobaan. FR-50 tetap bersyarat pada ketersediaan sumber WO eksplisit. Nilai tanpa dasar hitung ditampilkan sebagai tidak tersedia. UAT dan pengujian infrastruktur setelah deployment dinilai terpisah.

## Kandidat backend pada audit Phase 08

Jalur di bawah terpasang secara statis melalui `apps/api/src/routes/v1.routes.ts`. Nomor, aktor, FR dan acceptance dirinci pada baseline Phase 00 di bagian berikutnya. Hasil gate mengikuti laporan Gate 09.

| UC | Jalur backend UJI yang diinspeksi |
| --- | --- |
| 01 | EXPECTED di `/imports`, termasuk requested date, PO dan tanggal order bila tersedia. |
| 02 | COMMITMENT di `/imports`, histori `INITIAL`/`CHANGE` dan evaluasi janji efektif. |
| 03 | RECEIVING di `/imports`, partial/final, fakta inspeksi dan penerimaan terkait. |
| 04 | `/inbound/exceptions` dan `/summary`, FINAL, backlog OPEN dan tautan kasus. |
| 05 | `/inbound/notifications` dan `/notifications`, inbox durable yang terotorisasi per penerima. |
| 06 | `/materials/work-orders`, provenance dan tautan inbound scoped. FR-50 tetap bersyarat. |
| 07 | `/inbound/history` dan `/inbound/orders`, periode WIB, filter order dan sumber, provenance dan cursor. |
| 08 | `/inbound/metrics` dan `/analytics/scorecards`, eligibility dan kebijakan yang berlaku. |
| 09 | STOCK di `/imports` dan `/inventory/snapshots`, QTY AKHIR, cutoff dan sumber. |
| 10 | COUNT di `/imports` dan `/inventory/count-sessions`, nol sah dan tidak terhitung. |
| 11 | `/evidence`, metadata private, worker, status READY dan unduhan scoped. |
| 12 | `/inventory/reconciliation` dan `/inventory/reconciliations`, pair fingerprint, commit dan run immutable. |
| 13 | `/inventory/reconciliations/:id` dan `/inventory/discrepancy-cases`, histori run, PIC, bukti dan resolusi. |
| 14 | `/inventory/metrics`, empat metrik dan populasi cutoff yang eligible. |
| 15 | `/audit/events`, `/audit/lineage`, dan `/management/audit`, proyeksi sesuai role dan izin. |
| 16 | Validasi internal pada `/imports/:batchId/validation` serta pembacaan ulang ketika commit. |
| 17 | `/corrections` dan `/corrections/:id/review`, versi, approval M, lineage dan recompute. |
| 18 | `/damage-reports`, jumlah rusak, bukti penerimaan, kondisi dan karantina. |
| 19 | `/supplier-cases` dan `/supplier-cases/:id/actions`, kasus FINAL dan tindak lanjut DAMAGE. |
| 20 | `/damage-reports/:id/dispositions` dan `/executions`, keputusan versi P dan pelaksanaan W. |
| 21 | `/damage-reports/:id/return` dan `/return/:returnId/actions`, status dan referensi ERP yang dicatat P. |
| 22 | `/recommendations` dan `/recommendations/:id/actions`, assignment, bukti dan review M. |
| 23 | `/management/kpi-policies` dan `/management/kpi-policies/:id/decision`, policy dan maker/checker M. |
| 24 | `/damage-reports/:id/verifications`, verifikasi W terhadap eksekusi dan versi disposisi. |

FR-23/24 memakai `/auth` dan `/management/accounts` untuk empat role dan grant. FR-29/30 memakai `scripts/import-source-dry-run.mjs` untuk inspeksi lokal. FR-46 memakai `/inventory/movements` dari sumber yang didukung. FR-47/48/49 memakai `/dashboard`, `/management/reports`, dan `/notifications`. Ekspor XLS mitra, anchor delivery fisik, SOP ACTUAL, indikator yang bergantung sumber dan FR-50 tetap mengikuti [register keputusan](DECISION_REGISTER.md).

Rerun Terminal meluluskan regresi G03/G02 pada expiry dan scope preview impor. Suite API masih gagal pada enam tes autentikasi G02. Kandidat backend `cdebf7126d55c0a8dce0a2638a9115569dcd41cb5cde4cf45a8af7b9e1f125b7` menetapkan origin UJI untuk seluruh suite dan menambahkan verifikasi G12 untuk restore workflow v2. Bukti runtime baru masih diperlukan. Matriks bukti · Hasil gate dan remediasi

Eksekusi lokal setelah isolasi konfigurasi meluluskan semua suite, termasuk route autentikasi dan restore kedua profil. Rerun v2 meluluskan UC-17 untuk penolakan/pembatalan dan UC-20/24 untuk tiga disposisi non-retur. Kandidat berikutnya menambah tes FR-24 untuk administrator terakhir, UC-07 untuk filter WIB dan UC-23 untuk kebijakan historis. Status acceptance lengkap mengikuti bukti G01–G12. Bukti per kelompok

Seluruh 24 UC dan G01–G12 telah dicocokkan ke indeks traceability dan matriks pada kandidat beku `e1d7d510b1175be75056f0f5416308cdc93c7b7d246110dcfbef337c0507eadf`. Pemetaan mencakup FR yang berlaku, NFR backend dan BR yang membatasi scope UJI. Assertion terbaru FR-24, UC-07 dan UC-23 menunggu gate pada versi CI. Laporan pembekuan

Gate penuh pada kandidat final `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` lulus. Pemetaan bukti per UC adalah G03 untuk UC-01/02/03/09/10/16, G04 untuk UC-04/06/07, G05 untuk UC-09–14, G06 untuk UC-17, G07/G08 untuk UC-18–22 dan UC-24, G09/G10 untuk UC-08/14/23, serta G11 untuk UC-05/15. G01/G02/G12 memverifikasi platform, scope, identitas dan regresi lintas UC. FR-29/30 memiliki bukti dry-run terpisah. FR kondisional dan BR ruang lingkup mengikuti register keputusan. Penutupan backend UJI tidak mengubah status ACTUAL, UAT atau rilis. Hasil G01–G12

## Baseline Phase 00

| UC, aktor dan FR | Implementasi aktual dan invariant | Gap, dependensi dan acceptance target |
| --- | --- | --- |
| **01** Referensi inbound · P · 01, 09–12 | **SUDAH ADA** `/imports` EXPECTED, `modules/imports/domain-writers.ts`, `inbound_references`; UI `/inbound/import-reference`. Grain `warehouse/mode/source_ref`, requested date dan qty tersimpan. | Phase 02/03. Lima tahap dan source lineage terverifikasi. Duplicate/cross-scope ditolak. Requested baseline tidak berubah akibat janji. PO/order date hanya dari sumber sah. |
| **02** Janji supplier · P · 02, 09–12 | **SUDAH ADA** COMMITMENT, `commitment_events`, `modules/inbound/inbound-assessment.ts`; UI `/inbound/import-commitment`. INITIAL/CHANGE as-of dan effective time. | Phase 03. Janji awal tetap terlihat setelah perubahan. Satu event per identitas dan timestamp valid. Histori perubahan menautkan sumber dan aktor. |
| **03** Penerimaan · W · 03, 09–12, 45 | **PARSIAL** RECEIVING, `modules/receiving/receiving-events.ts`, `receiving_events`, migration 021; UI `/inbound/import-receiving`. Partial/final, correction terbatas, closing marker terpisah. | Phase 03/05. Inspeksi resmi, condition evidence dan status independen. Partial belum memicu mismatch final. FINAL valid satu kali dan perubahan ilegal ditolak. |
| **04** Exception inbound · W/P · 04, 35 | **PARSIAL** `/inbound/exceptions`, `modules/exception/inbound-exception.ts`. OPEN overdue terpisah, FINAL quantity comparable dan time proxy. | Phase 03/05. Final short/over/matched dan delay hanya dari fakta eligible. Case link scoped/dedup. Physical delivery actual `BLOCKED DATA`. |
| **05** Pemberitahuan · W/P, M/R relevan · 06, 49 | **PARSIAL** `/inbound/notifications`, `modules/notification/inbound-notification.routes.ts`; UI `/inbound/notices`. On-read projection W/P. Draft 027/028. | Phase 06. Inbox durable per user, dedup/retry, mark-own, scope final, link actionable dan freshness. R hanya WO valid. |
| **06** Referensi material WO · P/R, W input sumber bila sah · 05, 28, 50 | **PARSIAL** `/materials/work-orders`, `modules/work-order/work-order.repository.ts`, `work_order_materials` 016. Demand referensi read-only UJI. | Phase 03/04/06. WO/material/inbound linked bila sumber sah, projection minimal, R tanpa mutasi data bisnis. FR-50 koordinasi bersyarat. |
| **07** Histori inbound · W/P · 07, 12 | **PARSIAL** `/inbound/history`, `modules/inbound/inbound-history.repository.ts`; UI `/inbound/history`. Timeline event/as-of dan cursor presisi. | Phase 03/07. Filter item/PO/supplier/status/gudang dan tanggal independen. `order_date=null` jika unavailable. Tie-breaker dan final filtering sebelum pagination/export. |
| **08** Metrik supplier · P/M · 08, 44 | **PARSIAL** `/inbound/metrics`, `modules/metrics/supplier-evaluation.ts`, `features/supplier-metrics/metrics.ts`; UI `/inbound/metrics`. QMR/fill/change dan status cakupan. | Phase 03/07. OTD-R/C dan lead require physical event anchors, tampil null ketika hilang. Weighted score hanya policy approved v2.0, effective period dan denominator audit. |
| **09** Data stok · W · 09–13, 25–27 | **PARSIAL** STOCK, `/inventory/snapshots`, `stock_snapshots`/`stock_lines`/`stock_support_rows`; UI `/inventory/import-stock`. QTY AKHIR terpisah dari available. Draft worktree komponen stok. | Phase 02/04. Saldo dari sumber, master/movement hanya referensi berscope dan format valid. Sheet/physical row lineage dan support coverage. XLS mitra `BLOCKED DATA`. |
| **10** Hitung fisik · W · 14, 16 | **SUDAH ADA** COUNT, `/inventory/count-sessions`, `modules/count/count-contract.ts`, `count_sessions`/`count_lines`; UI `/inventory/import-count`. Counted zero dan NULL berbeda. | Phase 02/04. Positif, nol sah, missing, not counted dan out-of-population tetap terpisah. Populasi sah/konteks cutoff terlihat. |
| **11** Bukti kartu stok · W · 15 | **SUDAH ADA** `/evidence` dan content, `modules/evidence/`, `evidence`/jobs 013/023; UI `/inventory/evidence`. Stock-line scope, checksum, private lease/finalize. | Phase 04/05. Scope relasi case/run yang sah, pending/failed/unsafe ditolak dan hanya READY dapat diunduh. Retry durable, tanpa URL storage publik. |
| **12** Rekonsiliasi stok · W · 13, 17–19, 43 | **PARSIAL** `/inventory/reconciliation` preview dan `/inventory/reconciliations` commit, `modules/reconciliation/`, `reconciliation_runs`/lines; UI `/inventory/reconcile`. Exact UOM variance dan immutable run. | Phase 04/05. Basis dan revision yang sama, stale fingerprint, rollback/replay serta dedup kasus per run/line. Invalid pair tidak menghasilkan variance. |
| **13** Histori selisih · W/M · 20, 43 | **PARSIAL** `/inventory/reconciliations` list/detail, `reconciliation-history.repository.ts`, commit-order 017/018; UI `/inventory/history`. Persisted lines dan source lama tetap ditelusuri. | Phase 04/05/07. Riwayat run/case/source/cutoff scoped. Link verifikasi baru tidak mengganti run lama. Management melihat proyeksi aman. |
| **14** Metrik persediaan · W/M · 22 | **SUDAH ADA** `/inventory/metrics`, `modules/metrics/inventory-evaluation.ts`, `modules/inventory-metrics/`; UI `/inventory/metrics`. I-VAR, I-EXACT, I-COVER, I-REPEAT. | Phase 04/07. Coverage memakai declared population. Cutoff distinct untuk repeat, per-UOM net/abs dan missing basis/denominator menghasilkan null. |
| **15** Audit proses · W, P/M/R scoped · 21, 24 | **PARSIAL** `/audit/events`/detail/`lineage`, `modules/audit/`, `audit_events` dan `audit_event_batches`; UI `/audit`. Append-only dan asosiasi multi-batch. | Phase 01/06/07. P/M/R sesuai policy, admin audit hanya M berizin. Filter scope/period/actor/action/reference/result/correlation; replay tidak menggandakan audit sukses. |
| **16** Validasi impor internal · W/P · 09–12, 16–19 | **SUDAH ADA** `import-validation/`, `import-preview.service.ts`, preview/ack 020, shared `ImportWorkflowPanel.vue`. Digunakan EXPECTED/COMMITMENT/RECEIVING/STOCK/COUNT. | Phase 02. Tambah jalur validasi ulang UC-17. Raw/hash/row lineage, field/warning, stale dan retry dipertahankan. Tanpa menu aksi UC-16 mandiri. |
| **17** Koreksi berversi · W/P pengaju, M verifier · 31, 32, 21 | **PARSIAL** `/corrections`, `modules/corrections/`, draft 026/028. Draft reimport, before/after dan cancel; approval/apply tertahan. | Phase 01/02/04/06. M berbeda ID dan punya permission+scope. Approved revision/evidence, stale/race, supersession dan recompute versi baru, no-op/replay. EXPECTED/COMMITMENT juga dalam scope domain P; immutable field mengikuti aturan sah. |
| **18** Mencatat barang rusak · W, P diberi tahu · 33, 45 | **BELUM** route/tabel condition report aktif. Receipt dan private evidence menyediakan parent facts. | Phase 03/05/06. Catat material/UOM/qty dan bukti terhadap receipt valid, karantina bila SOP, notify P scoped. 100 ordered/80 received/5 damaged → shortage 20, good 75. Verifikasi pelaksanaan di UC-24. |
| **19** Tindak lanjut supplier · P, W/M verifier domain · 35, 36 | **PARSIAL** exception source dan draft `resolution_cases`/`case_actions`; route case/action belum tersedia. | Phase 05/06. Satu kasus per source/issue/scope, PIC/target, komunikasi eksternal dicatat, bukti/resolusi dan verifikasi W fisik atau M evaluasi sesuai izin. |
| **20** Disposisi barang bermasalah · P, W pelaksana · 37 | **BELUM** keputusan disposisi versioned terkait supplier/case. | Phase 05/06. RETURN/SEPARATE/REPLACE/ADD sesuai confirmation/eligibility, qty/UOM, alasan, bukti. Revisi hanya sebelum pelaksanaan dan hasil fisik diverifikasi melalui UC-24. |
| **21** Pemantauan retur · P, W bukti/verifikasi · 38 | **BELUM** lifecycle/official reference retur. Evidence existing belum bertarget retur. | Phase 05. Return qty/ref ERP/status/bukti, keputusan sah dan transition guard. UC-24 menyediakan verifikasi tertaut jika berasal dari damage. SOP mitra `BLOCKED DATA`. |
| **22** Rekomendasi tindak lanjut · M/P · 39, 40 | **BELUM** assignment/review rekomendasi. Data exception dan KPI scoped sudah menjadi referensi kandidat. | Phase 05/07. M berizin menugaskan P, P submit bukti, M authorized reviews; aksi dan keputusan terpisah, scope dan bukti wajib. Penutupan tidak mengubah KPI historis. |
| **23** Konfigurasi KPI supplier · dua M berizin · 41, 42, 44 | **PARSIAL** draft `analytics_config_revisions` 027; route konfigurasi/approval dan weighted score belum tersedia. | Phase 01/07. Maker/checker berbeda ID, bobot total 100 sesuai unit, target/range/overlap/version; historical scoring deterministik; tanpa policy hasil null. |
| **24** Verifikasi fisik barang rusak · W, P hasil · 34, 37, 38 | **BELUM** route verifikasi realisasi/log outcome. Bukti privat dan source receipt dapat digunakan. | Phase 05/06. W authorized setelah eksekusi keputusan P, version/qty/UOM dan bukti sah, outcome/return konsisten. Tolak pra-execution, stale, tanpa evidence atau self-verify terlarang. |

## Checkpoint implementasi Phase 03

| Acuan | Cakupan statis UJI dan batas sumber |
| --- | --- |
| UC-01/02 · FR-01/02 | Source EXPECTED immutable, order date opsional eksplisit, append-only COMMITMENT dan urutan perubahan terhadap histori. |
| UC-03/04 · FR-03/04/45 | Partial/FINAL dan exception engine existing, inspeksi terpisah, link kasus, serta ringkasan scoped bagi M. Delivery fisik dan prosedur ACTUAL masih memerlukan bukti sumber. |
| UC-06 · FR-05/28 | Paket STOCK dengan kuantitas WO eksplisit dapat menambah provenance dan tautan inbound yang valid. P/R membaca; FR-50 tetap conditional. |
| UC-07/08/17 · FR-07/08/31/32 | Histori dan filter tanggal terpisah, reader as-of, versi assessment dan consumer job inbound. Gate 09 memeriksa penerapan dan regresi. |

Catatan Phase 03

## FR lintas UC, NFR, dan BR

| Acuan | Status dan rencana trace |
| --- | --- |
| FR-23/24 | Login/session empat role **SUDAH ADA**, granular RBAC/administrasi target **PARSIAL**. Phase 01, G02. |
| FR-29/30 | Sanitasi identitas dan pemetaan supplier dry-run lokal. Scripts/fixture UJI existing dapat dievaluasi untuk reuse. Tooling dan acceptance v2.0 **PARSIAL**, Phase 02/G03. Data sensitif tetap di sumber berizin. |
| FR-46 | Barang keluar dari referensi movement valid untuk UC-09/14. **BLOCKED DATA** untuk format/ownership ACTUAL. Supporting Should Have; jalur UJI jika kontrak tersedia. |
| FR-47/49 | Beranda dan notice existing **PARSIAL**. Dashboard dan scoped notification adalah Must Have target tim. Proposal dilaporkan semula Should Have. Phase 06/07/G10/G11. |
| FR-48/50 | FR-48 laporan Management supporting Should Have, **BELUM** route report/export. FR-50 koordinasi informasi linked WO Could Have dan conditional, **BELUM** workflow. Dashboard/proyeksi WO read-only tetap wajib. |
| NFR-01–06 | Coverage 24 UC, invalid/final, determinisme rekonsiliasi, durasi/volume yang diukur, minim duplikasi input dan pesan field/row. Gate G01/G03/G05/G12 serta Phase 15. Threshold formal `SOURCE_REQUIRED`. |
| NFR-07–10, 15 | Session, authorization final query, adaptor/format terverifikasi, error dan security. Gate G02/G03/G05/G10. ACTUAL tertutup. |
| NFR-11–14 | Source lineage, raw immutable, run trace, audit. Gate G03–G08/G11. |
| NFR-16–20 | Policy/denominator, atomisitas, dedup/read-state, freshness dan bahasa/header deskriptif. Gate G02/G03/G09–G12 dan Phase 15. |
| BR-01–14 | Preserve ownership ERP, verified sources, no duplicate entry, cutoff/UOM/WO constraints, attribution/KPI conditional, isolation, no writeback dan honesty freshness. Bagian A mengikat seluruh keluarga aturan dan menyebut BR-14 untuk realtime. Redaksi per nomor BR-01–13 perlu dokumen resmi. Kaitkan ke keputusan D2-06/D2-08/D2-10 dan G03–G12. |

[Kontrak API historis](../../../docs/backend/SIRIS_BACKEND_API_CONTRACT.md) · [Rencana route/menu](MIGRATION_CONTRACT_PLAN.md) · [Decision register](DECISION_REGISTER.md)

## Penutupan kontrak Phase 09R

| UC | FR | Route dan bukti PostgreSQL UJI |
| --- | --- | --- |
| 17 | 21, 31, 32 | `GET /corrections/sources/:batchId/rows/:rowId` menyediakan fingerprint, revisi dan before values yang kemudian dipakai di `POST /corrections`. Pengujian G06 mencakup EXPECTED dan COMMITMENT dengan approval independen, sumber immutable, histori dan penolakan stale/scope. |
| 19 | 35, 36 | `/workflow/evidence?case_id=…` dan `/supplier-cases/:id/actions` mencakup bukti komunikasi dan resolusi pada kasus yang tidak memiliki receipt, pengajuan, dan keputusan independen. G07/G08. |
| 20 | 37 | `/damage-reports/:id/dispositions` memakai bukti READY scoped. Opsi dan riwayat versi existing tetap melalui jalur yang sama. G07/G08. |
| 21 | 38 | `/damage-reports/:id/return` dan `/return/:returnId/actions` mencatat bukti yang terkait kasus pada pengiriman, konfirmasi dan penutupan retur. G07/G08. |
| 22 | 39, 40 | `/workflow/evidence?recommendation_id=…` dan `/recommendations/:id/actions` mengikat bukti hasil penugasan kepada reviewer independen. Restore v2 membaca ulang file melalui API. G07/G08/G12. |
| 18, 24 | 33, 34, 37, 38, 45 | Regresi G07/G08 menjaga pencatatan dan verifikasi fisik Warehouse terpisah dari keputusan Purchasing. |

Tabel baseline historis di atas tetap merekam gap pada awal perancangan. Gate Phase 09R menerima backend UJI untuk 24 UC pada fingerprint baru. Ledger Phase 09R · Matriks regresi

## Penutupan kontrak Phase 09R2

| UC/FR | Business rule v2 dan hasil backend UJI | Bukti |
| --- | --- | --- |
| UC-18/19/20/21/24 · FR-24, 33–38, 45 | `GET /management/damage-reports/:id`, referensi dari `/supplier-cases/:id` dan `/workflow/evidence` memberi pengawasan scoped terhadap sumber receipt, histori supplier, disposisi, retur dan verifikasi. P memutuskan dan menindaklanjuti. W mencatat dan memverifikasi fisik. M berizin membaca proyeksi dan bukti tepat objek. | G02/G05/G07/G08. |
| UC-22 · FR-39/40 | `POST /recommendations` dan result review mempertahankan PIC Purchasing, target, bukti dan pemeriksa independen. Nilai dan aturan prioritas eksplisit memerlukan keputusan scope. | G07/G08. [Register](DECISION_REGISTER.md#keputusan-scope-prioritas-uc-22) |
| Administrasi lintas UC · FR-23/24 | `GET /management/accounts/:id/reset-target` mendukung reset dengan versi dan grant `account.reset`, dengan otorisasi akun yang sama dengan POST reset. Administrasi role dan akses gudang memakai izin terpisah. | G02/G11. |
| UC-23 · FR-21/41/42/44 | Usulan KPI menyimpan `proposal_reason`; detail/list menampilkan histori alasan keputusan dan maker/checker. Formula, versi efektif dan snapshot historis dipertahankan. | G09/G10/G11. |

Hasil Phase 09R2 · [Kontrak API UJI](BACKEND_API_FREEZE.md#freeze-final-phase-09r2)
