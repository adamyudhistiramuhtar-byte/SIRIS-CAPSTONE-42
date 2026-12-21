# SIRIS UJI — Panduan demo dan penerimaan stakeholder

Gunakan sesi berlabel UJI dengan gudang yang ditugaskan. Gunakan akun UJI Purchasing, Warehouse, Production, dan Management dari pengelola lingkungan. Dataset dan dokumen bukti di bawah berisi simulasi. Penerimaan stakeholder dicatat oleh pengamat pada saat UAT.

## Menyiapkan dataset

Jalankan dari root repository dengan Node.js, npm, PostgreSQL, dan Chrome. Runner menyiapkan database disposable, migrasi 001–023, seed akun, dua gudang, cutoff, dan catatan kebutuhan material. Ekspor berisi formulir sumber sintetis yang benar-benar dikirim browser. Folder tujuan harus baru. Tidak ada kredensial di workbook, CSV, manifest, atau bukti PNG.

```sh
export SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export SIRIS_UAT_EXPORT_DIR='/tmp/siris-uat-fixtures'
bash scripts/test-backend-release.sh frontend
```

Gunakan `manifest.json` untuk mencocokkan nama, urutan, jenis sumber, gudang, cutoff, metadata basis, dan hasil yang diharapkan. Jalankan rehearsal otomatis untuk membuktikan ulang skenario dengan data sintetis. Untuk sesi manual, gunakan lingkungan UJI tersendiri dengan akun, dua gudang, dan cutoff yang sesuai. Metadata cutoff mengikuti ID yang dibuat pada target UJI. Jalankan [panduan UJI lokal](../../development-docs/LOCAL_UJI_GUIDE.md) untuk menyiapkan layanan, dan pakai [fixture browser](../../apps/web/tests/backend-v1.smoke.mjs) untuk rujukan data. Runner menghentikan lingkungan disposable setelah selesai.

Skenario utama memakai `UJI-IN-001` dan `UJI-IN-002`, serta basis `phase11-browser` dan cutoff 12 Desember 2026. Penerimaan pertama 8 KG dikoreksi menjadi 10 KG. Inbound kedua menerima 40 dari 100 L dan tetap terbuka. Snapshot dan count memiliki selisih −5 dan +5 KG, satu kuantitas PCS nol, serta satu hasil hitung belum tersedia. Manifest juga berisi workbook tanpa header wajib, referensi duplikat, dan batch berisi 110 peringatan. Jalur HTTP 202 memakai gangguan penyimpanan sintetis yang terkontrol pada runner acceptance. Pada demo manual, respons HTTP 201 dan HTTP 202 dapat muncul sesuai waktu finalisasi.

## Skenario penerimaan

| ID dan UC | Role dan tujuan | Prasyarat, tindakan, dan kriteria penerimaan | Hasil pengamat | Persetujuan dan catatan |
|---|---|---|---|---|
| UAT-11-01 · UC-01/16 | Purchasing · Memvalidasi referensi sumber | Di gudang A, unggah workbook tanpa header tanggal dan periksa error. Unggah EXPECTED valid, tinjau revisi dan warning, lalu commit. Referensi unik tersimpan. Di gudang B, batalkan konfirmasi batch 110 warning lalu konfirmasi ulang pada revisi yang sama. | Belum diisi | Belum disetujui. Catat nomor batch dan revisi. |
| UAT-11-02 · UC-02/03/07 | Purchasing dan Warehouse · Menelusuri komitmen dan penerimaan | Impor INITIAL dan CHANGE. Impor penerimaan parsial, koreksi, lalu penutup. Periksa kebutuhan dan dua janji di histori. Inbound pertama menampilkan 8 sebelum koreksi dan 10 setelahnya. Inbound kedua OPEN dengan sisa 60. Mutasi biasa setelah FINAL ditolak. | Belum diisi | Belum disetujui. Catat tanggal evaluasi dan referensi event. |
| UAT-11-03 · UC-04/05 | Purchasing atau Warehouse · Menindaklanjuti exception | Buka exception dan filter kategori notifikasi. Verifikasi bahwa satu inbound dapat terlambat dan berselisih jumlah dengan satu hitungan distinct, dan kedua halaman menuju riwayat yang sama. Waktu penutupan diberi label administratif. | Belum diisi | Belum disetujui. Validasi istilah yang dipahami pengguna. |
| UAT-11-04 · UC-09/10/12/13 | Warehouse · Membandingkan stok dan hitung fisik | Impor STOCK dan COUNT pada basis yang sama. Bandingkan QTY AKHIR dan QTY TERSEDIA, nol fisik dan NULL. Pratinjau dan simpan pasangan cutoff 12 Desember. Buka run dari tautan hasil. Net 0 KG dan absolut 10 KG tetap menunjukkan dua material berselisih. | Belum diisi | Belum disetujui. Catat cutoff, referensi batch dan run. |
| UAT-11-05 · UC-11 | Warehouse · Mengelola bukti privat | Dari baris STOCK yang sah unggah PNG sintetis. Jika pending, unduhan belum aktif. Setelah READY unduh kembali dan periksa isi. Ulangi pembacaan dengan akses yang tepat untuk objek dan gudang. | Belum diisi | Belum disetujui. Catat status yang terlihat dan bukti tanpa URL privat. |
| UAT-11-06 · UC-08/14 | Purchasing, Warehouse atau Management sesuai menu · Memeriksa keterbatasan KPI | Buka metrik supplier dan inventori. Periksa bahwa OTD-R, OTD-C, S-LEAD belum tersedia tanpa bukti fisik. Lihat backlog terpisah. Periksa UOM, populasi COUNT dan denominator I-EXACT. Jalankan revisi STOCK dan konfirmasi run lama masih tersedia. | Belum diisi | Belum disetujui. Catat keputusan definisi, cohort, dan populasi. |
| UAT-11-07 · UC-06 | Purchasing atau Production · Memeriksa kebutuhan material | Filter WO `WO-P10-001` dan `UJI-MAT-01`. Jumlah kebutuhan 30 PCS ditampilkan. Periksa halaman berikutnya pada dataset yang lebih besar. | Belum diisi | Belum disetujui. Catat arti operasional yang dipahami pengamat. |
| UAT-11-08 · UC-15 | Warehouse · Menelusuri asal hasil | Dari audit, filter batch EXPECTED atau entitas run. Buka lineage, lalu periksa kedua batch sumber serta evidence. Periksa bahwa metadata privat tetap terbatas pada akses yang sah. | Belum diisi | Belum disetujui. Catat ID event dan hubungan sumber yang diperiksa. |

Untuk sign-off, catat versi yang ditinjau, nama dan peran pihak berwenang, tanggal, skenario, hasil observasi, temuan, bukti, dan keputusan penerimaan. Bukti teknis UJI dan keputusan stakeholder dicatat di tempat yang berbeda. [Register UAT proyek](../../development-docs/14_USER_ACCEPTANCE_TESTING.md)
