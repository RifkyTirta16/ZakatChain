# ZakatChain — Architecture Reference

**Updated:** 2026-12-02 · Synchronized with [agent-memory/ARCHITECTURE.md](agent-memory/ARCHITECTURE.md).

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
- **Database:** SQLite (`models/db.ts`, WAL mode, `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`). Additive schema migrations and performance indexes across `users`, `transactions`, `transaction_allocations`, `mustahik`, `campaigns`, `donations`, `payments`, `payment_events`, `anomalies`, `audit_logs`, `reconciliation_logs`, and `poverty_stats` (38 provinces + 114 cities/regencies).
- **Auth & RBAC:** `HttpOnly; SameSite=Lax` JWT cookie sessions (24h) with `token_version` revocation (including `POST /api/auth/logout?all=true`), `bcrypt` (cost 10), lockout tracking + `PATCH /api/users/:id/unlock`, `middleware/auth.ts` (`optionalAuthenticate`, `authenticate`, `authorize`, `authorizeSelfOr`). Roles: `USER | AMIL | AUDITOR | ADMIN`.
- **Audit Hashing & Web3 Reliability (`DEC-003`):** `generateRecordAuditHash` computes a unique record SHA-256 hash over transaction fields + row ID, transformed via `ethers.id(hex)` to `bytes32` for `ZakatVerify.registerReport`. Backend writes serialize through `enqueueChainWrite` using explicit `pending` nonces and explicit timeouts (`utils/web3.ts`), with `GET /api/admin/blockchain/telemetry` exposing signer balance, `owner()` match, latency, and queue depth.
- **Payments, Operational & Public APIs:** Supports campaign and campaign-less donations (`UnifiedPaymentFlow`) via DOKU Checkout Sandbox QRIS + local fallback simulator, polling cooldown + `EXPIRED` sync + amount validation (`utils/doku.ts`), and HMAC-SHA256 webhooks. Exposes `/api/admin/overview`, `/api/reconciliation/three-way` (SQL `period` filter), `/api/payments` + `/api/payments/:sessionId/events`, `/api/transactions/:id` cross-module detail, `/api/transactions/reconcile-batch`, `/api/donations/me/overview`, `/api/public/distributions` (JSON + CSV via `utils/csv.ts`), `/api/explorer/verify/lookup/:query`, and `?meta=1` paginated envelopes.
- **Uploads & Privacy:** Proof uploads validated by magic bytes and stored with random names under `backend/uploads/`. `/uploads/*` is protected by `authenticate` + `authorize(['AMIL', 'AUDITOR', 'ADMIN'])` with attachment + sandbox CSP headers.

## On-Chain (`blockchain/`)

- **Contract:** `ZakatVerify.sol` — owner-only `registerReport(bytes32, uint256)`, `revokeReport(bytes32, string)`, and `transferOwnership(address)` with sticky revocation, zero-hash protection, original timestamp preservation, and `owner()` / `verifyReport(bytes32)` views.
- **Automated Tests & Gas Profiling:** `blockchain/test/ZakatVerify.test.cjs` runs `28` Hardhat + Chai unit tests covering deployment, registration, validation/check-order edge cases, sticky revocation invariants, ownership transfer, and ABI compatibility (`npm test` / `npm run test:gas`).
- **Deployment & Verification:** `scripts/deploy.cjs` supports local Hardhat (`31337`) and Sepolia Testnet (`11155111`, waiting 5 confirmations before Etherscan V2 verification); `hardhat.config.cjs` configures Etherscan V2 single API key verification and Sourcify (`@nomicfoundation/hardhat-verify`).
- **Local Startup Recovery:** `hardhat.config.cjs` hooks `TASK_NODE_SERVER_READY` to deploy `ZakatVerify` and invoke `backend/blockchain/sync_local_chain.ts` (verifying `contract.owner() === signerAddress` before replaying `CONFIRMED`/`REVOKED` hashes onto restarted local Hardhat nodes).

## Threat Model & Security Assumptions

