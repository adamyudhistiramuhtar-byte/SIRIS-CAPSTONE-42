# Panduan demo capstone SIRIS

SIRIS mendukung monitoring pemasok, rekonsiliasi persediaan, dan penelusuran keputusan operasional. Tampilkan label **UJI** sepanjang demo. Hasil rekonsiliasi adalah bahan investigasi. Saldo ERP, alokasi produksi, dan physical delivery memerlukan sumber serta proses operasional berwenang.

## Persiapan

1. Gunakan dua gudang UJI dan role Purchasing, Warehouse, Production, dan Management. Pengelola lingkungan memberikan akun di luar paket demo.
2. Jalankan rehearsal dari root repository dengan PostgreSQL disposable dan Chrome. Runner menerapkan migrasi, membuat akun dan fixture, lalu mengekspor workbook, CSV/JSON, manifest, dan PNG sintetis ke direktori baru.

```sh
export SIRIS_BROWSER_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export SIRIS_UAT_EXPORT_DIR='/tmp/siris-capstone-demo-fixture'
bash scripts/test-backend-release.sh frontend
```

3. Rehearsal otomatis menutup runtime pada akhir tes. Untuk demo manual, siapkan lingkungan UJI yang tetap berjalan mengikuti panduan lokal. Cocokkan metadata dan ID cutoff dari `manifest.json` dengan lingkungan demo. Gunakan role dan warehouse yang tercantum. Berkas 15 merupakan pengujian legacy sintetis yang sengaja invalid untuk jalur impor biasa. Skenario stock revision 16 dilakukan setelah run awal tersimpan. [Setup lokal](../../development-docs/LOCAL_UJI_GUIDE.md) · [Panduan UAT dan dataset](SIRIS_PHASE_11_UAT.md)

## Demo 1 — Supplier monitoring

| Langkah | Input dan tindakan | Hasil dan penjelasan untuk penguji |
|---|---|---|
| 1. Expected | Purchasing memilih gudang A. Import workbook EXPECTED yang valid dari manifest. Tinjau error/warning dan commit. | `UJI-IN-001` dan `UJI-IN-002` menjadi baseline kebutuhan yang terpisah. Source reference menghubungkan data ke histori. |
| 2. Commitment | Import workbook INITIAL dan CHANGE. | Requested 10 November 2026 tetap. Original 11 November dan effective 13 November terpisah. Pemantauan dapat menjelaskan perubahan janji. |
| 3. Partial receiving | Warehouse mengimpor workbook penerimaan. Buka `UJI-IN-002`. | OPEN, 40 dari 100 L dan sisa 60 L. Jelaskan bahwa progres mendukung tindak lanjut tanpa menilai SHORT sebelum closing. |
| 4. Correction | Import koreksi `UJI-RCV-008-TO-010` terhadap `UJI-RCV-001`. | Kuantitas aktif 10 KG. Histori tanggal 11 November masih menunjukkan 8 KG. Cara baca audit adalah hubungan replacement dan timestamp koreksi. |
| 5. Closing | Import penutup `P11-CLOSE` untuk inbound pertama. Coba workbook mutasi biasa pasca-FINAL. | FINAL SHORT sah. Preview mutasi setelah FINAL ditolak. Closing menunjukkan penyelesaian administratif. |
| 6. Exception dan notification | Buka dashboard, exception, dan filter notifikasi keterlambatan. Ikuti tautan inbound. | Dua kategori pada satu inbound tetap satu inbound unik. Keterlambatan diberi basis penutupan. Kedua halaman menelusuri inbound yang sama. |
| 7. Histori dan KPI | Buka histori dan Supplier KPI. Tunjukkan backlog serta metrik fisik yang unavailable. | Penelusuran source memberi alasan pada angka dan nilai yang kosong. OTD-R, OTD-C dan S-LEAD membutuhkan waktu pengiriman fisik berwenang. |

## Demo 2 — Inventory reconciliation

