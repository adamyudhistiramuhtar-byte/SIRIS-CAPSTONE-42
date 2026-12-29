# Rencana screenshot Phase 15

**Inventaris rencana Phase 14.** Tangkapan Phase 15 dan keterbatasannya dicatat di [FINAL_SCREENSHOT_INDEX.md](FINAL_SCREENSHOT_INDEX.md). Ambil bukti dari sesi UJI nyata. Gunakan fixture dan akun uji yang disetujui serta builder seed terisolasi. Simpan ID skenario, role/grant, label gudang, route, keadaan, viewport, waktu dan korelasi yang aman. Redaksi verifier, password, token, header sesi, data personal dan konten bukti privat. Gunakan rujukan berkas hasil di laporan pengujian. Screenshot mendokumentasikan output dan tidak menggantikan bukti status API/DB atau pengujian keyboard.

## Daftar tangkapan per halaman

Gunakan contoh viewport desktop 1440×900, tablet 768×1024 dan ponsel 390×844 untuk pemeriksaan responsif. Prioritaskan ketiga ukuran pada Login, dashboard, sidebar, tabel lebar, form impor, detail dengan bukti dan dialog. Pada route dengan `:id?`, ambil daftar serta detail. Pada route dinamis lain, ganti token dengan ID fixture aktual. Role tambahan dicantumkan saat tampilan/permission berbeda.

