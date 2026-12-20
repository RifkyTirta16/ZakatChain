import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import { applyProviderSettlement, expirePaymentAndDonation } from '../utils/paymentSettlement.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { WebhookSchema, DokuNotificationSchema, PaymentIntentSchema, formatIssues } from '../utils/validation.js';
import { runInTransaction } from '../models/db.js';
import {
  createDokuQrisCheckout,
  getDokuConfig,
  isDokuConfigured,
  verifyDokuNotificationSignature,
} from '../utils/doku.js';
import {
  DOKU_MAX_TIMESTAMP_SKEW_MS,
  QRIS_SANDBOX_CONFIG,
  buildSessionPayload,
  generateSessionId,
  isoFromNow,
  lookupSavedDokuCheckoutUrl,
  resolveFrontendOrigin,
  syncDokuOrderIfEligible,
  toClientStatus,
  type PaymentLookupRow,
} from '../utils/paymentHelpers.js';
import type { AuthRequest } from '../middleware/auth.js';

export { signSandboxSessionToken } from '../utils/paymentHelpers.js';
export {
  sandboxConfirmPayment,
  getSandboxSessionInfo,
  scanConfirmSandboxPayment,
} from './paymentSandboxController.js';
export { listPayments, getPaymentEvents } from './paymentAdminController.js';

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Creates a payment session (/payments/session, /generate, /create & legacy /payment/generate). */
export const createPaymentSession = async (req: Request, res: Response) => {
  const { db } = req;
  if (process.env.NODE_ENV === 'production' && !isDokuConfigured()) {
    return res.status(503).json({ error: 'Gateway pembayaran produksi belum dikonfigurasi' });
  }

  const parsed = PaymentIntentSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
  }
  const { amount, donor_name, campaign_id, program_id } = parsed.data;
  const donorId = (req as AuthRequest).user?.id ?? null;

  try {
    if (campaign_id !== undefined) {
      const campaign: { id: number; status: string } | undefined = await db.get(
        'SELECT id, status FROM campaigns WHERE id = ?',
        [campaign_id],
      );
      if (!campaign || campaign.status !== 'ACTIVE') {
        return res.status(404).json({ error: 'Active campaign not found' });
      }
    }

    const sessionId = generateSessionId();
    const expiresAt = isoFromNow(QRIS_SANDBOX_CONFIG.sessionTtlMinutes);

    const result = await runInTransaction(db, async () => {
      const inserted = await db.run(
        `INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status, expires_at)
         VALUES (?, ?, ?, ?, 'PENDING', ?)`,
        [sessionId, donor_name ?? null, amount, program_id ?? (campaign_id !== undefined ? String(campaign_id) : null), expiresAt],
      );
      // Always record a linked donation row (campaign_id is nullable for Zakat Umum).
      const donation = await db.run(
        'INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (?, ?, ?, ?, ?)',
        [campaign_id ?? null, donorId, amount, sessionId, 'PENDING'],
      );
      const donationId = donation.lastID as number;
      await db.run(
        'INSERT INTO payment_events (donation_id, event_type, payload) VALUES (?, ?, ?)',
        [donationId, 'INTENT_CREATED', JSON.stringify({ sessionId, amount })],
      );
      await requireAuditLog(req, 'PAYMENT_INTENT', 'DONATION', donationId, null, 'PENDING');
      return { paymentId: inserted.lastID as number, donationId };
    });

    const frontendOrigin = resolveFrontendOrigin(req);
    let dokuCheckoutUrl: string | undefined;
    if (isDokuConfigured() && process.env.NODE_ENV !== 'test') {
      try {
        const dokuRes = await createDokuQrisCheckout({
          invoiceNumber: sessionId,
          amount,
          callbackUrl: `${frontendOrigin}/donate`,
          customerName: donor_name ?? undefined,
          dueMinutes: QRIS_SANDBOX_CONFIG.sessionTtlMinutes,
        });
        await runInTransaction(db, async () => {
          await db.run(
            "UPDATE payments SET provider_tx_id = ?, updated_at = CURRENT_TIMESTAMP WHERE payment_session_id = ? AND status = 'PENDING'",
            [`DOKU-SESSION:${dokuRes.tokenId}`, sessionId],
          );
          await db.run(
            'INSERT INTO payment_events (donation_id, event_type, payload) VALUES (?, ?, ?)',
            [result.donationId, 'DOKU_CHECKOUT_CREATED', JSON.stringify({ sessionId, tokenId: dokuRes.tokenId, checkoutUrl: dokuRes.checkoutUrl })],
          );
        });
        dokuCheckoutUrl = dokuRes.checkoutUrl;
      } catch (dokuErr: unknown) {
        if (process.env.NODE_ENV === 'production') {
          await expirePaymentAndDonation(req, sessionId);
          console.error('[DOKU CHECKOUT PRODUCTION ERROR]', errMsg(dokuErr) || 'DOKU unreachable');
          return res.status(502).json({ error: 'Gateway pembayaran DOKU sedang tidak tersedia' });
        }
        console.warn('[DOKU CHECKOUT FALLBACK]', errMsg(dokuErr) || 'DOKU sandbox unreachable');
      }
    }

    const sessionPayload = buildSessionPayload({ sessionId, amount, expiresAt, frontendOrigin, dokuCheckoutUrl });
    res.status(201).json({ status: 'SUCCESS', paymentData: sessionPayload, donationId: result.donationId, ...sessionPayload });
  } catch (error: unknown) {
    console.error('[PAYMENT SESSION ERROR]', errMsg(error));
    res.status(500).json({ error: 'Payment generation failed' });
  }
};

