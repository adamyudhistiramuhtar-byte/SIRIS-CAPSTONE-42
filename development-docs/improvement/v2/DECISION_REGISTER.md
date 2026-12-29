# Register keputusan dan bukti v2.0

`CONFIRMED_TARGET` berarti arahan tim pada spesifikasi v2.0. `CONFIRMED_STATIC` berarti artefak dapat diperiksa di worktree. `PROPOSED` memerlukan keputusan desain/pemilik. `BLOCKED` berlaku pada klaim, aktivasi atau data sumber yang disebut. Gate UJI wajib memiliki acceptance penuh. [Prompt v2.0](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#10-decision-log--jangan-disamakan-dengan-persetujuan-stakeholder>)

| ID | Status dan keputusan | Bukti penutup dan dampak |
| --- | --- | --- |
| D2-01 | `CONFIRMED_TARGET` · 24 UC, FR-01–50, NFR-01–20, BR-01–14. UC-01–16 dipertahankan. | Tim sinkronkan proposal yang disebut masih 23 UC, AGENTS/DOC-04 lama 16/29/14, diagram, tabel iterasi dan acceptance. Redaksi resmi `SOURCE_REQUIRED` menunggu proposal revisi/disahkan. |
| D2-02 | `CONFIRMED_TARGET` · Empat role. Management admin melalui permission granular. | Phase 01 remediates `SYSTEM_ADMIN` kandidat. Security/owner menyetujui bootstrap, recover/disable/reset, last admin dan pemetaan legacy bila ditemukan. UJI wajib menguji akun M biasa dan M berizin. |
| D2-03 | `CONFIRMED_TARGET` · UC-17 W/P own-domain; M reviewer berbeda ID dan berizin. | Phase 01/02 harus memberi positive UJI approval/rejection dan recompute trace. Owner proses menetapkan field eligible/missing, bukti/reimport, reviewer dan kewenangan ACTUAL. Guard `APPROVAL_REQUIRED` saat ini adalah gap UJI. |
| D2-04 | `CONFIRMED_TARGET` · UC-18 report, UC-20 P decide, UC-24 W physical verification; UC-21 merujuk verifikasi jika terkait. | Warehouse/Purchasing menetapkan SOP karantina, referensi inspeksi, alasan, authorized verifier dan pemisahan tugas. Scope UJI wajib memakai fixture sah untuk lifecycle. Aktivasi prosedur riil tertahan. |
| D2-05 | `CONFIRMED_TARGET` · UC-23 dua M distinct, UC-22 rekomendasi untuk P dan review sesuai kewenangan. | Policy owner menentukan izin dan siapa boleh memberi tugas/review. Target/bobot/periode/sumber resmi `BLOCKED`. Contoh numerik hanya UJI, dengan acceptance weights dan effective history. |
| D2-06 | `BLOCKED` · ACTUAL, fit-gap Erasoft, Tabel 4.1/4.2 dan Tabel 4.37. | Perlu bukti instalasi dan lisensi/modul mitra, walkthrough, sampel ekspor, hak akses, evidence cara kerja ERP dan notulen verbatim. Tim menelusuri masalah ke fishbone→FR/UC→output/ukuran. Tidak menganggap fixture sebagai data mitra. |
| D2-07 | `BLOCKED` · Dokumen primer spesifik. | Proposal_Revisi-2, breakdown, diagram 24 UC, fishbone terbaru dan notulen asli tidak teridentifikasi lewat pencarian lokal tertarget. Tim menyediakan sumber final untuk mencocokkan redaksi/nomor, prioritas FR-47/49, Tabel 4.37 dan approval. Bagian A mengikat target pengerjaan UJI. |
| D2-08 | `PROPOSED` · Source contracts. | Pemilik Erasoft/warehouse: grain PO/line/schedule, waktu pemesanan dan delivery fisik, INITIAL/CHANGE, final receipt/inspection, `QTY AKHIR`, tanggal efektif, population/cutoff, UOM/lot/lokasi, master/movement/WO. Format `.xls` dan sampel sheet/physical row perlu validasi. Csv/XLSX/JSON UJI tetap kompatibel. |
| D2-09 | `CONFIRMED_TARGET` · FR-47/49 Must Have. FR-46/48 supporting, FR-50 conditional. | Tim harmonisasi prioritas proposal. Notifikasi untuk empat role sesuai relevansi dan scope; dashboard tidak mengarang coverage. R hanya WO/info coordination berdasarkan data dan izin. |
| D2-10 | `BLOCKED` · KPI tambahan, target resmi, kualitas dan SLA. | Physical completion/release, approved KPI definitions/denominator, valid inspection, stock movement/cost dan data historis perlu dibuktikan. Quality/defect bukan QMR. Unavailable bersifat null+reason. Latency internal diukur sebelum label realtime. |
| D2-11 | `PROPOSED` · Migrasi dan gate. | Runner 001–023; 024 proposal lain; 025–028 kandidat tak terdaftar. DBA menentukan preflight/grants, numbering, lineage dan legacy upgrade. Audit A-01 mencatat fixture upgrade gagal, perlu reproduksi pada gate. PostgreSQL 16.6 CI dan Node 22 sebagai target pemeriksaan, bukan hasil. |
| D2-12 | `BLOCKED` · UAT stakeholder dan production. | Tenant/gudang, penyimpanan evidence, retention/scanning, backup/restore, credential gate oleh owner, UAT dan rilis memerlukan approval serta bukti terpisah. Phase 09 dan 15 hanya UJI. |

## Inventaris sumber dan pemisahan data

| Area | UJI yang dapat dipertahankan | Bukti ACTUAL atau conditional yang masih diperlukan |
| --- | --- | --- |
| ERP/inbound | File-based lima kind, canonical requested/original/effective, receipt partial/final/closing proxy. | Export terotorisasi EXPECTED/COMMITMENT/RECEIVING, identitas sumber dan event delivery. Otentikasi dan frekuensi file. ERP tetap system of record. |
| Warehouse | Snapshot QTY AKHIR, COUNT eksplisit, perbandingan UOM/cutoff, master/movement/WO candidate dan evidence privat. | `daftar barang.xls`, `kartu mutasi.xls`, `kartu stok.xls`, `wo.xls` yang sah dan format nyata; lokasi/lot planned population, periode movement, basis verifikasi dan retention. Nama dokumen saja belum mengikat contract. |
| Workflow | Permintaan/kasus/keputusan/policy di SIRIS menggunakan fixture UJI dan aktor tepercaya. | Bukti pemeriksaan, otorisasi revisi/returns/official ERP reference, supplier contact permission, maker/checker dan pemilik policy nyata. Komunikasi supplier tetap dilakukan di luar web. |
| Business value | Ukur waktu menemukan status/masalah, task completion, coverage dan tindak lanjut pada skenario UJI terdefinisi. | Baseline ukur AS-IS, wawancara/fit-gap/UAT dan sign-off. Angka KPI dan hasil perbaikan bisnis ditulis sesudah pengukuran. |

`BASELINE_LOCKED` cukup untuk Phase 01 scoped UJI karena Bagian A menetapkan perilaku yang dapat diimplementasikan. ACTUAL, requirement formal dan SOP/fit-gap tetap terpisah. Bila data atau otorisasi yang belum tersedia menjadi syarat acceptance UJI wajib di phase berikutnya, catat blocker dan pertahankan gate tertutup. [Baseline](BASELINE_LOCK.md) · [Matriks gate](BACKEND_GATE_TEST_MATRIX.md)

## Keputusan scope prioritas UC-22

`CONFIRMED_TARGET` untuk scope Phase 13R di D2-05. Prioritas eksplisit Low, Medium, High ditunda sebagai pengembangan opsional. UC-22, FR-39/40, master v2 §6.5, Phase 05 langkah 7 dan Phase 13 langkah 5 tetap berlaku untuk rekomendasi dan penugasan Management dari KPI/kasus, PIC Purchasing, instruksi, target, keterlambatan, status, bukti, penyerahan hasil, verifikasi independen, pengembalian untuk perbaikan dan riwayat.

Dashboard memakai antrean dan keterlambatan dari server. Tampilan dapat mengurutkan tenggat pada tugas yang dimuat untuk membantu menentukan tindak lanjut. Atribut prioritas eksplisit di luar acceptance Phase 13/13R. [Ledger Phase 13R](PHASE_13R_LEDGER.md)