| Langkah | Input dan tindakan | Hasil dan penjelasan untuk penguji |
|---|---|---|
| 1. STOCK | Import STOCK XLSX pada basis simulasi `phase11-browser`, cutoff 12 Desember 2026. | System quantity 10 dan available 7 untuk material contoh. QTY AKHIR menjadi saldo pembanding. |
| 2. COUNT | Import COUNT pada basis yang sama dan revisi STOCK yang sesuai. | Counted zero tampil 0. Baris belum dihitung tampil sebagai belum tersedia. |
| 3. Evidence | Pilih baris STOCK, unggah `uji-bukti.png`. Saat pending, tunggu READY lalu unduh. | HTTP 201 dan 202 dimungkinkan pada demo manual. Rehearsal browser membuktikan jalur 202, retry dan checksum. Bukti memperkuat keterlacakan berkas. |
| 4. Preview dan save | Pilih cutoff eligible, tinjau kedua source batch, lalu save. | Preview memperlihatkan pasangan yang sah. POST memakai pair fingerprint yang diterbitkan server. Satu pasangan dan versi aturan menghasilkan satu run. |
| 5. Histori | Buka run dari tautan detail. Jika sempat, masukkan STOCK revisi berikutnya lalu baca kembali run awal. | Run lama mempertahankan hasilnya dan menunjukkan status superseded bila relevan. |
| 6. Inventory KPI | Buka I-VAR dan I-COVER. | −5/+5 KG memberi net 0 KG, absolut 10 KG dan dua material berselisih. PCS terpisah. I-COVER menampilkan keterbatasan populasi. |
| 7. Audit dan lineage | Telusuri run pada audit. Buka kedua batch dan evidence yang berizin. | Penguji dapat mengikuti hasil menuju sumber STOCK dan COUNT. Asosiasi legacy yang belum dapat dibuktikan berstatus UNKNOWN. |

## Demo 3 — Security dan integritas data

| Langkah | Input dan tindakan | Hasil dan penjelasan untuk penguji |
|---|---|---|
| 1. Isolasi | Gunakan sesi UJI yang hanya ditugaskan ke gudang B. Buka referensi objek gudang A yang sebelumnya terlihat oleh role Warehouse yang sah. | Akses objek ditolak tanpa detail sumber atau konten. Pemeriksaan terjadi di backend. |
| 2. Duplikat | Ajukan workbook EXPECTED yang memuat key bisnis ganda sesuai manifest. | Preview INVALID. Pengguna dapat memperbaiki file sumber sebelum membuat komit baru. |
| 3. Preview stale | Pakai demo otomatis yang menyiapkan STOCK preview dan mengubah dependency relevan secara terkontrol. | Commit stale ditolak. Revalidasi menghasilkan revisi baru untuk ditinjau. Untuk demo manual, gunakan jalur revalidasi saat lingkungan menyajikan kondisi stale. |
| 4. Retry idempoten | Pakai bukti rehearsal dan log hasil uji replay. Runner mensimulasikan respons commit hilang setelah server menyimpan hasil. | Key yang sama mengembalikan hasil durable yang sama. Database tetap memiliki satu mutasi bisnis. |
| 5. Evidence access | Dengan aktor tanpa assignment gudang A, buka tautan bukti dari gudang A. | File privat ditolak. Pada akun authorized, hanya bukti READY yang tersedia dan checksum diverifikasi saat pembacaan. |

Catat nomor batch, inbound, cutoff, run, tanggal evaluasi, dan correlation ID yang perlu ditinjau. Untuk pertanyaan teknis gunakan [buku pembelaan arsitektur](SIRIS_ARCHITECTURE_DEFENSE.md), lalu dokumentasikan observasi pada [checklist UAT](SIRIS_UAT_CHECKLIST.md).

## Demo tambahan improvement v2.0

Gunakan kandidat dan fixture UJI yang tercantum dalam laporan Phase 15. Pakai sesi terpisah untuk setiap aktor dan akun pemeriksa independen pada langkah yang memerlukan keputusan. Untuk koreksi, buka pengajuan Purchasing atau Warehouse dan cocokkan data sebelum/sesudah, keputusan Management, serta versi sumber. Untuk barang rusak, mulai dari penerimaan Warehouse, catat komunikasi dan disposisi pada Purchasing, lalu periksa pelaksanaan serta verifikasi fisik pada Warehouse. Gunakan referensi retur sintetis untuk cabang RETURN. Untuk penugasan dan kebijakan KPI, perlihatkan sumber penugasan, bukti Purchasing, keputusan Management, dan versi kebijakan yang efektif.

Rekam hasil observasi pada daftar penerimaan stakeholder. Laporan Phase 15 mencatat skenario yang benar-benar dijalankan dan keterbatasan bukti teknis. [Laporan gate](../../development-docs/improvement/v2/FINAL_SYSTEM_GATE_REPORT.md) · [Checklist stakeholder](../../development-docs/improvement/v2/FINAL_STAKEHOLDER_ACCEPTANCE_CHECKLIST.md)
