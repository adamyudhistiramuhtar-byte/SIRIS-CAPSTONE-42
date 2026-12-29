# Alur final integrasi antar-role

Status seluruh alur **IMPLEMENTED_NOT_TESTED** pada kontrak UJI. Setiap pemanggilan berscope memakai sesi dan gudang yang sah. Link mengirim referensi yang memang dikembalikan API dan tidak memberi izin tambahan. Path API relatif ke `/api/v1`.

## A · Pengiriman pemasok dan referensi material

1. Purchasing membuka Monitoring Pengiriman dan mengimpor EXPECTED serta INITIAL/CHANGE melalui `/imports`. Preview, validasi, commit, histori dan sumber membentuk rencana dan perubahan janji yang dapat ditelusuri.
2. Warehouse membuka Barang Masuk dan mengimpor RECEIVING. Detail `/inbound/orders/:id` dan histori membedakan parsial, final, tanggal kebutuhan, pemesanan, janji dan penerimaan.
3. Purchasing meninjau penyimpangan akhir. Tautan dari detail order yang eligible membuka atau membuat `/purchasing/supplier-cases[/:id]`. PIC berwenang mencatat komunikasi eksternal, konfirmasi, bukti dan hasil. Reviewer yang sesuai jenis penyelesaian menilai secara independen.
4. Management melihat `/management/inbound`, metrik dan scorecard dengan proyeksi yang diizinkan. Production memakai `/materials/work-orders` dari referensi yang sah dan notifikasi WO terkait. Informasi WO tidak mengubah transaksi atau jadwal.

## B · Rekonsiliasi dan investigasi persediaan

1. Warehouse mengimpor STOCK dan COUNT pada basis cutoff yang dapat dibandingkan, memilih sumber melalui `/inventory/reconcile`, serta mengaitkan bukti privat dengan baris yang sah.
2. Preview menampilkan eligibility dan selisih per UOM. Commit menyimpan run berversi dengan fingerprint sumber. Dari `/inventory/history` Warehouse berizin membuka investigasi kasus selisih dan merekam alasan, bukti serta keputusan sesuai state.
3. Management melihat hasil run, kasus selisih dan metrik persediaan scoped dengan rujukan cutoff, material dan histori. Koreksi data jika diperlukan tetap melalui workflow D.

## C · Barang rusak, disposisi, retur dan verifikasi

1. Warehouse memilih penerimaan eligible dari detail order, mencatat kondisi, kuantitas/UOM, alasan dan bukti READY melalui `/damage-reports`. Kasus terkait menyediakan konteks bagi Purchasing berwenang.
2. Purchasing mencatat tindak lanjut supplier dan mengajukan disposisi RETURN, SEPARATE_STORAGE, REPLACEMENT atau ADDITION melalui keputusan berversi. Pengembalian membutuhkan referensi Erasoft serta jejak status dan bukti.
3. Warehouse mencatat pelaksanaan keputusan aktif, kemudian pemeriksa berbeda yang memiliki `damage.verify` mencatat verifikasi fisik. Untuk retur, transisi yang tersedia mengikuti urutan server, termasuk pengiriman dan konfirmasi Purchasing sebelum verifikasi fisik yang dipersyaratkan. Purchasing menutup retur saat status dan versi eligible.
4. Management dengan `damage.oversight.read` membuka detail dari daftar kasus atau shortcut dashboard. Proyeksi mencakup laporan, verifikasi, keputusan, retur, komunikasi dan bukti privat yang terasosiasi. Notifikasi verifikasi yang diproyeksikan sebagai ringkasan gudang menuju antrean kerusakan. Unggahan dan aksi fisik tetap di lane pelaksana.

## D · Koreksi berversi dan hasil review

1. Warehouse atau Purchasing memilih sumber yang dimiliki dalam domain masing-masing. Draf impor memakai pemulihan/validasi ulang. Jalur committed memilih versi aktif dan menyertakan basis/fingerprint server, preview pengganti, alasan, dan bukti sesuai kontrak.
2. Reviewer Management berizin membuka `/management/corrections/:id`, melihat before/after dan warning, lalu mengirim keputusan dengan versi dan alasan. Reviewer merupakan akun independen.
3. Pengaju membaca hasil dan status perhitungan ulang di detail koreksi. Histori sumber asli dan versi efektif dapat ditelusuri melalui halaman domain dan audit scoped.

## E · Evaluasi KPI dan penugasan

1. Management menelaah hasil pemasok berdasarkan periode, populasi, penyebut, bobot, target dan kebijakan efektif yang disediakan server.
2. Maker mengusulkan versi kebijakan dengan alasan. Checker yang berbeda dan berizin meninjau dan memberi keputusan serta alasan. Pengusul dan checker melihat notifikasi/versioned history sesuai peristiwa yang diproyeksikan.
3. Management membuat rekomendasi dari kasus yang sah atau temuan laporan tersimpan dan menugaskan Purchasing. PIC membuka tugas sendiri, mulai, melampirkan bukti READY dan mengirim hasil. Status, target dan flag terlambat menjadi indikator tindak lanjut.
4. Management reviewer independen melihat hasil dan bukti, memverifikasi atau mengembalikan untuk perbaikan. Halaman Purchasing menampilkan status serta histori keputusan yang sama. Scorecard historis tetap bertumpu pada versi efektif dan sumber yang dipilih server.

## F · Notifikasi dan keterlacakan

1. Aksi yang berhasil tersimpan menimbulkan event/outbox sesuai kebijakan backend. Inbox menerima proyeksi relevan per role, penerima, objek dan gudang. Kegagalan dan keterlambatan pengiriman tetap tercermin melalui status yang tersedia.
2. Pengguna membaca atau menandai notifikasi sendiri dan membuka tujuan yang diizinkan saat ini. Peringatan pengiriman tetap merupakan layar evaluasi inbound yang berbeda dari inbox pribadi. Pembacaan notifikasi merupakan tindakan terpisah dari status bisnis.
3. Aktivitas, koreksi, bukti, keputusan, run, sumber dan hasil dapat ditelusuri pada detail atau audit sesuai proyeksi. Reset kredensial memakai audit administratif dan pencabutan sesi. Penyegaran memakai perilaku existing dan penanda waktu sumber/muat.

[Traceability UI](FINAL_UI_UC_TRACEABILITY.md) · [Menu dan grant](FINAL_ROLE_MENU_MATRIX.md) · [Freeze API](BACKEND_API_FREEZE.md#freeze-final-phase-09r2) · [Matriks Phase 15](PHASE_15_TEST_MATRIX.md)
