# Alur final integrasi antar-role

SIRIS mendampingi Erasoft dalam pemantauan dan penanganan pengecualian. Acuan pembanding adalah referensi transaksi, dokumen dan hasil hitung yang tersedia bagi tim. Tabel ini merangkum asumsi desain dan manfaat yang diharapkan. Tidak ada klaim tentang fitur yang tidak dimiliki Erasoft atau hasil operasional mitra.

| Masalah dan proses acuan | Masukan | Perbaikan dan aturan SIRIS | Keluaran dan tindakan pengguna | Manfaat yang diharapkan | Skenario terukur UJI |
| --- | --- | --- | --- | --- | --- |
| A · Jadwal berubah saat pesanan, janji dan penerimaan dibaca terpisah | Pesanan, riwayat janji, kuantitas, waktu dan referensi fisik | Cocokkan penerimaan final positif dengan janji terakhir sebelum kedatangan dalam waktu WIB | Purchasing menelusuri pesanan terlambat atau berbeda jumlah, lalu membuka kasus pemasok | Memisahkan keterlambatan fisik dari penutupan administrasi | Unduh dan impor tiga contoh CSV secara berurutan. Untuk dua baris pada 4 Februari 2026, ketepatan terhadap kebutuhan dan janji masing-masing 50%, selisih jumlah 50%, rata-rata waktu tunggu 2 hari |
| A · Kebutuhan produksi sulit ditelusuri dari catatan material | Referensi WO dan tautan pesanan yang sah | Tampilkan asal material, batasi gudang dan bedakan referensi dari kuantitas eksplisit | Production membuka detail material dan mengecek sumber terkait | Menghindari perkiraan kebutuhan tanpa dasar | Tanpa sumber kuantitas, risiko tidak tersedia. Satu referensi terhubung dapat ditelusuri tanpa memberikan hak impor |
| B · Saldo dan hitung fisik dibandingkan pada waktu berbeda | Saldo akhir, hasil hitung per satuan, waktu acuan, bukti | Validasi pasangan dan simpan hasil berversi. Bedakan nol dari belum dihitung | Warehouse meninjau selisih dan menetapkan penanggung jawab | Membedakan kelengkapan hitung dari kecocokan stok | Pada contoh seluruh item dihitung tetapi berbeda, cakupan 100% dan kecocokan 0%. Satu waktu acuan belum cukup untuk mengukur pengulangan |
| C · Laporan kerusakan dan tindak lanjut dicatat terpisah | Penerimaan, jumlah, kondisi, bukti dan keputusan | Kaitkan laporan dengan satu keputusan aktif dan verifikasi fisik independen | Purchasing memilih tindak lanjut, Warehouse mencatat pelaksanaan, pemeriksa lain meninjau hasil | Mencegah penutupan sebelum pelaksanaan terbukti | Uji retur, simpan terpisah, penggantian dan tambahan jumlah. Tolak pemeriksaan sendiri dan bukti yang belum siap |
| D · Perubahan dokumen menyulitkan pelacakan versi | Sumber lama, pengganti, alasan dan bukti | Bandingkan versi dan peringatan, wajibkan peninjau lain, hitung ulang setelah persetujuan | Management menilai perubahan, pengaju memeriksa status dan melengkapi pasangan | Menjaga histori dan memperjelas pekerjaan yang gagal | Pastikan versi lama tetap terbaca. Jika pasangan stok tetap hilang, percobaan kelima menghasilkan status gagal dengan alasan |
| E · Penilaian periode berbeda perlu dasar yang konsisten | Periode, populasi, target dan bobot kebijakan | Terapkan kebijakan yang berlaku dan pisahkan pengusul dari pemeriksa | Management meninjau nilai, penyebut dan laporan tersimpan sebelum menugaskan Purchasing | Menjelaskan perubahan penilaian dan tanggung jawab | Gunakan dua akun untuk meninjau kebijakan, buka kembali laporan, serahkan bukti tugas lalu periksa hasil |
| F · Informasi kasus tersebar di beberapa catatan | Peristiwa transaksi, gudang, penerima dan status pekerjaan | Kirim melalui antrean persisten, cek cakupan saat membaca dan simpan jejak audit | Penerima membuka kasus dari kotak masuk dan menandai sudah dibaca | Mengurangi pemberitahuan ganda dan memudahkan penelusuran | Jalankan dua pekerja setelah masa sewa berakhir. Pastikan satu notifikasi per penerima dan kegagalan permanen tercatat |

Bukti otomatis tersedia di `tests/integration/phase-v2.postgres.test.ts`, `apps/web/tests/phase15-workflow-evidence.mjs` dan `apps/web/tests/phase15-route-evidence.mjs`. Data UJI dipisahkan dari ACTUAL. Setiap pemanggilan berscope memakai sesi dan gudang yang sah. Link mengirim referensi yang memang dikembalikan API dan tidak memberi izin tambahan. Path API relatif ke `/api/v1`.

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

Traceability UI · Menu dan grant · [Freeze API](BACKEND_API_FREEZE.md#freeze-final-phase-09r2) · Matriks Phase 15
