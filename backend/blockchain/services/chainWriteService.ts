import type { Request } from 'express';
import { ethers } from 'ethers';
import { canRegisterReport, prepareProofCheck, matchesRecord, PUBLIC_REVOKE_REASON } from '../utils/recordIntegrity.js';
import { enqueueChainWrite, getBlockchainProvider, getBlockchainWallet, getZakatContract, withTimeout, type ZakatContract } from '../utils/web3.js';
import { runInTransaction } from '../models/db.js';
import { requireAuditLog } from '../utils/auditLogger.js';

const parsedWaitTimeout = Number(process.env.CHAIN_TX_WAIT_TIMEOUT_MS);
const CHAIN_TX_WAIT_TIMEOUT_MS =
  Number.isFinite(parsedWaitTimeout) && parsedWaitTimeout >= 5000 ? parsedWaitTimeout : 45_000;

type ChainChange = {
  id: number;
  hash: string;
  status: 'PENDING_BLOCKCHAIN' | 'CONFIRMED' | 'REVOKED';
  action: string;
  txHash?: string | null;
  block?: number | null;
  reason?: string;
  reconciled?: boolean;
};

// Never keep a SQL transaction open during an RPC call. Each local transition
// commits together with its audit entry, even when the receipt arrives later.
export async function recordChainChange(req: Request, change: ChainChange) {
  const { db } = req;
  const verify = change.status === 'REVOKED' ? null : await prepareProofCheck(db, change.id);
  await runInTransaction(db, async () => {
    const row = await db.get('SELECT * FROM transactions WHERE id = ?', [change.id]);
    if (!row || row.audit_hash !== change.hash || row.blockchain_status === 'REVOKED') {
      throw new Error('Report changed during chain operation');
    }
    if (change.status === 'PENDING_BLOCKCHAIN' && row.blockchain_status === 'CONFIRMED') {
      throw new Error('Cannot downgrade a confirmed report');
    }
    if (change.status === 'REVOKED') {
      await db.run(
        `UPDATE transactions SET blockchain_status = 'REVOKED', proof_status = 'REJECTED',
           proof_rejection_reason = COALESCE(?, proof_rejection_reason), revoke_reason = COALESCE(?, revoke_reason),
           revoke_tx_hash = COALESCE(?, revoke_tx_hash) WHERE id = ?`,
        [change.reason ?? null, change.reason ?? null, change.txHash ?? null, change.id]
      );
    } else {
      if (row.proof_status === 'REJECTED' || !verify || !matchesRecord(await verify(row))) {
        throw new Error('Report no longer eligible for registration');
      }
      await db.run(
        `UPDATE transactions SET blockchain_status = ?, tx_hash = COALESCE(?, tx_hash),
           block_number = COALESCE(?, block_number), is_reconciled = COALESCE(?, is_reconciled) WHERE id = ?`,
        [change.status, change.txHash ?? null, change.block ?? null, change.reconciled ? 1 : null, change.id]
      );
    }
    await requireAuditLog(req, change.action, 'TRANSACTION', change.id, row.blockchain_status, change.status);
  });
}

async function checkBeforeRegistration(req: Request, id: number, hash: string) {
  const row = await req.db.get('SELECT * FROM transactions WHERE id = ?', [id]);
  if (!row || row.audit_hash !== hash || row.proof_status === 'REJECTED' ||
      row.blockchain_status === 'REVOKED' || row.blockchain_status === 'CONFIRMED' ||
      !await canRegisterReport(req.db, row)) {
    throw new Error('Report changed while waiting to register');
  }
}

