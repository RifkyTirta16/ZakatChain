# ZakatChain — Architecture Reference

**Updated:** 2026-12-13 · Synchronized with [agent-memory/ARCHITECTURE.md](agent-memory/ARCHITECTURE.md).

## Monorepo Layout

```
ZakatChain/
├── .github/workflows/  GitHub Actions CI (blockchain, backend, frontend)
├── backend/            Express 5 API (TypeScript, ESM, tsx runtime, SQLite, ethers v6)
├── blockchain/         Canonical Hardhat 2.29 workspace (ZakatVerify.sol, Solidity 0.8.24)
├── docs/               Audit history & UI design specifications
└── frontend/           React 19 + Vite 8 + Tailwind 3 + React Router 7 + TanStack Query + viem
```

> **Note:** Legacy `contracts/` and empty `backend/contracts/` were removed per `DEC-007`; `blockchain/` is the sole canonical smart contract workspace.

## Backend (`backend/blockchain/`)

- **Entry:** `index.ts` — Express 5 (`port 5000`), `trust proxy` (`loopback` default), strict security headers (`nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`), explicit CORS allowlist in production (fail-closed `Origin` CSRF guard for cookie mutations) with loopback flexibility in non-production, scoped auth/global rate limiters, and lazy SQLite initialization.
- **Database:** SQLite (`models/db.ts`, WAL mode, `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`). Additive schema migrations (incl. `transactions.audit_salt`) and performance indexes across `users`, `transactions`, `transaction_allocations`, `mustahik`, `campaigns`, `donations`, `payments`, `payment_events`, `anomalies`, `audit_logs`, `reconciliation_logs`, and `poverty_stats` (38 provinces + 114 cities/regencies).
- **Transaksi dan audit (DEC-009)** — Pada koneksi SQLite bersama, `backend/blockchain/models/db.ts` mengantrekan transaksi dan kueri terpisah. Perubahan bukti, anomali, rekonsiliasi, distribusi, status blockchain lokal dan pembayaran mewajibkan audit dalam transaksi yang sama. RPC berlangsung di luar transaksi SQL. Untuk pembayaran, `backend/blockchain/utils/paymentSettlement.ts` menyatukan pencocokan ID, nominal rupiah bulat, status dan pengendalian duplikasi.
- **Integritas laporan (DEC-010)** — `backend/blockchain/utils/recordIntegrity.ts` menghitung ulang hash dan memeriksa SHA-256 berkas bukti. Laporan baru memakai `audit_salt` berawalan `v2:` beserta 128 bit acak. Format ini juga mencakup ID program, ID mustahik, waktu pencatatan dan alokasi berurutan. Hash lama tetap mengikuti format saat dibuat. Status BSZ menggunakan tahun WIB. Laporan yang ditampilkan untuk BSZ terkonfirmasi hanya mewakili program. Alasan pencabutan bebas disimpan lokal, kontrak menerima alasan umum.
- **Sesi dan MFA (DEC-011)** — Cookie HttpOnly bertanda tangan mengacu ke `auth_sessions` (maksimal 24 jam). Express memeriksa status sesi, role dan versi. Token Supabase serta rahasia TOTP di `mfa_factors` memakai AES-256-GCM dengan konteks per baris. Penyegaran token serentak digabung per sesi dalam satu proses Node. ADMIN dan AUDITOR lokal maupun Supabase harus menyelesaikan tiket MFA terpisah (5 menit, 5 percobaan). Reset email memerlukan PKCE dan cookie peramban, membatalkan sesi tanpa menghapus faktor.
- **Supabase Auth (DEC-008)** — Express menangani login email dan verifikasi `/auth/v1/user`. `users.supabase_id` unik memetakan UUID terverifikasi ke ID lokal. SQLite menentukan role dan `token_version`. React menunggu `/api/auth/me` sebelum merender halaman privat, termasuk saat profil tersimpan di browser.
- **Auth & RBAC:** `HttpOnly; SameSite=Lax` JWT cookie sessions (24h maximum for both login methods) with `token_version` revocation (including `POST /api/auth/logout?all=true` & `seed_admin.ts --update`), `bcrypt` (cost 10), lockout tracking + `PATCH /api/users/:id/unlock`, `middleware/auth.ts` (`optionalAuthenticate`, `authenticate`, `authorize`, `authorizeSelfOr`). Roles: `USER | AMIL | AUDITOR | ADMIN`.
- **Audit Hashing & Web3 Reliability (`DEC-003`):** `generateRecordAuditHash` computes a unique salted SHA-256 hash over transaction fields + row ID + 128-bit CSPRNG `audit_salt`, transformed via `ethers.id(hex)` to `bytes32` for `ZakatVerify.registerReport`. Backend writes serialize through `enqueueChainWrite` using explicit `pending` nonces, Sepolia-safe confirmation timeout (`45s`, configurable via `CHAIN_TX_WAIT_TIMEOUT_MS`), mempool/receipt pre-checks before retries, RPC `withTimeout()` on public explorer & anomaly loops, and `GET /api/admin/blockchain/telemetry` exposing signer balance, `owner()` + `registrar()` authorization telemetry, latency, and queue depth.
- **Payments, Operational & Public APIs:** Supports campaign and campaign-less donations (`UnifiedPaymentFlow`) via DOKU Checkout Sandbox QRIS + local fallback simulator, bounded polling cooldown + `EXPIRED` sync + mandatory `amount` & timestamp replay validation (`paymentController.ts` / `utils/doku.ts`), and HMAC-SHA256 webhooks. Exposes `/api/admin/overview`, `/api/reconciliation/three-way` (SQL `period` filter), `/api/payments` + `/api/payments/:sessionId/events`, `/api/transactions/:id` cross-module detail, `/api/transactions/reconcile-batch`, `/api/donations/me/overview`, `/api/public/distributions` (REVOKED-excluded JSON + CSV via `utils/csv.ts`), `/api/explorer/verify/lookup/:query` (proof-aware verdict: `VERIFIED | PROOF_REJECTED | REVOKED | CHAIN_UNAVAILABLE | NOT_FOUND_ON_CHAIN`), and `?meta=1` paginated envelopes.
- **Uploads & Privacy:** Proof uploads validated by magic bytes and stored with random names under `backend/uploads/`. `/uploads/*` is protected by `authenticate` + `authorize(['AMIL', 'AUDITOR', 'ADMIN'])` with attachment + sandbox CSP headers, and frontend PDF previews enforce `/uploads/*` path validation + `<iframe sandbox="">`.

