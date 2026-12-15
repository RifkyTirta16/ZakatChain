# ZakatChain

Platform **Web2 + Web3** untuk transparansi distribusi zakat: pencatatan bukti distribusi, deteksi anomali, audit trail, rekonsiliasi saldo, pemetaan kemiskinan Indonesia (38 provinsi + 514 kabupaten/kota), serta verifikasi hash publik on-chain berbasis Ethereum.

> **Prinsip Inti:** Pencatatan on-chain pada smart contract `ZakatVerify` hanya membuktikan bahwa **hash audit laporan tercatat pada blockchain**, bukan membuktikan kebenaran distribusi fisik di dunia nyata.

---

## Struktur Workspace

- `blockchain/` — Smart contract `ZakatVerify.sol` (`Hardhat 2.29`, `Solidity 0.8.24`, `Ownable2Step`, peran `registrar` terpisah, 1-slot packed struct), unit test suite (`27` kasus uji), script deploy lokal/Sepolia, dan verifikasi Etherscan V2 / Sourcify.
- `backend/` — API server (`Express 5`, `TypeScript` via `tsx`, `SQLite` WAL mode, `ethers v6`, `Zod`, `multer`, cookie session `HttpOnly`).
- `frontend/` — Antarmuka web (`React 19`, `Vite 8`, `Tailwind CSS 3`, `React Router 7`, `TanStack Query`, `viem`, `Leaflet`, `Recharts`).
- `docs/` — Dokumentasi desain, audit keamanan, dan catatan sistem.

---

## Prasyarat

- **Node.js** >= 20 dan **npm**
- **SQLite 3** (`sqlite3`, opsional untuk inspeksi atau backup manual)
- **Git**

---

## Panduan Setup Tim (Lokal)

### 1. Clone Repo & Install Dependensi

```bash
git clone https://github.com/RifkyTirta16/ZakatChain.git
cd ZakatChain

cd blockchain && npm install && cd ..
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
```

### 2. Siapkan File Environment (`.env`)

