# Arsitektur dan kontrak integrasi ZakatChain

[TERVERIFIKASI: frontend/src/main.tsx, frontend/src/MainApp.tsx, backend/blockchain/index.ts:31–190, blockchain/contracts/ZakatVerify.sol] Peta audit `b459f1e`. [Catatan implementasi](agent-memory/ARCHITECTURE.md) dan [keputusan teknis](agent-memory/DECISIONS.md) melengkapi dokumen ini.

```mermaid
flowchart LR
  U[Peramban] --> V[React dan Vite]
  V -->|API dan cookie| E[Express]
  V -->|Baca RPC via viem| R[Ethereum RPC]
  E -->|Sesi dan peran| D[(SQLite)]
  E -->|Email dan PKCE| A[Supabase Auth]
  E -->|Berkas| S[Disk privat atau Supabase Storage]
  E -->|Checkout| P[DOKU]
  P -->|Notifikasi bertanda tangan| E
  E -->|ethers dan signer server| R
  R --> C[ZakatVerify]
```

## Siapa yang memegang data

[TERVERIFIKASI: backend/blockchain/models/db.ts, pemeriksaan schema setelah seed] SQLite memiliki 16 tabel aplikasi dan satu view `sealed_distribution_ids`. Perubahan skema saat ini dijalankan dalam `initDb` saat pertama kali API memerlukan DB atau saat CLI membukanya. `GET /health` tidak memanggil migrasi.

| Kelompok | Tabel | Hubungan penting |
|---|---|---|
| Identitas | `users`, `auth_sessions`, `mfa_factors`, `local_profiles` | UUID Supabase dipetakan ke ID lokal. Peran dan versi sesi diperiksa di SQLite. Profil lokal terenkripsi. |
| Program | `campaigns`, `donations`, `payments`, `payment_events` | Donor dan program terkait donasi. Referensi pembayaran memasangkan sesi. ID event dipakai untuk idempotensi. |
| Penyaluran | `mustahik`, `distribution_drafts`, `transactions`, `transaction_allocations` | Draf terikat pemilik dan versi. Referensi program dan mustahik dapat kosong. Satu laporan dapat mencakup beberapa wilayah. |
| Pengawasan | `audit_logs`, `anomalies`, `reconciliation_logs` | Perubahan penting, temuan dan snapshot saldo. Jangan menyalin PII ke bukti uji. |
| Statistik | `poverty_stats` | Kode wilayah, tingkat dan periode. Perubahan dataset memperbarui acuan aktif. |

Gambar dan PDF disimpan terpisah. SQLite menyimpan referensi dan hash berkas. Hash saja tidak memulihkan berkas, profil, detail transaksi, atau kunci. Pulihkan SQLite, arsip disk, Storage dan kunci yang tepat secara berpasangan.

## Empat alur yang harus dipertahankan

1. **Identitas.** [TERVERIFIKASI: backend/blockchain/controllers/authController.ts:59–165, backend/blockchain/utils/authSession.ts:94–145, backend/blockchain/middleware/auth.ts] Login lokal memeriksa bcrypt. Email menggunakan Supabase Auth. Keduanya melewati faktor kedua untuk ADMIN/AUDITOR. Tiket MFA berlaku lima menit. Cookie sesi HttpOnly, SameSite Lax, Secure di produksi. JWT membawa referensi sesi, server mencocokkan pengguna, peran, versi dan masa berlaku sampai 24 jam. `frontend/src/MainApp.tsx` memuat ulang `/auth/me`. Identitas di localStorage hanya untuk UI. Pemulihan email memakai PKCE di peramban peminta.
2. **Donasi.** [TERVERIFIKASI: backend/blockchain/controllers/paymentController.ts:167–273,406–510, backend/blockchain/utils/paymentSettlement.ts:54–140] Frontend membuat sesi setelah login. Backend memilih gateway atau sandbox sesuai konfigurasi. Webhook generik dan DOKU punya pemeriksaan tanda tangan berbeda. Server memadankan sesi, nominal dan status sebelum mengubah donasi, pembayaran, event, angka program dan jejak audit. Rekonsiliasi saldo berbeda dari pengiriman ulang hash. Keterkaitan donor dengan distribusi per program tidak membuktikan uang individu sampai ke penerima tertentu.
3. **Penyaluran.** [TERVERIFIKASI: backend/blockchain/controllers/distributionDraftController.ts, backend/blockchain/controllers/transactionController.ts:233–382, backend/blockchain/utils/recordIntegrity.ts] Draf terpisah, terenkripsi, tidak berisi berkas. Finalisasi memvalidasi data, jumlah alokasi dan satu file maksimum 5 MB. Backend menyimpan objek sebelum transaksi SQLite, menutup versi draf secara atomik bersama penyimpanan laporan, alokasi, hash dan audit. Saat rollback, backend mencoba membersihkan objek. RPC terjadi setelah commit. Tiga status penting adalah `PENDING_BLOCKCHAIN`, `CONFIRMED` dan `REVOKED`. Status bukti `PENDING/APPROVED/REJECTED` berdiri sendiri. Persetujuan auditor tidak otomatis berarti hash sudah tercatat. Penolakan bukti tidak otomatis mencabut hash.
4. **Verifikasi dan peta.** [TERVERIFIKASI: backend/blockchain/controllers/explorerController.ts, backend/blockchain/controllers/publicController.ts:43–90, backend/blockchain/controllers/mappingController.ts:158–220,273–330] Explorer mencocokkan identitas laporan, hasil hitung ulang dan status kontrak. Portal publik memakai agregat dan proyeksi data. Total penyaluran terverifikasi memerlukan CONFIRMED dan APPROVED. Perbandingan 2026 WIB memakai penyaluran disetujui yang tidak dicabut dan bisa dipetakan. Persentase relatif terhadap total platform di tingkat geografis yang sama. Skor prioritas lama lintas tahun masih simulasi. Angka dari kedua tampilan bisa berbeda.

