// Local Hardhat-only utility: replays CONFIRMED and REVOKED distribution audit
// hashes from SQLite onto a freshly restarted local Hardhat ZakatVerify contract.
// Refuses production/ambiguous targets and requires explicit opt-in + local RPC/contract.
// Usage:
//   npm run sync:local-chain -- --confirm-local-replay --rpc-url http://127.0.0.1:8545 --contract 0x...
//   ALLOW_LOCAL_CHAIN_REPLAY=1 BLOCKCHAIN_RPC_URL=http://127.0.0.1:8545 ZAKAT_CONTRACT_ADDRESS=0x... npm run sync:local-chain
import path from 'node:path';
import { ethers } from 'ethers';
import { refreshUploadDirectory } from './middleware/upload.js';
import { checkRecord, matchesRecord, PUBLIC_REVOKE_REASON, type AuditRecord } from './utils/recordIntegrity.js';
import { initDb } from './models/db.js';
import {
  loadBackendEnv,
  parseCliOption,
  resolveDatabasePath,
  validateNonProductionTarget,
} from './utils/runtimeEnv.js';
import { CONTRACT_ABI, type ZakatContract } from './utils/web3.js';

async function main() {
  const argv = process.argv.slice(2);
  const env = loadBackendEnv({ argv });

  const cliDb = parseCliOption(argv, '--db');
  const cliUploadDir = parseCliOption(argv, '--upload-dir');
  if (cliDb) process.env.DATABASE_PATH = resolveDatabasePath(cliDb);
  if (cliUploadDir) process.env.UPLOAD_DIR = path.resolve(cliUploadDir);
  const uploadDir = refreshUploadDirectory();
  const dbPath = resolveDatabasePath(cliDb);

  const dryRun = argv.includes('--dry-run');
  const replayOptIn = argv.includes('--confirm-local-replay')
    || /^(1|true)$/i.test(process.env.ALLOW_LOCAL_CHAIN_REPLAY?.trim() ?? '');
  const rpcUrl = parseCliOption(argv, '--rpc-url') ?? process.env.BLOCKCHAIN_RPC_URL?.trim() ?? '';
  const contractAddress = parseCliOption(argv, '--contract') ?? process.env.ZAKAT_CONTRACT_ADDRESS?.trim() ?? '';

  const check = validateNonProductionTarget({
    tool: 'SYNC LOCAL CHAIN',
    dbPath,
    envFileNodeEnv: env.envFileNodeEnv,
    requireExplicitReplayOptIn: true,
    replayOptIn,
    rpcRequested: true,
    rpcUrl,
    contractAddress,
  });
  if (!check.ok) {
    for (const reason of check.reasons) {
      console.error(`[SYNC LOCAL CHAIN] Ditolak: ${reason}`);
    }
    process.exit(1);
  }

  if (dryRun) {
    console.log(
      `[SYNC LOCAL CHAIN DRY-RUN] Target valid | env=${env.loaded ? env.envPath : 'process/default'} | db=${dbPath} | uploadDir=${uploadDir} | rpc=${rpcUrl} | contract=${contractAddress}`
    );
    return;
  }

  // Disable ethers' 250ms RPC response cache so sequential automined Hardhat
  // writes never reuse a stale nonce (`NONCE_EXPIRED` on rapid loops).
  const provider = new ethers.JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 31337n) {
      console.error(`[SYNC LOCAL CHAIN] Ditolak: hanya untuk Hardhat chainId 31337 (terdeteksi ${network.chainId}).`);
      process.exit(1);
    }

    const code = await provider.getCode(contractAddress);
    if (!code || code === '0x') {
      console.error(`[SYNC LOCAL CHAIN] Bytecode kontrak kosong di ${contractAddress}. Deploy ZakatVerify terlebih dahulu.`);
      process.exit(1);
    }

    const signer = process.env.BLOCKCHAIN_PRIVATE_KEY?.trim()
      ? new ethers.Wallet(process.env.BLOCKCHAIN_PRIVATE_KEY.trim(), provider)
      : await provider.getSigner(0);
    const signerAddress = await signer.getAddress();
    const contract = new ethers.Contract(contractAddress, CONTRACT_ABI, signer) as unknown as ZakatContract;
    const ownerAddress = await contract.owner();
    if (ownerAddress.toLowerCase() !== signerAddress.toLowerCase()) {
      console.error(
        `[SYNC LOCAL CHAIN] Ditolak: signer (${signerAddress}) bukan owner kontrak ZakatVerify (${ownerAddress}).`
      );
      process.exit(1);
    }

    const db = await initDb(dbPath);
    try {
      const rows = await db.all<Array<AuditRecord & { blockchain_status: string }>>(
        `SELECT *
         FROM transactions
         WHERE audit_hash IS NOT NULL
           AND blockchain_status IN ('CONFIRMED', 'REVOKED')
         ORDER BY id ASC`
      );

      let restored = 0;
      let revokedRestored = 0;
      let incompleteRevocations = 0;

      for (const row of rows) {
        if (!row.audit_hash || !matchesRecord(await checkRecord(db, row))) {
          if (row.blockchain_status === 'REVOKED') incompleteRevocations += 1;
          console.warn('[SYNC LOCAL CHAIN] Integritas laporan tidak terkonfirmasi, ID', row.id);
          continue;
        }
        const formattedHash = ethers.id(row.audit_hash);
        const [exists, , isRevoked]: [boolean, bigint, boolean] = await contract.verifyReport(formattedHash);

        // Registration and revocation are separate writes. An interrupted replay
        // must never leave a previously revoked report active on a fresh node.
        if (!exists && row.blockchain_status === 'REVOKED') {
          incompleteRevocations += 1;
          console.warn('[SYNC LOCAL CHAIN] Hash REVOKED tidak didaftarkan ulang, ID', row.id);
          continue;
        }

        if (!exists) {
          if (!row.proof_url || !row.file_hash || (row.proof_status === 'REJECTED' && row.blockchain_status !== 'REVOKED')) {
            console.warn('[SYNC LOCAL CHAIN] Laporan tanpa bukti atau ditolak dilewati, ID', row.id);
            continue;
          }
          const nonce = await provider.getTransactionCount(signerAddress, 'pending');
          const tx = await contract.registerReport(formattedHash, row.id, { nonce });
          const receipt = await tx.wait();
          if (receipt && receipt.status === 1) {
            await db.run(
              'UPDATE transactions SET tx_hash = ?, block_number = ? WHERE id = ?',
              [tx.hash, receipt.blockNumber, row.id]
            );
            restored += 1;
          }
        }

        if (row.blockchain_status === 'REVOKED' && !isRevoked) {
          const nonce = await provider.getTransactionCount(signerAddress, 'pending');
          const revokeTx = await contract.revokeReport(
            formattedHash,
            PUBLIC_REVOKE_REASON,
            { nonce }
          );
          const revokeReceipt = await revokeTx.wait();
          if (!revokeReceipt || revokeReceipt.status !== 1) {
            throw new Error('Pencabutan replay belum terkonfirmasi. Periksa status sebelum mencoba lagi.');
          }
          await db.run(
            'UPDATE transactions SET revoke_tx_hash = ? WHERE id = ?',
            [revokeTx.hash, row.id]
          );
          revokedRestored += 1;
        }
      }

      if (incompleteRevocations > 0) {
        throw new Error(`Replay tidak lengkap: ${incompleteRevocations} laporan REVOKED tidak dipulihkan. Periksa arsip dan status node.`);
      }
      console.log(
        `[SYNC LOCAL CHAIN] Selesai: ${restored} laporan dipulihkan ke kontrak ${contractAddress}${revokedRestored > 0 ? `, ${revokedRestored} status revoke disinkronkan` : ''}.`
      );
    } finally {
      await db.close();
    }
  } finally {
    provider.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('[SYNC LOCAL CHAIN ERROR]', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
