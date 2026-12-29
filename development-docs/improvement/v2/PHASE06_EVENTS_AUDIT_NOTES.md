# Phase 06 — Event committed, inbox empat role dan audit scoped

Status `IMPLEMENTED_NOT_TESTED`. Implementasi UJI memakai outbox 027, commit trigger 028, referensi workflow 035 serta draft 036 untuk rekonsiliasi, delivery dan pemeriksaan penerima. [Spesifikasi v2.0](<../../../SIRIS_Improvement_Backend_First_Phase_Prompts (2).md#phase-06--integrasi-empat-role-event-notifikasi-dan-audit>)

| Event | Penerima dan referensi minimal |
| --- | --- |
| EXPECTED/COMMITMENT committed | W untuk inbound di gudang terkait; R hanya jika ada WO yang menautkan inbound secara eksplisit. ID untuk R menunjuk referensi WO, tanpa ID impor. |
| RECEIVING committed | Pemilik import W, pemilik sumber EXPECTED P apabila ada marker final terkait, M menerima ringkasan scope untuk commit dengan final. |
| Reconciliation committed | W pembuat run dan M scoped, dengan run ID dan proyeksi histori yang terotorisasi. |
| Koreksi | W/P pengaju dan M dengan grant revision scoped. Status job dibaca terpisah dari status pesan. |
| Kasus dan damage | PIC/owner sesuai issue dan sumber. Keputusan disposisi menyasar W terkait; laporan pelaksanaan menyasar W berizin verifikasi. Outcome fisik tersedia bagi P terkait dan M ringkasan. Lane review supplier menentukan grant `verify_physical` atau `verify_evaluation`. |
| Rekomendasi | P yang ditugaskan, M pemberi tugas atau verifier scoped. |
| Akun | M dengan `account.manage` pada scope event. Isi credential, keputusan pribadi dan role di luar scope tidak diikutkan. |

Worker opsional `SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED=true` menunggu server UJI dan skema 036. Claim memakai `FOR UPDATE SKIP LOCKED` dengan token dan lease. Inbox insert, jejak attempt dan penyelesaian outbox atomik. Konflik dedup diselesaikan memakai event+recipient sebagai primary key. Worker retry dengan backoff terbatas, lalu `DEAD_LETTER`. Termination menyelesaikan pekerjaan yang sedang berjalan. Worker, API dan DB tidak dijalankan selama implementasi fase.

`GET /api/v1/notifications` memerlukan role dan assignment, menampilkan inbox sendiri, filter read/unread, hitungan unread/pending/failed yang eligible, waktu delivery/refresh, serta waktu efektif koreksi jika ada. Target dan penerima dihitung ulang setiap baca. `POST /api/v1/notifications/:id/read` memakai CSRF, transaksi scoped, penanda pertama yang immutable untuk replay aksi, dan audit aman. Rute lama `/inbound/notifications` tetap menjadi proyeksi notice inbound. Refresh manual dan polling adalah perilaku UJI; angka latency dan klaim realtime memerlukan pengukuran.

`GET /api/v1/audit/events` menambah filter actor, module, tipe/ID case, correction, recommendation, serta lookup bukti COUNT/receipt. Role, assignment, filter referensi dan periode WIB diterapkan sebelum limit. R memiliki audit own/WO minimal, P memiliki audit own dan event relevan sesuai referensi, M mempunyai proyeksi operational scoped. Audit administratif tetap memerlukan izin tersendiri. Return dan verifikasi bergantung pada audit subjek kasus, sedangkan rekomendasi dan run punya target outbox sendiri.

Phase 07 mengambil status antrean dan freshness agar dashboard membedakan sumber kosong, pending dan output efektif. Phase 09 memeriksa transaksi rollback, replay, worker bersamaan, lease kedaluwarsa, dead-letter, scope/revocation antara delivery dan read, target Production, ownership, CSRF, urutan cursor dan audit admin. Ukur propagation dari timestamp audit/outbox committed ke penciptaan inbox per event, perlakukan cadence impor sebagai ukuran terpisah. Semua pengujian, build/lint/typecheck, DB, migrasi, seed, browser dan runtime `NOT RUN`.
