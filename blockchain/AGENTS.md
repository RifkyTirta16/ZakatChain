# ZakatChain Blockchain Workspace Instructions

Canonical Hardhat `2.29` (CommonJS `.cjs`) + Solidity `0.8.24` workspace for `ZakatVerify.sol`.

## Layout

- `contracts/ZakatVerify.sol` — On-chain hash registry (`Ownable2Step`, delegated `registrar`, 1-slot packed `Report`).
- `test/ZakatVerify.test.cjs` — Mocha + Chai Hardhat unit test suite (must use `.cjs` per Hardhat 2.29 `isJavascriptFile` discovery rules).
- `scripts/deploy.cjs` — Local (`31337`) and Sepolia (`11155111`) deployment script with 5-block wait before Etherscan V2 verification.
- `hardhat.config.cjs` — Optimizer enabled (`runs: 200`), Etherscan V2 + Sourcify verification config, gas reporter toggle, and `TASK_NODE_SERVER_READY` local sync hook.

## Verification

```bash
npx hardhat compile --force && npm run test:gas
```