| ID | Route sumber | Role | Tampilan atau keadaan yang ditangkap | Keadaan saat ini |
| --- | --- | --- | --- | --- |
| S-01 | `/login` | Pra-login | Form kosong, kredensial ditolak, sesi berakhir | NOT RUN |
| S-02 | `/` | Warehouse, Purchasing, Management, Production | Dashboard tiap role, hasil kosong, data usang, hasil dengan tindakan | NOT RUN |
| S-03 | `/akses-ditolak` | Warehouse, Purchasing, Management, Production | Akses terlarang per role | NOT RUN |
| S-04 | `/inbound/import-reference` | Purchasing | Pilih berkas, preview valid/invalid, warning, commit, recovery | NOT RUN |
| S-05 | `/inbound/import-commitment` | Purchasing | Janji awal dan perubahan, warning, commit | NOT RUN |
| S-06 | `/inbound/import-receiving` | Warehouse | Preview parsial/final, invalid, commit | NOT RUN |
| S-07 | `/inbound/exceptions` | Warehouse, Purchasing | Terlambat, jumlah kurang/lebih, data tidak sebanding | NOT RUN |
| S-08 | `/inbound/notices` | Warehouse, Purchasing | Peringatan, kosong, histori tujuan | NOT RUN |
| S-09 | `/materials/work-orders` | Purchasing, Production | Referensi WO terkait, kosong dan kondisi tanpa sumber | NOT RUN |
| S-10 | `/inbound/history` | Warehouse, Purchasing | Riwayat tiga event, filter tanggal pesanan, lineage | NOT RUN |
| S-11 | `/inbound/metrics` | Purchasing, Management | Metrik eligible, penyebut kosong, link scorecard | NOT RUN |
| S-12 | `/inventory/import-stock` | Warehouse | Preview, valid/invalid, hasil snapshot dan batch pengganti | NOT RUN |
| S-13 | `/inventory/import-count` | Warehouse | Nol fisik, tidak dihitung, commit | NOT RUN |
| S-14 | `/inventory/evidence` | Warehouse | Unggah, wajib format, finalisasi, bukti siap/gagal | NOT RUN |
| S-15 | `/inventory/reconcile` | Warehouse | Pasangan sah/tidak sah, stale, simpan run | NOT RUN |
| S-16 | `/inventory/history` | Warehouse, Management | Daftar, rincian run, baris selisih, revisi dan bukti scoped | NOT RUN |
| S-17 | `/inventory/metrics` | Warehouse, Management | Populasi, UOM berbeda dan penyebut kosong | NOT RUN |
| S-18 | `/inventory/materials` | Warehouse | Daftar, kosong, halaman lanjut | NOT RUN |
| S-19 | `/inventory/materials/:id` | Warehouse | Detail dengan data, tanggal yang tidak tersedia | NOT RUN |
| S-20 | `/inventory/movements` | Warehouse | Daftar keluar, tujuan kosong, pagination | NOT RUN |
| S-21 | `/inbound/orders` | Warehouse, Purchasing | Hasil filter, kembali dari detail, order tanpa tanggal | NOT RUN |
| S-22 | `/inbound/orders/:id` | Warehouse, Purchasing | Detail, penerimaan, inspeksi, tautan per role | NOT RUN |
| S-23 | `/supplier-cases/:id` | Warehouse | Kasus peninjauan fisik dan hasil | NOT RUN |
| S-24 | `/inventory/discrepancy-cases` | Warehouse | Daftar filter, kosong, rujukan run | NOT RUN |
| S-25 | `/inventory/discrepancy-cases/new` | Warehouse | Buka kasus, konflik kasus duplikat | NOT RUN |
| S-26 | `/inventory/discrepancy-cases/:id` | Warehouse | Histori, aksi, hasil keputusan | NOT RUN |
| S-27 | `/damage-reports` | Warehouse | Daftar kerusakan, laporan menunggu keputusan | NOT RUN |
| S-28 | `/damage-reports/new` | Warehouse | Form, bukti wajib, laporan berhasil | NOT RUN |
| S-29 | `/damage-reports/:id` | Warehouse | Detail, revisi, histori | NOT RUN |
| S-30 | `/damage-reports/verification` | Warehouse | Antrean pelaksanaan dan menunggu pemeriksa | NOT RUN |
| S-31 | `/damage-reports/verification/:id` | Warehouse | Pelaksanaan, review independen, hasil dikembalikan/terverifikasi | NOT RUN |
| S-32 | `/corrections` | Warehouse | Daftar, filter, histori status | NOT RUN |
| S-33 | `/corrections/new` | Warehouse | Draf, before/after, alasan dan pengajuan | NOT RUN |
| S-34 | `/corrections/:id` | Warehouse | Menunggu, diterima/ditolak, batal yang sah | NOT RUN |
| S-35 | `/purchasing/supplier-cases` | Purchasing | Antrean scoped, hasil parsial, tanpa kecocokan | NOT RUN |
| S-36 | `/purchasing/supplier-cases/:id` | Purchasing | Komunikasi, bukti, pengajuan dan hasil evaluasi | NOT RUN |
| S-37 | `/purchasing/supplier-cases/new` | Purchasing | Kasus baru, referensi tak eligible | NOT RUN |
| S-38 | `/purchasing/damage-reports` | Purchasing | Laporan menunggu disposisi dan halaman parsial | NOT RUN |
| S-39 | `/purchasing/damage-reports/:id` | Purchasing | Empat opsi kontrak, pengajuan sah, hasil verifikasi | NOT RUN |
| S-40 | `/purchasing/returns` | Purchasing | Retur terbuka, belum memiliki referensi, ditutup | NOT RUN |
| S-41 | `/purchasing/returns/:id` | Purchasing | Registrasi, kirim, konfirmasi, verifikasi dan selesai | NOT RUN |
| S-42 | `/purchasing/suppliers` | Purchasing | Identitas dan kasus nama/kontak kosong | NOT RUN |
| S-43 | `/purchasing/scorecards` | Purchasing | Skor tersedia, metrik tidak tersedia | NOT RUN |
| S-44 | `/purchasing/recommendations` | Purchasing | Daftar sendiri, lewat target | NOT RUN |
| S-45 | `/purchasing/recommendations/:id` | Purchasing | Mulai, submit bukti, dikembalikan/selesai | NOT RUN |
| S-46 | `/purchasing/corrections` | Purchasing | Riwayat, status pengajuan | NOT RUN |
| S-47 | `/purchasing/corrections/new` | Purchasing | Basis server, before/after, konflik stale | NOT RUN |
| S-48 | `/purchasing/corrections/:id` | Purchasing | Menunggu, keputusan, versi efektif | NOT RUN |
| S-49 | `/materials/coordination` | Production | Informasi ketersediaan FR-50 | NOT RUN |
| S-50 | `/audit` | Warehouse, Purchasing, Management, Production | Antrean, filter, detail dan lineage scoped | NOT RUN |
| S-51 | `/notifications` | Warehouse, Purchasing, Management, Production | Unread/read, tertunda, tautan sah, target tak tersedia | NOT RUN |
| S-52 | `/management/inbound` | Management | Ringkasan, filter, pesanan final, data tidak sebanding | NOT RUN |
| S-53 | `/management/discrepancies/:id?` | Management | Daftar, detail selisih, status dan run | NOT RUN |
| S-54 | `/management/scorecards` | Management | Skor di bawah target, data tidak cukup | NOT RUN |
| S-55 | `/management/kpi-policies/:id?` | Management | Form usulan, menunggu, keputusan, kebijakan historis | NOT RUN |
| S-56 | `/management/corrections` | Management | Antrean review, filter dan kosong | NOT RUN |
| S-57 | `/management/corrections/:id` | Management | Review before/after, warning, stale dan keputusan | NOT RUN |
| S-58 | `/management/cases/:id?` | Management | Antrean, kasus detail, keputusan, bukti dan retur | NOT RUN |
| S-59 | `/management/recommendations/:id?` | Management | Daftar, form, tugas terlambat, review, revisi/selesai | NOT RUN |
| S-60 | `/management/reports/:id?` | Management | Filter, preview, stale, simpan dan ekspor | NOT RUN |
| S-61 | `/management/administration` | Management | Management biasa ditolak, reset-only, stale/berhasil tanpa rahasia | NOT RUN |
| S-62 | `/management/administration/accounts` | Management | Daftar, form akun, grant, revocation | NOT RUN |
| S-63 | `/management/administration/audit` | Management | Riwayat administrasi, lookup reset, kosong | NOT RUN |
| S-64 | `/:pathMatch(.*)*` | Warehouse, Purchasing, Management, Production | Alamat salah pada sesi aktif | NOT RUN |

