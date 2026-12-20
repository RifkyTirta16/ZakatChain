import type { Request } from 'express';
import { ethers } from 'ethers';
import type { Database } from '../models/db.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { canRegisterReport, type AuditRecord } from '../utils/recordIntegrity.js';
import { getBlockchainProvider, getBlockchainWallet, getZakatContract, withTimeout, type ZakatContract } from '../utils/web3.js';
import { recordChainChange, retryRegistration, submitRevocation } from './chainWriteService.js';

const CHAIN_READ_TIMEOUT_MS = 8000;
type ChainRow = AuditRecord & { blockchain_status: string; tx_hash: string | null };

interface ChainOutcome {
  statusCode: number;
  body: Record<string, unknown>;
}

type Provider = ReturnType<typeof getBlockchainProvider>;

async function findRegistration(provider: Provider, contract: ZakatContract, formattedHash: string, transaction: ChainRow) {
  let confirmedHash: string | null = transaction.tx_hash || null;
  let blockNumber: number | null = null;
  if (!confirmedHash) {
    try {
      const currentBlock = await withTimeout(provider.getBlockNumber(), 4000, 'getBlockNumber');
      const fromBlock = Math.max(0, currentBlock - 50_000);
      const logs = await contract.queryFilter(
        contract.filters.ReportRegistered!(formattedHash),
        fromBlock,
        currentBlock
      );
      const matchingLog = logs.find(
        (log) => 'args' in log && log.args?.reportId?.toString() === String(transaction.id)
      );
      if (matchingLog) {
        confirmedHash = matchingLog.transactionHash;
        blockNumber = matchingLog.blockNumber;
      }
    } catch {
      console.error('[RECONCILIATION LOG ERROR]');
    }
  }
  return { confirmedHash, blockNumber };
}

async function syncExistingReport(
  req: Request, transaction: ChainRow, ref: { id: number; hash: string },
  reportInfo: [boolean, bigint, boolean], provider: Provider, contract: ZakatContract, formattedHash: string
): Promise<ChainOutcome> {
  if (reportInfo[2]) {
    await recordChainChange(req, { ...ref, action: 'RECONCILE_SYNC_REVOKED', status: 'REVOKED' });
    return {
      statusCode: 409,
      body: { error: 'Laporan sudah dicabut di smart contract', blockchain_status: 'REVOKED' },
    };
  }

  const { confirmedHash, blockNumber } = await findRegistration(provider, contract, formattedHash, transaction);
  if (!confirmedHash) {
    return {
      statusCode: 409,
      body: { error: 'Report exists on-chain but its transaction hash could not be identified' },
    };
  }

  await recordChainChange(req, {
    ...ref, status: 'CONFIRMED', action: 'RECONCILE_TRANSACTION',
    txHash: confirmedHash, block: blockNumber, reconciled: true,
  });
  return {
    statusCode: 200,
    body: {
      message:
        transaction.blockchain_status === 'CONFIRMED'
          ? 'Transaction is already reconciled'
          : 'Transaction already verified on blockchain',
      tx_hash: confirmedHash,
      blockchain_status: 'CONFIRMED',
      blockchain_timestamp: reportInfo[1].toString(),
    },
  };
}

async function checkPreviousSubmission(provider: Provider, txHash: string): Promise<ChainOutcome | undefined> {
  const existingReceipt = await withTimeout(
    provider.getTransactionReceipt(txHash),
    CHAIN_READ_TIMEOUT_MS,
    'reconcile getTransactionReceipt'
  );
  if (existingReceipt && existingReceipt.status === 1) {
    // A successful transaction alone cannot prove registration of this hash.
    return { statusCode: 409, body: { error: 'Receipt tersedia tetapi hash belum ditemukan di kontrak.' } };
  }

  const inFlight = await withTimeout(
    provider.getTransaction(txHash),
    CHAIN_READ_TIMEOUT_MS,
    'reconcile getTransaction'
  );
  if (inFlight && inFlight.blockNumber === null) {
    return {
      statusCode: 409,
      body: {
        error: 'Transaksi sebelumnya masih menunggu konfirmasi di mempool Ethereum. Coba lagi beberapa saat.',
        tx_hash: txHash,
        blockchain_status: 'PENDING_BLOCKCHAIN',
      },
    };
  }
}

