# Audit 16 UC SIRIS

**Cakupan.** Frontend Vue, API v1, dan PostgreSQL pada branch `feature/backend-logic-completion`. Dashboard merangkum UC yang ada. UC-16 adalah proses di dalam menu impor. Angka operasional di bawah berdasarkan perilaku UJI saat ini. ACTUAL belum aktif.

## Frontend, sumber data, dan fungsi tiap menu

| UC dan menu | Yang dilihat dan dilakukan pengguna | Sumber backend dan kegunaan |
|---|---|---|
| **01 · Impor Pesanan Masuk** | Purchasing unggah EXPECTED → periksa → simpan. Preview memperlihatkan referensi, pemasok, material, kuantitas, satuan, dan tanggal kebutuhan. | File EXPECTED dan master material/pemasok → `inbound_references`. Menetapkan baseline satu baris pesanan untuk kebutuhan, penerimaan, dan KPI. |
| **02 · Impor Jadwal Pemasok** | Purchasing simpan janji awal INITIAL, lalu perubahan CHANGE yang sah. Riwayat tetap membedakan kebutuhan, janji awal, dan janji berlaku. | File COMMITMENT → `commitment_events` terhubung ke pesanan. Janji berlaku adalah CHANGE valid terakhir yang terlihat sampai tanggal evaluasi/closing, atau INITIAL bila belum berubah. |
| **03 · Impor Penerimaan** | Warehouse unggah receipt, koreksi bila perlu, lalu penutupan. Preview menahan referensi atau urutan event yang salah. | File RECEIVING → `receiving_events`. Kuantitas diterima adalah jumlah receipt aktif dengan satuan sebanding. Koreksi 8→10 KG mengganti receipt sebelumnya. Sisa = max(0, kebutuhan − diterima). Closing mengubah OPEN menjadi FINAL. |
| **04 · Pemantauan Penerimaan** | Pilih tanggal evaluasi WIB, lihat pesanan terlambat, selisih jumlah, dan masalah data. Buka histori untuk investigasi. | EXPECTED, komitmen, receipt aktif, dan closing → evaluator bersama. OPEN overdue bila tanggal evaluasi melewati tanggal kebutuhan. FINAL terlambat bila tanggal closing melewati janji berlaku, dengan label proksi administratif. Selisih final = diterima − kebutuhan. Satu pesanan dihitung sekali dalam total unik meski punya beberapa alasan. |
| **05 · Notifikasi Pesanan Masuk** | Filter kategori atau status dan buka pesanan dari notifikasi. | Proyeksi evaluator UC-04 pada saat dibaca. Identitas notifikasi stabil per pesanan/kategori. Tujuannya memprioritaskan tindakan, tanpa rumus keterlambatan kedua. |
| **06 · Kebutuhan Material WO** | Filter nomor work order atau material, lalu baca jumlah kebutuhan dan satuannya. | `work_order_materials` → permintaan yang tercatat, misalnya 30 PCS. Dipakai untuk koordinasi kebutuhan. Tidak menghitung saldo tersedia, reservation, atau kelayakan produksi. |
| **07 · Riwayat Pesanan Masuk** | Pilih referensi dan tanggal evaluasi. Lihat INITIAL, CHANGE, receipt, koreksi, serta closing. | Tiga tabel inbound dan baris sumber → timeline event-time. Evaluasi hingga akhir hari WIB. Receipt lama tetap terlihat, lalu status aktifnya berubah pada tanggal koreksi. |
| **08 · Kinerja Pemasok** | Filter pemasok/periode, baca KPI, backlog, populasi, dan alasan data belum tersedia. | Fakta evaluator inbound dan histori komitmen → metrik pemasok. Ukuran jumlah untuk inbound FINAL menurut tanggal closing. Backlog berdasarkan tanggal kebutuhan. Rumus di bawah. |
| **09 · Impor Stok Sistem** | Warehouse pilih periode, unggah STOCK, lihat hasil, lalu simpan. | Saldo sumber `QTY AKHIR` → kuantitas sistem di `stock_snapshots` dan `stock_lines`. `QTY TERSEDIA` dicatat terpisah. Menjadi pembanding opname tanpa menjumlah ulang mutasi stok. |
| **10 · Impor Hasil Opname** | Pilih periode, unggah COUNT, periksa material dan status dihitung, lalu simpan. | Observasi hitung fisik → `count_sessions` dan `count_lines`. Nol dihitung sah, belum dihitung disimpan NULL, baris hilang diidentifikasi terpisah. Daftar populasi menentukan cakupan. |
| **11 · Bukti Kartu Stok** | Pilih baris stok, unggah PDF/JPEG/PNG hingga 5 MiB, tunggu Siap diunduh. | Berkas privat dan metadata `evidence`, job finalisasi, checksum, dan izin gudang. Mempertahankan bukti terkait baris stok. Status pending berarti file belum bisa diunduh. |
| **12 · Rekonsiliasi Stok** | Pilih periode dan pasangan, lihat pratinjau selisih, lalu simpan hasil. | STOCK dan COUNT committed dengan gudang, periode, skenario, populasi, waktu observasi dan revisi saldo yang cocok → engine dan `reconciliation_runs/lines`. Selisih = fisik − saldo sistem. Data tidak comparable menghasilkan NULL. |
| **13 · Riwayat Rekonsiliasi** | Pilih periode atau run, baca ringkasan, detail material, dan asal kedua sumber. | Membaca hasil rekonsiliasi yang tersimpan. Revisi sumber dapat menandai hasil sebagai historis. Nilai run lama dipertahankan. |
| **14 · Akurasi Stok** | Pilih rentang periode, cek kartu metrik dan rincian per satuan, lalu buka run sumber. | Mengambil run tersimpan yang cocok dengan pasangan eligible dan aturan aktif pada setiap cutoff. Detail rumus di bawah. |
| **15 · Riwayat Aktivitas** | Filter waktu atau tindakan, lalu telusuri siapa, hasil, batch, baris sumber, atau bukti. | `audit_events`, asosiasi batch, dan staging/record domain. Memberi keterlacakan proses dan versi sumber. Hubungan tak diketahui ditandai UNKNOWN. |
| **16 · Validasi internal** | Bagian dari lima menu impor. Unggah → periksa error/peringatan → tinjau → simpan. Jika preview berubah, periksa ulang. | Parser dan master reference menghasilkan preview immutable. Error menghalangi commit. Warning perlu pengakuan saat diwajibkan. Commit domain, audit sukses, dan hasil idempoten dipersist atomik pada write DB-only. |