## Tangkapan lintas halaman

| ID | Keadaan lintas halaman | Status |
| --- | --- | --- |
| S-65 | Drawer mobile buka/tutup dan urutan fokus, sidebar desktop ciut, menu akun dan pergantian gudang yang sah | NOT RUN |
| S-66 | Modal konfirmasi, fokus awal, pembatalan, aksi selesai, dan hasil tidak diketahui yang dapat dipulihkan | NOT RUN |
| S-67 | Warehouse mencatat receipt dan damage, Purchasing mencatat keputusan, Warehouse melaksanakan serta memverifikasi, Management memantau histori/bukti | NOT RUN |
| S-68 | Koreksi Warehouse/Purchasing, keputusan Management independen, recompute, dan riwayat sumber yang tetap dapat ditelusuri | NOT RUN |
| S-69 | Penugasan Management, hasil Purchasing dengan bukti READY, review independen, tugas selesai atau dikembalikan | NOT RUN |
| S-70 | Perubahan KPI oleh maker, notifikasi checker, keputusan dan detail history serta scorecard periode yang relevan | NOT RUN |
| S-71 | Pergantian scope saat request tertunda, URL lintas scope, penolakan unduhan, dan izin dicabut; layar tanpa informasi yang bocor | NOT RUN |
| S-72 | Formulir error/empty/loading, error jaringan dan stale-preview, navigasi keyboard, perbesaran teks serta overflow tabel | NOT RUN |

[Inventaris halaman](FINAL_FRONTEND_PAGE_INVENTORY.md) · [Matriks pengujian](PHASE_15_TEST_MATRIX.md)
