import type { Request } from 'express';
import type { Database } from '../models/db.js';
import { runWithSerializationRetry } from '../models/postgresAdapter.js';
import { requireAuditLog } from './auditLogger.js';

type Donation = {
  id: number;
  donor_id: number | null;
  campaign_id: number | null;
  amount: number;
  status: string;
  payment_reference: string | null;
};
type Payment = { status: string; amount: number; expires_at: string | null };
type Input = {
  sessionId?: string | null | undefined;
  donationId?: number | null | undefined;
  status: 'SUCCESS' | 'FAILED' | 'EXPIRED';
  providerTxId: string;
  eventType?: string;
  expectedAmount?: number | undefined;
  sandbox?: 'owner' | 'scan';
};
type Outcome = { code: number; body: Record<string, unknown> };
const conflict = (error: string): Outcome => ({ code: 409, body: { error } });
const missing = (error: string): Outcome => ({ code: 404, body: { error } });
const success = (status: string): Outcome => ({ code: 200, body: { status } });

async function resolvePair(db: Database, opts: Input) {
  const byId = opts.donationId == null ? undefined : await db.get<Donation>(
    'SELECT * FROM donations WHERE id = ?', [opts.donationId]
  );
  if (opts.donationId != null && !byId) return { error: missing('Donation not found') };
  const sessionId = opts.sessionId ?? byId?.payment_reference ?? null;
  if (byId && byId.payment_reference !== sessionId) {
    return { error: conflict('Payment and donation references do not match') };
  }
  // Legacy standalone donations have no payment_reference.
  if (sessionId === null && byId) return { donation: byId, sessionId, payment: null };
  const payment = await db.get<Payment>(
    'SELECT status, amount, expires_at FROM payments WHERE payment_session_id = ?', [sessionId]
  );
  if (!payment) return { error: missing('Payment session not found') };
  const matches = await db.all<Donation[]>(
    'SELECT * FROM donations WHERE payment_reference = ? LIMIT 2', [sessionId]
  );
  const donation = matches[0];
  if (!donation || matches.length !== 1 || donation.amount !== payment.amount) {
    return { error: conflict('Missing, ambiguous or inconsistent donation') };
  }
  return { donation, payment, sessionId };
}

async function writeSettlement(
  req: Request, donation: Donation, status: string, providerId: string | null, eventType: string
) {
  const db: Database = req.db;
  const sessionId = donation.payment_reference;
  const result = await db.run(
    "UPDATE donations SET status = ? WHERE id = ? AND status = 'PENDING'", [status, donation.id]
  );
  if (result.changes !== 1) throw new Error('Donation changed during settlement');
  if (sessionId !== null) {
    const updated = await db.run(
      `UPDATE payments SET status = ?, provider_tx_id = COALESCE(?, provider_tx_id), updated_at = CURRENT_TIMESTAMP
       WHERE payment_session_id = ? AND status = 'PENDING'`, [status, providerId, sessionId]
    );
    if (updated.changes !== 1) throw new Error('Payment changed during settlement');
  }
  if (status === 'CONFIRMED' && donation.campaign_id !== null) {
    const campaign = await db.run(
      'UPDATE campaigns SET current_amount = COALESCE(current_amount, 0) + ? WHERE id = ?',
      [donation.amount, donation.campaign_id]
    );
    if (campaign.changes !== 1) throw new Error('Campaign missing');
  }
  const event = await db.run(
    'INSERT INTO payment_events (donation_id, provider_tx_id, event_type, payload) VALUES (?, ?, ?, ?)',
    [donation.id, providerId, eventType, JSON.stringify({ session_id: sessionId, status, amount: donation.amount })]
  );
  if (event.changes !== 1) throw new Error('Payment event not recorded');
  await requireAuditLog(req, 'PAYMENT_' + status, 'DONATION', donation.id, donation.status, status);
}

async function previousOutcome(db: Database, opts: Input, donation: Donation, status: string) {
  const prior = await db.get<{ donation_id: number }>(
    'SELECT donation_id FROM payment_events WHERE provider_tx_id = ?', [opts.providerTxId]
  );
  if (!prior) return null;
  if (prior.donation_id !== donation.id || donation.status !== status) {
    return conflict('Provider event conflicts with the stored settlement');
  }
  return success('ALREADY_PROCESSED');
}

export function applyProviderSettlement(req: Request, opts: Input): Promise<Outcome> {
  const db: Database = req.db;
  return runWithSerializationRetry(db, async () => {
    const pair = await resolvePair(db, opts);
    if (pair.error) return pair.error;
    const { donation, payment, sessionId } = pair;
    if (opts.sandbox && process.env.NODE_ENV === 'production') {
      return { code: 403, body: { error: 'Sandbox disabled' } };
    }
    if (opts.sandbox === 'owner' && req.user?.role !== 'ADMIN' && req.user?.id !== donation.donor_id) {
      return { code: 403, body: { error: 'Insufficient permissions' } };
    }
    if (!Number.isSafeInteger(donation.amount) || donation.amount <= 0) return conflict('Invalid stored amount');
    if (opts.status === 'SUCCESS' && !opts.sandbox && opts.expectedAmount == null) {
      return { code: 400, body: { error: 'Payment amount required' } };
    }
    if (opts.expectedAmount !== undefined && opts.expectedAmount !== donation.amount) {
      return conflict('Payment amount mismatch');
    }
    const paid = payment?.status === 'PAID' ? 'CONFIRMED' : payment?.status;
    if (payment && paid !== donation.status) return conflict('Payment state does not match donation');
    const status = opts.status === 'SUCCESS' ? 'CONFIRMED' : opts.status;
    const previous = await previousOutcome(db, opts, donation, status);
    if (previous?.code === 409) return previous;
    if (opts.sandbox === 'scan' && donation.status === 'CONFIRMED') {
      return { code: 200, body: { status: 'PAID', session_id: sessionId, already_confirmed: true } };
    }
    if (previous) return previous;
    if (status === 'CONFIRMED' && donation.status === status) return success('ALREADY_CONFIRMED');
    if (donation.status !== 'PENDING') return conflict('Donation has already reached a terminal status');
    if (payment?.expires_at && !Number.isFinite(Date.parse(payment.expires_at))) {
      return conflict('Invalid payment expiry');
    }
    if (status !== 'EXPIRED' && payment?.expires_at && Date.parse(payment.expires_at) <= Date.now()) {
      await writeSettlement(req, donation, 'EXPIRED', null, 'SESSION_EXPIRED');
      return conflict('Payment session has expired');
    }
    await writeSettlement(req, donation, status, opts.providerTxId, opts.eventType ?? opts.status);
    if (!opts.sandbox) return success(status === 'EXPIRED' ? 'EXPIRED_RECORDED' : 'EVENT_PROCESSED');
    return { code: 200, body: { status: 'PAID', session_id: sessionId, provider_tx_id: opts.providerTxId } };
  });
}

export async function expirePaymentAndDonation(req: Request, sessionId: string) {
  const outcome = await applyProviderSettlement(req, {
    sessionId, status: 'EXPIRED', providerTxId: 'EXPIRY-' + sessionId, eventType: 'SESSION_EXPIRED',
  });
  if (outcome.code !== 200) {
    const current = await req.db.get('SELECT status FROM payments WHERE payment_session_id = ?', [sessionId]);
    if (!current || current.status === 'PENDING') throw new Error('Could not expire session consistently');
  }
}