- **Trust Boundary of On-Chain Registry:** `ZakatVerify` proves **hash existence & revocation status only** — never real-world delivery truth. Operational assurance relies on `/uploads` magic-byte/SHA-256 verification, Auditor review (`APPROVED`/`REJECTED`), anomaly scans, and 3-way reconciliation.
- **Single-Owner EOA vs Multisig Safe:** Currently a single `owner` key (`BLOCKCHAIN_PRIVATE_KEY`) in the backend signs `registerReport`, permanent `revokeReport`, and 1-step `transferOwnership`. If the server key is compromised, reports can be maliciously revoked or ownership hijacked; if lost, the registry is permanently bricked. Production deployments should immediately call `transferOwnership` to a **Safe (Gnosis Safe) Multisig (2-of-3 / 3-of-5)** and, in the next contract upgrade, introduce `Ownable2Step`, a separate revocable `REGISTRAR` role for daily anchoring, and tight struct packing (`uint64 timestamp`).
- **Hash Derivation & Independent Verification:** `generateRecordAuditHash` computes a 64-hex SHA-256 `audit_hash` (`utf8`), which the backend hashes a second time via `ethers.id(audit_hash)` (`keccak256(utf8(audit_hash))`) into `bytes32` on-chain. External auditors calling `verifyReport(bytes32)` on Etherscan must supply `formattedHash` (`ethers.id(audit_hash)`), not raw SHA-256 bytes.
- **Zero Public PII Boundary:** Beneficiary identities (`recipient_name`, `mustahik` contacts, `/uploads/*` proof artifacts) are excluded from smart contracts and public routes (`/api/public/*`, `/api/explorer/verify/*`).
- **RPC & Frontend Assumptions:** Public `VITE_RPC_URL` in Vite is bundled into browser JS and must never embed private API keys; Sepolia/Mainnet production operations must account for ~12s block times (>15s sync confirmation timeout) and enforce RPC call timeouts on public endpoints (tracked in `agent-memory/KNOWN_ISSUES.md`).

## Frontend (`frontend/src/`)

- **Entry & Routing:** `main.tsx` mounts `QueryClientProvider` (`src/queryClient.ts`, 60s staleTime) around `MainApp.tsx` inside `<ErrorBoundary>` with lazy-loaded pages & role shells, `RequireRole` (`authHydrating` guard + `canAccessPath` redirect validation), and Vite chunking without eager `vendor-web3` or `recharts` preloads on `/`.
- **Dual-Altitude UX (`DESIGN.md`):**
  - *Muzakki & Public:* Concise Indonesian UX centered on `LandingPage`, `ZakatCalculatorPage`, `UnifiedPaymentFlow`, `PaymentSuccessCard`, `DonorHome`, `MyDonationsPage` (`DonationReceiptDrawer` for BSZ & proportional trace), `PublicTransparencyPage` (`87,5%` / `12,5%` amil policy, integrity scorecard, paginated non-PII CSV export), and progressive `PublicVerify` (*Verdict First, Hash Second*).
  - *Admin & Staff:* Consolidated Command Center (`AdminHome` 4-tab view, `PaymentWebhookMonitor`, `TransactionDetailDrawer` across transactions/proofs/anomalies/audit), `ReconciliationPage` (clickable 3-way view), `RolesPermissionsPage` (lockout & unlock), `NetworkMonitorPage`, `MustahikPage` (8-Asnaf summary), `PovertyMapping` (38 provinces + 114 cities, `PovertyImportModal`), and paginated operational ledgers.
- **Environment Config:** Dev requests route via Vite `/api` and `/uploads` proxies; production builds use `VITE_API_URL`. Chain config uses `VITE_CHAIN_ID`, `VITE_RPC_URL`, and `VITE_ZAKAT_CONTRACT_ADDRESS` via `viem` (`src/web3.ts`).

## Verification Gates

- `cd blockchain && npx hardhat compile && npm test` (`28` unit tests passing)
- `cd backend && npx tsc --noEmit`
- `cd frontend && npx tsc -b && npm run lint && npm run build` (`"strict": true`, `oxlint` `0 warnings / 0 errors`, Vite chunked build)
