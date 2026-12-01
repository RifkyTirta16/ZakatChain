# Active Task / Recovery Checkpoint

**Updated:** 2026-12-02 · **Branch:** `feat/web3-portfolio-audit-tests` · **Status:** **Audit Kritis Portofolio Web3, Unit Test Suite Hardhat (`28/28` pass), Konfigurasi Etherscan V2 Sepolia + Sourcify, dan Dokumentasi Threat Model selesai** (siap di-review & dibuka Pull Request ke `main`). Server pengembangan lokal tidak dijalankan ulang dalam sesi audit ini.

## Completed
- **Audit Kritis Menyeluruh (Tanpa Ubah ABI/Logika Kode Aplikasi):**
  - Mengaudit `blockchain/contracts/ZakatVerify.sol` & `hardhat.config.cjs`, seluruh endpoint/controller/utils di `backend/blockchain/`, serta `frontend/src/` termasuk cek `.env` & riwayat Git (`0` secret terlacak).
  - Mengidentifikasi dan mendokumentasikan temuan **High**, **Medium**, dan **Low/Nice-to-have** ke [`agent-memory/KNOWN_ISSUES.md`](KNOWN_ISSUES.md) untuk PR hardening terpisah setelah persetujuan.
- **Hardhat Test Suite, Gas Profiling & Konfigurasi Verifikasi Sepolia (`blockchain/`):**
  - Membuat `/home/jarvis/ZakatChain/blockchain/test/ZakatVerify.test.cjs` berisi **28 unit test** (deploy, register valid, guard zero/duplicate, invariant sticky revocation, ownership transfer, edge cases, dan kompatibilitas ABI `ZakatVerify`), lulus **28/28** beserta profil gas (`npm run test:gas`).
  - Memperbarui `/home/jarvis/ZakatChain/blockchain/hardhat.config.cjs`, `.env.example`, `scripts/deploy.cjs`, `package.json`, dan `.github/workflows/ci.yml` untuk mendukung Etherscan V2 (`ETHERSCAN_API_KEY`), Sourcify, tunggu 5 konfirmasi blok non-lokal saat deploy, dan CI otomatis `npm test`.
- **Dokumentasi Portofolio Global (`README.md`, `ARCHITECTURE.md`, `agent-memory/ARCHITECTURE.md`):**
  - Menambahkan bagian **Threat Model & Security Assumptions** (Single-Owner EOA vs rekomendasi **Safe Multisig** + `Ownable2Step` + `REGISTRAR`, derivasi hash `SHA-256 -> ethers.id -> bytes32`, Zero-PII boundary), panduan test & Sepolia deploy/verify, serta slot registri kontrak Sepolia terverifikasi.

## Remaining / Next Action
- **Review & Merge PR:** Tinjau branch `feat/web3-portfolio-audit-tests` dan merge ke `main` bila sesuai.
- **Deployment Sepolia Nyata (Bila Diinginkan):** Siapkan `blockchain/.env` (testnet key + `ETHERSCAN_API_KEY`), jalankan `npm run deploy:sepolia` dan `npm run verify:sepolia -- <ADDRESS>`, lalu isi alamat terverifikasi pada tabel registri di `README.md`.
- **PR Hardening Lanjutan (Menunggu Persetujuan):** Tutup temuan **High** dari audit (`explorerController` saat `proof_status = 'REJECTED'`, RPC `withTimeout` publik/anomali, timeout Sepolia >15s, validasi nominal wajib webhook DOKU/umum, `<iframe sandbox>` PDF di `ProofsPage.tsx`, serta pertimbangan upgrade kontrak `ZakatVerify v2` dengan struct packing + `Ownable2Step` + `REGISTRAR` + `Safe Multisig`).