Salin masing-masing template `.env.example` menjadi `.env` (file `.env` sengaja diabaikan Git agar secret tidak bocor):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Isi variabel wajib di `backend/.env`:
- `JWT_SECRET` — string acak minimal 32 karakter (buat cepat dengan `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).
- `AUTH_ENCRYPTION_KEY` — 32 byte acak kriptografis dalam 64 karakter hex, terpisah dari `JWT_SECRET`. Buat dan simpan di pengelola rahasia. Pertahankan kunci yang sama saat restart dan pemulihan cadangan. Kehilangan kunci membuat faktor MFA tidak dapat dibuka. Rotasi memerlukan enkripsi ulang.
- `AUTH_REDIRECT_ORIGIN` — origin frontend untuk pemulihan email, misalnya `http://localhost:5173`. Gunakan HTTPS di produksi.
- `PAYMENT_WEBHOOK_SECRET` — secret acak bebas untuk dev lokal / sandbox webhook.
- `BLOCKCHAIN_PRIVATE_KEY` — saat menjalankan node Hardhat lokal (`npm run node:local`), gunakan private key akun `#0` yang dicetak di terminal Hardhat **hanya untuk pengembangan lokal**.
- `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `DOKU_API_KEY` *(opsional)* — bila ingin menguji Checkout QRIS DOKU Sandbox; tanpa ini, mode QRIS Sandbox lokal tetap berjalan.

Di `frontend/.env`, nilai default sudah cocok untuk pengembangan lokal (`VITE_API_URL=http://localhost:5000/api`, `VITE_RPC_URL=http://127.0.0.1:8545`, `VITE_CHAIN_ID=31337`).

### 3. Jalankan Blockchain Lokal & Deploy Kontrak

Buka **Terminal 1**:
```bash
cd blockchain
npm run node:local
```

Buka **Terminal 2** (deploy `ZakatVerify.sol` ke node lokal):
```bash
cd blockchain
npm run compile
npm run deploy:local
```
Pastikan `ZAKAT_CONTRACT_ADDRESS` di `backend/.env` dan `VITE_ZAKAT_CONTRACT_ADDRESS` di `frontend/.env` sesuai dengan alamat kontrak hasil deploy (default Hardhat akun #0 deploy pertama: `0x5FbDB2315678afecb367f032d93F642f64180aa3`).

### 4. Inisialisasi Database, Data Demo & Akun Admin

Masih di **Terminal 2**:
```bash
cd backend

# 1. Buat akun ADMIN awal (isi username & sandi kuat: min 10 karakter, huruf besar+kecil+angka)
ADMIN_USERNAME=admin ADMIN_PASSWORD='GantiSandiKuat123' npm run create:admin

# 2. Opsi A: Hanya impor 38 provinsi + 514 kabupaten/kota Maret 2026
npm run seed:poverty

# 2. Opsi B: Impor data kemiskinan + program zakat, mustahik, donasi, & laporan demo fiktif
# Tambah '-- --with-users' & DEMO_PASSWORD jika ingin langsung membuat akun demo_muzakki / demo_amil / demo_auditor
DEMO_PASSWORD='GantiSandiDemo123' npm run seed:demo -- --with-users
```

> **Catatan Jika Node Hardhat Lokal Direstart:** State node Hardhat lokal bersifat sementara di memori. Setelah menjalankan ulang `npm run node:local` + `npm run deploy:local`, pulihkan hash laporan `CONFIRMED`/`REVOKED` dari SQLite dengan perintah:
> ```bash
> cd backend && npm run sync:local-chain
> ```

*(Jika tim Anda menerima snapshot arsip privat berisi `database.sqlite` + `uploads/`, letakkan kedua berkas tersebut ke folder `backend/` lalu jalankan `npm run sync:local-chain` setelah Hardhat lokal menyala.)*

### 5. Jalankan Backend & Frontend

- **Terminal 2 (Backend — port `5000`):**
  ```bash
  cd backend
  npm run dev
  ```
- **Terminal 3 (Frontend — port `5173`):**
  ```bash
  cd frontend
  npm run dev
  ```

Buka **`http://localhost:5173`** di browser.

---

## Pengujian Otomatis Smart Contract (`blockchain/`)

```bash
cd blockchain

# Jalankan 27 unit test Hardhat (deploy, register, delegated registrar, sticky revoke, Ownable2Step, ABI)
npm test

# Jalankan unit test disertai laporan estimasi gas per method
npm run test:gas
```

---

## Deployment & Verifikasi Sepolia Testnet (Etherscan V2)

1. Siapkan `blockchain/.env` dari template `blockchain/.env.example`:
   ```bash
   cp blockchain/.env.example blockchain/.env
   ```
   Isi variabel berikut dengan **wallet testnet khusus (jangan gunakan wallet berisi dana utama)**:
   - `SEPOLIA_RPC_URL` — endpoint JSON-RPC Sepolia (mis. `https://ethereum-sepolia-rpc.publicnode.com`).
   - `PRIVATE_KEY` — 64 karakter hex private key deployer testnet.
   - `ETHERSCAN_API_KEY` — API key terpadu Etherscan V2 (`https://etherscan.io/apidashboard`).

2. Deploy kontrak `ZakatVerify` ke Sepolia (script menunggu 5 konfirmasi blok sebelum verifikasi):
   ```bash
   cd blockchain
   npm run compile
   npm run deploy:sepolia
   ```

3. Verifikasi source code di Etherscan V2 & Sourcify:
   ```bash
   cd blockchain
   npm run verify:sepolia -- <CONTRACT_ADDRESS>
   ```

4. Catat alamat kontrak terdeploy pada `backend/.env` (`ZAKAT_CONTRACT_ADDRESS`), `frontend/.env` (`VITE_ZAKAT_CONTRACT_ADDRESS` & `VITE_CHAIN_ID=11155111`), serta tabel registri di bawah.

### Kontrak Terverifikasi (Deployment Registry)

| Kontrak | Jaringan | Chain ID | Alamat Kontrak | Etherscan Verified Source | Governance |
|---|---|---|---|---|---|
| `ZakatVerify` | Hardhat Local | `31337` | `0x5FbDB2315678afecb367f032d93F642f64180aa3` *(deterministik dev)* | Node lokal (tanpa explorer) | EOA Dev Hardhat `#0` |
| `ZakatVerify` | Ethereum Sepolia | `11155111` | `Belum di-deploy (isi pasca deploy:sepolia)` | `https://sepolia.etherscan.io/address/<CONTRACT_ADDRESS>#code` | Disarankan **Safe Multisig** |

---

## Pemeriksaan Kualitas Kode & Build

```bash
# Smart contract compile & unit test suite
cd blockchain && npm run compile && npm test

# Backend typecheck
cd backend && npx tsc --noEmit

# Frontend typecheck, linter, dan production build
cd frontend && npx tsc -b && npm run lint && npm run build
```

---

## Threat Model & Security Assumptions

### 1. Batas Pembuktian On-Chain (Core Security Invariant)
- Smart contract `ZakatVerify` hanya menyimpan `mapping(bytes32 => Report)` berisi `{ exists, revoked, timestamp }` dan event `ReportRegistered` / `ReportRevoked`.
- **Apa yang dibuktikan:** hash laporan tertentu (`bytes32`) benar tercatat pada waktu blok `timestamp` dan belum dicabut oleh pemilik kontrak.
- **Apa yang TIDAK dibuktikan:** blockchain tidak dapat memverifikasi bahwa beras/uang benar diterima mustahik secara fisik di lapangan. Kebenaran operasional tetap bergantung pada bukti dokumen `/uploads` (tervalidasi SHA-256 `file_hash`), peninjauan Auditor, deteksi anomali, dan rekonsiliasi tiga arah.

### 2. Trust Model Smart Contract (`Ownable2Step` + Delegated `Registrar` + Multisig Safe)
- **Tata Kelola Berlapis (`ZakatVerify.sol`):** Kontrak memisahkan wewenang harian pencatatan hash (`registrar` yang diatur lewat `setRegistrar(address)`) dari wewenang pemerintahan & pencabutan (`owner` yang mendukung **2-step ownership transfer** via `transferOwnership` -> `acceptOwnership` / `cancelOwnershipTransfer`).
- **Arsitektur Hot-Signer Minimal:** Kunci `BLOCKCHAIN_PRIVATE_KEY` di server backend cukup ditetapkan sebagai `registrar` agar pencatatan `registerReport` berjalan *walletless* tanpa memegang kendali `revokeReport`, `setRegistrar`, ataupun `transferOwnership`.
- **Rekomendasi Produksi Penuh:** Pindahkan `owner()` pasca-deploy menuju **Safe (Gnosis Safe) Multisig (2-of-3 / 3-of-5)** milik pengurus + auditor independen; bila hot-signer `registrar` terindikasi bocor, Multisig dapat langsung mencabut aksesnya lewat `setRegistrar(address(0))` tanpa perlu *redeploy* kontrak.

### 3. Derivasi Hash & Verifikasi Independen di Explorer
- Backend menghitung sidik jari kanonik SHA-256 (`audit_hash`, 64 karakter hex) atas data penyaluran + `record_id` + 128-bit CSPRNG `audit_salt`, lalu mengubah string hex tersebut menjadi kunci `bytes32` via `ethers.id(audit_hash)` (`keccak256(toUtf8Bytes(audit_hash))`) sebelum memanggil `registerReport(bytes32, uint256)`.
- Untuk memverifikasi laporan langsung di **Read Contract** Etherscan tanpa mempercayai backend, gunakan nilai **`On-Chain Key (bytes32)`** yang ditampilkan pada rincian kriptografi di portal `/verify` (bukan teks SHA-256 mentah) ketika memanggil `verifyReport(bytes32)`.

### 4. Batas Privasi & Zero On-Chain PII
- Identitas penerima (`recipient_name`, data `mustahik`), informasi donatur pribadi, `audit_salt`, dan berkas bukti (`/uploads/*`) **tidak pernah ditulis ke smart contract** maupun dikembalikan oleh endpoint publik (`/api/public/*`, `/api/explorer/verify/*`).

### 5. Kontrol Keamanan Lintas Stack (Audit & Hardening 2026-12-03)
- **Integrasi RPC & Sepolia:** Endpoint verifikasi publik dan pemindai anomali menerapkan `withTimeout()` RPC agar node offline tidak menggantung permintaan HTTP; konfirmasi `registerReport` mendukung tunggu transaksi hingga `45s` (`CHAIN_TX_WAIT_TIMEOUT_MS`) disertai pemeriksaan receipt/mempool agar retry tidak menumpuk transaksi duplikat.
- **Integritas Bukti & Pembayaran:** Verifikasi publik menolak memberi label *"Tercatat & Utuh"* jika bukti internal berstatus `REJECTED` atau masih `PENDING`; webhook gateway & notifikasi DOKU wajib menyertakan `amount` dan lolos validasi window timestamp replay sebelum penyelesaian saldo.
- **Keamanan Frontend:** Pratinjau PDF di staff workspace dibatasi khusus jalur `/uploads/*` dan dirender dalam `<iframe sandbox="">`, serta tampilan URL RPC browser menyamarkan token/API key. Histori audit dan resolusinya didokumentasikan pada [`agent-memory/KNOWN_ISSUES.md`](agent-memory/KNOWN_ISSUES.md).

---

## Penyimpanan privat bukti penyaluran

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

1. Di `backend/.env`, isi `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` dari proyek Supabase serta pertahankan `JWT_SECRET` lokal. Jangan gunakan service role. Jalankan ulang backend setelah perubahan konfigurasi.
2. Aktifkan Email dan Confirm Email di Supabase Auth. Arahkan **Site URL** ke halaman login aplikasi, misalnya `http://localhost:5173/login` untuk Vite lokal. Untuk pendaftaran di luar anggota tim, ikuti [panduan SMTP Supabase](https://supabase.com/docs/guides/auth/auth-smtp). Pastikan `ALLOW_PUBLIC_REGISTRATION` tidak bernilai `false` jika pendaftaran publik diizinkan.
3. Cadangkan `backend/database.sqlite` saat server berhenti sebelum migrasi pertama. Inisialisasi SQLite menambahkan `users.supabase_id` dengan indeks unik. Akun lama tetap memakai username, ID dan role semula. Mendaftar dengan email menghasilkan akun terpisah, tanpa mewarisi hak akses atau riwayat akun lama.
4. Di `/register`, masukkan email dan kata sandi, ikuti tautan konfirmasi, lalu masuk di `/login`. UUID akun terverifikasi mendapat alias lokal dan role `USER` pada login pertama. Jika pendaftaran ditutup, akun email yang belum dipetakan juga tidak dapat masuk.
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

- **Role**: `USER` (Muzakki/publik terdaftar), `AMIL`, `AUDITOR`, dan `ADMIN`. Login menggunakan email atau username lokal dengan sesi berbasis cookie **`HttpOnly` (`zakat_session`)**.
- **Perlindungan Keamanan**: Hash kata sandi lokal `bcrypt`, pencabutan sesi via `token_version` saat ganti sandi/perubahan role, account lockout lokal setelah 5 percobaan gagal login (15 menit), proteksi CSRF Origin/Referer, validasi input `Zod`, magic-byte upload & sandbox header pada `/uploads/*`, serta validasi timestamp dan nominal pada webhook DOKU.
- **Deploy Produksi**: Wajib menggunakan HTTPS reverse proxy, `NODE_ENV=production`, `TRUST_PROXY`, `CORS_ORIGIN` & `PUBLIC_FRONTEND_URL` eksplisit, rotasi `JWT_SECRET` & `PAYMENT_WEBHOOK_SECRET`, dompet signer baru non-Hardhat, dan backup berkala `backend/database.sqlite` + `backend/uploads/`.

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
