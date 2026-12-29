# Matriks rencana verifikasi sistem Phase 15

**Baseline rencana Phase 14.** Kolom NOT RUN di bawah mengabadikan keadaan perencanaan. Hasil eksekusi diperbarui di [FINAL_SYSTEM_TEST_MATRIX.md](FINAL_SYSTEM_TEST_MATRIX.md). Dokumen ini disiapkan pada Phase 14. Bukti 597 eksekusi backend Phase 09R2 adalah baseline, dengan hasil verifikasi sistem gabungan yang akan dicatat terpisah. Gunakan fingerprint backend `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682` dan kandidat frontend yang dipilih untuk gate. [Bukti Phase 09R2](BACKEND_GATE_REPORT.md#keputusan-phase-09r2)

## Prasyarat dan metode

| Metode | Pekerjaan Phase 15 setelah otorisasi | Bukti yang dicatat |
| --- | --- | --- |
| Otomatis | Regression backend lengkap G01–G12 pada Node 22/PostgreSQL 16 disposable. Jalankan `bash scripts/test-backend-release.sh gate`, audit runtime, lint, typecheck dan build repo, serta suite komponen web `npm run test --workspace=@siris/web`. Tinjau pengaturan env, role runtime dan fixture sebelum perintah. | Versi, kandidat path/hash, perintah aktual, exit, pass/fail/skip dan file hasil. |
| E2E | Jalankan API, worker, database, storage privat, dan web terisolasi pada UJI. Gunakan harness browser yang tersedia atau lengkapi pada Phase 15; cakup alur nyata empat role dengan beberapa sesi bersamaan. Smoke runner yang membaca env harus menunjuk lingkungan UJI terisolasi sebelum dipakai. | Trace API/DB dan transaksi, kejadian, browser, referensi fixture dan korelasi. Smoke tidak menggantikan skenario 24 UC. |
| Manual | Layar, keyboard, dialog, fokus, reflow desktop/tablet/mobile, pembaca layar, kontras, label, status, link, filter dan urutan. Verifikasi rute aman, output nyata, serta bukti tanpa storage URL publik. | Catatan langkah/hasil, screenshot yang direncanakan, alat/viewport/browser/AT dan masalah yang ditemukan. |
| Data bersyarat | Siapkan fixture UJI dengan sumber lengkap dan kosong. Uji nilai null, nol, data invalid, scope dan status bila data belum tersedia. | Bukti oracle nilai dan keadaan kosong. Tidak mengklaim fitur ACTUAL atau sumber mitra melalui fixture. |
| Stakeholder | Bandingkan dengan SOP, sumber dan KPI yang disetujui. Kumpulkan timing AS-IS/TO-BE dan feedback proses bila sudah diotorisasi. | Status terpisah UAT dan observasi pengguna, dengan verifikasi dokumen primer. |
| ACTUAL | Uji penolakan mode dan isolasi di lingkungan UJI. Aktivasi, import data mitra, deployment dan validasi produksi memerlukan otorisasi terpisah. | Bukti penolakan ACTUAL di gate UJI. Skenario langsung ACTUAL tercatat BLOCKED. |

Prasyarat fixture mencakup dua gudang, akun Warehouse/Purchasing/Management/Production dengan assignment sah dan scope pembanding, dua Management independen, akun reset-only dan Management tanpa grant khusus, serta Warehouse pelaksana dan verifikator yang memenuhi aturan. Tambahkan dataset partial/final, perubahan janji, nilai nol dan hilang, cutoff bertabrakan, UOM berbeda, evidence READY/PENDING/FAILED/asing, koreksi pemilik W/P, kasus nonfisik/fisik, semua opsi disposisi, retur lengkap, KPI historis, reviewer, tugas kembali dan sesi dicabut. Gunakan identitas uji resmi tanpa kredensial pada artefak publik.

## Skenario utama 24 UC

| ID | Metode dan aktor | Skenario dan oracle | Status |
| --- | --- | --- | --- |
| UC-01 | API/DB/browser · P | Impor EXPECTED valid dan duplikat atau cross-scope. Preview, commit, referral PO, tanggal kebutuhan dan tanggal sumber yang sah; order muncul satu kali. | NOT RUN |
| UC-02 | API/DB/browser · P | INITIAL → CHANGE, lihat histori/as-of, tolak urutan atau timestamp tidak sah; tanggal kebutuhan tetap berasal dari sumber. | NOT RUN |
| UC-03 | API/DB/browser · W | RECEIVING parsial → final dan inspeksi, tolak event pascafinal ilegal, periksa pemulihan konflik atau hasil belum terkonfirmasi bila relevan. | NOT RUN |
| UC-04 | API/browser · W/P/M | Bandingkan OPEN overdue, FINAL late, short/over/match serta tidak sebanding; tautkan kasus yang tepat dan cek proyeksi M. | NOT RUN |
| UC-05 | API/DB/browser · W/P/M/R | Event setelah commit, retry/dedup, baca/mark milik sendiri, akses link target dan penolakan lintas scope. | NOT RUN |
| UC-06 | API/browser/manual · P/R | WO terkait material dan sumber inbound, filter/cursor, data hilang dan read-only Production. FR-50 menunjukkan keadaan informatif. | NOT RUN |
| UC-07 | API/browser · W/P/M | Histori sumber, filter tanggal order/request/commit/receipt di batas WIB, simpan filter daftar ke detail, versi/as-of dan hasil kosong. | NOT RUN |
| UC-08 | API/oracle/browser · P/M | Bandingkan metrik, denominasi, null, target, rank cohort dan periode dengan data uji. | NOT RUN |
| UC-09 | API/DB/browser · W | STOCK QTY AKHIR, master, cutoff, data movement bila ada, dedup dan batch yang ditolak. | NOT RUN |
| UC-10 | API/DB/browser · W | COUNT valid/signifikan, nol, tidak terhitung, UOM berbeda dan cutoff invalid; detail sesi konsisten. | NOT RUN |
| UC-11 | API/storage/browser · W | Upload PDF/JPEG/PNG sesuai batas, READY/PENDING/FAILED, scope file, MIME/checksum, unduhan privat dan lifecycle. | NOT RUN |
| UC-12 | API/DB/browser · W | Preview pasangan sah dan tidak sah, cutoff, fingerprint, selisih berskala per UOM, commit replay dan stale. | NOT RUN |
| UC-13 | API/DB/browser · W/M | Histori run dan revisi, bukti W, kasus investigasi serta drilldown M scoped. | NOT RUN |
| UC-14 | API/oracle/browser · W/M | Akurasi, coverage, selisih, recurrence; pertahankan nol dan null/satuan, denominator sumber. | NOT RUN |
| UC-15 | API/DB/browser · W/P/M/R | Event audit dan lineage diproyeksikan sesuai scope, filter, cutoff dan aktor. Verifikasi append-only, lookup reset dan audit admin terpisah. | NOT RUN |
| UC-16 | API/DB/browser · W/P | Kelima dataset mencapai preview; error/warning, invalid rows, ack, stale, recovery, cancel, commit sah tanpa duplikasi. | NOT RUN |
| UC-17 | API/DB/browser · W/P/M | Koreksi draf dan committed, fingerprint server, before/after, self-review/lintas scope ditolak, approve/reject, recompute dan histori immutable. | NOT RUN |
| UC-18 | API/DB/browser · W/P/M | Laporan dari receipt aktif, bukti dan kuantitas, karantina opsional, revisi sebelum keputusan; terkait notifikasi/oversight. | NOT RUN |
| UC-19 | API/DB/browser · P/W/M | Jadikan final exception kasus, catat PIC, komunikasi/evidence pada objek yang tepat, review lane dan hasil independen. | NOT RUN |
| UC-20 | API/DB/browser · P/W/M | Uji RETURN, SEPARATE_STORAGE, ADDITION, REPLACEMENT, expected version, bukti, kondisi dan otorisasi; verifikasi status lintas role. | NOT RUN |
| UC-21 | API/DB/browser · P/W/M | Referensi ERP, status retur, bukti, hasil fisik, penutupan sah, penolakan transisi salah beserta null waktu yang belum tercatat. | NOT RUN |
| UC-22 | API/DB/browser · M/P/M | Assign sah, lihat target dan status lewat target, submit bukti READY oleh assignee, review independen, RETURN dan VERIFY serta histori. | NOT RUN |
| UC-23 | API/DB/browser · Maker/Checker M | Usulan alasan, target/bobot, periode, silang scope dan self-approve ditolak. Periksa histori alasan lama, aturan periode efektif, scorecard dan notifikasi. | NOT RUN |
| UC-24 | API/DB/browser · W/P/M | Pelaksanaan dan verifikasi terpisah, tolak pembaca atau pelaksana yang tidak sah, hasil fisik kembalikan/terverifikasi sesuai kontrak, telusuri lintas role. | NOT RUN |

## FR-01–50

A = otomatis/API/DB, E = E2E browser, M = manual, K = data bersyarat dan S = validasi sumber/stakeholder. Semua status **NOT RUN** kecuali penanda ACTUAL terblokir yang tidak menjadi pengganti uji UJI.

| FR | Skenario acuan dan keluaran yang dicocokkan | Metode | Status |
| --- | --- | --- | --- |
| FR-01 | UC-01 · Referensi EXPECTED tersimpan dengan grain sumber dan kebutuhan benar | A/E | NOT RUN |
| FR-02 | UC-02 · Janji awal dan perubahan terhubung dan berurutan | A/E | NOT RUN |
| FR-03 | UC-03 · RECEIVING parsial/final lineage dan saldo teramati | A/E | NOT RUN |
| FR-04 | UC-04 · Keterlambatan dan ketidaksesuaian dari record eligible | A/E | NOT RUN |
| FR-05 | UC-06 · Referensi material WO dan tautan scope yang benar | A/E/K | NOT RUN |
| FR-06 | UC-05 · Proyeksi peringatan pengiriman dan status baca inbox | A/E | NOT RUN |
| FR-07 | UC-07 · Histori dan filter tanggal jenis berbeda | A/E/M | NOT RUN |
| FR-08 | UC-08 · Nilai supplier, basis, penyebut dan periode | A/E/M | NOT RUN |
| FR-09 | UC-01–03/09/10/16 · Format input yang disetujui, file rusak/ukuran salah ditolak; format mitra bersyarat | A/E/K/S | NOT RUN |
| FR-10 | UC-16 · Validasi struktur dan isi serta pemetaan baris/field | A/E | NOT RUN |
| FR-11 | UC-16 · Preview, warnings, perubahan basis, commit sah | A/E | NOT RUN |
| FR-12 | UC-07/15/16 · Lineage file, sheet/baris, hash dan identitas sumber | A/E | NOT RUN |
| FR-13 | UC-09/12 · Peralatan UOM dan basis stok/cutoff untuk perbandingan | A/E | NOT RUN |
| FR-14 | UC-10 · Hitung fisik dan sumber populasi yang sah | A/E | NOT RUN |
| FR-15 | UC-11 · Bukti dan file privat pada target sah | A/E | NOT RUN |
| FR-16 | UC-10/16 · Bedakan nol, kosong, tidak dihitung dan di luar lingkup | A/E/M | NOT RUN |
| FR-17 | UC-12 · Identitas pasangan per warehouse/basis dan replay | A/E | NOT RUN |
| FR-18 | UC-12 · Waktu efektif dan cutoff yang sebanding | A/E | NOT RUN |
| FR-19 | UC-12 · Variance, status, selisih numerik dan unit | A/E | NOT RUN |
| FR-20 | UC-13 · Histori dan lineage rekonsiliasi | A/E | NOT RUN |
| FR-21 | UC-15/17/19–24 · Audit aktor, aksi, hasil, before/after yang diproyeksikan | A/E | NOT RUN |
| FR-22 | UC-14 · Akurasi, coverage dan variance per unit dari sumber eligible | A/E | NOT RUN |
| FR-23 | AUTH-01/ADMIN-01 · Login, sesi aktif/kedaluwarsa dan revokasi | A/E/M | NOT RUN |
| FR-24 | AUTH-02/ADMIN-01/NEG-01 · Role/scope/grant, akses objek, denial dan separation of duties | A/E/M | NOT RUN |
| FR-25 | UC-09 · Master material de-identifikasi dan kode yang sah | A/E/K | NOT RUN |
| FR-26 | UC-09 · QTY AKHIR snapshot dengan cutoff dan provenance | A/E/K | NOT RUN |
| FR-27 | UC-09/14 · Movement kartu stok dan waktu/satuan sumber | A/E/K | NOT RUN |
| FR-28 | UC-06 · Data WO sah dari sumber dan read-only reference | A/E/K | NOT RUN |
| FR-29 | DATA-01 · Dry-run sanitasi identifier yang invalid dan preservasi file asli. Tool internal. | A/K | NOT RUN |
| FR-30 | DATA-01 · Dry-run pemetaan pemasok matched/unmatched/ambiguous dengan input tetap utuh. Tool internal. | A/K | NOT RUN |
| FR-31 | UC-17 · Pengajuan koreksi berversi di domain dan permission yang sah | A/E | NOT RUN |
| FR-32 | UC-17 · Approval independen, status apply dan recompute | A/E | NOT RUN |
| FR-33 | UC-18 · Laporan barang rusak beserta receipt, qty, kondisi dan bukti | A/E | NOT RUN |
| FR-34 | UC-24 · Verifikasi realisasi dan hasil Warehouse berversi | A/E | NOT RUN |
| FR-35 | UC-04/19 · Antrean supplier berdasarkan exception dan PIC | A/E | NOT RUN |
| FR-36 | UC-19 · Komunikasi, bukti, resolusi dan review sesuai jenis | A/E | NOT RUN |
| FR-37 | UC-20/24 · Disposisi yang didukung dan klien menghormati versi/state | A/E | NOT RUN |
| FR-38 | UC-21/24 · Retur resmi, bukti, kuantitas, perubahan status dan penutupan | A/E | NOT RUN |
| FR-39 | UC-22 · Assign berizin, sumber terkait, target dan PIC Purchasing | A/E | NOT RUN |
| FR-40 | UC-22 · Bukti hasil, review/retur untuk perbaikan dan independensi | A/E | NOT RUN |
| FR-41 | UC-23 · Proposal versi target/bobot, alasan dan periode | A/E | NOT RUN |
| FR-42 | UC-23 · Reviewer independen, alasan keputusan, versi dan efektivitas | A/E | NOT RUN |
| FR-43 | UC-12/13 · Kasus selisih per run/baris, bukti, investigasi dan status | A/E | NOT RUN |
| FR-44 | UC-08/23 · Scorecard weighted dengan kebijakan efektif, null, rank cohort dan coverage | A/E | NOT RUN |
| FR-45 | UC-03/18 · Inspeksi penerimaan dan kaitan condition yang tersedia | A/E/K | NOT RUN |
| FR-46 | UC-09/14 · Referensi barang keluar berdasar movement yang valid tanpa ERP writeback | A/E/K/S | NOT RUN |
| FR-47 | DASH-01 · Empat dashboard, filter, penanda freshness, prioritas dan insight sesuai data | A/E/M/K | NOT RUN |
| FR-48 | REPORT-01 · Preview/snapshot/export CSV/JSON konsisten dan scoped | A/E | NOT RUN |
| FR-49 | UC-05/15 · Notifikasi relevan scoped dan link ke objek/peristiwa yang sah | A/E/M | NOT RUN |
| FR-50 | UC-06 · Keadaan informasi tanpa layanan permintaan; workflow koordinasi memerlukan kontrak, sumber dan keputusan | M/K/S | NOT RUN · bersyarat |

## NFR-01–20

Kode dan oracle mengikuti cakupan penerimaan master v2. Nilai ambang yang memerlukan sumber resmi tetap dicatat sebagai dependency.

| NFR | Skenario dan bukti yang diperlukan | Metode | Status |
| --- | --- | --- | --- |
| NFR-01 | Cakupan 24 UC dan FR berlaku, expected/actual, bukti dan temuan | A/E/M | NOT RUN |
| NFR-02 | Input invalid tidak menjadi data final dan tidak memicu event sukses | A/E | NOT RUN |
| NFR-03 | Rekonsiliasi identik untuk pasangan/basis/aturan yang sama | A | NOT RUN |
| NFR-04 | Catat durasi UI/API/volume dan kondisi ukur; SLA formal menunggu sumber | A/E/M/S | NOT RUN |
| NFR-05 | Uji replay/dedup dan pemakaian ulang fakta berbasis sumber | A/E | NOT RUN |
| NFR-06 | Pesan validasi di field/baris, fokus dan rujukan pemulihan dapat ditelusuri | E/M | NOT RUN |
| NFR-07 | Siklus auth, sesi, expiry, revoke, cookie/CSRF | A/E | NOT RUN |
| NFR-08 | Deny by default, empat role, scope dan pengecekan objek pada query final | A/E | NOT RUN |
| NFR-09 | Adaptor terpisah, pemrosesan format yang didukung, versi kontrak | A/K | NOT RUN |
| NFR-10 | Kontrak sumber dan template yang terverifikasi, ACTUAL tertutup | A/K/S | NOT RUN |
| NFR-11 | Lineage file/row dan review terhadap sumber yang benar | A/E | NOT RUN |
| NFR-12 | Raw import dan snapshot historis immutable | A | NOT RUN |
| NFR-13 | Run, cutoff, pair fingerprint, perhitungan, sumber dan versi bisa ditelusuri | A/E | NOT RUN |
| NFR-14 | Audit append-only, hasil dan aktor yang benar, histori scoped | A/E | NOT RUN |
| NFR-15 | Keamanan role/sesi, unduhan privat, ekspor, audit dependensi dan scope | A/E | NOT RUN |
| NFR-16 | Versi KPI, independensi keputusan, penyebut, perbedaan nol/null, score historis | A/E/M | NOT RUN |
| NFR-17 | Atomisitas mutasi/audit/outbox dan replay/concurrency dengan DB nyata | A | NOT RUN |
| NFR-18 | Event setelah commit, retry dan dedup, penerima sah, status baca terpisah | A/E | NOT RUN |
| NFR-19 | Freshness, refresh manual, status tertunda/usang, durasi internal terukur | A/E/M/S | NOT RUN |
| NFR-20 | Nama bisnis, tabel semantik, unit, basis, input, fokus, status, responsif | E/M | NOT RUN |

## BR-01–14 dan bukti sumber

Master v2 mengikat keluarga aturan BR-01–14 serta menyebut BR-14 secara eksplisit. Proposal revisi yang memuat redaksi dan nomor individual BR-01–13 belum ditemukan pada sumber proyek yang direview. Nomor individual tersebut disiapkan untuk pencocokan dengan dokumen primer. Bukti uji keluarga aturan diteruskan walaupun nomor individual masih menunggu sumber.

| BR | Referensi rencana | Status |
| --- | --- | --- |
| BR-01 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-02 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-03 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-04 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-05 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-06 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-07 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-08 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-09 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-10 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-11 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-12 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-13 | B01–B13; tautkan redaksi primer sebelum penilaian per nomor | NOT RUN · SOURCE_REQUIRED |
| BR-14 | UC-05, NFR-19, DASH-01. Penanda sumber/muat, pending dan freshness, ukur latensi internal sesuai setup | NOT RUN |

ID B di bawah adalah nomor skenario verifikasi keluarga aturan dalam master.

| Skenario | Aturan yang dibuktikan | Acuan | Metode dan status |
| --- | --- | --- | --- |
| B01 | Kepemilikan transaksi resmi mengikuti Erasoft | UC-01/03/21 | M/S · NOT RUN |
| B02 | Kemampuan/format mitra memerlukan bukti | FR-09/10, DATA-01 | K/S · NOT RUN |
| B03 | Kejadian tidak digandakan pada input/replay | UC-01/03/09/16, NFR-05 | A/E · NOT RUN |
| B04 | Janji supplier memakai sumber yang sah dan histori versi | UC-02/07 | A/E · NOT RUN |
| B05 | Stock opname sebanding menurut cutoff, populasi dan UOM | UC-09/10/12/13 | A/E · NOT RUN |
| B06 | Movement berdasarkan waktu dan bukti sumber yang sah | UC-09/14, FR-27/46 | A/K/S · NOT RUN |
| B07 | Kebutuhan WO bersyarat dengan rujukan scoped dan baca saja | UC-06 | A/E/K · NOT RUN |
| B08 | Hasil selisih, kasus dan KPI tidak memicu atribusi penyebab otomatis | UC-04/13/19/22 | E/M · NOT RUN |
| B09 | KPI tambahan hanya jika data, eligibility dan definisi sah | UC-08/14/23 | A/E/K/S · NOT RUN |
| B10 | Penolakan ACTUAL dan isolasi scope | AUTH-02, NEG-01 | A/E · NOT RUN; ACTUAL langsung BLOCKED |
| B11 | Tanpa writeback ERP dan tanpa penyesuaian stok otomatis | UC-12/17/20/21/24 | A/E/M · NOT RUN |
| B12 | Waktu proses, periode dan indikator tampil sesuai fakta dan sumber | UC-07/08/13/23, DASH-01 | A/E/M · NOT RUN |
| B13 | Fit-gap, SOP, acceptance dan klaim nilai bisnis didukung bukti yang sah | UAT-01 | S · NOT RUN |

## Skenario lintas layanan, UX dan aksesibilitas

| Skenario | Perilaku yang diperiksa | Metode | Status |
| --- | --- | --- | --- |
| AUTH-01 | Login username/password UJI, invalid credential, tujuan aman, expiry, logout berhasil/gagal, tombol Back, pembersihan scope | A/E/M | NOT RUN |
| AUTH-02 | Empat role, pilihan gudang scoped, akses stale saat pergantian gudang, role/scoped grant dicabut, direct-link dan mode ACTUAL ditolak | A/E | NOT RUN |
| ADMIN-01 | M tanpa grant, provisioning/grant terotorisasi, reset-only lookup, versi stale, target cross-scope, revocation, last-admin dan audit | A/E | NOT RUN |
| NEG-01 | Akses ID milik pihak lain, gudang lain, dataset lain, bukti asing/PENDING/FAILED, self-approval, body/CSRF/idempotency rusak; tanpa kebocoran data | A/E | NOT RUN |
| DASH-01 | Insight, numerator/denominator, periode/as-of, data kosong, urutan kebutuhan tindakan, link sesuai route dan grant pada empat dashboard | A/E/M | NOT RUN |
| REPORT-01 | Report filter, preview, stale, snapshot dan export CSV/JSON, izin berubah sebelum membuka/unduh | A/E | NOT RUN |
| DATA-01 | FR-29/30, hash input tidak berubah, identitas disamarkan, data hilang, cutoff, UOM, valid/invalid dan error server | A/E/K | NOT RUN |
| UX-01 | Loading/empty/error/forbidden/stale, hasil validasi, confirm dan hasil akhir, ulang idempotent setelah jaringan terputus | E/M | NOT RUN |
| UX-02 | Desktop/tablet/mobile, key navigation, sidebar disclosure, fokus modal/header, zoom/reflow, tabel scroll, form label dan pesan | E/M | NOT RUN |
| UX-03 | Kontras dan status dengan teks, pembaca layar pada heading, landmark, judul/headers tabel, field, status, fokus, accessible name dan target link. Hasil per kriteria, tanpa klaim kepatuhan menyeluruh dari satu alat. | M | NOT RUN |
| UAT-01 | Data dan performa nyata, SOP, materi, waktu pencarian, interpretasi output, capability Erasoft dan penerimaan stakeholder | S | NOT RUN · validasi stakeholder berdiri sendiri |

Akhiri Phase 15 dengan laporan kandidat yang sama, nol kegagalan dan skip wajib untuk acceptance UJI, bukti regresi terminal serta runtime browser, dan daftar hasil bersyarat/ACTUAL terpisah. Seluruh status pada dokumen ini tetap NOT RUN sampai ada bukti pelaksanaan. [Inventaris screenshot](FINAL_SCREENSHOT_CAPTURE_PLAN.md) · [Alur integrasi](FINAL_CROSS_ROLE_WORKFLOWS.md) · [Matriks Gate 09](FULL_BACKEND_GATE_MATRIX.md)
