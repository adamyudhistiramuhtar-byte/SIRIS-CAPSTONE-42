# Setup SIRIS UJI untuk anggota kelompok

Jalur ini memakai seed dan fixture sintetis dari Git. Gunakan satu database PostgreSQL lokal baru per anggota. Folder demo yang berisi ekstrak sumber dan lampiran tetap terpisah.

## 1. Siapkan aplikasi dan database

Dari root repository pada branch tim yang berisi perubahan UJI, jalankan `npm ci` dan `npm run build:contracts`. Siapkan PostgreSQL lokal dan role runtime serta migrasi mengikuti [panduan database](../database/README.md). Database tujuan harus khusus UJI.

Buat konfigurasi lokal dari [.env.example](../.env.example). Isi URL PostgreSQL lokal sendiri. Aktifkan `SIRIS_UJI_AUTH_ENABLED=true`, set `ALLOWED_ORIGIN=http://127.0.0.1:5181`, `SIRIS_SESSION_COOKIE_SECURE=false`, `SIRIS_SESSION_TTL_HOURS=8`, `SIRIS_UJI_IMPORT_MAX_BYTES=10485760`, dan `SIRIS_UJI_PREVIEW_TTL_SECONDS=3600`. Gunakan `PORT=3001`, `API_PREFIX=/api/v1`, dan path absolut privat untuk `PRIVATE_STORAGE_ROOT`. Hapus baris opsional yang ingin memakai nilai default. Buat direktori storage di mesin sendiri di luar folder publik.

Gunakan URL role migrasi yang sudah dimuat pada terminal lokal. Jalankan urutan berikut.

```sh
npm run db:migrate
psql -X "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 \
  -f database/seeds/001_initial_seed.sql \
  -f database/seeds/002_reference_masters_uji.sql \
  -f database/seeds/003_work_order_materials_uji.sql \
  -f database/seeds/004_reconciliation_demo_uji.sql
```

Runner menerapkan 001–023, termasuk [017 urutan commit](../database/migrations/017_reconciliation_commit_order.sql) dan [018 hak runtime](../database/migrations/018_reconciliation_commit_order_grants.sql). Seed membuat gudang, master sintetis, referensi WO dan periode demo 12 Desember 2026. Impor dan run tetap kosong saat pertama dibuka.

## 2. Buat akun UJI sendiri

Isi empat pasang username dan password UJI di konfigurasi lokal. Username diawali `uji_` dan unik untuk setiap role. Buat password acak minimal 12 karakter melalui password manager lokal. Jika memakai satu instance UJI bersama, pengelola memberikan login lewat kanal privat yang telah disepakati.

Aktifkan `SIRIS_UJI_SEED_ENABLED=true` selama menjalankan `npm run db:seed:uji-users`, kemudian set kembali ke `false`. Seeder tidak mencetak password. Seeder berjalan dengan role database yang memiliki izin pada tabel akun dan assignment.

## 3. Jalankan dan uji alur manual

Jalankan `npm run dev:api` pada terminal pertama. Pada terminal kedua, jalankan perintah berikut.

```sh
npm run dev --workspace=@siris/web -- --host 127.0.0.1 --port 5181 --strictPort
```

Buka [SIRIS UJI lokal](http://127.0.0.1:5181) dan pilih **Gudang Bahan Baku (UJI)**. Alamat ini menunjuk ke mesin yang membuka browser. Setiap anggota menjalankan aplikasi dan PostgreSQL UJI pada mesinnya sendiri.

| Akun dan menu | Berkas yang diunggah |
|---|---|
| Purchasing · Impor Pesanan Masuk | [expected.proposed-0.1.json](../database/fixtures/uji/expected.proposed-0.1.json) |
| Purchasing · Impor Jadwal Pemasok | [commitment.proposed-0.1.json](../database/fixtures/uji/commitment.proposed-0.1.json) |
| Warehouse · Impor Penerimaan | [receiving.proposed-0.1.json](../database/fixtures/uji/receiving.proposed-0.1.json) |
| Warehouse · Impor Stok Sistem | [stock.team-uji.json](../database/fixtures/uji/stock.team-uji.json) |
| Warehouse · Impor Hasil Opname | [count.team-uji.json](../database/fixtures/uji/count.team-uji.json) |

Pada setiap menu gunakan **Unggah untuk diperiksa → Periksa data → Simpan data UJI**. Tinjau warning yang muncul. Setelah STOCK dan COUNT tersimpan, buka **Rekonsiliasi Stok**, pilih **12 Des 2026**, lalu simpan pratinjau. `UJI-MAT-01` berselisih −5 KG, sedangkan `UJI-MAT-02` mempunyai status belum dihitung dan selisih NULL. Buka **Riwayat Rekonsiliasi** dan **Akurasi Stok** untuk membaca hasilnya.

Untuk regresi otomatis, gunakan `bash scripts/test-backend-release.sh opt-in`. Runner memakai database disposable sendiri. ACTUAL tetap nonaktif.
