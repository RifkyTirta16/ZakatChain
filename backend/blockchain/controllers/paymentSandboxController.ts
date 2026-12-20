import type { Request, Response } from 'express';
import { applyProviderSettlement } from '../utils/paymentSettlement.js';
import {
  QRIS_SANDBOX_CONFIG,
  toClientStatus,
  verifySandboxSessionToken,
} from '../utils/paymentHelpers.js';

interface SandboxSessionRow {
  payment_session_id: string;
  amount: number;
  program_id: string | null;
  status: string;
  expires_at: string | null;
  campaign_title: string | null;
}

/**
 * Local development / demo sandbox helper to mark an active PENDING session as PAID.
 * Strictly disabled in production.
 */
export const sandboxConfirmPayment = async (req: Request, res: Response) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Sandbox confirmation is disabled in production' });
  }
  const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId : '';
  if (!sessionId || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }

  try {
    const outcome = await applyProviderSettlement(req, {
      sessionId,
      status: 'SUCCESS',
      providerTxId: `SANDBOX-${sessionId}`,
      eventType: 'SANDBOX_CONFIRMED',
      sandbox: 'owner',
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: unknown) {
    console.error('[SANDBOX CONFIRM ERROR]', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: 'Sandbox payment confirmation failed' });
  }
};

/**
 * Public non-production lookup for a QRIS sandbox payment page opened via QR scan.
 * Requires a valid HMAC token (`t`) bound to the sessionId. Exposes no PII.
 */
export const getSandboxSessionInfo = async (req: Request, res: Response) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Sandbox QR page is disabled in production' });
  }
  const { db } = req;
  const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId : '';
  const token = typeof req.query.t === 'string' ? req.query.t : '';
  if (!sessionId || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }
  if (!verifySandboxSessionToken(sessionId, token)) {
    return res.status(403).json({ error: 'Token QR sandbox tidak valid' });
  }

  try {
    const row: SandboxSessionRow | undefined = await db.get(
      `SELECT p.payment_session_id, p.amount, p.program_id, p.status, p.expires_at,
              c.title AS campaign_title
       FROM payments p
       LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
       LEFT JOIN campaigns c ON c.id = d.campaign_id
       WHERE p.payment_session_id = ?`,
      [sessionId],
    );
    if (!row) {
      return res.status(404).json({ error: 'Sesi pembayaran tidak ditemukan' });
    }
    res.json({
      session_id: row.payment_session_id,
      amount: row.amount,
      program_id: row.program_id,
      campaign_title: row.campaign_title ?? null,
      status: toClientStatus(row.status, row.expires_at),
      expires_at: row.expires_at,
      provider: QRIS_SANDBOX_CONFIG.provider,
      merchant_id: QRIS_SANDBOX_CONFIG.merchantId,
    });
  } catch (error: unknown) {
    console.error('[SANDBOX SESSION LOOKUP ERROR]', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: 'Gagal memuat sesi sandbox' });
  }
};

/**
 * Public non-production QR scan confirmation endpoint.
 * Authenticity is proven by the HMAC token embedded in the scanned QR URL.
 */
export const scanConfirmSandboxPayment = async (req: Request, res: Response) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Sandbox QR confirmation is disabled in production' });
  }
  const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId : '';
  const token = typeof req.body?.token === 'string'
    ? req.body.token
    : typeof req.query.t === 'string'
      ? req.query.t
      : '';
  if (!sessionId || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }
  if (!verifySandboxSessionToken(sessionId, token)) {
    return res.status(403).json({ error: 'Token QR sandbox tidak valid' });
  }

  try {
    const outcome = await applyProviderSettlement(req, {
      sessionId,
      status: 'SUCCESS',
      providerTxId: `SANDBOX-QR-${sessionId}`,
      eventType: 'SANDBOX_QR_SCANNED',
      sandbox: 'scan',
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: unknown) {
    console.error('[SANDBOX QR CONFIRM ERROR]', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: 'Konfirmasi QR sandbox gagal' });
  }
};
