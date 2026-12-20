import { Request, Response } from 'express';
import { createAuditSalt, hashNewRecord } from '../utils/recordIntegrity.js';
import { registerCommittedReport } from '../services/chainWriteService.js';
import { reconcileSingleTransaction, reconcileBatch, revokeReport } from '../services/chainSyncService.js';
import { RevokeReportSchema, TransactionSchema, formatIssues, parsePagination } from '../utils/validation.js';
import { ProofStorageError, saveProof } from '../utils/proofStorage.js';
import { runInTransaction } from '../models/db.js';
import { DraftConflict, finishDraft } from './distributionDraftController.js';
import { requireAuditLog } from '../utils/auditLogger.js';

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

export const getTransactions = async (req: Request, res: Response) => {
  const { db } = req;
  try {
    const { search, category, region, status, campaign_id, proof_status } = req.query;

    const conditions: string[] = [];
    const params: (string | number | null)[] = [];

    if (typeof search === 'string' && search.trim()) {
      const term = `%${escapeLike(search.trim())}%`;
      conditions.push(
        "(t.recipient_name LIKE ? ESCAPE '\\' OR t.donor_name LIKE ? ESCAPE '\\' OR t.audit_hash LIKE ? ESCAPE '\\')"
      );
      params.push(term, term, term);
    }
    if (typeof category === 'string' && category.trim()) {
      conditions.push('t.category = ?');
      params.push(category.trim());
    }
    if (typeof region === 'string' && region.trim()) {
      conditions.push('t.region = ?');
      params.push(region.trim());
    }
    if (typeof status === 'string' && status.trim()) {
      conditions.push('t.blockchain_status = ?');
      params.push(status.trim());
    }
    if (typeof proof_status === 'string' && proof_status.trim()) {
      conditions.push('t.proof_status = ?');
      params.push(proof_status.trim());
    }
    if (typeof campaign_id === 'string' && /^\d+$/.test(campaign_id.trim())) {
      conditions.push('t.campaign_id = ?');
      params.push(Number(campaign_id.trim()));
    }

    const { limit, offset } = parsePagination(req.query as Record<string, unknown>);
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const query = `
      SELECT t.*, c.title AS campaign_title
      FROM transactions t
      LEFT JOIN campaigns c ON c.id = t.campaign_id
      ${whereClause}
      ORDER BY t.timestamp DESC, t.id DESC
      LIMIT ? OFFSET ?
    `;

    const [transactions, countRow] = await Promise.all([
      (db as any).all(query, [...params, limit, offset]),
      req.query.meta === '1'
        ? (db as any).get(`SELECT COUNT(*) AS total FROM transactions t ${whereClause}`, params)
        : Promise.resolve(null),
    ]);

    const ids = transactions.map((row: { id: number }) => row.id);
    if (ids.length > 0) {
      const placeholders = ids.map(() => '?').join(', ');
      const allocRows = await (db as any).all(
        `SELECT transaction_id, region, amount, notes FROM transaction_allocations WHERE transaction_id IN (${placeholders}) ORDER BY id ASC`,
        ids
      );
      const allocByTx = new Map<number, Array<{ region: string; amount: number; notes: string | null }>>();
      for (const a of allocRows) {
        const list = allocByTx.get(a.transaction_id) ?? [];
        list.push({ region: a.region, amount: a.amount, notes: a.notes ?? null });
        allocByTx.set(a.transaction_id, list);
      }
      for (const tx of transactions) {
        tx.allocations = allocByTx.get(tx.id) ?? [];
      }
    }

    if (req.query.meta === '1') {
      return res.json({
        items: transactions,
        total: Number(countRow?.total ?? 0),
        limit,
        offset,
      });
    }
    res.json(transactions);
  } catch (error: any) {
    console.error('[GET TRANSACTIONS ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to fetch transactions' });
  }
};

/**
 * Single-call relational payload for the Admin / Auditor Slide-Over Drawer:
 * transaction row + multi-region allocations + linked campaign + mustahik +
 * anomalies + entity audit logs.
 */