## On-Chain (`blockchain/`)

- **Contract:** `ZakatVerify.sol` (locked `pragma solidity 0.8.24;`) — 1-slot packed `Report` struct (`bool exists; bool revoked; uint64 timestamp;`), `Ownable2Step` (`transferOwnership` -> `acceptOwnership` / `cancelOwnershipTransfer`), delegated `registrar` hot-signer role (`setRegistrar`), authorization-first `registerReport(bytes32, uint256)` (`reportId != 0`), sticky non-empty `revokeReport(bytes32, string calldata)`, and `owner()` / `pendingOwner()` / `registrar()` / `verifyReport(bytes32)` views.
- **Automated Tests & Gas Profiling:** `blockchain/test/ZakatVerify.test.cjs` runs `27` Hardhat + Chai unit tests with Solidity optimizer enabled (`runs: 200`), achieving `689,460` deploy gas and `48,892` avg `registerReport` gas (`npm test` / `npm run test:gas`).
- **Deployment & Verification:** `scripts/deploy.cjs` supports local Hardhat (`31337`) and Sepolia Testnet (`11155111`, waiting 5 confirmations before Etherscan V2 verification); `hardhat.config.cjs` configures Etherscan V2 single API key verification and Sourcify (`@nomicfoundation/hardhat-verify`).
- **Local Startup Recovery:** `hardhat.config.cjs` hooks `TASK_NODE_SERVER_READY` to deploy `ZakatVerify` and invoke `backend/blockchain/sync_local_chain.ts` (verifying `contract.owner() === signerAddress` before replaying `CONFIRMED`/`REVOKED` hashes onto restarted local Hardhat nodes).