[Kontrak endpoint dan role](SIRIS_BACKEND_API_CONTRACT.md) · [Pemetaan kode dan tes PostgreSQL](SIRIS_PHASE_7_TRACEABILITY.md) · [Alur dan tes browser](SIRIS_PHASE_11_ACCEPTANCE.md)

## Rumus yang dipakai

| Ukuran | Rumus dan data eligible | Buat apa |
|---|---|---|
| **Quantity mismatch rate** | (FINAL SHORT + FINAL OVER) ÷ FINAL dengan ekspektasi positif dan kuantitas sebanding × 100%. Periode berdasarkan tanggal closing. | Melihat proporsi pesanan yang selesai dengan salah jumlah. |
| **S-FILL** | Σ min(jumlah terima aktif, kebutuhan) ÷ Σ kebutuhan × 100% dari FINAL eligible, per pemasok + material + satuan. | Mengukur pemenuhan. Pesanan berlebih tidak menutup kekurangan pesanan lain. |
| **S-CHANGE** | Banyak event CHANGE yang sah dalam periode berdasarkan tanggal event. | Menilai frekuensi perubahan janji, termasuk pada pesanan yang masih terbuka. |
| **OTD-R / OTD-C** | FINAL dengan penyelesaian fisik ≤ tanggal kebutuhan (R) atau janji berlaku (C), dibagi jumlah FINAL eligible masing-masing × 100%. | Mengukur ketepatan kedatangan fisik. Di UJI nilainya NULL karena sumber waktu fisik belum terverifikasi. |
| **S-LEAD** | Σ hari kalender WIB dari release sampai penyelesaian fisik ÷ jumlah FINAL dengan kedua tanggal sah. | Mengukur lead time. Di UJI nilainya NULL karena bukti tanggal akhir fisik tidak tersedia. |
| **I-VAR** | Tiap material `fisik − saldo sistem`. Per UOM, net = Σ selisih, absolut = Σ nilai mutlak selisih. | Menunjukkan arah dan besaran selisih. D01 +5 dan −5 KG berarti net 0 KG, absolut 10 KG. ROLL tetap terpisah. |
| **I-EXACT** | Jumlah MATCHED ÷ jumlah perbandingan numerik valid × 100%. MATCHED berarti selisih 0 dengan toleransi UJI 0. | Mengukur bagian item yang benar-benar cocok. Baris tanpa pembanding sah dikeluarkan. |
| **I-COVER** | Jumlah pasangan numerik valid ÷ jumlah item STOCK dalam populasi COUNT yang dideklarasikan × 100%. D01 = 7/9 atau 77,78%. | Mengukur bagian saldo yang berhasil dibandingkan dalam cakupan opname. Tanpa populasi, hasil NULL. |
| **I-REPEAT** | Hitung material unik berselisih pada ≥2 cutoff berbeda dalam kelompok material, UOM, tipe basis, skenario, dan referensi populasi yang sama. | Menemukan selisih berulang. Paket V2 memakai skenario dan populasi berbeda per cutoff. D01–D03 saja belum membentuk seri eligible bersama, sehingga hasil dapat NULL. |