export const getTransactionDetail = async (req: Request, res: Response) => {
  const { db } = req;
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  if (!/^\d+$/.test(id) || Number(id) < 1) {
    return res.status(400).json({ error: 'A valid transaction ID is required' });
  }
  const numericId = Number(id);

  try {
    const transaction = await (db as any).get('SELECT * FROM transactions WHERE id = ?', [numericId]);
    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const [allocations, campaign, mustahik, anomalies, auditLogs] = await Promise.all([
      (db as any).all(
        'SELECT id, region, amount, notes FROM transaction_allocations WHERE transaction_id = ? ORDER BY id ASC',
        [numericId]
      ),
      transaction.campaign_id
        ? (db as any).get(
            'SELECT id, title, status, target_amount, current_amount FROM campaigns WHERE id = ?',
            [transaction.campaign_id]
          )
        : Promise.resolve(null),
      transaction.mustahik_id
        ? (db as any).get(
            'SELECT id, full_name, category_asnaf, region, phone_masked, verification_status FROM mustahik WHERE id = ?',
            [transaction.mustahik_id]
          )
        : Promise.resolve(null),
      (db as any).all(
        'SELECT id, type, reason, priority, detected_at, status, follow_up FROM anomalies WHERE transaction_id = ? ORDER BY detected_at DESC, id DESC',
        [numericId]
      ),
      (db as any).all(
        `SELECT a.id, a.actor_id, u.username AS actor_username, a.action, a.entity_type,
                a.entity_id, a.old_value, a.new_value, a.ip_address, a.timestamp
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity_type = 'TRANSACTION' AND a.entity_id = ?
         ORDER BY a.timestamp DESC, a.id DESC
         LIMIT 50`,
        [numericId]
      ),
    ]);

    res.json({
      transaction: { ...transaction, allocations },
      allocations,
      campaign: campaign ?? null,
      mustahik: mustahik ?? null,
      anomalies,
      auditLogs,
    });
  } catch (error: any) {
    console.error('[TRANSACTION DETAIL ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to load transaction detail' });
  }
};

class RecipientConflict extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
  }
}

async function checkRecipient(db: Request['db'], id: number | undefined, name: string) {
  if (id === undefined) return;
  const row: { full_name: string } | undefined = await db.get(
    'SELECT full_name FROM mustahik WHERE id = ?', [id],
  );
  if (!row) throw new RecipientConflict(404, 'Mustahik tidak ditemukan');
  if (row.full_name.trim() !== name) {
    throw new RecipientConflict(409, 'Nama penerima tidak cocok. Pilih ulang mustahik atau gunakan input manual.');
  }
}

