# ZakatChain Blockchain Workspace

Canonical Hardhat `2.29` and Solidity `0.8.24` workspace for the `ZakatVerify` on-chain audit hash registry.

## Architecture & Invariants

- **Contract:** `contracts/ZakatVerify.sol`
  - Stores a 1-slot packed `Report { bool exists; bool revoked; uint64 timestamp; }` per `bytes32` report hash (`ethers.id(audit_hash)`).
  - Separates governance (`owner`, 2-step `Ownable2Step` via `transferOwnership` + `acceptOwnership`) from daily report anchoring (`registrar` via `setRegistrar`).
  - Enforces sticky revocation (`revokeReport`): keeps `exists = true` and preserves the original registration `timestamp`, blocking re-registration.
  - Emits `ReportRegistered`, `ReportRevoked`, `RegistrarUpdated`, `OwnershipTransferStarted`, `OwnershipTransferCancelled`, and `OwnershipTransferred`.

> **Core Principle:** `ZakatVerify` proves only that a report's audit hash was anchored (or revoked) at a given block timestamp — never physical zakat delivery truth in the field.

## Scripts

```bash
# Compile with optimizer (Solidity 0.8.24, runs: 200)
npm run compile

# Run comprehensive unit test suite (test/ZakatVerify.test.cjs)
npm test

# Run tests with gas consumption table
npm run test:gas

# Start local Hardhat node (auto-deploys ZakatVerify and replays SQLite hashes)
npm run node:local

# Deploy & verify on Ethereum Sepolia Testnet (configure .env from .env.example first)
npm run deploy:sepolia
npm run verify:sepolia -- <DEPLOYED_CONTRACT_ADDRESS>
```
