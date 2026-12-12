import { Request, Response } from 'express';
import { getBlockchainProvider, getZakatContract, withTimeout } from '../utils/web3.js';
import { AnomalyResolutionSchema, formatIssues, parsePagination } from '../utils/validation.js';
import { checkRecord, matchesRecord } from '../utils/recordIntegrity.js';
import { runInTransaction } from '../models/db.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { ethers } from 'ethers';

interface DetectedIssue {
  transactionId: number;
  type: string;
  reason: string;
  priority: string;
}

export const scanForAnomalies = async (req: Request, res: Response) => {
  const { db } = req;
  let provider: ReturnType<typeof getBlockchainProvider> | null = null;
  try {
    const transactions = await (db as any).all('SELECT * FROM transactions ORDER BY id DESC LIMIT 1000');
    const candidates: DetectedIssue[] = [];

    // Reuse a single provider/contract instance instead of building a new
    // JsonRpcProvider per transaction row.
    let contract: any = null;
    let rpcUnreachable = false;
    try {
      provider = getBlockchainProvider();
      contract = getZakatContract(provider);
    } catch (providerError: any) {
      console.error('[ANOMALY SCAN] Blockchain provider unavailable; skipping on-chain checks.');
    }

    // Precompute active duplicate groups in memory to avoid an extra SELECT per row.
    const activeByCompositeKey = new Map<string, number[]>();
    for (const tx of transactions) {
      if (tx.proof_status === 'REJECTED' || tx.blockchain_status === 'REVOKED') continue;
      const day = typeof tx.timestamp === 'string' ? tx.timestamp.slice(0, 10) : '';
      const key = `${Number(tx.amount)}|${String(tx.recipient_name ?? '')}|${String(tx.category ?? '')}|${day}`;
      const list = activeByCompositeKey.get(key) ?? [];
      list.push(Number(tx.id));
      activeByCompositeKey.set(key, list);
    }

    for (const tx of transactions) {
      const issues: Omit<DetectedIssue, 'transactionId'>[] = [];
      const isClosedOut = tx.proof_status === 'REJECTED' || tx.blockchain_status === 'REVOKED';

      // Rule 1: Missing Proof of Distribution (ignore already-rejected/revoked records)
      if (!isClosedOut && !tx.proof_url) {
        issues.push({ type: 'MISSING_PROOF', reason: 'No proof of delivery file uploaded', priority: 'HIGH' });
      }

      // Rule 2: Blockchain Receipt Missing for Confirmed Status
      if (tx.blockchain_status === 'CONFIRMED' && !tx.tx_hash) {
        issues.push({ type: 'BLOCKCHAIN_RECEIPT_MISSING', reason: 'Status is CONFIRMED but no transaction hash found', priority: 'CRITICAL' });
      }

      // Rule 3: Proof Status Conflict (Approved but no File)
      if (tx.proof_status === 'APPROVED' && !tx.proof_url) {
        issues.push({ type: 'PROOF_CONFLICT', reason: 'Proof status is APPROVED but no file exists', priority: 'CRITICAL' });
      }

      if (!matchesRecord(await checkRecord(db, tx))) {
        issues.push({ type: 'AUDIT_INTEGRITY', reason: 'Hash laporan atau berkas bukti tidak dapat dikonfirmasi', priority: 'CRITICAL' });
      }

      // Rule 4: Database vs Blockchain Mismatch
      if (tx.tx_hash && tx.audit_hash && contract && !rpcUnreachable) {
        try {
          const formattedHash = ethers.id(tx.audit_hash);
          const reportInfo = await withTimeout(contract.verifyReport(formattedHash), 4000, 'anomaly verifyReport') as [boolean, bigint, boolean];

          if (!reportInfo[0]) {
            issues.push({ type: 'ON_CHAIN_MISSING', reason: 'Record exists in DB but not found on blockchain', priority: 'HIGH' });
          } else if (reportInfo[2] && tx.blockchain_status !== 'REVOKED') {
            issues.push({ type: 'ON_CHAIN_REVOKED', reason: 'Blockchain record has been revoked', priority: 'MEDIUM' });
          }
        } catch {
          // An RPC failure/timeout is a system condition; stop hammering RPC for remaining rows.
          rpcUnreachable = true;
        }
      }

      // Rule 5: Transaction Duplication among active records on the same day.
      if (!isClosedOut) {
        const day = typeof tx.timestamp === 'string' ? tx.timestamp.slice(0, 10) : '';
        const key = `${Number(tx.amount)}|${String(tx.recipient_name ?? '')}|${String(tx.category ?? '')}|${day}`;
        const siblingIds = (activeByCompositeKey.get(key) ?? []).filter((otherId) => otherId !== Number(tx.id));
        if (siblingIds.length > 0) {
          issues.push({
            type: 'POTENTIAL_DUPLICATE',
            reason: `Possible duplicate of transaction ID: ${siblingIds[0]} on the same day`,
            priority: 'MEDIUM',
          });
        }
      }

      for (const issue of issues) candidates.push({ transactionId: tx.id, ...issue });
    }

    // Network reads above must not hold a SQLite write lock.
    const detected = await runInTransaction(db, async () => {
      const added: DetectedIssue[] = [];
      for (const issue of candidates) {
        const result = await db.run(
          `INSERT INTO anomalies (transaction_id, type, reason, priority, status)
           SELECT ?, ?, ?, ?, 'OPEN' WHERE NOT EXISTS
           (SELECT 1 FROM anomalies WHERE transaction_id = ? AND type = ? AND status = 'OPEN')`,
          [issue.transactionId, issue.type, issue.reason, issue.priority, issue.transactionId, issue.type]
        );
        if (result.changes) added.push(issue);
      }
      await requireAuditLog(req, 'SCAN_ANOMALIES', 'ANOMALY', null, null, `found:${added.length}`);
      return added;
    });
    res.json({ message: 'Anomaly scan completed successfully', anomaliesFound: detected.length, anomalies: detected });
  } catch (error: any) {
    console.error('[ANOMALY SCAN ERROR]', error?.message);
    res.status(500).json({ error: 'Anomaly scan failed' });
  } finally {
    provider?.destroy();
  }
};