export const createTransaction = async (req: Request, res: Response) => {
  const { db } = req;
  const file = req.file as Express.Multer.File | undefined;
  let persisted: Awaited<ReturnType<typeof saveProof>> = null;

  try {
    const parsed = TransactionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
    }

    const { amount, donor_name, recipient_name, category, region, campaign_id, mustahik_id, allocations } = parsed.data;
    if (!file) {
      return res.status(400).json({ error: 'Bukti wajib untuk finalisasi. Simpan sebagai draf jika belum lengkap.' });
    }

    if (allocations && allocations.length > 0) {
      const allocSum = allocations.reduce((sum, item) => sum + item.amount, 0);
      if (allocSum !== amount) {
        return res.status(400).json({
          error: 'Validation failed',
          details: [{ path: ['allocations'], message: 'Total alokasi wilayah harus sama dengan nominal penyaluran' }],
        });
      }
    }

    if (campaign_id !== undefined) {
      const campaign = await (db as any).get('SELECT id FROM campaigns WHERE id = ?', [campaign_id]);
      if (!campaign) {
        return res.status(404).json({ error: 'Kampanye tidak ditemukan' });
      }
    }

    await checkRecipient(db, mustahik_id, recipient_name);

    persisted = await saveProof(file);
    if (!persisted) {
      return res.status(400).json({
        error: 'Format berkas tidak valid. Isi berkas bukan JPG, PNG, atau PDF yang dikenali.',
      });
    }
    const file_hash = persisted.sha256;
    const proof_url = `/uploads/${persisted.filename}`;

    const summaryRegion = allocations && allocations.length > 1
      ? `Multi-Wilayah (${allocations.length} daerah)`
      : (allocations?.[0]?.region ?? region);

    const audit_salt = createAuditSalt();
    const { draft_id, draft_version } = parsed.data;
    const { transactionId, audit_hash_hex } = await runInTransaction(db, async () => {
      // The linked record may have changed while proof storage was in flight.
      await checkRecipient(db, mustahik_id, recipient_name);
      const result = await (db as any).run(
        `INSERT INTO transactions (amount, donor_name, recipient_name, category, region, proof_url, file_hash, audit_hash, audit_salt, anomaly_flag, anomaly_reason, blockchain_status, campaign_id, mustahik_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          amount,
          donor_name || null,
          recipient_name,
          category,
          summaryRegion,
          proof_url,
          file_hash,
          null,
          audit_salt,
          0,
          null,
          'PENDING_BLOCKCHAIN',
          campaign_id ?? null,
          mustahik_id ?? null,
        ]
      );
      const id = result.lastID as number;
      if (allocations && allocations.length > 0) {
        for (const item of allocations) {
          await (db as any).run(
            'INSERT INTO transaction_allocations (transaction_id, region, amount, notes) VALUES (?, ?, ?, ?)',
            [id, item.region, item.amount, item.notes ?? null]
          );
        }
      }
      if (draft_id && draft_version) await finishDraft(req, draft_id, draft_version, id);
      const hash = await hashNewRecord(db, id);
      await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [hash, id]);
      await requireAuditLog(req, 'CREATE_TRANSACTION', 'TRANSACTION', id, null, 'PENDING_BLOCKCHAIN');
      return { transactionId: id, audit_hash_hex: hash };
    });

    // The committed report now owns the uploaded proof, even if RPC fails.
    persisted = null;
    const { blockchainStatus, txHash } = await registerCommittedReport(req, transactionId, audit_hash_hex);

    res.status(201).json({
      id: transactionId,
      proof_attached: Boolean(proof_url && file_hash),
      audit_hash: audit_hash_hex,
      tx_hash: txHash,
      blockchain_status: blockchainStatus,
    });
  } catch (error) {
    await persisted?.discard();
    if (error instanceof RecipientConflict) return res.status(error.status).json({ error: error.message });
    if (error instanceof DraftConflict) return res.status(409).json({ error: error.message });
    if (error instanceof ProofStorageError) {
      return res.status(503).json({ error: 'Berkas bukti belum dapat disimpan. Coba lagi nanti.' });
    }
    console.error('[TRANSACTION ERROR] Failed to save report');
    res.status(500).json({ error: 'Failed to create transaction' });
  }
};

export const reconcileTransaction = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id || Array.isArray(id) || !/^\d+$/.test(id) || Number(id) < 1) {
    return res.status(400).json({ error: 'A valid transaction ID is required' });
  }
  const outcome = await reconcileSingleTransaction(req, Number(id));
  res.status(outcome.statusCode).json(outcome.body);
};

export const reconcileTransactionsBatch = async (req: Request, res: Response) => {
  const rawIds = req.body?.ids;
  const rawLimit = Number(req.body?.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 20) : 10;

  let targetIds: number[] | undefined;
  try {
    if (Array.isArray(rawIds)) {
      if (rawIds.length > 20 || !rawIds.every((v) => Number.isSafeInteger(Number(v)) && Number(v) > 0)) {
        return res.status(400).json({ error: 'ids harus berupa daftar maksimal 20 ID transaksi valid' });
      }
      targetIds = Array.from(new Set(rawIds.map((v) => Number(v))));
    }
    res.json(await reconcileBatch(req, targetIds, limit));
  } catch (error: any) {
    console.error('[BATCH RECONCILE ERROR]', error?.message);
    res.status(500).json({ error: 'Batch reconciliation failed' });
  }
};

export const revokeTransactionOnChain = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id || Array.isArray(id) || !/^\d+$/.test(id) || Number(id) < 1) {
    return res.status(400).json({ error: 'A valid transaction ID is required' });
  }
  const parsed = RevokeReportSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
  }

  const numericId = Number(id);
  const outcome = await revokeReport(req, numericId, parsed.data.reason);
  return res.status(outcome.statusCode).json(outcome.body);
};
