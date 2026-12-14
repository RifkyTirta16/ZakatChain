import { Request, Response } from 'express';
import { prepareProofCheck, matchesRecord } from '../utils/recordIntegrity.js';
import { runInTransaction } from '../models/db.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { ProofStatusSchema, formatIssues } from '../utils/validation.js';

export const updateProofStatus = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { db } = req;

  if (!id || Array.isArray(id) || !/^\d+$/.test(id) || Number(id) < 1) {
    return res.status(400).json({ error: 'A valid transaction ID is required' });
  }
  const numericId = Number(id);

  const parsed = ProofStatusSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
  }
  const { status, reason } = parsed.data;

  // A rejection without a reason is not actionable for the submitting officer.
  if (status === 'REJECTED' && !reason) {
    return res.status(400).json({ error: 'A reason is required when rejecting a proof' });
  }

  try {
    const verify = status === 'APPROVED' ? await prepareProofCheck(db, numericId) : null;
    const result = await runInTransaction(db, async () => {
      const oldRecord = await db.get(
        'SELECT * FROM transactions WHERE id = ?',
        [numericId]
      );
      if (!oldRecord) {
        return { code: 404, body: { error: 'Transaction not found' } };
      }
      if (oldRecord.blockchain_status === 'REVOKED') {
        return { code: 409, body: {
          error: 'Laporan yang telah dicabut di blockchain tidak dapat diubah status buktinya.',
        } };
      }
      if (status === 'APPROVED' && !oldRecord.proof_url) {
        return { code: 409, body: {
          error: 'Tidak dapat menyetujui laporan karena berkas bukti penyaluran belum diunggah.',
        } };
      }

      if (verify && !matchesRecord(await verify(oldRecord))) {
        return { code: 409, body: { error: 'Integritas laporan atau berkas bukti tidak dapat dikonfirmasi.' } };
      }

      await db.run(
        `UPDATE transactions SET proof_status = ?, proof_rejection_reason = ? WHERE id = ?`,
        [status, status === 'REJECTED' ? reason ?? null : null, numericId]
      );

      await requireAuditLog(req, 'UPDATE_PROOF_STATUS', 'TRANSACTION', numericId, oldRecord.proof_status, status);

      return { code: 200, body: { message: `Proof status updated to ${status}` } };
    });
    return res.status(result.code).json(result.body);
  } catch (error: any) {
    console.error('[PROOF STATUS ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to update proof status' });
  }
};
