import type { Request, Response } from 'express';
import { parsePagination } from '../utils/validation.js';
import { escapeLike, toClientStatus } from '../utils/paymentHelpers.js';

interface PaymentListRow {
  id: number;
  payment_session_id: string;
  donor_name: string | null;
  donor_username: string | null;
  amount: number;
  program_id: string | null;
  campaign_title: string | null;
  status: string;
  provider_tx_id: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

interface PaymentSummaryRow {
  totalCount: number;
  confirmedCount: number;
  pendingCount: number;
  expiredCount: number;
  failedCount: number;
  confirmedVolume: number;
  dokuCount: number;
  sandboxCount: number;
}

export const listPayments = async (req: Request, res: Response) => {
  const { db } = req;
  try {
    const { limit, offset } = parsePagination(req.query as Record<string, unknown>, 50, 500);
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      conditions.push('UPPER(p.status) = ?');
      params.push(req.query.status.trim().toUpperCase());
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = `%${escapeLike(req.query.search.trim())}%`;
      conditions.push(
        "(p.payment_session_id LIKE ? ESCAPE '\\' OR COALESCE(p.donor_name, '') LIKE ? ESCAPE '\\' OR COALESCE(u.username, '') LIKE ? ESCAPE '\\' OR COALESCE(p.provider_tx_id, '') LIKE ? ESCAPE '\\')",
      );
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rawRows, countRow, summaryRow]: [
      PaymentListRow[],
      { total: number } | undefined,
      PaymentSummaryRow | undefined,
    ] = await Promise.all([
      db.all(
        `SELECT p.id, p.payment_session_id, p.donor_name, u.username AS donor_username,
                p.amount, p.program_id, c.title AS campaign_title, p.status,
                p.provider_tx_id, p.created_at, p.updated_at, p.expires_at
         FROM payments p
         LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
         LEFT JOIN campaigns c ON c.id = d.campaign_id
         LEFT JOIN users u ON u.id = d.donor_id
         ${whereClause}
         ORDER BY p.created_at DESC, p.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      ),
      db.get(
        `SELECT COUNT(*) AS total
         FROM payments p
         LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
         LEFT JOIN users u ON u.id = d.donor_id
         ${whereClause}`,
        params,
      ),
      db.get(
        `SELECT COUNT(*) AS totalCount,
                SUM(CASE WHEN UPPER(status) IN ('CONFIRMED', 'PAID', 'SUCCESS') THEN 1 ELSE 0 END) AS confirmedCount,
                SUM(CASE WHEN UPPER(status) = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount,
                SUM(CASE WHEN UPPER(status) = 'EXPIRED' THEN 1 ELSE 0 END) AS expiredCount,
                SUM(CASE WHEN UPPER(status) = 'FAILED' THEN 1 ELSE 0 END) AS failedCount,
                COALESCE(SUM(CASE WHEN UPPER(status) IN ('CONFIRMED', 'PAID', 'SUCCESS') THEN amount ELSE 0 END), 0) AS confirmedVolume,
                SUM(CASE WHEN COALESCE(provider_tx_id, '') LIKE 'DOKU%' THEN 1 ELSE 0 END) AS dokuCount,
                SUM(CASE WHEN COALESCE(provider_tx_id, '') NOT LIKE 'DOKU%' THEN 1 ELSE 0 END) AS sandboxCount
         FROM payments`,
      ),
    ]);

    const items = rawRows.map((row) => ({
      id: row.id,
      payment_session_id: row.payment_session_id,
      donor_name: row.donor_name ?? null,
      donor_username: row.donor_username ?? null,
      amount: Number(row.amount) || 0,
      program_id: row.program_id ?? null,
      campaign_title: row.campaign_title ?? null,
      status: toClientStatus(row.status, row.expires_at),
      raw_status: row.status,
      channel: typeof row.provider_tx_id === 'string' && row.provider_tx_id.startsWith('DOKU') ? 'DOKU' : 'SANDBOX',
      provider_tx_id: row.provider_tx_id ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      expires_at: row.expires_at ?? null,
    }));

    res.json({
      items,
      total: Number(countRow?.total ?? 0),
      limit,
      offset,
      summary: {
        totalCount: Number(summaryRow?.totalCount ?? 0),
        confirmedCount: Number(summaryRow?.confirmedCount ?? 0),
        pendingCount: Number(summaryRow?.pendingCount ?? 0),
        expiredCount: Number(summaryRow?.expiredCount ?? 0),
        failedCount: Number(summaryRow?.failedCount ?? 0),
        confirmedVolume: Number(summaryRow?.confirmedVolume ?? 0),
        dokuCount: Number(summaryRow?.dokuCount ?? 0),
        sandboxCount: Number(summaryRow?.sandboxCount ?? 0),
      },
    });
  } catch (error: unknown) {
    console.error('[LIST PAYMENTS ERROR]', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: 'Failed to load payment sessions' });
  }
};

export const getPaymentEvents = async (req: Request, res: Response) => {
  const { db } = req;
  const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId.trim() : '';
  if (!sessionId || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }

  try {
    const escapedTerm = `%${escapeLike(sessionId)}%`;
    const events = await db.all(
      `SELECT pe.id, pe.donation_id, pe.provider_tx_id, pe.event_type, pe.payload, pe.timestamp
       FROM payment_events pe
       LEFT JOIN donations d ON d.id = pe.donation_id
       WHERE d.payment_reference = ?
          OR COALESCE(pe.payload, '') LIKE ? ESCAPE '\\'
       ORDER BY pe.timestamp DESC, pe.id DESC
       LIMIT 100`,
      [sessionId, escapedTerm],
    );
    res.json({ session_id: sessionId, events });
  } catch (error: unknown) {
    console.error('[PAYMENT EVENTS ERROR]', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: 'Failed to load payment events' });
  }
};