export async function registerCommittedReport(req: Request, transactionId: number, auditHash: string): Promise<{ blockchainStatus: string; txHash: string | null }> {
  let blockchainStatus = 'PENDING_BLOCKCHAIN';
  let txHash: string | null = null;

  try {
    await enqueueChainWrite(async () => {
      const provider = getBlockchainProvider();
      try {
        const wallet = getBlockchainWallet(provider);
        if (!wallet) throw new Error('Blockchain signer is not configured');
        const contract = getZakatContract(provider);
        const walletContract = contract.connect(wallet) as ZakatContract;

        const formattedHash = ethers.id(auditHash);
        const signerAddress = await wallet.getAddress();
        const nonce = await provider.getTransactionCount(signerAddress, 'pending');
        await checkBeforeRegistration(req, transactionId, auditHash);
        const tx = await walletContract.registerReport(formattedHash, transactionId, { nonce });
        txHash = tx.hash;
        await recordChainChange(req, {
          id: transactionId, hash: auditHash, status: 'PENDING_BLOCKCHAIN', txHash, action: 'REGISTER_SUBMITTED',
        });
        const receipt = await withTimeout(tx.wait(), CHAIN_TX_WAIT_TIMEOUT_MS, 'registerReport tx.wait');
        if (!receipt || receipt.status !== 1) {
          throw new Error('Blockchain transaction was not confirmed');
        }

        await recordChainChange(req, {
          id: transactionId, hash: auditHash, status: 'CONFIRMED', txHash,
          block: receipt.blockNumber, action: 'REGISTER_CONFIRMED',
        });
        blockchainStatus = 'CONFIRMED';
      } finally {
        provider.destroy();
      }
    });
  } catch {
    console.error('[BLOCKCHAIN CONNECTION ERROR]');
  }
  return { blockchainStatus, txHash };
}

export function retryRegistration(req: Request, numericId: number, formattedHash: string,
  transaction: { audit_hash: string; blockchain_status: string }) {
  const ref = { id: numericId, hash: transaction.audit_hash };
  // Serialize write via mutex with explicit pending nonce.
  return enqueueChainWrite(async () => {
    const writeProvider = getBlockchainProvider();
    try {
      const writeWallet = getBlockchainWallet(writeProvider);
      if (!writeWallet) throw new Error('Blockchain signer is not configured');
      const writeContract = getZakatContract(writeProvider).connect(writeWallet) as ZakatContract;
      const signerAddress = await writeWallet.getAddress();
      const nonce = await writeProvider.getTransactionCount(signerAddress, 'pending');
      await checkBeforeRegistration(req, numericId, transaction.audit_hash);
      await requireAuditLog(req, 'RECONCILE_REQUESTED', 'TRANSACTION', numericId, transaction.blockchain_status, null);
      const tx = await writeContract.registerReport(formattedHash, numericId, { nonce });
      await recordChainChange(req, {
        ...ref, status: 'PENDING_BLOCKCHAIN', action: 'RECONCILE_SUBMITTED', txHash: tx.hash,
      });
      const receipt = await withTimeout(tx.wait(), CHAIN_TX_WAIT_TIMEOUT_MS, 'reconcile tx.wait');
      if (!receipt || receipt.status !== 1) {
        throw new Error('Blockchain transaction was not confirmed');
      }
      await recordChainChange(req, {
        ...ref, status: 'CONFIRMED', action: 'RECONCILE_TRANSACTION',
        txHash: tx.hash, block: receipt.blockNumber, reconciled: true,
      });
      return tx.hash as string;
    } finally {
      writeProvider.destroy();
    }
  });
}

export function submitRevocation(req: Request, numericId: number, formattedHash: string, previousStatus: string) {
  return enqueueChainWrite(async () => {
    const writeProvider = getBlockchainProvider();
    try {
      const writeWallet = getBlockchainWallet(writeProvider);
      if (!writeWallet) throw new Error('Blockchain signer is not configured');
      const walletContract = getZakatContract(writeProvider).connect(writeWallet) as ZakatContract;
      const signerAddress = await writeWallet.getAddress();
      const nonce = await writeProvider.getTransactionCount(signerAddress, 'pending');
      await requireAuditLog(req, 'REVOKE_REQUESTED', 'TRANSACTION', numericId, previousStatus, null);
      const tx = await walletContract.revokeReport(formattedHash, PUBLIC_REVOKE_REASON, { nonce });
      const receipt = await withTimeout(tx.wait(), CHAIN_TX_WAIT_TIMEOUT_MS, 'revokeReport tx.wait');
      if (!receipt || receipt.status !== 1) {
        throw new Error('Transaksi pencabutan di blockchain gagal dikonfirmasi');
      }
      return tx.hash as string;
    } finally {
      writeProvider.destroy();
    }
  });
}
