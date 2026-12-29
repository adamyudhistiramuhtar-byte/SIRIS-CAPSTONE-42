# Phase 10 · Fondasi frontend SIRIS

**`IMPLEMENTED_NOT_TESTED` untuk UJI.** Scope perubahan adalah fondasi aplikasi Vue 3 dan TypeScript yang berada di `apps/web/src`, serta dokumen. Status pengujian **NOT RUN**. Phase 11 menunggu instruksi eksplisit.

## Baseline dan kontrak

- Branch `development`, HEAD `b245d69cd00e59d070c9dc13a27eb202a93b4643`. Fingerprint 291 path `d90d27c9e386ee9e823a5c6a6296c78d9f4c9845135129469dc70f47737250ff` cocok sebelum dan sesudah pekerjaan. Phase 09 tetap `BACKEND_PASSED` untuk artefak backend UJI ini. [Gate 09](BACKEND_GATE_REPORT.md#keputusan-final-backend-uji)
- Ketiga sumber identitas adalah [freeze API](BACKEND_API_FREEZE.md#freeze-final-uji), [93 metode/jalur dan hash sumber](BACKEND_CONTRACT.json) serta [skema UJI](DATABASE_SCHEMA_FREEZE.json). Phase 10 memakai jalur yang relevan untuk fondasi dan mempertahankan URL serta endpoint UC lama. Implementasi 24 UC mengikuti [traceability](TRACEABILITY_24_UC.md) dan fase domain yang ditetapkan.
- [ERD](ERD_UJI.md) menampilkan 66 tabel dan seluruh 176 FK dalam kelompok domain. [Class diagram](CLASS_DIAGRAM_UJI.md) menggunakan kelas, interface dan kontrak aktual. Inventaris berasal dari DDL beku, dengan hitungan 242 PK/FK yang cocok dengan restore v2. Verifikasi atribut secara independen terhadap katalog PostgreSQL belum dilakukan.

## Audit statis dan implementasi

Aplikasi awal sudah memiliki Vue Router, layout responsif, login cookie, klien API, komponen/token, dan halaman UC lama. Menu dan sebagian navigasi masih memakai matriks peran lokal. Beranda mengambil beberapa ringkasan legacy secara terpisah. Kotak masuk lama khusus inbound W/P dan belum memakai event inbox empat peran. Fondasi sekarang merender menu dan halaman dengan izin scoped backend, memakai dashboard resmi dan menambah entry point untuk inbox lintas peran serta area Administrasi.

| Area | Berkas relatif ke `apps/web/src` | Implementasi |
| --- | --- | --- |
| Sesi | `main.ts`, `pages/LoginPage.vue`, `shared/session/session-context.ts` | Role, assignment, mode dan waktu kedaluwarsa dari server. Login tetap satu halaman. Restore sesi saat membuka aplikasi, validasi ulang saat tab terlihat, saat operasi mengembalikan 403 dan saat TTL teramati. Logout hanya dikonfirmasi setelah respons sukses atau sesi sudah berakhir. Scope change menggugurkan permintaan izin lama. |
| Router dan shell | `router/index.ts`, `router/access-guard.ts`, `shared/access/{access-matrix,navigation}.ts`, `layouts/AppShell.vue` | Menu dan deep link memakai policy halaman serta izin gudang/mode aktif. Role ditetapkan server. Guard mengendalikan navigasi dan tampilan. Server tetap memeriksa otorisasi tiap request. Scope key mengisolasi halaman, filter, dialog dan toast. Sidebar, header, pemilih gudang desktop/mobile, fokus judul, profil dan tautan inbox memakai layout yang sudah ada. |
| Kontrak dan tampilan | `shared/api/{client,phase10-contracts}.ts`, `shared/composables/useScopedCursorList.ts`, `shared/display/{business,format}.ts` | DTO proyeksi sesuai handler beku, metadata error terstruktur, cookie/CSRF, JSON/multipart, 204, cancel, korelasi dan PATCH. Cursor opaque diteruskan dengan filter terakhir dan scope aktif. Default waktu bisnis WIB, kuantitas decimal memakai formatter exact yang sudah tersedia, nilai null terpisah dari nol. |
| Dashboard | `pages/HomePage.vue`, `pages/inbound/SupplierMetricsPage.vue`, `pages/inventory/InventoryMetricsPage.vue` | Beranda bertipe peran, tanggal sumber/refresh, kartu KPI dari server beserta denominator, prioritas dari antrean, grafik inbound pada Beranda, drilldown yang tersedia dan pintasan di bagian bawah. Drilldown metrik meneruskan konteks gudang dan periode. Production memakai referensi WO read-only. |
| Inbox dan audit | `pages/NotificationsPage.vue`, `pages/AuditEventsPage.vue` | Inbox empat peran mengikuti recipient scope, status baca, tanggal delivery, jumlah tertunda/gagal, filter dan pagination. Penandaan baca terpisah dari tindakan bisnis. Event operasional terbuka sesuai grant. Tombol penelusuran lineage audit tetap untuk Warehouse sesuai handler beku. |
| Administrasi | `pages/AdministrationPage.vue`, `pages/AdministrationDirectoryPage.vue` | Sub-area Management menampilkan grant administratif gudang aktif. Daftar akun dan riwayat administratif membaca API yang berbeda dengan izin masing-masing. Pembuatan akun, reset, perubahan role/izin/scope dan alur KPI menunggu Phase 13. |
| Komponen bersama | `components/patterns/{ContentState,TableSection,BusinessDateFilters,EvidenceDetails,ChangeComparison,WorkflowTimeline}.vue`, `pages/inventory/EvidenceArchivePage.vue` | Status loading/error/stale/ketersediaan/denial, tabel berjudul dan pagination dari server, filter tanggal WIB dan reset, detail bukti yang hanya menawarkan unduh saat READY dan diberi akses. Pola perbandingan dan timeline berisi data yang diberikan halaman pemanggil pada fase domain. Token, tombol, label dan error formulir, upload dan konfirmasi lama digunakan kembali. |

## Route dan menu UJI

| Peran | Navigasi yang terhubung di Phase 10 | Route domain berikutnya |
| --- | --- | --- |
| Semua peran | `/` untuk dashboard, `/notifications` ketika `notification.own.read`, `/audit` ketika `audit.operational.read`. | Deep link inbox saat ini mencakup tujuan yang sudah tersedia. Tautan kasus/koreksi/rekomendasi menunggu halaman terkait. |
| Warehouse | Barang Masuk `/inbound/import-receiving`, `/inbound/exceptions`, `/inbound/notices`, `/inbound/history`. Rekonsiliasi Stok `/inventory/import-stock`, `/inventory/import-count`, `/inventory/evidence`, `/inventory/reconcile`, `/inventory/history`, `/inventory/metrics`. | Phase 11 mencakup katalog, mutasi, investigasi, kerusakan, verifikasi dan koreksi Warehouse. |
| Purchasing | Monitoring Pengiriman `/inbound/import-reference`, `/inbound/import-commitment`, `/inbound/exceptions`, `/inbound/notices`, `/inbound/history`. Evaluasi Pemasok `/inbound/metrics`. Referensi `/materials/work-orders`. | Phase 12 mencakup koreksi Purchasing, kasus supplier, disposisi, retur dan rekomendasi. |
| Management | Monitoring Persediaan `/inventory/history`, `/inventory/metrics`. Evaluasi KPI Pemasok `/inbound/metrics`. `/management/administration` memerlukan minimal satu grant administratif. `/management/administration/accounts` memerlukan `account.manage`. `/management/administration/audit` memerlukan `audit.admin.read`. Semua syarat berlaku pada gudang UJI aktif dan proyeksi `ADMINISTRATIVE`. | Phase 13 mencakup alur review, KPI, scorecard, rekomendasi, laporan dan mutasi administrasi. Izin maker/checker dan koreksi tetap terpisah dari grant administratif. |
| Production | `/materials/work-orders` ketika `work_order.read`, ditambah dashboard WO, inbox dan audit yang diproyeksikan server. | Fitur koordinasi FR-50 tetap bersyarat. |

Route `/login`, `/akses-ditolak` dan penanganan 404 tetap tersedia sesuai konteks. `/inbound/notices` tetap jalur notifikasi inbound lama. UC-16 tetap dalam proses impor. Menu hanya menampilkan halaman yang terpasang.

## Pemetaan request

| Tujuan | Method dan jalur di bawah `/api/v1` | Kontrak |
| --- | --- | --- |
| Masuk, restore, keluar | `POST /auth/login`, `GET /auth/session`, `POST /auth/logout` | Kredensial hanya saat login. Actor diperoleh dari `AuthSessionResponse`. Logout memakai cookie dan CSRF, menerima 204 tanpa body. |
| Izin | `GET /auth/permissions` | `warehouse_id` dan `mode=UJI`. Proyeksi `PermissionsDto` diikat pada gudang aktif dan dibersihkan saat scope berubah. |
| Dashboard | `GET /dashboard` | `warehouse_id`, `mode=UJI`, tanggal opsional `from` dan `to` untuk WIB. Backend memakai akhir hari inklusif pada kalender dan batas timestamp awal hari berikutnya yang eksklusif. |
| Inbox | `GET /notifications`, `POST /notifications/:id/read` | Filter `read`, `limit`, cursor opaque. Mutasi menyertakan scope dalam query dan CSRF. Endpoint tersebut menetapkan status baca secara idempoten di server dan tidak meminta header idempotensi. Kesalahan outcome ambigu diikuti pemeriksaan ulang status. |
| Administrasi | `GET /management/accounts`, `GET /management/audit` | Cursor scoped, hasil akun atau audit tersanitasi dari server. Mutasi versi dan grant tetap mengikuti kontrak Phase 13. |
| Workflow lama | Endpoint yang sudah dipakai UI sesuai manifest, termasuk impor, rekonsiliasi dan evidence | Header `Idempotency-Key` yang sudah diterapkan tetap mengikuti submission dan payload asal. Client meneruskan `expected_version` serta fingerprint apa adanya saat dikirim pemanggil, dan tidak mengulang mutasi atau mengganti key secara otomatis. |

## Verifikasi dan handoff

- Pemeriksaan memakai source, manifest, hash worktree, route, DTO, DDL dan diff. Tidak ada aplikasi, test runner, build, lint, typecheck, browser, network request runtime, migrasi, seed atau benchmark yang dijalankan. Berkas tes lama dipertahankan. Fixture tes UI yang mengasumsikan izin lokal atau endpoint dashboard lama perlu diselaraskan dengan kontrak pada Phase 15.
- Acceptance Phase 15 yang perlu dibuktikan mencakup login/logout/restore empat peran, scope change saat request berjalan, sesi dicabut, direct link 403/404, admin/audit grant terpisah, tanggal WIB dan drilldown, inbox scoped/mark-read, serta navigasi keyboard/responsif. Jalur rekomendasi, koreksi, disposisi, antrean investigasi, provisioning dan KPI UI menunggu fase yang ditetapkan.
- ACTUAL, stakeholder UAT dan produksi tetap belum disahkan. Dua high dan 13 moderate pada tooling dev/CI tetap tercatat di [laporan keamanan](DEPENDENCY_SECURITY_REPORT.md#audit-registry-final-dan-disposisi-risiko). Phase 11–15 belum dimulai.
