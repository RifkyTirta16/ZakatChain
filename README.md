# ZakatChain

Platform **Web2 + Web3** untuk transparansi distribusi zakat: pencatatan bukti distribusi, deteksi anomali, audit trail, rekonsiliasi saldo, pemetaan kemiskinan Indonesia (38 provinsi + 114 kota/kabupaten), serta verifikasi hash publik on-chain berbasis Ethereum.

> **Prinsip Inti:** Pencatatan on-chain pada smart contract `ZakatVerify` hanya membuktikan bahwa **hash audit laporan tercatat pada blockchain**, bukan membuktikan kebenaran distribusi fisik di dunia nyata.

---

## Struktur Workspace

- `blockchain/` — Smart contract `ZakatVerify.sol` (`Hardhat 2.29`, `Solidity 0.8.24`), unit test suite (`28` kasus uji), script deploy lokal/Sepolia, dan verifikasi Etherscan V2 / Sourcify.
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

# 2. Opsi A: Hanya impor 38 provinsi + 114 kota data kemiskinan BPS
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

# Jalankan 28 unit test Hardhat (deploy, register, guard nol/duplikat, sticky revoke, ownership, ABI)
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

### 2. Trust Model Smart Contract (Single-Owner EOA vs Multisig Safe)
- **Kondisi Saat Ini:** `ZakatVerify` memakai model kepemilikan tunggal (`address public owner`) yang mengendalikan `registerReport`, `revokeReport`, dan `transferOwnership` (1-step transfer). Pada arsitektur Web2+Web3 saat ini, kunci `BLOCKCHAIN_PRIVATE_KEY` disimpan di server backend agar proses pencatatan dapat berjalan *walletless* bagi staf/pengguna.
- **Risiko Utama:** Jika server backend atau `BLOCKCHAIN_PRIVATE_KEY` dikompromikan, penyerang berpotensi memanggil `revokeReport` secara permanen (sticky revocation DoS) atau `transferOwnership` ke alamat lain; sebaliknya, jika kunci hilang atau tujuan `transferOwnership` salah ketik, kontrol kontrak terkunci permanen.
- **Mitigasi Produksi yang Direkomendasikan:**
  1. Migrasikan kepemilikan kontrak pasca-deploy menggunakan `transferOwnership(<SAFE_MULTISIG_ADDRESS>)` ke **Safe (Gnosis Safe) Multisig (2-of-3 atau 3-of-5)** milik dewan pengurus + auditor independen.
  2. Pada iterasi kontrak berikutnya, pisahkan peran **`REGISTRAR`** (server signer berkuasa terbatas hanya untuk `registerReport`) dari **`OWNER`** (Multisig Safe untuk `revokeReport` & manajemen kunci) serta gunakan **`Ownable2Step`** untuk mencegah salah alamat saat transfer kepemilikan.

### 3. Derivasi Hash & Verifikasi Independen di Explorer
- Backend menghitung sidik jari kanonik SHA-256 (`audit_hash`, 64 karakter hex) atas data penyaluran + `record_id`, lalu mengubah string hex tersebut menjadi kunci `bytes32` via `ethers.id(audit_hash)` (`keccak256(toUtf8Bytes(audit_hash))`) sebelum memanggil `registerReport(bytes32, uint256)`.
- Untuk memverifikasi laporan langsung di **Read Contract** Etherscan tanpa mempercayai backend, auditor harus mengirimkan nilai `formattedHash` (`ethers.id(audit_hash)`) ke fungsi view `verifyReport(bytes32)`, bukan menempelkan teks SHA-256 mentah.

### 4. Batas Privasi & Zero On-Chain PII
- Identitas penerima (`recipient_name`, data `mustahik`), informasi donatur pribadi, dan berkas bukti (`/uploads/*`) **tidak pernah ditulis ke smart contract** maupun dikembalikan oleh endpoint publik (`/api/public/*`, `/api/explorer/verify/*`).

### 5. Asumsi Operasional & Catatan Risiko Terbuka (Audit 2026-12-02)
- **Integrasi RPC & Gateway:** API backend mengandalkan ketersediaan node JSON-RPC dan webhook HMAC-SHA256 gateway pembayaran (DOKU). Timeout konfirmasi transaksi lokal (`15s`) cukup untuk Hardhat, namun perlu dinaikkan atau diproses asinkron saat beroperasi penuh di jaringan testnet/mainnet publik (~12 detik/blok).
- **Daftar Temuan Audit Terbuka:** Detail celah teridentifikasi di luar cakupan kontrak saat ini (mis. status verifikasi publik saat `proof_status = 'REJECTED'` namun belum di-revoke on-chain, batas RPC timeout pada endpoint explorer/anomali publik, dan sandboxing preview PDF `blob:` di frontend) dicatat secara transparan pada [`agent-memory/KNOWN_ISSUES.md`](agent-memory/KNOWN_ISSUES.md) untuk ditangani pada PR hardening berikutnya.

---

## Hak Akses & Keamanan Ringkas

- **Role**: `USER` (Muzakki/publik terdaftar), `AMIL`, `AUDITOR`, dan `ADMIN`. Login menggunakan `username` dengan sesi berbasis cookie **`HttpOnly` (`zakat_session`)**.
- **Perlindungan Keamanan**: Hash kata sandi `bcrypt`, pencabutan sesi via `token_version` saat ganti sandi/perubahan role, account lockout setelah 5 percobaan gagal login (15 menit), proteksi CSRF Origin/Referer, validasi input `Zod`, magic-byte upload & sandbox header pada `/uploads/*`, serta validasi timestamp dan nominal pada webhook DOKU.
- **Deploy Produksi**: Wajib menggunakan HTTPS reverse proxy, `NODE_ENV=production`, `TRUST_PROXY`, `CORS_ORIGIN` & `PUBLIC_FRONTEND_URL` eksplisit, rotasi `JWT_SECRET` & `PAYMENT_WEBHOOK_SECRET`, dompet signer baru non-Hardhat, dan backup berkala `backend/database.sqlite` + `backend/uploads/`.
