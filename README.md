# ZakatChain

Aplikasi untuk mencatat donasi dan penyaluran zakat, menyimpan bukti privat, meninjau laporan, serta membandingkan distribusi antarwilayah. Blockchain membuktikan pencatatan hash. Pemeriksaan kejadian di lapangan tetap menjadi tanggung jawab manusia.

**Mulai di [HANDOVER.md](HANDOVER.md)** untuk pembagian tugas dua anggota aktif. [Status fitur](PROJECT_STATE.md) · [Arsitektur dan API](ARCHITECTURE.md) · [Tes](TESTING.md) · [Masalah](KNOWN_ISSUES.md) · [Backlog](TASKS.md) · [Kontribusi](CONTRIBUTING.md) · [Panduan agen](AGENTS.md).

Gunakan `main` dan catat SHA bersama sesuai [panduan checkout](HANDOVER.md#mendapatkan-salinan-tim). Demo lokal menggunakan data fiktif tanpa akun provider atau signer. [ASUMSI] Tunda produksi sampai pemeriksaan rilis disetujui.

## Jalankan demo dari salinan bersih

[TERVERIFIKASI: tiga package-lock.json, npm ci, node -v, npm -v] Lingkungan uji Linux, Git, Node 24.19.0 dan npm 11.17.0. SQLite CLI berguna untuk inspeksi. Setiap direktori memiliki lockfile sendiri. Tidak ada instalasi npm di root.

| Direktori | Komponen utama dalam lockfile | Fungsi |
|---|---|---|
| `frontend/` | React 19.3, Vite 8.4, Tailwind 3.4, React Router 7.18, TanStack Query 5, Axios, Leaflet, viem | Portal publik dan ruang kerja per peran |
| `backend/` | Express 5.2, TypeScript 6, tsx, SQLite, Zod 4, Multer, bcrypt, ethers 6 | Sesi, API, penyimpanan bukti dan pencatatan hash |
| `blockchain/` | Hardhat 2.30, Solidity 0.8.24, Mocha, Chai | Kontrak dan uji in-memory |

### 1. Siapkan lingkungan

Gunakan Bash di root checkout baru dengan Node 24 seperti CI. Buka shell bersih tanpa konfigurasi layanan, DB, unggahan atau signer warisan. Pastikan direktori ini belum memiliki konfigurasi aktif. Jangan jalankan seeder pada data operasional.

```bash
git status -sb
node -v
npm -v
(
  set -e
  for w in backend frontend blockchain; do
    (cd "$w" && npm ci --no-audit --no-fund)
  done
  (cd backend && node -e "require('sqlite3')")
)
```

Jika instalasi atau pemuatan SQLite gagal, hentikan setup dan periksa versi Node dan npm. Buat konfigurasi sekali saja. Perintah ini menolak menimpa `backend/.env` yang sudah ada, membuat dua rahasia acak terpisah dan tidak mencetak nilainya. Jika sudah ada konfigurasi, gunakan yang sudah disiapkan untuk lingkungan tersebut. Mengganti kunci enkripsi memutus akses ke data terenkripsi lama.

```bash
(
set -eu
umask 077
cd backend
node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const data = readFileSync('.env.example','utf8').replace(/^(JWT_SECRET|AUTH_ENCRYPTION_KEY)=$/gm, line => line + randomBytes(32).toString('hex'))
writeFileSync('.env', data, {flag:'wx',mode:0o600})
NODE
cd ..
cp -n frontend/.env.example frontend/.env
cp -n blockchain/.env.example blockchain/.env
)
```

| Contoh | Pengaturan |
|---|---|
| [backend/.env.example](backend/.env.example) | Server, sesi, asal peramban, Storage, email, pembayaran, RPC. Registrasi publik dimatikan untuk demo. Gunakan akun CLI. |
| [frontend/.env.example](frontend/.env.example) | Semua `VITE_*` terbuka bagi browser. Saat pengembangan, `/api` dan `/uploads` diteruskan Vite ke port 5000. |
| [blockchain/.env.example](blockchain/.env.example) | Kosongkan kredensial jaringan untuk pengujian. Konfigurasi Sepolia bukan bagian dari demo. |

[TERVERIFIKASI: `backend/blockchain/utils/runtimeEnv.ts`, `backend/blockchain/utils/loadEnv.ts`, `backend/blockchain/seed_admin.ts`] Gunakan path standar di salinan bersih. Variabel proses lebih diutamakan daripada isi berkas lingkungan. Jika perlu mengganti `DATABASE_PATH` atau `UPLOAD_DIR`, ekspor path absolut yang sama sebelum menjalankan CLI dan API. Periksa juga `ENV_FILE` karena CLI Admin membaca `backend/.env` secara langsung.

### 2. Isi data fiktif

Buka **Bash** dari root clone baru. Masukkan sandi unik ketika diminta. Pilih username Admin yang berbeda dari ketiga username demo. Sandi lokal perlu 10–128 karakter, memuat huruf besar, huruf kecil dan angka. Hindari sandi umum. Gunakan akun sendiri untuk tiap anggota di lingkungan bersama. Akun demo berbagi satu sandi lokal untuk latihan di mesin terpisah.

```bash
cd backend
export NODE_ENV=development
export BLOCKCHAIN_RPC_URL=http://127.0.0.1:1
export BLOCKCHAIN_PRIVATE_KEY=''
read -r -p 'Username Admin lokal (3–64 huruf, angka, titik, garis bawah atau tanda hubung): ' ADMIN_USERNAME
read -r -s -p 'Sandi Admin lokal: ' ADMIN_PASSWORD
echo
export ADMIN_USERNAME ADMIN_PASSWORD
npm run create:admin
unset ADMIN_USERNAME ADMIN_PASSWORD
read -r -s -p 'Sandi akun demo: ' DEMO_PASSWORD
echo
export DEMO_PASSWORD
npm run seed:demo -- --with-users
unset DEMO_PASSWORD
```

[TERVERIFIKASI: backend/blockchain/seed_admin.ts, backend/blockchain/seed_demo.ts:56–88, uji SQLite sementara] Admin memakai username yang dipilih. Seeder menambah `demo_muzakki`, `demo_amil` dan `demo_auditor` jika belum ada. Pada DB kosong hasilnya empat akun termasuk Admin, tiga kampanye, tiga mustahik, tiga donasi, tiga laporan simulasi serta 552 baris kemiskinan. Satu laporan simulasi sengaja tanpa bukti untuk menguji anomali. API finalisasi baru mewajibkan bukti. Seeder tidak mengganti sandi akun yang sudah ada dan melewati data domain bila sudah ada kampanye atau transaksi. `npm run seed:poverty` memperbarui data wilayah tersendiri. Lakukan backup terlebih dahulu.

### 3. Jalankan dua terminal

Terminal API dari root. Express mendengarkan tanpa pembatasan host, jadi gunakan lingkungan terisolasi dan batasi koneksi masuk melalui firewall. Port RPC 1 dipilih untuk menonaktifkan koneksi ke node lokal selama demo. Jangan isi signer.

```bash
cd backend
NODE_ENV=development BLOCKCHAIN_PRIVATE_KEY='' BLOCKCHAIN_RPC_URL=http://127.0.0.1:1 npm run dev
```

Untuk mengulang T5 di loopback, gunakan perintah berikut **sebagai pengganti** terminal API di atas. Jalankan hanya di salinan sementara yang telah diisi data fiktif pada langkah 2. [TERVERIFIKASI: `backend/blockchain/utils/runtimeEnv.ts:91`, `backend/blockchain/index.ts:220`] Mode tes melewati konfigurasi bawaan dan tidak membuka port otomatis. Tanpa `ENV_FILE` atau konfigurasi proses, login dapat mengembalikan 503.

```bash
cd backend
NODE_ENV=test ENV_FILE="$PWD/.env" BLOCKCHAIN_PRIVATE_KEY='' BLOCKCHAIN_RPC_URL=http://127.0.0.1:1 \
  node --import tsx --input-type=module -e "import {app} from './blockchain/index.ts'; app.listen(5000,'127.0.0.1')"
```

Terminal antarmuka dari root. Gunakan loopback karena konfigurasi bawaan Vite juga dapat mendengarkan di LAN.

```bash
cd frontend
npm run dev -- --host 127.0.0.1 --strictPort
```

Buka [beranda](http://127.0.0.1:5173), lalu [login](http://127.0.0.1:5173/login) dengan username. Admin dan Auditor perlu memasangkan autentikator. Simpan kode pemulihan secara pribadi. Coba **Catat Distribusi** sebagai Amil, simpan draf tanpa berkas, muat ulang dan lanjutkan dengan berkas fiktif. Tanpa node, hash berstatus menunggu. Jangan membuat laporan kedua. Gunakan `Ctrl+C` di kedua terminal saat selesai.

```bash
curl -fsS http://127.0.0.1:5000/health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5173/api/campaigns
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5173/api/transactions/drafts
```

Harapkan `{"status":"ok"}`, `200` dan `401` tanpa sesi. Health hanya menunjukkan proses merespons. Lanjutkan ke [TESTING.md](TESTING.md) untuk menguji perilaku aplikasi.

## Integrasi opsional dan batas operasi

[TERVERIFIKASI: blockchain/hardhat.config.cjs:12–50, backend/blockchain/sync_local_chain.ts] `npm run node:local` memicu **deploy dan replay otomatis**. Ini dapat menulis metadata ke SQLite. Jangan jalankan pada DB aktif. Setelah izin eksplisit dan dengan DB uji terpisah, gunakan `cd blockchain` lalu `npm run node:local -- --hostname 127.0.0.1`, periksa chain ID 31337, bytecode, alamat hasil hook dan status replay. Samakan alamat kontrak di API dan frontend. Hindari deploy kedua. Gunakan hanya akun pengembangan lokal di lingkungan terisolasi. Pengujian kontrak in-memory tidak memerlukan perintah ini. Tidak ada deploy eksternal yang diverifikasi pada audit ini.

[TERVERIFIKASI: backend/blockchain/controllers/paymentController.ts:167–171,406–504, backend/blockchain/utils/doku.ts:25–37] DOKU memakai ID klien dan secret server. URL contoh menunjuk sandbox. Webhook generik memerlukan rahasia mandiri. Pisahkan data uji dan produksi. Tanpa konfigurasi DOKU di produksi, pembuatan sesi mengembalikan 503. Periksa [kriteria rilis](HANDOVER.md) sebelum menyiapkan integrasi nyata.

## Penyimpanan privat bukti penyaluran

[TERVERIFIKASI: backend/blockchain/utils/proofStorage.ts, backend/blockchain/tests/proofStorage.test.ts] Alur jarak jauh diuji dengan simulasi. Konfigurasi layanan aktif belum diperiksa.

Secara bawaan, unggahan baru masuk ke `backend/uploads/`. Aplikasi mendukung Supabase Storage untuk unggahan baru tanpa memindahkan arsip atau mengubah skema SQLite. Semua pratinjau tetap melalui `GET /uploads/:filename` di Express. Hanya AMIL, AUDITOR dan ADMIN yang dapat mengakses bukti yang terhubung ke laporan. Aplikasi memeriksa SHA-256 sebelum mengirim berkas.

### Mengaktifkan Supabase Storage

1. Gunakan [bucket privat khusus bukti](https://supabase.com/docs/guides/storage/buckets/fundamentals) di proyek yang ditunjuk `SUPABASE_URL`. Pilih ID bucket 1–63 karakter berupa huruf kecil, angka, garis bawah atau tanda hubung, diawali huruf atau angka. Batasi unggahan hingga 5 MiB dengan MIME `image/jpeg`, `image/png` dan `application/pdf`.
2. Tinjau [kebijakan Storage](https://supabase.com/docs/guides/storage/security/access-control) di `storage.objects`. Pastikan pengguna anonim maupun sesi Supabase biasa tidak mendapat akses langsung ke bucket ini melalui kebijakan lain. Akses staf diputuskan oleh Express. Membuat bucket publik bisa membuka objek yang sudah tersimpan, meskipun backend kemudian menolak permintaan.
3. Atur `SUPABASE_PROOF_BUCKET` ke ID bucket dan `SUPABASE_STORAGE_SECRET_KEY` ke [secret key server](https://supabase.com/docs/guides/api/api-keys) berawalan `sb_secret_` di lingkungan backend. Kunci ini memiliki hak istimewa luas. Jangan gunakan di frontend, kirim lewat chat, atau simpan di Git. Auth email tetap memakai publishable key.
4. Setel `PROOF_STORAGE_DRIVER=supabase` lalu mulai ulang backend. Di lingkungan uji, unggah dokumen simulasi lewat akun AMIL. Periksa unduhan AUDITOR, penolakan USER dan kecocokan hash. Uji lokal mandiri dari `backend/` dengan `NODE_ENV=test node --import tsx --test blockchain/tests/proofStorage.test.ts` memakai Storage simulasi.

### Pemulihan dan kompatibilitas

- Nama `sb-<32 digit heksadesimal>.<ekstensi>` merujuk ke Storage. Nama lama tetap mengarah ke disk. Pertahankan direktori lokal beserta cadangannya. Jangan mengganti `proof_url` karena nilainya ikut membentuk hash laporan.
- Ganti `PROOF_STORAGE_DRIVER=local` dan mulai ulang backend untuk mengembalikan unggahan baru ke disk. Pertahankan URL proyek, akses bucket dan kunci server agar bukti yang sudah disimpan di Supabase tetap terbaca.
- Jika pemeriksaan bucket privat atau unggahan gagal, API mengembalikan 503 tanpa membuat laporan. Bila penyimpanan SQLite gagal sesudah unggahan, backend mencoba menghapus objek baru tersebut. Putus koneksi atau proses yang terhenti bisa menyisakan objek tanpa laporan. Bandingkan nama objek dengan referensi `transactions.proof_url` sebelum penanganan manual. Jangan menghapus arsip secara massal.
- Verifikasi hash berkas di Supabase memerlukan unduhan ulang. Perhitungkan latensi dan transfer saat memindai banyak laporan.

## Masuk dengan Supabase Auth

[TERVERIFIKASI: backend/blockchain/utils/supabaseAuth.ts, backend/blockchain/controllers/recoveryController.ts] Gunakan satu origin sepanjang pengujian. Jika membuka 127.0.0.1, selaraskan URL di bawah dan di konfigurasi.

1. Di `backend/.env`, isi `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` dari proyek Supabase serta pertahankan `JWT_SECRET` lokal. Jangan gunakan service role. Jalankan ulang backend setelah perubahan konfigurasi.
2. Aktifkan Email dan Confirm Email di Supabase Auth. Arahkan **Site URL** ke halaman login aplikasi, misalnya `http://localhost:5173/login` untuk Vite lokal. Untuk pendaftaran di luar anggota tim, ikuti [panduan SMTP Supabase](https://supabase.com/docs/guides/auth/auth-smtp). Pastikan `ALLOW_PUBLIC_REGISTRATION` tidak bernilai `false` jika pendaftaran publik diizinkan.
3. Cadangkan `backend/database.sqlite` mengikuti [T6](TESTING.md) sebelum migrasi pertama. Inisialisasi SQLite menambahkan `users.supabase_id` dengan indeks unik. Akun lama tetap memakai username, ID dan role semula. Mendaftar dengan email menghasilkan akun terpisah, tanpa mewarisi hak akses atau riwayat akun lama.
4. Di `/register`, masukkan nama lengkap, nomor HP, email dan kata sandi, ikuti tautan konfirmasi, lalu masuk di `/login`. UUID akun terverifikasi mendapat alias lokal dan role `USER` pada login pertama. Jika pendaftaran ditutup, akun email yang belum dipetakan juga tidak dapat masuk.
5. Setelah pembaruan Phase 2, semua pengguna masuk ulang sekali. Sesi aplikasi berlaku maksimal 24 jam. Server menyimpan token Supabase terenkripsi di SQLite, memperbaruinya saat diperlukan dan memeriksa UUID untuk akses privat. Gangguan Supabase dapat menunda akses akun email. Akun username tetap lokal.

### Tampilan kata sandi dan email akun

Ikon mata di login, pendaftaran, reset dan profil hanya menampilkan isi kolom yang sedang diisi. Setiap kolom memiliki pengaturan sendiri. Kolom kembali tersamarkan setelah isinya dikosongkan.

Jika **Source** dan **Save changes** terkunci dengan pesan *Set up custom SMTP to edit templates*, siapkan pengirim sebelum memasang templat. Verifikasi domain di Resend, lalu gunakan [integrasi Supabase](https://resend.com/settings/integrations) pada proyek yang sesuai. Pilih alamat dari domain terverifikasi dan nama pengirim **ZakatChain**. Pastikan layanan siap sebelum mengganti pengirim karena perubahan berlaku untuk seluruh email Auth. Jangan masukkan kunci pengiriman ke frontend, Git atau chat. Lihat [panduan Resend untuk Supabase](https://resend.com/docs/send-with-supabase-smtp).

Pada proyek hosted, salin HTML dan subjek berikut ke [Email Templates di Supabase](https://supabase.com/dashboard/project/_/auth/templates). Perubahan file lokal atau build frontend tidak otomatis memperbarui email yang dikirim penyedia.

| Templat Supabase | Subjek | HTML |
| --- | --- | --- |
| Confirm signup | Konfirmasi email Anda untuk ZakatChain | [backend/confirmSignup.html](backend/confirmSignup.html) |
| Reset password | Atur ulang kata sandi akun ZakatChain Anda | [backend/resetPassword.html](backend/resetPassword.html) |

Pertahankan `{{ .ConfirmationURL }}` sebagai tujuan tombol. Periksa pratinjau, simpan, lalu buka kembali kedua templat untuk mengecek subjek dan isi. Gunakan tautan simulasi untuk pengujian lokal. Lihat [dokumentasi templat Supabase](https://supabase.com/docs/guides/auth/auth-email-templates).

### Verifikasi dua langkah dan pemulihan

- Pada login pertama setelah perubahan ini, setiap Admin dan Auditor memasangkan aplikasi autentikator melalui QR atau kunci manual. Simpan kode pemulihan sekali pakai secara terpisah. Masukkan 6 angka dari aplikasi dalam 5 menit. Setelah 5 kegagalan, ulangi login. Pengguna berikutnya pada peran yang sama juga harus memasangkan perangkat masing-masing.
- Saat kehilangan perangkat, masukkan kata sandi dan pilih **Gunakan kode pemulihan**. Pasangkan perangkat baru, simpan kode pemulihan baru, lalu konfirmasikan dengan kode dari autentikator. Sesudah konfirmasi, sesi lama dan kode pemulihan lama tidak berlaku. Jika perangkat dan kode sama-sama hilang, belum tersedia pemulihan mandiri.
- Untuk akun email, daftarkan `http://localhost:5173/reset-password` di **Authentication → URL Configuration → Redirect URLs** Supabase. Untuk produksi daftarkan URL HTTPS yang sesuai dengan `AUTH_REDIRECT_ORIGIN` ditambah `/reset-password`. Gunakan domain yang sama saat meminta dan membuka tautan. Pastikan proxy melayani rute React tersebut dan tidak mencatat parameter kode pemulihan. Lihat [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) dan [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow).
- Pilih **Lupa kata sandi?** dan buka email terbaru di peramban yang sama. Cookie pemulihan berlaku maksimal satu jam. Segera selesaikan setelah membuka tautan karena kode dari penyedia berumur pendek. Jika tautan kedaluwarsa, minta tautan baru. Penggantian sandi membatalkan sesi lama dan mempertahankan MFA. Akun username tidak memakai pemulihan email.
- Uji dari `backend/` dengan `NODE_ENV=test node --import tsx --test blockchain/tests/supabaseAuth.test.ts blockchain/tests/phaseTwo.test.ts`. Suite menggunakan SQLite di memori serta simulasi Supabase. Pengiriman email, pengaturan SMTP dan daftar URL di proyek aktif perlu diverifikasi terpisah sebelum peluncuran.

## Hak Akses & Keamanan Ringkas

[TERVERIFIKASI: backend/blockchain/middleware/auth.ts, backend/blockchain/index.ts] Konfigurasi produksi berikut adalah target operasional. Belum ada validasi lingkungan produksi.

- **Peran** — `USER` (Muzakki/publik terdaftar), `AMIL`, `AUDITOR`, dan `ADMIN`. Login menggunakan email atau username lokal dengan sesi berbasis cookie **`HttpOnly` (`zakat_session`)**.
- **Perlindungan** — Hash kata sandi lokal `bcrypt`, pencabutan sesi via `token_version` saat ganti sandi/perubahan role, account lockout lokal setelah 5 percobaan gagal login (15 menit), proteksi CSRF Origin/Referer, validasi input `Zod`, magic-byte upload & sandbox header pada `/uploads/*`, serta validasi timestamp dan nominal pada webhook DOKU.
- **Operasi produksi** — Wajib menggunakan HTTPS reverse proxy, `NODE_ENV=production`, `TRUST_PROXY`, `CORS_ORIGIN` & `PUBLIC_FRONTEND_URL` eksplisit, rotasi `JWT_SECRET` & `PAYMENT_WEBHOOK_SECRET`, dompet signer baru non-Hardhat, dan backup berkala `backend/database.sqlite` + `backend/uploads/`.

## Pemetaan kemiskinan Maret 2026

[TERVERIFIKASI: backend/blockchain/data/poverty_provinces_38.json, backend/blockchain/data/poverty_cities.json] Data diolah dari lembar Provinsi dan Kabupaten_Kota dalam `kemiskinan_only.xlsx` milik tim. Lembar Khusus_Kota merupakan bagian dari lembar kedua. Verifikasi terhadap publikasi BPS masih sebagian. P0 dalam persen, P1 dan P2 berupa indeks, garis kemiskinan dalam rupiah per kapita per bulan. Jumlah dalam ribu jiwa dikalikan 1.000. Agregat provinsi 22.929.690 jiwa dan agregat kabupaten/kota 22.930.120 jiwa berbeda 430 jiwa di sumber. Gunakan satu tingkat saja. Indikator pendidikan, pekerjaan dan perumahan periode sebelumnya tidak tersedia dalam berkas ini.

[TERVERIFIKASI: backend/blockchain/seed_poverty.ts, backend/blockchain/controllers/mappingController.ts] Cadangkan SQLite sebelum menjalankan `npm run seed:poverty` dari backend. Impor memperbarui kedua tingkat dalam satu transaksi dan membersihkan satu titik kalibrasi lama Sofifi 2024. Sofifi dipetakan ke Kota Tidore Kepulauan. Nama lama tanpa awalan seperti Bandung merujuk ke kota. Untuk data baru gunakan nama lengkap termasuk Kota atau Kabupaten dan nama provinsi.

[TERVERIFIKASI: frontend/src/utils/cityCoords.ts] Kode wilayah dan titik administratif mengacu pada [Cahya DSN, wilayah_level_1_2](https://github.com/cahyadsn/wilayah/blob/master/db/wilayah_level_1_2.sql), versi 14 Desember 2026. Kode Kemendagri ditulis tanpa titik dan bisa berbeda dari kode statistik BPS. Pencocokan memakai provinsi dan nama wilayah, termasuk [Ogan Komering Ilir 16.02](https://www.satudata.sumselprov.go.id/storage/documents/Buku%20Pedoman%20Penyelenggaraan%20Statistik%20Sektoral_2024-02-27%2007-25-46.pdf#page=25). Titik menunjukkan lokasi administratif dan tidak mewakili lokasi penerima zakat.

<details>
<summary>Lisensi data wilayah Cahya DSN</summary>

```text
MIT License

Copyright (c) 2017-2025 Cahya DSN

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
</details>

### Selisih porsi penyaluran 2026

[TERVERIFIKASI: backend/blockchain/controllers/mappingController.ts, backend/blockchain/tests/povertyMapping.test.ts] Pada setiap tingkat wilayah, porsi dana adalah nominal wilayah dibagi nominal nasional yang dapat dipetakan pada tingkat tersebut. Porsi penduduk miskin memakai jumlah penduduk miskin wilayah dibagi total pada tingkat yang sama. Selisih dalam poin persentase adalah 100 × (porsi dana − porsi penduduk miskin). Contohnya, 6% dana dan 10% penduduk miskin menghasilkan −4 poin persentase. Filter provinsi tidak mengubah penyebut nasional.

[TERVERIFIKASI: backend/blockchain/controllers/mappingController.ts] Periode mengikuti waktu pencatatan transaksi 2026 WIB. Hanya nominal positif dengan bukti APPROVED dan status blockchain selain REVOKED yang dihitung. Alokasi multiwilayah dihitung per lokasi, satu laporan dihitung sekali pada tiap tingkat. Nominal tanpa satu kecocokan lokasi yang unik dikeluarkan dan ditampilkan terpisah. Perbandingan memerlukan total nominal positif dan populasi 2026 lengkap dengan total positif untuk 38 provinsi atau 514 kabupaten/kota. Nilai kosong tidak diartikan sebagai selisih nol.

[ASUMSI] Perbandingan proporsional membantu meninjau sebaran dana yang tercatat di aplikasi. Data tidak mencakup seluruh penyaluran nasional dan tidak menentukan jumlah mustahik atau hak zakat. Urutan prioritas tetap memakai simulasi lama lintas tahun dengan asumsi Rp50.000 per penduduk miskin dan populasi pengganti 100.000 jika kosong atau nol.

### Draf dan finalisasi penyaluran

[TERVERIFIKASI: frontend/src/pages/NewDistributionRecord.tsx, frontend/src/components/DistributionDrafts.tsx] Buka **Catat Distribusi** dengan akun Amil atau Admin. Isi sebagian formulir lalu pilih **Simpan draf**. Draf hanya menyimpan isian. Pilih **Lanjutkan** di daftar **Draf saya** untuk melengkapi data dan memilih berkas ketika siap. Pastikan draf sudah tersimpan sebelum meninggalkan halaman. Pilihan berkas tidak bertahan setelah halaman ditutup.

[TERVERIFIKASI: backend/blockchain/routes/transactionRoutes.ts, backend/blockchain/controllers/distributionDraftController.ts] GET dan POST `/api/transactions/drafts` hanya tersedia bagi pemilik dengan peran AMIL atau ADMIN. Isian disimpan terenkripsi. Lindungi kunci enkripsi aplikasi saat mencadangkan SQLite. Perubahan versi dari tab lain menyebabkan HTTP 409. Muat ulang draf sebelum melanjutkan.

[TERVERIFIKASI: backend/blockchain/controllers/transactionController.ts, backend/blockchain/models/db.ts] Periksa semua data sebelum menekan **Finalisasi laporan**. API `POST /api/transactions` mewajibkan berkas JPG, PNG, atau PDF maksimal 5 MB melalui multipart `proof_file`. Pengiriman dari formulir menyertakan `draft_id` dan `draft_version`. Draf tidak masuk angka distribusi, antrean audit bukti atau blockchain. Jika penyimpanan bukti gagal, draf tetap tersedia. Jika sambungan terputus, periksa riwayat dan draf sebelum mengirim ulang.

[TERVERIFIKASI: backend/blockchain/utils/recordIntegrity.ts, backend/blockchain/sync_local_chain.ts] Setelah finalisasi, data inti, alokasi dan referensi berkas terkunci juga ketika blockchain belum mengonfirmasi. Jika node gagal, gunakan rekonsiliasi atas laporan yang sama. Laporan lama tanpa bukti tidak didaftarkan ulang. Auditor masih bisa menilai bukti. Admin dapat mencabut laporan yang sudah tercatat dengan alasan. Hash tetap menjadi riwayat pencatatan dan tidak menjamin kebenaran distribusi di lapangan.
## Referensi jaringan untuk operator

[TERVERIFIKASI: backend/blockchain/utils/web3.ts:3–14, blockchain/hardhat.config.cjs, blockchain/scripts/deploy.cjs, blockchain/package.json] Gunakan [T3](TESTING.md) untuk tes sementara atau `npm run test:gas` dari `blockchain/` untuk estimasi gas. Baca [batas kepercayaan](ARCHITECTURE.md) dan [aturan kontrak](blockchain/AGENTS.md) sebelum pekerjaan jaringan.

| Jaringan | Chain ID | Acuan |
|---|---|---|
| Hardhat | 31337 | Alamat cadangan dev `0x5FbDB2315678afecb367f032d93F642f64180aa3`. Validasi lagi terhadap keluaran hook dan bytecode setiap memulai node. |
| Sepolia | 11155111 | Belum ada alamat deployment terverifikasi pada registri repo saat audit. |

Khusus setelah persetujuan terpisah untuk Sepolia, siapkan akun testnet khusus dan variabel pada `blockchain/.env.example` melalui penyimpanan rahasia. Dari `blockchain/`, skrip `npm run deploy:sepolia` menunggu lima konfirmasi sebelum tahap `npm run verify:sepolia -- <alamat>`. Catat SHA sumber, versi compiler, alamat publik, transaksi, hasil verifikasi Etherscan/Sourcify dan pemegang peran. Selaraskan `ZAKAT_CONTRACT_ADDRESS`, `VITE_ZAKAT_CONTRACT_ADDRESS`, `VITE_CHAIN_ID` dan RPC masing-masing. Build ulang frontend. Semua URL frontend harus aman dibaca publik. Langkah ini tidak dijalankan selama handover.
