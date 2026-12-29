# Keputusan RBAC v2.0 — empat role

W = Warehouse, P = Purchasing, M = Management, R = Production. Matriks ini mengunci target UJI dari Bagian A. Hak tambahan memerlukan capability eksplisit, assignment gudang/mode dan izin pada objek akhir. Alias M(Admin) hanya menunjukkan subset hak pada akun M. Nama capability yang ditulis di bawah adalah rancangan. [Acuan v2.0](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#5-target-rbac-empat-role-satu-fungsi-admin-bersyarat>)

| Domain / kewenangan | W | P | M | R |
| --- | --- | --- | --- | --- |
| Dashboard, laporan dan KPI | Stok, count, receipt, akurasi dan ringkasan milik domain | Supplier/inbound, KPI supplier dan scorecard effective | Agregat domain dalam scope, KPI inventory/supplier, preview/export laporan aman sesuai izin | Referensi WO yang tersedia dan freshness |
| EXPECTED & COMMITMENT | Baca terkait | Impor, validasi, commit, baca | Ringkasan serta before/after yang diperlukan untuk UC-17 berizin | Minimal melalui WO linked jika cakupan disahkan |
| RECEIVING/inspeksi | Impor, validasi, commit, catat inspeksi yang sah | Baca receipt terkait | Ringkasan dan review UC-17 berizin | Minimal melalui WO terkait jika sah |
| Exception dan history | Baca sumber, tindakan dan bukti W | Baca dan tindakan kasus supplier | Monitoring scoped | Status terbatas yang relevan terhadap WO |
| STOCK, COUNT, master/movement, sumber WO | Impor dan baca sumber sesuai kontrak yang tersedia | Baca referensi WO | Ringkasan terbatas | Baca referensi WO saja |
| Rekonsiliasi, investigasi dan evidence | Preview/save, investigasi, evidence dan verifikasi yang diperbolehkan | Disclosure case hanya bila relevan dan diizinkan | Read monitoring/ringkasan scoped | Tertutup |
| UC-17 koreksi berversi | Ajukan/baca/batalkan permintaan terbuka domain W | Ajukan/baca/batalkan permintaan terbuka domain P | `revision.approve` membaca bukti yang diperlukan dan approve/reject | Tertutup |
| UC-18 report damage | Buat, baca dan update sah sebelum disposisi | Baca kasus terkait | Ringkasan, detail read-only dengan `damage.oversight.read` | Tertutup |
| UC-19 supplier case | Baca dan serahkan/verifikasi bukti fisik sesuai kewenangan | Kelola kasus, komunikasikan di luar web, ajukan resolusi | Monitoring, verifikasi evaluasi/nonfisik dengan izin | Status WO minimum bila terkait |
| UC-20 disposisi dan UC-21 retur | Eksekusi fisik, bukti dan verifikasi fisik terkait | Putuskan disposisi, versi, qty/reference/status retur | Pengawasan detail dan bukti terkait dengan `damage.oversight.read` | Tertutup |
| UC-22 rekomendasi | Akses tugas relevan bila disetujui | Baca penugasan sendiri, respons dan bukti | Buat/assign dan review resolusi sesuai separation | Hanya informasi koordinasi WO yang diizinkan |
| UC-23 KPI policy | Tertutup | Baca policy effective/ringkasan | `kpi.config.propose` atau `kpi.config.approve` sesuai kewenangan dan berbeda ID | Tertutup |
| UC-24 verifikasi barang rusak | `damage.verify` setelah keputusan dan pelaksanaan sah | Baca hasil dan lanjutkan tindak lanjut kewenangan P | Hasil scoped, detail dengan `damage.oversight.read` | Tertutup |
| Notifikasi dan audit | Inbox/mark milik sendiri dan audit domain scoped | Inbox/mark milik sendiri dan audit domain scoped | Inbox sendiri, audit operational scoped, administratif hanya dengan izin | Inbox sendiri untuk WO relevan, audit own/WO scoped |
| Administrasi akun, permission, assignment dan audit privat | Tertutup | Tertutup | `account.manage`, `scope.manage`, `admin.audit.read` per aksi. Controlled bootstrap dan lifecycle. | Tertutup |

## Aturan otorisasi dan separation of duties

1. Sesi cookie, CSRF mutasi dan aktivasi mode diperiksa dari server. Query final memakai kondisi role/capability, actor, warehouse, mode dan policy objek. Scope diterapkan sebelum pagination, hitung, aggregate, replay, report/export, evidence, event, link dan delivery. Stale/revoked atau resource asing memakai 401/403/404/409 sesuai kontrak. DTO diberi proyeksi minimal per aksi.
2. UC-17 menerima W/P sesuai domain kepemilikan sumber dan validasi lock versi. M dengan `revision.approve` menilai field/evidence tertentu, dengan `reviewer_id != submitter_id` sekalipun user berganti role. Revalidasi dan apply dijalankan server secara atomik setelah keputusan sah. Tidak ada direct edit record sumber oleh M.
3. UC-18 menyimpan kondisi/bukti. UC-20 menyimpan keputusan P. UC-24 memerlukan decision version, bukti execution, W dengan hak verify dan batas kuantitas/UOM. Sepakati self-verification menurut SOP. UC-21 menautkan verifikasi UC-24 bila berasal dari damage. UC-19 menentukan verifikator sesuai jenis bukti. UC-22 menugaskan P, memeriksa separation terhadap pengaju resolusi, dan memakai M kedua bila SOP melarang issuer memverifikasi.
4. UC-23 mensyaratkan dua user ID M berbeda dengan capability yang tepat, scope dan policy version. Pending bila checker berwenang belum tersedia. Pengesahan KPI tidak diperoleh dari izin administrasi akun.
5. Administrasi M memerlukan grant eksplisit. Bootstrap oleh mekanisme owner terkontrol, tanpa register publik, grant otomatis seluruh M, self-escalation, perluasan scope sendiri atau removal admin terakhir. Perubahan role/assignment/permission/password dan disable mencabut sesi serta menghentikan akses event. Supplier pihak eksternal. R hanya referensi WO dan permintaan informasi conditional tanpa edit domain bisnis.

## Konflik yang perlu ditutup Phase 01

| Bukti aktual | Keputusan target |
| --- | --- |
| `UserRole`/login dan Vue role matrix berisi empat role. Worktree `AccountRole`, grants dan `025` juga mendefinisikan `SYSTEM_ADMIN`; `account-access.ts` mensyaratkan capability admin tersebut. | Reuse `users`, `user_warehouses`, `auth_sessions` dan revocation. Ganti jalur role kelima dengan permission subset M dalam draft yang belum terdaftar, setelah review lineage. Jika ditemukan akun legacy riil, lakukan inventaris/mapping terotorisasi tanpa otomatis memberikan akses atau menghapus account/audit. |
| `auth.middleware.ts` menyimpan `useCaseRoleMap`. UC-05 W/P, UC-15 W. `permissions.ts` bersifat ceiling. | Pisahkan izin nyata dari ceiling role, gunakan assignment/permission scoped per objek dan query. Perluasan M/R/P mengikuti target di atas. |
| `/corrections` membaca permintaan owner. Guard review/apply mengembalikan `APPROVAL_REQUIRED`. | Tambah reviewer query/projection berbeda yang memerlukan grant M dan current scope. Tidak melemahkan owner scope atau menjadikan guard sementara sebagai penerimaan UC-17. |

[Auth middleware](../../../apps/api/src/auth/auth.middleware.ts) · [Permission draft](../../../apps/api/src/auth/permissions.ts) · [Account primitive](../../../apps/api/src/auth/account-access.ts) · [Correction service](../../../apps/api/src/modules/corrections/corrections.service.ts) · [Gate RBAC](BACKEND_GATE_TEST_MATRIX.md)

## Otorisasi bukti dan koreksi Phase 09R

Semua route berikut memeriksa sesi dan gudang aktif serta `mode=UJI`. Pemeriksaan dilakukan pada server. Workflow memakai permission existing.

| Operasi | Role dan permission | Batas objek |
| --- | --- | --- |
| Basis koreksi committed | Purchasing, aturan pemilik domain EXPECTED/COMMITMENT | Batch sendiri, committed, baris yang tepat dan versi target inbound masih berlaku. |
| Review koreksi | Management dengan grant `revision.approve` | Reviewer berbeda akun dari pengaju dan memiliki scope aktif. |
| Unggah/pilih bukti kasus | Purchasing dengan `case.supplier_follow_up` | Owner atau assignee untuk kasus inbound. Kasus damage terbuka untuk Purchasing scoped selama belum ditugaskan, lalu dibatasi ke assignee. Draft terlihat oleh pengunggah. |
| Lampirkan bukti disposisi dan retur | Purchasing dengan `supplier.disposition.decide` atau `supplier.return.manage` | Permission mutasi dan penanggung jawab kasus diperiksa di dalam transaksi. Bukti dari kasus damage yang sama atau dari receipt lama yang terkait langsung, dengan state READY. |
| Unggah/pilih bukti penugasan | Purchasing dengan `recommendation.respond` | Assignee tugas. Unggah ketika `IN_PROGRESS`, lalu lampirkan ke aksi hasil. |
| Baca bukti kasus untuk review | Warehouse fisik dengan `supplier.case.verify_physical`, Management evaluasi dengan `supplier.case.verify_evaluation`, atau Warehouse dengan `damage.verify` pada damage | Bukti dilepas ke lane review yang relevan setelah tautan aksi tersimpan. Eksekusi/verifikasi fisik tetap memakai bukti receipt terkait melalui jalur Warehouse. |
| Baca bukti hasil tugas | Management dengan grant `recommendation.verify` | Reviewer berbeda dari issuer dan assignee. Hanya bukti yang sudah ditautkan pada aksi penyerahan hasil. |
| UC-11 dan UC-24 | Warehouse sesuai permission existing | Endpoint evidence umum tetap terbatas pada Warehouse. Purchasing dapat membaca hasil verifikasi damage melalui proyeksi workflow yang sah. |
| Production | Akses referensi WO read-only sesuai scope existing | Route bukti workflow dan basis koreksi committed tertutup. |

`PENDING_FINALIZE` dan `FAILED` dapat dilihat pada proyeksi draft owner yang sah. Lampiran dan unduhan hanya menerima READY. Bukti dari gudang, mode, kasus atau penugasan lain ditolak. [Kontrak Phase 09R](BACKEND_API_FREEZE.md#freeze-final-phase-09r)

## Otorisasi Management Phase 09R2

| Operasi | Izin Management | Batas objek |
| --- | --- | --- |
| Detail read-only dan tautan laporan/case DAMAGE | `damage.oversight.read` didelegasikan per gudang UJI melalui mekanisme grant existing. Role trigger membatasi assignment ke Management. | Gudang aktif, sesi aktif, ID laporan yang diminta dan hubungan ke kasus DAMAGE pada scope yang sama. Proyeksi ringkasan tetap tersedia sesuai kontrak sebelumnya. |
| Metadata dan unduhan bukti privat kasus DAMAGE | `damage.oversight.read` | Bukti READY dan sudah tertaut ke aksi/kasus/laporan/verifikasi/retur yang tepat. Target upload khusus kasus itu atau receipt asalnya. Download memeriksa ulang izin sebelum pengiriman. |
| Lookup versi dan reset kredensial | `account.reset` dan otoritas reset target | Scope yang diminta harus mencakup target dan operator harus mempunyai otoritas di seluruh assignment target. Jika target Management punya grant, operator harus memiliki grant terkait di gudang yang sama. Reset user non-Management yang memiliki grant membutuhkan `permission.manage` sesuai policy existing. Self-reset dilarang pada jalur administrasi ini. |
| Baca alasan usulan dan keputusan KPI | Role Management dengan scope gudang aktif | Versi kebijakan dan keputusan pada scope UJI yang sama. |
| Usulkan atau putuskan versi KPI | `kpi.config.propose` atau `kpi.config.approve` sesuai aksi | Checker berbeda dari maker. Versi, state dan aturan target/bobot/efektivitas diverifikasi server. |

Grant pengawasan hanya dipakai pada proyeksi dan jalur baca bukti. Hak verifikasi fisik, eksekusi, keputusan disposisi dan retur tetap mengikuti lane Warehouse atau Purchasing masing-masing. Reset tidak menambah akses daftar akun, role atau grant. [Kontrak Phase 09R2](BACKEND_API_FREEZE.md#freeze-final-phase-09r2)