export async function reconcileSingleTransaction(req: Request, numericId: number): Promise<ChainOutcome> {
  const db: Database = req.db;
  const transaction = await db.get<ChainRow>(
    'SELECT * FROM transactions WHERE id = ?',
    [numericId]
  );
  if (!transaction) return { statusCode: 404, body: { error: 'Transaction not found' } };
  if (transaction.proof_status === 'REJECTED' || transaction.blockchain_status === 'REVOKED') {
    return {
      statusCode: 409,
      body: { error: 'Transaksi berstatus ditolak atau dicabut tidak dapat dicatat ke blockchain' },
    };
  }
  if (!transaction.audit_hash) {
    return { statusCode: 409, body: { error: 'Transaction has no audit hash' } };
  }

  if (!await canRegisterReport(db, transaction)) {
    return { statusCode: 409, body: { error: 'Integritas laporan tidak dapat dikonfirmasi.' } };
  }
  const ref = { id: numericId, hash: transaction.audit_hash };
  let provider: Provider | null = null;
  try {
    provider = getBlockchainProvider();
    const wallet = getBlockchainWallet(provider);
    if (!wallet) return { statusCode: 503, body: { error: 'Blockchain signer is not configured' } };
    const contract = getZakatContract(provider);
    const formattedHash = ethers.id(transaction.audit_hash);

    let reportInfo: [boolean, bigint, boolean];
    try {
      reportInfo = await withTimeout(contract.verifyReport(formattedHash), CHAIN_READ_TIMEOUT_MS, 'verifyReport');
    } catch {
      console.error('[RECONCILIATION READ ERROR]');
      return { statusCode: 502, body: { error: 'Could not reach the blockchain; transaction remains retryable' } };
    }

    if (reportInfo[0]) {
      return await syncExistingReport(req, transaction, ref, reportInfo, provider, contract, formattedHash);
    }

    // A pending nonce must not trigger a second registration.
    if (transaction.tx_hash) {
      const blocked = await checkPreviousSubmission(provider, transaction.tx_hash);
      if (blocked) return blocked;
    }

    const txResult = await retryRegistration(req, numericId, formattedHash, {
      audit_hash: ref.hash, blockchain_status: transaction.blockchain_status,
    });

    return {
      statusCode: 200,
      body: {
        message: 'Transaction reconciled successfully',
        tx_hash: txResult,
        blockchain_status: 'CONFIRMED',
      },
    };
  } catch {
    console.error('[RECONCILIATION ERROR]');
    return {
      statusCode: 502,
      body: { error: 'Reconciliation failed; transaction remains retryable' },
    };
  } finally {
    provider?.destroy();
  }
}

export async function reconcileBatch(req: Request, ids: number[] | undefined, limit: number) {
  const db: Database = req.db;
  let targetIds = ids;
  if (!targetIds) {
    const pendingRows = await db.all<Array<{ id: number }>>(
      `SELECT id FROM transactions
       WHERE COALESCE(proof_status, 'PENDING') != 'REJECTED'
         AND proof_url IS NOT NULL AND file_hash IS NOT NULL
         AND COALESCE(blockchain_status, '') != 'REVOKED'
         AND COALESCE(blockchain_status, '') != 'CONFIRMED'
       ORDER BY id ASC
       LIMIT ?`,
      [limit]
    );
    targetIds = pendingRows.map((r) => r.id);
  }

  const results: Array<{ id: number; ok: boolean; statusCode: number; blockchain_status?: unknown; error?: unknown }> = [];
  let confirmed = 0;
  let failed = 0;

  for (const txId of targetIds) {
    const outcome = await reconcileSingleTransaction(req, txId);
    const ok = outcome.statusCode === 200;
    if (ok) confirmed += 1;
    else failed += 1;
    results.push({
      id: txId,
      ok,
      statusCode: outcome.statusCode,
      blockchain_status: outcome.body.blockchain_status,
      error: outcome.body.error,
    });
  }

  await requireAuditLog(req, 'RECONCILE_BATCH', 'TRANSACTION', null, null, `attempted:${targetIds.length},confirmed:${confirmed}`);
  return { attempted: targetIds.length, confirmed, failed, results };
}

