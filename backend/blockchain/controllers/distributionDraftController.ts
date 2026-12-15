import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Database } from '../models/db.js';
import { runInTransaction } from '../models/db.js';
import { seal, unseal } from '../utils/authSession.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { DraftFieldsSchema, DraftSaveSchema, formatIssues } from '../utils/validation.js';

type StoredDraft = { id: number; encrypted: string; version: number; updated_at: string };
const context = (owner: number, id: number, version: number) => `distribution-draft:${owner}:${id}:${version}`;

export class DraftConflict extends Error {
  constructor() {
    super('Draf sudah berubah, difinalisasi, atau tidak tersedia. Muat ulang daftar draf.');
  }
}

export async function listDrafts(req: Request, res: Response) {
  const owner = req.user?.id;
  if (!owner) return res.status(401).json({ error: 'Silakan masuk kembali.' });
  const db: Database = req.db;
  try {
    const rows = await db.all<StoredDraft[]>(
      `SELECT id, version, encrypted, updated_at FROM distribution_drafts
       WHERE owner_id = ? AND transaction_id IS NULL ORDER BY updated_at DESC, id DESC`, owner);
    res.set('Cache-Control', 'private, no-store');
    return res.json(rows.map(({ id, version, encrypted, updated_at }) => ({
      id, version, updated_at,
      fields: DraftFieldsSchema.parse(JSON.parse(unseal(encrypted, context(owner, id, version)))),
    })));
  } catch {
    return res.status(500).json({ error: 'Draf belum dapat dimuat.' });
  }
}

export async function saveDraft(req: Request, res: Response) {
  const owner = req.user?.id;
  if (!owner) return res.status(401).json({ error: 'Silakan masuk kembali.' });
  const parsed = DraftSaveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Periksa isian draf.', details: formatIssues(parsed.error) });
  const { fields, current } = parsed.data;
  const db: Database = req.db;
  try {
    const result = await runInTransaction(db, async () => {
      // Reserve an ID before binding the encrypted payload to its owner, ID and version.
      const id = current?.id ?? (await db.run(
        'INSERT INTO distribution_drafts(owner_id, encrypted) VALUES (?, ?)', owner, randomUUID())).lastID!;
      const version = (current?.version ?? 0) + 1;
      const encrypted = seal(JSON.stringify(fields), context(owner, id, version));
      const updated = await db.run(
        `UPDATE distribution_drafts SET encrypted = ?, version = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_id = ? AND version = ? AND transaction_id IS NULL`,
        encrypted, version, id, owner, current?.version ?? 1);
      if (updated.changes !== 1) throw new DraftConflict();
      await requireAuditLog(req, current ? 'UPDATE_DRAFT' : 'CREATE_DRAFT', 'DISTRIBUTION_DRAFT', id, null, version);
      return { id, version };
    });
    return res.status(current ? 200 : 201).json(result);
  } catch (error) {
    if (error instanceof DraftConflict) return res.status(409).json({ error: error.message });
    return res.status(500).json({ error: 'Draf tidak dapat disimpan.' });
  }
}

// Called inside the final report transaction. A competing save or retry rolls back the whole insert.
export async function finishDraft(req: Request, id: number, version: number, transactionId: number) {
  const db: Database = req.db;
  const result = await db.run(
    `UPDATE distribution_drafts SET encrypted = NULL, transaction_id = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND owner_id = ? AND version = ? AND transaction_id IS NULL`,
    transactionId, id, req.user?.id, version);
  if (result.changes !== 1) throw new DraftConflict();
  await requireAuditLog(req, 'FINALIZE_DRAFT', 'DISTRIBUTION_DRAFT', id, version, { transactionId });
}
