# Investigasi rekonsiliasi UJI D01

**Hasil.** Dua pasangan asli mengembalikan `INELIGIBLE_BASIS` pada pemanggilan langsung resolver di transaksi read-only. Ketiga batch telah committed pada Gudang UJI Sukadanau, mode UJI, dan cutoff 30 September 2026 pukul 23.59.59 WIB dengan status SIMULATED. ID gudang berakhiran 000001 dan ID cutoff berakhiran 000101. Cutoff pada tiap sumber cocok dengan cutoff pada batch. Seluruh baris memiliki lineage scoped. Semua sumber dibuat oleh akun Warehouse yang sama. Sumber aktif tidak ditimpa selama investigasi.

| Sumber | Berkas dan isi persisten | Basis observasi persisten |
|---|---|---|
| SNP-AC7790 | `D01_01_STOCK.xlsx`, 10 saldo sistem. HBD1201 6067 KG dan HBD0802 1411 KG. | NULL |
| SNP-69D49A | `D01_02_COUNT.xlsx`, 8 baris terlanjur tersimpan sebagai STOCK. Staging memuat `is_counted` dan `system_quantity`. Angka HBD1201 6072 dan HBD0802 1406 adalah nilai hitung fisik paket. HCL0901 tersimpan sebagai saldo 0 pada batch ini. | NULL |
| SES-C03DF4 | `D01_02_COUNT.csv`, 8 observasi. HBD1201 6072 KG dan HBD0802 1406 KG. HCL0901 benar-benar belum dihitung. | NULL. Populasi hitung juga belum dideklarasikan. |

Basis waktu, waktu observasi efektif, referensi skenario, populasi, revisi, dan revisi saldo pasangan tidak tersimpan pada ketiga batch. Waktu unggah tercatat pada Desember dan berbeda dari waktu observasi. Nilai pada tabel cutoff menyatakan periode. Kesamaan periode saja belum membuktikan basis perbandingan.

## Predikat yang gagal

`resolveReconciliationPair()` memuat sumber committed pada gudang dan mode yang diminta. Pada kedua pasangan, pemeriksaan cutoff dan grain di `assertPairEligible()` lulus. `eligibleBasis()` memanggil `readInventoryBasis()`, yang mengembalikan null karena seluruh `metadata.inventory_basis` kosong. Predikat `!stockBasis || !countBasis` memicu `INELIGIBLE_BASIS` sebelum pembandingan vektor basis. Ketika basis tersedia, vektor harus cocok pada cutoff, tipe, skenario, populasi, observation time, dan revisi saldo yang dirujuk COUNT. [Resolver](../../apps/api/src/modules/reconciliation/reconciliation-pair.repository.ts)

Parser STOCK sebelumnya mengabaikan kolom tambahan, sehingga `is_counted` hilang saat workbook dengan kolom `system_quantity` masuk lewat jalur STOCK. Guard baru menolak header `is_counted` atau `physical_quantity` pada STOCK, termasuk alias COUNT. Saldo tanpa deklarasi tetap dapat diimpor untuk penelusuran, dengan eligibility rekonsiliasi mengikuti aturan existing. [Parser dan regresi](../../apps/api/src/modules/imports/tabular-source-adapter.ts) · [Tes PostgreSQL](../../tests/integration/tabular-import.postgres.test.ts)

## Koreksi resmi lewat aplikasi

1. Di **Impor Stok Sistem**, unggah `D01_01_STOCK.csv` dari paket V2. Pilih **30 Sep 2026**. Gunakan referensi sumber `D01_01_STOCK-BASIS-V1`.
2. Di **Impor Hasil Opname**, unggah `D01_02_COUNT.csv`. Pilih tanggal yang sama. Gunakan referensi `D01_02_COUNT-BASIS-V1`.
3. Buka **Pengaturan pencocokan stok** pada masing-masing form dan isi nilai berikut sesuai `SIRIS_PAKET_DEMO_UJI/REFERENSI_METADATA_INVENTORY.csv` dari paket V2.

| Isian | Stok sistem | Hasil opname |
|---|---|---|
| Skenario | PAKET-UJI-D01 | PAKET-UJI-D01 |
| Referensi populasi | POP-UJI-V1-D01 | POP-UJI-V1-D01 |
| Waktu efektif UTC | 2026-09-30T16:59:59Z | 2026-09-30T16:59:59Z |
| Revisi sumber | STOCK-D01-V1 | COUNT-D01-V1 |
| Revisi saldo stok | Kosong | STOCK-D01-V1 |

Waktu efektif pada V2 setara dengan 23.59.59 WIB. Server menyimpan deklarasi sebagai tipe `UJI_ALIGNED_ON_HAND`. Pada opname isi daftar populasi sembilan kode berikut.

```text
HBD1201, HBD0802, HCJ0101, HCB0204, HCD1001, HCL0901, HCP0301, HCB0206, HCD1002
```

4. Jalankan **Unggah untuk diperiksa → Periksa data → Simpan data UJI** pada masing-masing berkas. Buka **Rekonsiliasi Stok**, pilih periode D01 dan kedua sumber baru. Simpan hasil dari pratinjau yang baru. Aplikasi meneruskan `pair_fingerprint` saat menyimpan. Tiga batch lama tetap tersimpan.

## Hasil verifikasi

Salinan database demo memuat sumber asli dan tidak mengubah demo aktif. Reimpor lewat API resmi berhasil untuk 10 baris STOCK D01, 8 baris COUNT D01, dan 10 baris STOCK D04. Pratinjau D01 mengembalikan `ok=true` dan fingerprint. Penyimpanan mengembalikan HTTP 201 untuk run `RUN-95011B` pada salinan, dengan ID lengkap `a840e5fd-98ac-4887-9e2c-e9f2fe95011b`. UC-13 menampilkan run di Chrome dan UC-14 memilihnya untuk metrik. Dua material KG berselisih +5 dan −5, sehingga net **0 KG** dan absolut **10 KG**. Query SQL dan respons API menunjukkan HCL0901 `is_counted=false`, `physical_quantity=NULL`, dan `variance=NULL`. Cakupan I-COVER pada run adalah 7/9. D04 eksplisit mengembalikan `NO_COMPLETE_PAIR`. Pemilihan otomatis menampilkan D04 sebagai INCOMPLETE dan memakai D01. Tiga batch lama tetap committed dalam salinan.

Suite integrasi PostgreSQL lulus **82/82**, termasuk regression test penolakan opname pada jalur STOCK. API build, typecheck dan diff check lulus.