/** Reads payment status (/payments/status/:sessionId & /verify/:paymentId), expiring stale rows or syncing DOKU. */
export const getPaymentStatus = async (req: Request, res: Response) => {
  const { db } = req;
  const sessionId = req.params.sessionId ?? req.params.paymentId;
  if (!sessionId || Array.isArray(sessionId) || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }

  try {
    const payment: PaymentLookupRow | undefined = await db.get(
      `SELECT p.payment_session_id, p.donor_name, p.amount, p.program_id, p.status, p.provider_tx_id, p.expires_at,
              d.donor_id AS donor_id
       FROM payments p
       LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
       WHERE p.payment_session_id = ?`,
      [sessionId],
    );
    if (!payment) return res.status(404).json({ error: 'Payment session not found' });

    const requester = (req as AuthRequest).user;
    const isPrivileged = requester?.role === 'ADMIN' || requester?.role === 'AUDITOR';
    if (!isPrivileged && (payment.donor_id === null || payment.donor_id !== requester?.id)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    if (payment.status === 'PENDING' && payment.expires_at && Date.parse(payment.expires_at) < Date.now()) {
      await expirePaymentAndDonation(req, sessionId);
    } else {
      await syncDokuOrderIfEligible(req, payment, sessionId);
    }

    // A webhook may have committed while the provider lookup was in flight.
    const latest: { status: string } | undefined = await db.get(
      'SELECT status FROM payments WHERE payment_session_id = ?',
      [sessionId],
    );
    const status = latest?.status ?? payment.status;
    const clientStatus = toClientStatus(status, payment.expires_at);
    let resumeFields: Record<string, unknown> = {};
    if (clientStatus === 'PENDING') {
      const dokuUrl = await lookupSavedDokuCheckoutUrl(req, payment, sessionId);
      const built = buildSessionPayload({
        sessionId: payment.payment_session_id,
        amount: Number(payment.amount) || 0,
        expiresAt: payment.expires_at || isoFromNow(QRIS_SANDBOX_CONFIG.sessionTtlMinutes),
        frontendOrigin: resolveFrontendOrigin(req),
        dokuCheckoutUrl: dokuUrl,
      });
      resumeFields = {
        qris_url: built.qris_url,
        qrCodeUrl: built.qrCodeUrl,
        qris_payload: built.qris_payload,
        ...(built.doku_checkout_url ? { doku_checkout_url: built.doku_checkout_url } : {}),
        ...(built.lan_qris_url ? { lan_qris_url: built.lan_qris_url } : {}),
        provider: built.provider,
      };
    }

    res.json({
      session_id: payment.payment_session_id,
      paymentId: payment.payment_session_id,
      amount: payment.amount,
      program_id: payment.program_id,
      expires_at: payment.expires_at,
      status: clientStatus,
      raw_status: status,
      ...resumeFields,
    });
  } catch (error: unknown) {
    console.error('[PAYMENT STATUS ERROR]', errMsg(error));
    res.status(500).json({ error: 'Failed to fetch payment status' });
  }
};

/** Provider webhook with HMAC-SHA256 verification, replay window, and idempotent settlement. */
export const handlePaymentWebhook = async (req: Request, res: Response) => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: 'Payment webhook is not configured' });

  const signature = (req.get('x-payment-signature') || '').replace(/^sha256=/i, '');
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !/^[a-f0-9]{64}$/i.test(signature)) {
    return res.status(401).json({ error: 'Valid payment signature is required' });
  }
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ error: 'Invalid payment signature' });
  }

  const body = req.body ?? {};
  const rawTimestamp = body.timestamp;
  if (rawTimestamp !== undefined && rawTimestamp !== null && rawTimestamp !== '') {
    const parsedTs =
      typeof rawTimestamp === 'number'
        ? (rawTimestamp < 1e12 ? rawTimestamp * 1000 : rawTimestamp)
        : Date.parse(String(rawTimestamp));
    if (!Number.isFinite(parsedTs) || Math.abs(Date.now() - parsedTs) > DOKU_MAX_TIMESTAMP_SKEW_MS) {
      return res.status(401).json({ error: 'Expired or invalid webhook timestamp' });
    }
  } else if (process.env.NODE_ENV === 'production') {
    return res.status(401).json({ error: 'Webhook timestamp is required in production' });
  }

  const parsed = WebhookSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid webhook payload' });
  const event = parsed.data;
  try {
    const outcome = await applyProviderSettlement(req, {
      donationId: event.donation_id,
      sessionId: event.session_id ?? event.payment_session_id,
      status: event.status,
      providerTxId: event.provider_tx_id,
      expectedAmount: event.amount,
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: unknown) {
    console.error('[PAYMENT WEBHOOK ERROR]', errMsg(error));
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

/** DOKU HTTP Notification handler (POST /api/payments/doku/notify) with HMACSHA256 verification. */
export const handleDokuNotification = async (req: Request, res: Response) => {
  const cfg = getDokuConfig();
  if (!cfg.secretKey || !cfg.clientId) {
    return res.status(503).json({ error: 'DOKU webhook is not configured' });
  }

  const rawTimestamp = req.get('request-timestamp') || '';
  const parsedTs = Date.parse(rawTimestamp);
  if (!rawTimestamp || Number.isNaN(parsedTs) || Math.abs(Date.now() - parsedTs) > DOKU_MAX_TIMESTAMP_SKEW_MS) {
    return res.status(401).json({ error: 'Expired or invalid DOKU timestamp' });
  }

  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  const requestTarget = (req.originalUrl || '/api/payments/doku/notify').split('?')[0] ?? '/api/payments/doku/notify';
  const validSig =
    rawBody &&
    verifyDokuNotificationSignature({
      clientIdHeader: req.get('client-id') || '',
      requestIdHeader: req.get('request-id') || '',
      timestampHeader: rawTimestamp,
      signatureHeader: req.get('signature') || '',
      requestTarget,
      rawBody,
      secretKey: cfg.secretKey,
      expectedClientId: cfg.clientId || undefined,
    });
  if (!validSig) return res.status(401).json({ error: 'Invalid DOKU signature' });

  const parsed = DokuNotificationSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid DOKU notification payload' });
  const { order, transaction } = parsed.data;
  if (transaction.status === 'PENDING') return res.status(200).json({ status: 'IGNORED_PENDING' });
  const status = transaction.status === 'PAID' ? 'SUCCESS' : transaction.status;
  try {
    const outcome = await applyProviderSettlement(req, {
      sessionId: order.invoice_number,
      status,
      providerTxId: transaction.original_request_id
        ? `DOKU-${transaction.original_request_id}`
        : `DOKU-NOTIFY-${order.invoice_number}-${transaction.status}`,
      eventType: `DOKU_NOTIFY_${transaction.status}`,
      expectedAmount: order.amount,
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: unknown) {
    console.error('[DOKU WEBHOOK ERROR]', errMsg(error));
    res.status(500).json({ error: 'DOKU webhook processing failed' });
  }
};