## Threat Model & Security Assumptions

- **Trust Boundary of On-Chain Registry:** `ZakatVerify` proves **hash existence & revocation status only** — never real-world delivery truth. Operational assurance relies on `/uploads` magic-byte/SHA-256 verification, Auditor review (`APPROVED`/`REJECTED`), anomaly scans, and 3-way reconciliation. Public verification explicitly surfaces `PROOF_REJECTED` when an auditor rejects a proof prior to on-chain revocation.
- **Delegated Hot-Signer vs Cold Multisig Safe:** `ZakatVerify` separates `registrar` (intended for the backend server `BLOCKCHAIN_PRIVATE_KEY` to execute `registerReport` only) from `owner` (intended for a **Safe Multisig 2-of-3 / 3-of-5** governing `revokeReport`, `setRegistrar`, and `Ownable2Step` ownership changes). Compromising the backend key allows new registrations until `owner` calls `setRegistrar(address(0))`, without granting revocation or ownership takeover rights.
- **Hash Derivation & Independent Verification:** `generateRecordAuditHash` computes a 64-hex SHA-256 `audit_hash` over canonicalized record fields + `record_id` + CSPRNG `audit_salt`, then double-hashes via `ethers.id(audit_hash)` (`keccak256(utf8(audit_hash))`) into `bytes32`. Public `/verify` exposes both `audit_hash` and `On-Chain Key (bytes32)` plus direct Etherscan `#readContract` links.
- **Zero Public PII Boundary:** Beneficiary identities (`recipient_name`, `mustahik` contacts, `audit_salt`, `/uploads/*` proof artifacts) are excluded from smart contracts and public routes (`/api/public/*`, `/api/explorer/verify/*`).
- **RPC & Client Key Hygiene:** `VITE_RPC_URL` is bundled into browser JS and documented to use public endpoints only (never private Alchemy/Infura API keys); `NetworkMonitorPage` masks any embedded RPC path/query tokens before rendering.

## Frontend (`frontend/src/`)

- **Entry & Routing:** `main.tsx` mounts `QueryClientProvider` (`src/queryClient.ts`, 60s staleTime) around `MainApp.tsx` inside `<ErrorBoundary>` with lazy-loaded pages & role shells, `RequireRole` (`authHydrating` guard + `canAccessPath` redirect validation), and Vite chunking without eager `vendor-web3` or `recharts` preloads on `/`.
- **Dual-Altitude UX (`DESIGN.md`):**
  - *Muzakki & Public:* Concise Indonesian UX centered on `LandingPage`, `ZakatCalculatorPage`, `UnifiedPaymentFlow`, `PaymentSuccessCard`, `DonorHome`, `MyDonationsPage` (`DonationReceiptDrawer` for BSZ & proportional trace), `PublicTransparencyPage` (`87,5%` / `12,5%` amil policy, integrity scorecard, paginated non-PII CSV export), and progressive `PublicVerify` (*Verdict First, Hash Second*).
  - *Admin & Staff:* Consolidated Command Center (`AdminHome` 4-tab view, `PaymentWebhookMonitor`, `TransactionDetailDrawer` across transactions/proofs/anomalies/audit), `ReconciliationPage` (clickable 3-way view), `RolesPermissionsPage` (lockout & unlock), `NetworkMonitorPage`, `MustahikPage` (8-Asnaf summary), `PovertyMapping` (38 provinces + 114 cities, `PovertyImportModal`), and paginated operational ledgers.
- **Environment Config:** Dev requests route via Vite `/api` and `/uploads` proxies; production builds use `VITE_API_URL`. Chain config uses `VITE_CHAIN_ID`, `VITE_RPC_URL`, and `VITE_ZAKAT_CONTRACT_ADDRESS` via `viem` (`src/web3.ts`).

## Verification Gates

- `cd blockchain && npx hardhat compile && npm test` (`27` unit tests passing)
- `cd backend && npx tsc --noEmit`
- `cd frontend && npx tsc -b && npm run lint && npm run build` (`"strict": true`, `oxlint` `0 warnings / 0 errors`, Vite chunked build)
