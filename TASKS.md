# Backlog dan draf GitHub Issues

[TERVERIFIKASI: b459f1e, KNOWN_ISSUES.md, TESTING.md] Bukti masalah dan cara reproduksi tersedia di [daftar temuan](KNOWN_ISSUES.md) dan [prosedur T0–T7](TESTING.md). [ASUMSI] Prioritas, urutan, pemilik dan estimasi berikut merupakan rekomendasi untuk dua anggota aktif. Tabel ini memuat urutan awal. Lihat [GitHub Issues](https://github.com/RifkyTirta16/ZakatChain/issues) untuk status terbaru. Panduan mencegah duplikasi ada di [HANDOVER.md](HANDOVER.md).

## Urutan kerja paralel

Angka adalah poin kompleksitas relatif, tanpa janji durasi. S = 2 untuk lingkup terbatas, M = 3 untuk beberapa komponen atau simulasi, L = 5 untuk integrasi atau risiko tinggi. Anggota sebelah menjadi reviewer. Satu kartu aktif per orang. Koordinasikan perubahan berkas bersama lebih dulu. Dependensi eksplisit menentukan kapan kartu boleh dimulai. Gelombang adalah saran urutan, jadi ambil kartu independen saat menunggu akses.

| Gelombang | Milestone | Anggota A | Anggota B | Poin per orang |
|---|---|---|---|---:|
| 1 | M1 | AU1 · Pulihkan pengujian sesi dan MFA | CH1 · Triase Critical pada perkakas kontrak | 5 |
| 2 | M1 | BE1 · Buktikan penyelesaian pembayaran tepat sekali | FE1 · Pulihkan suite navigasi dan status UI | 5 |
| 3 | M1 | SE1 · Tutup risiko paket API | SE2 · Validasi dependensi browser dan router | 3 |
| 4 | M1 | BE2 · Uji integrasi API dengan sesi sebenarnya | QA1 · Pisahkan kegagalan review bukti, RPC dan agregat | 5 |
| 5 | M1 | OP1 · Amankan konfigurasi CLI dan demo terhadap salah target | QA2 · Jalankan suite API dan UI di CI | 3 |
| 6 | M2 | DB1 · Latih pemulihan database, kunci dan bukti | CH2 · Validasi replay, pencabutan dan hak signer | 5 |
| 7 | M2 | AU2 · Uji email, kontak dan pemulihan MFA di staging | SE3 · Buktikan privasi Storage dan kompatibilitas arsip | 3 |
| 8 | M3 | DB2 · Telusuri sumber dan selisih data wilayah | FE2 · Perbaiki lebar halaman transparansi pada HP | 3 |
| 9 | M3 | DOC1 · Selaraskan panduan setup dengan basis Git tim | OP2 · Tetapkan pemeriksaan kesiapan dan pemantauan | 2 |
| 10 | M3 | OP3 · Latih rilis dan rollback terisolasi | DOC2 · Latih demo tim dan petakan modul berisiko | 3 |

**Beban masing-masing** — 10 kartu, 37 poin, empat L, lima M, satu S. M1 21 poin, M2 8 poin dan M3 8 poin per anggota. Pengembang utama tidak memegang kartu maupun persetujuan rutin. A menangani dua investigasi Critical pada auth dan pembayaran. B menangani Critical tooling, pengujian integrasi, tanggung jawab CI dan validasi chain. Saat pekerjaan provider tertahan, dahulukan DB2, FE2 atau DOC1 sesuai dependensi.

## Format kartu

Gunakan judul tiap bagian sebagai judul issue, sisanya sebagai isi. Tambahkan label area, prioritas, milestone dan assignee setelah identitas diverifikasi. Jika cakupan sudah masuk PR aktif, pindahkan rincian terkait sebagai checklist pada kartu PR setelah izin. Pertahankan ID yang sama.

**D0 berlaku pada setiap kartu.** Perubahan terbatas pada lingkup yang disetujui, izin sensitif tercatat, hasil tes relevan dan selisih terhadap baseline dilampirkan, tidak ada regresi baru, dokumentasi dan memori diperbarui, reviewer lain menyetujui, perubahan masuk basis bersama sesuai izin. Bila kriteria membutuhkan layanan yang belum diizinkan, tandai terblokir. Jangan menganggap simulasi sebagai pemenuhan kriteria staging. Path adalah titik tinjau, bukan izin menyunting seluruh berkas.

### [AU1] Pulihkan pengujian sesi dan MFA

Authentication & Authorization · `area:auth` · `priority:critical` · M1 · Anggota A · To Do

- **Masalah** — T1 gagal pada tujuh kasus login, pendaftaran dan middleware.
- **Prioritas** — Critical. **Kompleksitas** — L (5 poin).
- **Lokasi** — `backend/blockchain/tests/auth.test.ts`, `backend/blockchain/middleware/auth.ts`, `backend/blockchain/utils/authSession.ts`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Bandingkan kontrak sesi dengan fixture. Buat akun sintetis valid, tunggu middleware dan uji sesi kedaluwarsa, role berubah serta tiket MFA.
- **Acceptance criteria** — Tujuh kasus lulus, sesi dicabut ditolak dan tiket MFA tidak memberi akses API privat.
- **Pengujian** — T1 terarah auth, phaseTwo dan supabaseAuth. Periksa 401 dan 403.
- **Definition of Done** — D0 dan syarat berikut. Matriks sesi dan hasil sebelum/sesudah tersedia.

### [CH1] Triase Critical pada perkakas kontrak

Blockchain Development · `area:chain` · `priority:critical` · M1 · Anggota B · To Do

- **Masalah** — T4 melaporkan cross-spawn Critical dan 18 High pada pohon lengkap.
- **Prioritas** — Critical. **Kompleksitas** — L (5 poin).
- **Lokasi** — `blockchain/package.json`, `blockchain/package-lock.json`, `blockchain/test/ZakatVerify.test.cjs`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Periksa cakupan PR #13 dan riwayat #12. Telusuri jalur paket pada runner. Setelah izin, pilih pembaruan minimum dengan versi compiler tetap.
- **Acceptance criteria** — Critical tertutup, High dinilai per advisory, perubahan ABI atau compiler tidak terjadi tanpa keputusan tersendiri.
- **Pengujian** — T4 blockchain, npm explain cross-spawn, T3 dari instalasi bersih.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan diff lockfile dan laporan 27 kasus. Catat risiko sisa pada PR terkait.

### [BE1] Buktikan penyelesaian pembayaran tepat sekali

Backend Development · `area:backend` · `priority:critical` · M1 · Anggota A · Backlog

- **Masalah** — Enam kasus T1 merah, termasuk callback DOKU dan event ganda.
- **Prioritas** — Critical. **Kompleksitas** — L (5 poin).
- **Lokasi** — `backend/blockchain/tests/paymentWebhook.test.ts`, `backend/blockchain/controllers/paymentController.ts`, `backend/blockchain/utils/paymentSettlement.ts`, `backend/blockchain/utils/doku.ts`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Rekonstruksi fixture bertanda tangan dengan data uji. Bedakan kontrak berubah dari regresi. Perubahan logika keuangan perlu keputusan terpisah.
- **Acceptance criteria** — Semua enam lulus. Event duplikat, jumlah berbeda dan sesi final tidak menggandakan saldo atau audit. Callback tidak sah ditolak.
- **Pengujian** — T1 paymentWebhook dan paymentIntegrity. Bandingkan event, donasi dan saldo sebelum/sesudah dalam SQLite uji.
- **Definition of Done** — D0 dan syarat berikut. Tabel transisi dan bukti idempotensi dilampirkan tanpa isi callback.

### [FE1] Pulihkan suite navigasi dan status UI

Frontend Development · `area:frontend` · `priority:high` · M1 · Anggota B · Backlog

- **Masalah** — T2 gagal kompilasi sebelum pengujian akses.
- **Prioritas** — High. **Kompleksitas** — L (5 poin).
- **Lokasi** — `frontend/tests/rbacAndStatus.test.ts`, `frontend/src/components/ui/badgeStatus.ts`, `frontend/src/components/layout/navConfig.ts`, `frontend/src/MainApp.tsx`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Petakan assertion lama ke pemetaan badge yang tersedia. Periksa setiap role dan deep link terhadap katalog API. Jangan tambahkan util status duplikat.
- **Acceptance criteria** — Empat berkas tes dijalankan. Rute anonim, role salah dan badge penolakan/pencabutan sesuai izin dan status server.
- **Pengujian** — T2 penuh dan T5 untuk deep link dengan tiap peran.
- **Definition of Done** — D0 dan syarat berikut. Sertakan jumlah tes yang dijalankan dan tabel rute per peran.

### [SE1] Tutup risiko paket API

Security · `area:security` · `priority:high` · M1 · Anggota A · Backlog

- **Masalah** — T4 menemukan tiga High dan satu Moderate tanpa dev.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `backend/package.json`, `backend/package-lock.json`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Periksa apakah PR #1 atau #13 mencakup paket yang sama. Petakan pemakai langsung, perbarui terarah setelah izin, uji binding SQLite dan ethers.
- **Acceptance criteria** — Setiap advisory punya status, versi dan bukti. Tidak ada High runtime terbuka tanpa keputusan risiko tertulis.
- **Pengujian** — T4 backend, npm ci, T1, T5. Bandingkan baseline untuk suite yang masih ditangani.
- **Definition of Done** — D0 dan syarat berikut. Laporkan hasil npm explain dan jalur rollback lockfile.

### [SE2] Validasi dependensi browser dan router

Security · `area:security` · `priority:high` · M1 · Anggota B · Backlog

- **Masalah** — Empat High tanpa dev di T4, pembaruan mungkin beririsan dengan PR #13.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `frontend/package.json`, `frontend/package-lock.json`, `frontend/src/MainApp.tsx`.
- **Dependensi** — FE1.
- **Langkah** — Gunakan checklist frontend pada #13 bila cocok. Telusuri router, viem dan ws. Perbarui minimum setelah izin. Koordinasikan satu pemilik PR.
- **Acceptance criteria** — Risiko setiap advisory terpetakan, tidak ada High runtime tanpa keputusan tertulis, redirect dan build tetap berjalan.
- **Pengujian** — T4 frontend, T2 dan T5 dengan login, logout dan deep link.
- **Definition of Done** — D0 dan syarat berikut. Catat versi, perubahan ukuran bundle dan verifikasi rute.

### [BE2] Uji integrasi API dengan sesi sebenarnya

Backend Development · `area:backend` · `priority:high` · M1 · Anggota A · Backlog

- **Masalah** — Sepuluh kasus integrasi T1 gagal saat menggabungkan login, role, upload dan donasi.
- **Prioritas** — High. **Kompleksitas** — L (5 poin).
- **Lokasi** — `backend/blockchain/tests/apiIntegration.test.ts`, `backend/blockchain/routes/authRoutes.ts`, `backend/blockchain/routes/transactionRoutes.ts`.
- **Dependensi** — AU1, BE1, SE1.
- **Langkah** — Gunakan cookie per akun, selesaikan MFA uji, login ulang setelah perubahan peran. Periksa ulang fixture multipart dan status per endpoint.
- **Acceptance criteria** — Sepuluh kasus lulus tanpa melewati middleware. USER tidak dapat membaca bukti maupun histori orang lain.
- **Pengujian** — T1 apiIntegration, T5 serta T7 donor dan draf.
- **Definition of Done** — D0 dan syarat berikut. Tabel kasus positif dan penolakan lintas akun lengkap.

### [QA1] Pisahkan kegagalan review bukti, RPC dan agregat

Testing & Quality Assurance · `area:qa` · `priority:high` · M1 · Anggota B · Backlog

- **Masalah** — Tiga kasus T1 tidak memenuhi harapan lama.
- **Prioritas** — High. **Kompleksitas** — L (5 poin).
- **Lokasi** — `backend/blockchain/tests/endpoints.test.ts`, `backend/blockchain/controllers/proofController.ts`, `backend/blockchain/controllers/explorerController.ts`, `backend/blockchain/controllers/reconciliationController.ts`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Siapkan bukti valid dan tidak tersedia. Simulasikan RPC putus. Buat dataset dengan status campuran dan hitung total yang diharapkan manual.
- **Acceptance criteria** — Tiga kasus lulus dengan alasan terdokumentasi. Bukti tidak cocok ditolak, kegagalan RPC dibedakan dari hash tidak ditemukan, agregat sesuai definisi tiap modul.
- **Pengujian** — T1 endpoints dan phaseOne. Bandingkan T7 audit dengan hasil kueri fixture.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan tabel status, saldo dan jejak audit tersensor.

### [OP1] Amankan konfigurasi CLI dan demo terhadap salah target

Deployment · `area:deployment` · `priority:high` · M1 · Anggota A · Backlog

- **Masalah** — Sebagian guard dan path dievaluasi sebelum pemuatan konfigurasi. Seed dapat menghubungi node.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `backend/blockchain/index.ts`, `backend/blockchain/middleware/upload.ts`, `backend/blockchain/seed_demo.ts`, `backend/blockchain/sync_local_chain.ts`, `backend/blockchain/seed_poverty.ts`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Buat matriks sumber konfigurasi proses dan dotenv. Uji guard tanpa menulis. Ajukan perubahan minimal untuk pemilihan target eksplisit dan urutan inisialisasi.
- **Acceptance criteria** — Path API, upload dan CLI konsisten. Target produksi atau ambigu ditolak untuk demo dan replay. Tidak ada koneksi RPC tanpa pilihan eksplisit.
- **Pengujian** — T0 dan T5 di dua lokasi sementara. Simulasikan produksi tanpa akses jaringan atau data nyata.
- **Definition of Done** — D0 dan syarat berikut. Sertakan hasil per kombinasi konfigurasi dan panduan perintah aman.

### [QA2] Jalankan suite API dan UI di CI

Testing & Quality Assurance · `area:qa` · `priority:high` · M1 · Anggota B · Backlog

- **Masalah** — CI dapat hijau saat T1 dan T2 gagal.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `.github/workflows/ci.yml`, `backend/package.json`, `frontend/package.json`.
- **Dependensi** — BE2, QA1, FE1, SE2, CH1.
- **Langkah** — Setelah suite lulus, gunakan Node 24, isolasi SQLite dan provider, jalankan npm test pada kedua job. Pertahankan tes kontrak.
- **Acceptance criteria** — Tiga job menguji paket masing-masing tanpa secret. Kegagalan tes menentukan status job.
- **Pengujian** — T0–T3. Tinjau log satu run PR setelah izin publikasi dan bukti kegagalan terdeteksi di simulasi.
- **Definition of Done** — D0 dan syarat berikut. Tautkan hasil CI aktual atau pertahankan status tertunda.

### [DB1] Latih pemulihan database, kunci dan bukti

Database Management · `area:database` · `priority:high` · M2 · Anggota A · Backlog

- **Masalah** — T6 baru memulihkan SQLite demo. Enkripsi, WAL dan objek berada di lokasi terpisah.
- **Prioritas** — High. **Kompleksitas** — L (5 poin).
- **Lokasi** — `backend/blockchain/models/db.ts`, `backend/blockchain/utils/proofStorage.ts`, `backend/blockchain/utils/recordIntegrity.ts`, `TESTING.md`.
- **Dependensi** — OP1.
- **Langkah** — Sepakati sasaran durasi dan batas kehilangan. Ambil snapshot terkoordinasi, pulihkan ke target baru, jalankan init dua kali, periksa manifest dan draf.
- **Acceptance criteria** — Integritas ok, FK nol, jumlah baris, hash, kepemilikan dan keterbacaan cocok. Waktu dan kehilangan tercatat.
- **Pengujian** — T6 dilanjutkan T7 draf dan audit. Simulasikan kunci salah serta berkas hilang pada salinan.
- **Definition of Done** — D0 dan syarat berikut. Anggota B dapat mengulang runbook tanpa akses data produksi.

### [CH2] Validasi replay, pencabutan dan hak signer

Blockchain Development · `area:chain` · `priority:high` · M2 · Anggota B · Backlog

- **Masalah** — Node bisa aktif walau replay gagal. Registrar tidak dapat mencabut dan pemegang kunci aktif belum diketahui.
- **Prioritas** — High. **Kompleksitas** — L (5 poin).
- **Lokasi** — `blockchain/hardhat.config.cjs`, `blockchain/contracts/ZakatVerify.sol`, `backend/blockchain/sync_local_chain.ts`, `backend/blockchain/utils/web3.ts`, `backend/blockchain/controllers/transactionController.ts`.
- **Dependensi** — OP1, CH1, QA1.
- **Langkah** — Petakan owner, registrar dan Admin. Uji simulasi timeout, duplikat, receipt tertunda serta pemulihan. Pisahkan usulan perubahan hook dari keputusan governance.
- **Acceptance criteria** — Kegagalan replay terlihat. Hash dicabut tidak aktif kembali. Ada prosedur pencabutan oleh pihak berwenang tanpa berbagi kunci owner.
- **Pengujian** — T3, T7 chain pada RPC simulasi. Uji dengan node dan DB sekali pakai hanya sesudah izin deploy.
- **Definition of Done** — D0 dan syarat berikut. Bukti matriks hak, kecocokan ABI dan kondisi berhenti sebelum retry disetujui.

### [AU2] Uji email, kontak dan pemulihan MFA di staging

Authentication & Authorization · `area:auth` · `priority:high` · M2 · Anggota A · Backlog

- **Masalah** — Simulasi belum membuktikan pengiriman, redirect atau pemulihan saat faktor hilang.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `backend/blockchain/controllers/recoveryController.ts`, `backend/blockchain/controllers/mfaController.ts`, `backend/confirmSignup.html`, `backend/resetPassword.html`.
- **Dependensi** — AU1, BE2. Wajib ada akses dan izin staging khusus.
- **Langkah** — Cek akun uji, domain, SMTP dan URL yang diizinkan. Setelah izin uji konfirmasi, reset, dua role wajib MFA dan alur kehilangan kedua faktor bersama dua petugas.
- **Acceptance criteria** — Email uji diterima di alamat yang disetujui, tautan salah ditolak, sesi lama gugur, MFA tetap berlaku, kontak tidak menentukan role.
- **Pengujian** — T1 phaseTwo, supabaseAuth, profile dan T7 auth. Jangan mencantumkan tautan atau kode.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan hasil tersensor dan prosedur pemulihan disetujui. Tanpa akses staging tetap tertunda.

### [SE3] Buktikan privasi Storage dan kompatibilitas arsip

Security · `area:security` · `priority:high` · M2 · Anggota B · Backlog

- **Masalah** — Kebijakan bucket aktif dan kegagalan parsial belum diperiksa langsung.
- **Prioritas** — High. **Kompleksitas** — M (3 poin).
- **Lokasi** — `backend/blockchain/utils/proofStorage.ts`, `backend/blockchain/controllers/proofController.ts`, `backend/blockchain/tests/proofStorage.test.ts`.
- **Dependensi** — DB1, BE2. Wajib ada akses dan izin staging khusus.
- **Langkah** — Periksa kebijakan bucket staging berizin, gunakan lampiran sintetis, bandingkan akses lewat backend dan akses langsung, simulasikan kegagalan penyimpanan.
- **Acceptance criteria** — Anonim dan USER tidak membaca bukti, staf sah bisa mengakses via API. Hash diperiksa, arsip lokal terbaca dan daftar objek yatim dapat diperiksa tanpa penghapusan.
- **Pengujian** — T1 proofStorage dan upload, T7 bukti dengan file lokal dan staging.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan hasil per peran dan latihan kembali ke penyimpanan lokal. Tanpa izin tetap tertunda.

### [DB2] Telusuri sumber dan selisih data wilayah

Database Management · `area:database` · `priority:medium` · M3 · Anggota A · Backlog

- **Masalah** — Cakupan BPS parsial, selisih 430 jiwa dan skor lama masih simulasi.
- **Prioritas** — Medium. **Kompleksitas** — M (3 poin).
- **Lokasi** — `backend/blockchain/data/poverty_provinces_38.json`, `backend/blockchain/data/poverty_cities.json`, `backend/blockchain/seed_poverty.ts`, `backend/blockchain/controllers/mappingController.ts`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Buat daftar periode, tautan publikasi, satuan dan kode per baris. Telusuri selisih tanpa menyesuaikan total sepihak. Uji impor di DB baru.
- **Acceptance criteria** — 552 baris unik punya status sumber. Wilayah belum terverifikasi dan penyebab yang belum diketahui ditandai. Tidak ada penjumlahan lintas tingkat.
- **Pengujian** — T1 povertyMapping, T7 peta dan hitung ulang dua total secara independen.
- **Definition of Done** — D0 dan syarat berikut. Simpan tabel cakupan, catatan selisih dan batas penggunaan untuk presentasi.

### [FE2] Perbaiki lebar halaman transparansi pada HP

Frontend Development · `area:frontend` · `priority:medium` · M3 · Anggota B · Backlog

- **Masalah** — T5 mengukur dokumen selebar 485 px pada viewport 360–412 px.
- **Prioritas** — Medium. **Kompleksitas** — M (3 poin).
- **Lokasi** — `frontend/src/pages/public/PublicTransparencyPage.tsx`, `DESIGN.md`.
- **Dependensi** — FE1.
- **Langkah** — Ukur container grid, grafik dan elemen teks. Koreksi batas lebar komponen terkait tanpa menyembunyikan konten.
- **Acceptance criteria** — Lebar halaman tidak melebihi viewport. Label, tooltip, ekspor dan navigasi tetap terjangkau.
- **Pengujian** — T2, T5 pada 360, 390, 412 dan 1366 px, dengan data ada dan kosong.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan ukuran dan tangkapan layar sebelum/sesudah tanpa data pribadi.

### [DOC1] Selaraskan panduan setup dengan basis Git tim

Documentation · `area:docs` · `priority:medium` · M3 · Anggota A · Backlog

- **Masalah** — Contoh konfigurasi tersedia di basis publikasi. Setup dari clone baru dan pengecualian ignore perlu diuji oleh rekan.
- **Prioritas** — Medium. **Kompleksitas** — S (2 poin).
- **Lokasi** — `README.md`, `HANDOVER.md`, `.gitignore`, `backend/.gitignore`, `blockchain/.gitignore`, `backend/.env.example`, `frontend/.env.example`, `blockchain/.env.example`.
- **Dependensi** — Tidak ada kartu pendahulu.
- **Langkah** — Konfirmasi SHA bersama sesuai HANDOVER.md. Periksa pengecualian ignore hanya untuk contoh aman. Ulangi setup dari checkout terpilih.
- **Acceptance criteria** — Semua contoh ikut checkout, konfigurasi aktif tetap diabaikan. Tidak ada penghapusan dari cleanup ikut dipublikasikan tanpa keputusan.
- **Pengujian** — git ls-files, git check-ignore untuk file privat, T0 dan T5 dengan contoh kosong.
- **Definition of Done** — D0 dan syarat berikut. Catat SHA basis dan hasil anggota kedua mengikuti README.

### [OP2] Tetapkan pemeriksaan kesiapan dan pemantauan

Deployment · `area:deployment` · `priority:medium` · M3 · Anggota B · Backlog

- **Masalah** — Health dangkal dan koordinasi antrean bersifat lokal per proses.
- **Prioritas** — Medium. **Kompleksitas** — S (2 poin).
- **Lokasi** — `backend/blockchain/index.ts`, `backend/blockchain/middleware/rateLimit.ts`, `backend/blockchain/utils/web3.ts`, `frontend/vite.config.ts`.
- **Dependensi** — OP1, QA2.
- **Langkah** — Susun runbook satu proses, proxy TLS, origin, disk, antrean pending, callback, kegagalan Storage dan alarm. Tetapkan batas sebelum uji.
- **Acceptance criteria** — Petugas membedakan proses hidup dan layanan siap, menentukan kondisi berhenti, serta dapat merespons alarm tanpa melihat PII.
- **Pengujian** — T5 dan T7 operasi dengan dependensi simulasi tidak tersedia serta restart.
- **Definition of Done** — D0 dan syarat berikut. Dokumentasikan ambang, pemilik alarm, hasil simulasi dan prosedur rollback.

### [OP3] Latih rilis dan rollback terisolasi

Deployment · `area:deployment` · `priority:medium` · M3 · Anggota A · Backlog

- **Masalah** — Belum ada bukti pemasangan ulang, kapasitas atau rollback lintas komponen.
- **Prioritas** — Medium. **Kompleksitas** — M (3 poin).
- **Lokasi** — `HANDOVER.md`, `TESTING.md`, `.github/workflows/ci.yml`, `backend/package.json`, `frontend/package.json`.
- **Dependensi** — QA2, DB1, CH2, AU2, SE3, OP2, DOC1. Wajib ada akses dan izin staging khusus.
- **Langkah** — Siapkan kandidat berversi dan snapshot. Latih rilis versi sebelumnya di staging berizin, uji beban yang disepakati dan putuskan lanjut atau tunda.
- **Acceptance criteria** — Seluruh kriteria rilis dinilai. Pengembalian versi tidak menggandakan pembayaran, laporan, objek atau transaksi. Tidak ada deploy publik.
- **Pengujian** — T0–T7 sesuai izin, cocokkan jumlah sebelum/sesudah serta durasi dengan sasaran DB1 dan OP2.
- **Definition of Done** — D0 dan syarat berikut. Terbitkan laporan internal keputusan dan risiko tersisa. Izin produksi tetap terpisah.

### [DOC2] Latih demo tim dan petakan modul berisiko

Documentation · `area:docs` · `priority:medium` · M3 · Anggota B · Backlog

- **Masalah** — Modul besar dan alias lama menyulitkan perubahan. Klaim demo perlu batas transparansi dan data yang jelas.
- **Prioritas** — Medium. **Kompleksitas** — M (3 poin).
- **Lokasi** — `PROJECT_STATE.md`, `ARCHITECTURE.md`, `backend/blockchain/controllers/paymentController.ts`, `backend/blockchain/controllers/transactionController.ts`, `frontend/src/pages/NewDistributionRecord.tsx`, `frontend/src/pages/PovertyMapping.tsx`, `frontend/src/pages/OnChainExplorer.tsx`.
- **Dependensi** — DB2, FE2.
- **Langkah** — Petakan pemanggil, invariant, tes karakterisasi dan peninjau cadangan. Latih pergantian peran presenter. Hindari refactor saat membuat panduan.
- **Acceptance criteria** — Kedua anggota dapat menjelaskan donasi, draf, audit, batas hash dan cakupan BPS serta menunjukkan alur secara mandiri.
- **Pengujian** — T5 dan T7 simulasi. Minta rekan mengulangi langkah dari awal tanpa bantuan penulis.
- **Definition of Done** — D0 dan syarat berikut. Lampirkan matriks modul dan catatan dua latihan. Pisahkan proposal refactor untuk persetujuan berikutnya.