Rasio lintas periode menjumlahkan numerator dan denominator eligible sebelum membagi. Denominator nol menghasilkan nilai NULL. Backend memakai aritmetika kuantitas desimal. Frontend menampilkan nilai yang diterbitkan API. [Registry metrik](../../apps/api/src/modules/metrics/metric-registry.ts) · [Evaluasi pemasok](../../apps/api/src/modules/metrics/supplier-evaluation.ts) · [Evaluasi stok](../../apps/api/src/modules/metrics/inventory-evaluation.ts) · [Seleksi I-REPEAT](../../apps/api/src/modules/metrics/inventory-metric.repository.ts)

## Istilah operasional

- **Staging** adalah area sementara setelah berkas masuk. **Preview** adalah hasil pemeriksaan yang masih bisa ditinjau. **Commit** adalah penyimpanan bisnis setelah preview sah.
- **Cutoff** adalah tanggal dan waktu saldo serta opname dibandingkan. **Run** adalah hasil rekonsiliasi yang tersimpan. **Fingerprint** mengikat hasil pratinjau ke pasangan yang disimpan.
- **UOM** adalah satuan ukur. **NULL** berarti nilai tidak tersedia atau tidak sah dihitung. **Eligible** berarti memenuhi syarat rumus. **Idempotency key** memastikan percobaan ulang operasi yang sama tidak menggandakan hasil.
- **Closing** adalah penutupan administratif. **Koreksi** mengganti receipt lama sejak waktu koreksi. **Lineage** menghubungkan hasil ke batch dan baris sumber.

## Verifikasi ulang

Chrome dengan Express, PostgreSQL, dan storage UJI disposable lulus untuk 16 UC. Unit lulus 681 tes (278 web dan 403 API), PostgreSQL opt-in lulus 82 tes, serta build dan typecheck lulus. Lint menghasilkan 0 error dan 95 peringatan format Vue. Paket demo yang memuat ekstrak sumber tetap lokal.