async function checkOwner(contract: ZakatContract, signerAddress: string): Promise<ChainOutcome | undefined> {
  try {
    const contractOwner = await withTimeout(
      contract.owner(),
      CHAIN_READ_TIMEOUT_MS,
      'revoke contract.owner'
    );
    if (contractOwner.toLowerCase() !== signerAddress.toLowerCase()) {
      return { statusCode: 403, body: {
        error:
          'Signer server bukan owner kontrak ZakatVerify. Lakukan revokeReport melalui dompet owner (cold/multisig), lalu panggil ulang endpoint ini untuk menyinkronkan status REVOKED.',
        code: 'OWNER_AUTHORITY_REQUIRED',
      } };
    }
  } catch {
    return { statusCode: 503, body: {
      error: 'Pemilik kontrak belum dapat diverifikasi. Coba lagi nanti.',
      code: 'CHAIN_OWNER_UNAVAILABLE',
    } };
  }
}

export async function revokeReport(req: Request, numericId: number, reason: string): Promise<ChainOutcome> {
  const db: Database = req.db;
  let provider: Provider | null = null;

  try {
    const transaction = await db.get<Pick<ChainRow, 'id' | 'audit_hash' | 'blockchain_status' | 'proof_status'>>(
      'SELECT id, audit_hash, blockchain_status, proof_status FROM transactions WHERE id = ?',
      [numericId]
    );
    if (!transaction) return { statusCode: 404, body: { error: 'Transaction not found' } };
    if (!transaction.audit_hash) return { statusCode: 409, body: { error: 'Transaction has no audit hash' } };
    if (transaction.blockchain_status === 'REVOKED') {
      return { statusCode: 409, body: { error: 'Laporan sudah dicabut di blockchain' } };
    }

    provider = getBlockchainProvider();
    const wallet = getBlockchainWallet(provider);
    if (!wallet) return { statusCode: 503, body: { error: 'Blockchain signer is not configured' } };

    const contract = getZakatContract(provider);
    const formattedHash = ethers.id(transaction.audit_hash);

    const reportInfo: [boolean, bigint, boolean] = await withTimeout(
      contract.verifyReport(formattedHash),
      CHAIN_READ_TIMEOUT_MS,
      'revoke verifyReport'
    );
    if (!reportInfo[0]) {
      return { statusCode: 409, body: { error: 'Hash laporan belum tercatat di smart contract sehingga tidak dapat dicabut' } };
    }
    if (reportInfo[2]) {
      await recordChainChange(req, {
        id: numericId, hash: transaction.audit_hash, status: 'REVOKED', action: 'REVOKE_ON_CHAIN', reason,
      });
      return { statusCode: 200, body: { message: 'Status pencabutan disinkronkan dari smart contract', blockchain_status: 'REVOKED' } };
    }

    const blocked = await checkOwner(contract, await wallet.getAddress());
    if (blocked) return blocked;

    const revokeTxHash = await submitRevocation(req, numericId, formattedHash, transaction.blockchain_status);

    await recordChainChange(req, {
      id: numericId, hash: transaction.audit_hash, status: 'REVOKED', action: 'REVOKE_ON_CHAIN',
      txHash: revokeTxHash, reason,
    });

    return { statusCode: 200, body: {
      message: 'Laporan berhasil dicabut secara permanen di smart contract',
      revoke_tx_hash: revokeTxHash,
      blockchain_status: 'REVOKED',
    } };
  } catch {
    console.error('[REVOKE ON CHAIN ERROR]');
    return { statusCode: 502, body: { error: 'Gagal mencabut laporan di blockchain' } };
  } finally {
    provider?.destroy();
  }
}