export const getAnomalies = async (req: Request, res: Response) => {
  const { db } = req;
  try {
    const { limit, offset } = parsePagination(req.query as Record<string, unknown>);
    const statusFilter = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : null;
    const priorityFilter = typeof req.query.priority === 'string' && req.query.priority.trim() ? req.query.priority.trim() : null;
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (statusFilter) {
      conditions.push('a.status = ?');
      params.push(statusFilter);
    }
    if (priorityFilter) {
      conditions.push('a.priority = ?');
      params.push(priorityFilter);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // LEFT JOIN so an anomaly is never hidden by a missing transaction row.
    const anomalies = await (db as any).all(
      `SELECT a.*, t.recipient_name, t.amount, t.proof_status, t.blockchain_status
       FROM anomalies a
       LEFT JOIN transactions t ON a.transaction_id = t.id
       ${whereClause}
       ORDER BY a.detected_at DESC, a.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    if (req.query.meta === '1') {
      const countRow = await (db as any).get(
        `SELECT COUNT(*) AS total FROM anomalies a ${whereClause}`,
        params
      );
      return res.json({ items: anomalies, total: Number(countRow?.total ?? 0), limit, offset });
    }
    res.json(anomalies);
  } catch (error: any) {
    console.error('[GET ANOMALIES ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to fetch anomalies' });
  }
};

export const resolveAnomaly = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { db } = req;

  if (!id || Array.isArray(id) || !/^\d+$/.test(id) || Number(id) < 1) {
    return res.status(400).json({ error: 'A valid anomaly ID is required' });
  }

  const parsed = AnomalyResolutionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
  }
  const { status, follow_up } = parsed.data;

  try {
    const updated = await runInTransaction(db, async () => {
      const existing = await db.get('SELECT status FROM anomalies WHERE id = ?', [Number(id)]);
      if (!existing) return false;
      await db.run('UPDATE anomalies SET status = ?, follow_up = ? WHERE id = ?',
        [status, follow_up ?? null, Number(id)]);
      await requireAuditLog(req, 'RESOLVE_ANOMALY', 'ANOMALY', Number(id), existing.status, status);
      return true;
    });
    if (!updated) return res.status(404).json({ error: 'Anomaly not found' });
    res.json({ message: 'Anomaly status updated' });
  } catch (error: any) {
    console.error('[RESOLVE ANOMALY ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to resolve anomaly' });
  }
};