## Batas blockchain

[TERVERIFIKASI: backend/blockchain/utils/crypto.ts, backend/blockchain/utils/recordIntegrity.ts:32–102, backend/blockchain/controllers/transactionController.ts, blockchain/contracts/ZakatVerify.sol:29–113] SHA-256 berkas dan hash audit laporan memiliki fungsi berbeda. Format v2 mengikat ID, isian, salt, waktu, kampanye, mustahik serta alokasi berurutan. Backend menggunakan `ethers.id` atas string hash audit untuk kunci kontrak. Jangan mengubah serialisasi, urutan alokasi atau cara encoding tanpa fixture kompatibilitas arsip.

Owner atau registrar boleh mendaftarkan hash. Owner mengendalikan registrar, pemindahan kepemilikan dua langkah dan pencabutan. Peran Admin di UI tidak otomatis memberi hak owner pada signer. Alasan rinci tetap di backend, kontrak menerima alasan administratif umum. Pencabutan mempertahankan waktu, tanda keberadaan dan flag revoked. Kontrak tidak membaca file atau melakukan KYC. Syarat bukti ditegakkan aplikasi. Lindungi kunci signer secara terpisah dari akun staf.

## Katalog HTTP

[TERVERIFIKASI: backend/blockchain/index.ts:134–190, backend/blockchain/routes/*.ts] Semua jalur berikut memakai awalan `/api` kecuali dua yang ditandai. Browser memakai cookie. Middleware juga menerima Bearer dengan sesi yang sah (lihat `backend/blockchain/middleware/auth.ts:20–26`). Parameter `:id` mengacu ke sumber daya terkait. `S` berarti sesi sah, `M` AMIL, `A` ADMIN, `R` AUDITOR. Setiap kelompok merujuk ke modul `backend/blockchain/routes/<nama>Routes.ts`. JSON umum, multipart untuk finalisasi, CSV hanya pada ekspor terkait.

| Modul | Metode dan jalur | Akses dan aturan |
|---|---|---|
| index | GET `/health`, GET `/uploads/:filename` tanpa awalan | Publik untuk health. M/R/A untuk bukti dengan referensi dan hash sah |
| auth | POST `/auth/{register,login,logout,forgot-password,reset-password,mfa/verify}` | Login dan pendaftaran sesuai konfigurasi. Logout sesi opsional. Reset perlu kode dan cookie PKCE. MFA perlu tiket. |
| auth | GET `/auth/me`, GET/PATCH `/auth/profile`, PATCH `/auth/password` | S, akun sendiri |
| campaign | GET `/campaigns` dan `/campaigns/:id`, POST `/campaigns`, PATCH `/campaigns/:id` | Baca publik, tulis A/M |
| public | GET `/public/{transparency,network,distributions}` | Publik, distributions juga mendukung format CSV |
| explorer | GET `/explorer/verify/{:id,hash/:hash,lookup/:query}` | Publik, respons terbatas |
| dashboard | GET `/dashboard/stats` | S, data sesuai peran |
| donation | GET `/donations`, `/donations/me/overview`, `/donations/donor/:donor_id`, `/donations/:id/trace` | Daftar M/R/A, overview S, riwayat dan trace pemilik atau A/R |
| payment | POST `/payments/{generate,session,create}`, POST `/payment/generate` | S, termasuk alias lama |
| payment | GET `/payments/{status/:sessionId,verify/:paymentId}`, GET `/payments`, GET `/payments/:sessionId/events` | S dengan cek akses sesi, daftar dan event A/R |
| payment | POST `/payments/{webhook,doku/notify}` | Callback provider, verifikasi tanda tangan dan nominal |
| payment | POST `/payments/sandbox/confirm/:sessionId`, GET `/payments/sandbox/session/:sessionId`, POST `/payments/sandbox/scan-confirm/:sessionId` | Khusus nonproduksi. Konfirmasi pertama perlu sesi. QR memakai token. |
| transaction | GET `/transactions` dan `/transactions/:id`, POST `/transactions`, GET/POST `/transactions/drafts` | Baca M/R/A, finalisasi M/A, draf hanya pembuat M/A |
| transaction | PATCH `/transactions/:id/{reconcile,revoke}`, POST `/transactions/reconcile-batch` | A, tindakan sensitif |
| proof | PATCH `/proofs/verify/:id` | A/R, alasan wajib saat menolak |
| mustahik | GET `/mustahik` dan `/mustahik/:id`, POST `/mustahik`, PATCH `/mustahik/:id` | Baca M/R/A, tulis M/A |
| mapping | GET `/mapping/{stats,recommendations,region/:region}`, POST `/mapping/import` | Baca S, impor M/A |
| anomaly | GET `/anomalies`, POST `/anomalies/scan`, PATCH `/anomalies/:id/resolve` | A/R |
| reconciliation | POST `/reconciliation/run`, GET `/reconciliation/{history,three-way}` | Jalankan A, baca A/R |
| admin, audit, export | GET `/admin/{overview,blockchain/telemetry}`, GET `/audit`, GET `/export/csv` | A/R |
| user | GET `/users`, PATCH `/users/:id/{role,unlock}` | A |

Gunakan [prosedur tes](TESTING.md) untuk membedakan pemeriksaan rute statis dari bukti uji HTTP. Saat mengubah rute, periksa fungsi controller, middleware dan pemanggil di frontend bersama-sama.
## Batas kepercayaan dan pengendalian risiko

[TERVERIFIKASI: backend/blockchain/index.ts:40–167, backend/blockchain/models/db.ts, backend/blockchain/utils/web3.ts, frontend/src/utils/api.ts, frontend/src/web3.ts, blockchain/contracts/ZakatVerify.sol] Anggap input browser, berkas, callback dan jawaban RPC sebagai masukan yang harus diperiksa. [ASUMSI] Pengendalian berikut memerlukan pengujian ulang di lingkungan tujuan.

| Batas | Mekanisme yang perlu dipertahankan | Risiko sisa |
|---|---|---|
| Browser → API | Validasi Zod per rute, pemeriksaan sesi dan role server, cookie HttpOnly, origin eksplisit, pemeriksaan Origin/Referer pada mutasi, pembatasan permintaan dan header keamanan. | CORS tidak menggantikan otorisasi. Token provider dan rahasia tidak boleh masuk `VITE_*`. Jangan mengandalkan flag role dalam UI. |
| API → SQLite | FK, WAL, `busy_timeout`, antrean transaksi dan audit. Jangan menunggu RPC di dalam transaksi. | Beberapa proses tidak berbagi antrean. Admin mesin tetap dapat mengubah penyimpanan lokal. Perlu pembandingan dengan snapshot dan hash tepercaya. |
| API → bukti | Pemeriksaan ukuran, tipe dan isi, nama acak, akses staf, bucket privat dan pencocokan digest. | Pencocokan berkas tidak menguji isi faktual sebuah foto. Audit manusia dan arsip diperlukan. |
| Provider → API | Jalur callback khusus, pemeriksaan tanda tangan, waktu, nominal dan idempotensi. | Callback ganda, terlambat dan status berbeda perlu direkonsiliasi. Lihat BE1. |
| API → RPC | Antrean penulisan, pengecekan transaksi dan receipt, batas waktu, status pending. | Timeout tidak berarti transaksi dibatalkan. RPC dapat tertinggal. Periksa jaringan dan receipt sebelum mengulang. |
| Signer → kontrak | `registerReport` memancarkan hash, ID dan waktu. `verifyReport` mengembalikan exists, timestamp dan revoked. `ReportRevoked` memuat alasan yang publik. | Registrar dapat mengirim hash tanpa inspeksi berkas. Owner dapat mencabut. Jangan memasukkan alasan sensitif. Penempatan owner pada multisig masih usulan, belum terbukti aktif. |

Untuk pengecekan independen, pastikan alamat dan jaringan benar, lalu gunakan **On-Chain Key (bytes32)** dari rincian `/verify` pada `verifyReport`. Kunci ini hasil `keccak256` atas teks heksadesimal hash audit. Cocokkan juga ID event registrasi. Periksa flag revoked walaupun exists bernilai true. Data fisik penerima, file, salt dan kata sandi tetap di luar kontrak.

## Tata kelola signer, kondisi berhenti retry & pencabutan (`CH2` #25)

[TERVERIFIKASI: blockchain/contracts/ZakatVerify.sol, backend/blockchain/utils/web3.ts, backend/blockchain/controllers/transactionController.ts, backend/blockchain/tests/chainGovernanceAndRetry.test.ts]

### Matriks wewenang on-chain vs aplikasi
| Peran / Kunci | `registerReport` | `revokeReport` | `setRegistrar` / `transferOwnership` | Aksi API sensitif |
|---|---|---|---|---|
| **Contract `owner`** (cold wallet / multisig) | Ya | **Ya (eksklusif)** | **Ya (eksklusif, 2-step)** | Tidak disimpan di server produksi |
| **Contract `registrar`** (hot-signer server) | Ya | **Tidak** (ditolak `403 OWNER_AUTHORITY_REQUIRED` sebelum kirim tx) | Tidak | Menjalankan `registerReport` & sinkronisasi status `REVOKED` dari chain |
| **App `ADMIN`** (wajib MFA) | Memicu rekonsiliasi | Memicu `PATCH /transactions/:id/revoke` (sinkron jika sudah dicabut `owner`) | Tidak langsung ke chain | Kelola peran, rekonsiliasi, audit |
| **App `AMIL` / `AUDITOR` / `USER`** | Hanya `AMIL` finalisasi laporan baru | Ditolak `403` | Tidak | Sesuai matriks rute di atas |

### Kondisi berhenti sebelum retry (`reconcile`)
1. `verifyReport(key)` mengembalikan `revoked = true` -> sinkronkan `REVOKED` + audit `RECONCILE_SYNC_REVOKED`, kembalikan `409`, **dilarang mengaktifkan ulang**.
2. `verifyReport(key)` mengembalikan `exists = true, revoked = false` -> pulihkan `tx_hash` lewat event `ReportRegistered`; jika tidak ditemukan hentikan dengan `409` tanpa mengirim ulang `registerReport`.
3. `tx_hash` sudah tercatat dan `getTransaction` masih pending di mempool (`blockNumber === null`) -> hentikan dengan `409` agar tidak memicu duplikat `nonce+1`.
4. `getTransactionReceipt` berstatus `1` tetapi hash tidak ditemukan di kontrak -> hentikan dengan `409` untuk investigasi manual.
5. RPC timeout/tidak terjangkau -> kembalikan `502`, status tetap `PENDING_BLOCKCHAIN` dan provider dihancurkan (`destroy()`).

### Prosedur pencabutan tanpa berbagi kunci `owner` & pemisahan hook lokal
- **Pencabutan produksi (tanpa kunci `owner` di backend):** (1) Pemegang `owner` (cold wallet / multisig) memanggil `ZakatVerify.revokeReport(ethers.id(audit_hash), "Pencabutan administratif")` langsung di jaringan; (2) `ADMIN` memanggil `PATCH /api/transactions/:id/revoke` dengan alasan audit internal; (3) Backend mendeteksi `reportInfo[2] === true` dan menyinkronkan SQLite ke `REVOKED` + mencatat `REVOKE_ON_CHAIN` memakai signer `registrar` tanpa kunci `owner`.
- **Hook lokal (`blockchain/hardhat.config.cjs`):** Kegagalan `sync:local-chain` saat `node:local` kini dicatat eksplisit (`[AUTO-DEPLOY REPLAY FAILED]`) dan tetap membutuhkan opt-in eksplisit `ALLOW_LOCAL_CHAIN_REPLAY=1` (`OP1`). Keputusan pemindahan `owner()` ke multisig produksi tetap terpisah dari perubahan hook lokal.
