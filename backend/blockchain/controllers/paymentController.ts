import { Request, Response } from 'express';
import crypto from 'node:crypto';
import os from 'node:os';
import { applyProviderSettlement, expirePaymentAndDonation } from '../utils/paymentSettlement.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { WebhookSchema, DokuNotificationSchema, PaymentIntentSchema, formatIssues, parsePagination } from '../utils/validation.js';
import { runInTransaction } from '../models/db.js';
import {
  createDokuQrisCheckout,
  fetchDokuOrderStatus,
  getDokuConfig,
  isDokuConfigured,
  verifyDokuNotificationSignature,
} from '../utils/doku.js';
import type { AuthRequest } from '../middleware/auth.js';

// Sandbox payment provider. No real QRIS/acquirer call is made.
const QRIS_SANDBOX_CONFIG = {
  provider: 'ZakatChain-Sandbox-Pay',
  version: '1.0',
  merchantId: 'MCH-ZAKAT-001',
  sessionTtlMinutes: 15,
};

const isoFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const EPHEMERAL_SANDBOX_KEY = crypto.randomBytes(32).toString('hex');

const getSandboxSigningKey = () =>
  process.env.PAYMENT_WEBHOOK_SECRET || process.env.JWT_SECRET || EPHEMERAL_SANDBOX_KEY;

export const signSandboxSessionToken = (sessionId: string): string =>
  crypto.createHmac('sha256', getSandboxSigningKey()).update(sessionId).digest('hex').slice(0, 24);

const verifySandboxSessionToken = (sessionId: string, token: string | undefined): boolean => {
  if (!token || typeof token !== 'string') return false;
  const expected = signSandboxSessionToken(sessionId);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const DOKU_MAX_TIMESTAMP_SKEW_MS = 15 * 60_000;
const DOKU_POLL_COOLDOWN_MS = 3000;
const MAX_POLL_COOLDOWN_ENTRIES = 2000;
const dokuPollCooldown = new Map<string, number>();

const recordPollCooldown = (key: string, now = Date.now()) => {
  if (dokuPollCooldown.size >= MAX_POLL_COOLDOWN_ENTRIES) {
    for (const [k, ts] of dokuPollCooldown.entries()) {
      if (now - ts >= DOKU_POLL_COOLDOWN_MS * 2) dokuPollCooldown.delete(k);
    }
    if (dokuPollCooldown.size >= MAX_POLL_COOLDOWN_ENTRIES) {
      const oldest = dokuPollCooldown.keys().next().value;
      if (oldest !== undefined) dokuPollCooldown.delete(oldest);
    }
  }
  dokuPollCooldown.set(key, now);
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

const resolveFrontendOrigin = (req: Request): string => {
  const configured = process.env.PUBLIC_FRONTEND_URL?.trim();
  if (configured && /^https?:\/\/[^/\s]+$/.test(configured)) {
    return configured.replace(/\/$/, '');
  }
  const corsList = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o) => /^https?:\/\/[^/\s]+$/.test(o));

  const rawOrigin = typeof req.get === 'function' ? req.get('origin') : req.headers?.origin;
  const originHeader = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin)?.trim().replace(/\/$/, '');
  if (originHeader && /^https?:\/\/[^/\s]+$/.test(originHeader)) {
    if (process.env.NODE_ENV !== 'production' || corsList.includes(originHeader)) {
      return originHeader;
    }
  }
  return corsList[0] || 'http://localhost:5173';
};

/**
 * Normalises the internal payment state to the vocabulary the frontend reads.
 * PENDING -> PENDING, CONFIRMED/PAID -> PAID, FAILED -> FAILED, expired window -> EXPIRED.
 */
const toClientStatus = (status: string, expiresAt: string | null): 'PAID' | 'PENDING' | 'FAILED' | 'EXPIRED' => {
  const normalized = String(status || 'PENDING').toUpperCase();
  if (normalized === 'CONFIRMED' || normalized === 'PAID' || normalized === 'SUCCESS') return 'PAID';
  if (normalized === 'FAILED') return 'FAILED';
  if (normalized === 'EXPIRED') return 'EXPIRED';
  if (expiresAt && Date.parse(expiresAt) < Date.now()) return 'EXPIRED';
  return 'PENDING';
};

const getFirstLanIpv4 = (): string | null => {
  const nets = os.networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const addr of iface ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }
  return null;
};

const buildSessionPayload = (input: {
  sessionId: string;
  amount: number;
  expiresAt: string;
  frontendOrigin: string;
  dokuCheckoutUrl?: string | undefined;
}) => {
  const isProd = process.env.NODE_ENV === 'production';
  const token = signSandboxSessionToken(input.sessionId);
  const localSandboxUrl = `${input.frontendOrigin}/sandbox/pay/${input.sessionId}?t=${token}`;
  const qrisPayload = input.dokuCheckoutUrl
    ? input.dokuCheckoutUrl
    : isProd
      ? `https://qris.sandbox.id/pay/${input.sessionId}`
      : localSandboxUrl;

  let lanQrisUrl: string | undefined;
  if (!isProd && process.env.NODE_ENV !== 'test') {
    if (/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(input.frontendOrigin)) {
      const lanIp = getFirstLanIpv4();
      if (lanIp) {
        const portMatch = input.frontendOrigin.match(/:(\d+)$/);
        const portSuffix = portMatch ? `:${portMatch[1]}` : ':5173';
        lanQrisUrl = `http://${lanIp}${portSuffix}/sandbox/pay/${input.sessionId}?t=${token}`;
      }
    } else if (input.dokuCheckoutUrl) {
      lanQrisUrl = localSandboxUrl;
    }
  }

  return {
    session_id: input.sessionId,
    paymentId: input.sessionId,
    // Both keys are returned so DonationPayment.tsx (`qris_url`) and
    // PaymentModal.tsx (`qrCodeUrl`) keep working unchanged.
    qris_url: qrisPayload,
    qrCodeUrl: qrisPayload,
    qris_payload: qrisPayload,
    ...(input.dokuCheckoutUrl ? { doku_checkout_url: input.dokuCheckoutUrl } : {}),
    ...(lanQrisUrl ? { lan_qris_url: lanQrisUrl } : {}),
    amount: input.amount,
    expires_at: input.expiresAt,
    expiry: `${QRIS_SANDBOX_CONFIG.sessionTtlMinutes}m`,
    provider: input.dokuCheckoutUrl ? 'DOKU-Checkout-Sandbox' : QRIS_SANDBOX_CONFIG.provider,
  };
};

const generateSessionId = () =>
  `ZCK-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

/**
 * Creates a payment session.
 *
 * Backs POST /api/payments/session (DonationPayment.tsx) and
 * POST /api/payments/create (PaymentModal.tsx). When `campaign_id` is supplied
 * it also records a PENDING donation, preserving the behaviour of
 * POST /api/payments/generate.
 */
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
      const campaign = await (db as any).get('SELECT id, status FROM campaigns WHERE id = ?', [campaign_id]);
      if (!campaign || campaign.status !== 'ACTIVE') {
        return res.status(404).json({ error: 'Active campaign not found' });
      }
    }

    const sessionId = generateSessionId();
    const expiresAt = isoFromNow(QRIS_SANDBOX_CONFIG.sessionTtlMinutes);

    const result = await runInTransaction(db as any, async () => {
      const inserted = await (db as any).run(
        `INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status, expires_at)
         VALUES (?, ?, ?, ?, 'PENDING', ?)`,
        [sessionId, donor_name ?? null, amount, program_id ?? (campaign_id !== undefined ? String(campaign_id) : null), expiresAt]
      );

      // Always record a linked donation row (campaign_id is nullable for Zakat Umum)
      // so all confirmed payments appear in MyDonations and platform donation totals.
      const donation = await (db as any).run(
        'INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (?, ?, ?, ?, ?)',
        [campaign_id ?? null, donorId, amount, sessionId, 'PENDING']
      );
      const donationId = donation.lastID as number;

      await (db as any).run(
        'INSERT INTO payment_events (donation_id, event_type, payload) VALUES (?, ?, ?)',
        [donationId, 'INTENT_CREATED', JSON.stringify({ sessionId, amount })]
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
            [`DOKU-SESSION:${dokuRes.tokenId}`, sessionId]
          );
          await db.run(
            'INSERT INTO payment_events (donation_id, event_type, payload) VALUES (?, ?, ?)',
            [result.donationId, 'DOKU_CHECKOUT_CREATED',
              JSON.stringify({ sessionId, tokenId: dokuRes.tokenId, checkoutUrl: dokuRes.checkoutUrl })]
          );
        });
        dokuCheckoutUrl = dokuRes.checkoutUrl;
      } catch (dokuErr: any) {
        if (process.env.NODE_ENV === 'production') {
          await expirePaymentAndDonation(req, sessionId);
          console.error('[DOKU CHECKOUT PRODUCTION ERROR]', dokuErr?.message || 'DOKU unreachable');
          return res.status(502).json({ error: 'Gateway pembayaran DOKU sedang tidak tersedia' });
        }
        console.warn('[DOKU CHECKOUT FALLBACK]', dokuErr?.message || 'DOKU sandbox unreachable');
      }
    }

    const sessionPayload = buildSessionPayload({
      sessionId,
      amount,
      expiresAt,
      frontendOrigin,
      dokuCheckoutUrl,
    });

    res.status(201).json({
      status: 'SUCCESS',
      paymentData: sessionPayload,
      donationId: result.donationId,
      ...sessionPayload,
    });
  } catch (error: any) {
    console.error('[PAYMENT SESSION ERROR]', error?.message);
    res.status(500).json({ error: 'Payment generation failed' });
  }
};

/**
 * Reads a payment session. Backs GET /api/payments/status/:sessionId and
 * GET /api/payments/verify/:paymentId. When backed by DOKU Checkout, polls DOKU
 * Order Status so localhost demos without a public webhook URL still settle automatically.
 */
export const getPaymentStatus = async (req: Request, res: Response) => {
  const { db } = req;
  const sessionId = req.params.sessionId ?? req.params.paymentId;

  if (!sessionId || Array.isArray(sessionId) || sessionId.length > 120) {
    return res.status(400).json({ error: 'A valid payment session ID is required' });
  }

  try {
    const payment = await (db as any).get(
      `SELECT p.payment_session_id, p.donor_name, p.amount, p.program_id, p.status, p.provider_tx_id, p.expires_at,
              d.donor_id AS donor_id
       FROM payments p
       LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
       WHERE p.payment_session_id = ?`,
      [sessionId]
    );
    if (!payment) {
      return res.status(404).json({ error: 'Payment session not found' });
    }

    const requester = (req as AuthRequest).user;
    const isPrivileged = requester?.role === 'ADMIN' || requester?.role === 'AUDITOR';
    if (!isPrivileged && (payment.donor_id === null || payment.donor_id !== requester?.id)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const initialStatus = payment.status;
    if (initialStatus === 'PENDING' && payment.expires_at && Date.parse(payment.expires_at) < Date.now()) {
      // Persist the expiry atomically to both payments and donations so stale pending rows never linger.
      await expirePaymentAndDonation(req, sessionId);
    } else if (
      initialStatus === 'PENDING' &&
      isDokuConfigured() &&
      process.env.NODE_ENV !== 'test' &&
      typeof payment.provider_tx_id === 'string' &&
      payment.provider_tx_id.startsWith('DOKU-SESSION:') &&
      Date.now() - (dokuPollCooldown.get(sessionId) ?? 0) >= DOKU_POLL_COOLDOWN_MS
    ) {
      recordPollCooldown(sessionId);
      try {
        const dokuStatus = await fetchDokuOrderStatus(sessionId);
        if (dokuStatus.status === 'PAID') {
          await applyProviderSettlement(req, {
            sessionId,
            status: 'SUCCESS',
            providerTxId: `DOKU-${dokuStatus.originalRequestId || sessionId}`,
            eventType: 'DOKU_STATUS_PAID',
            expectedAmount: dokuStatus.amount,
          });
        } else if (dokuStatus.status === 'FAILED') {
          await applyProviderSettlement(req, {
            sessionId,
            status: 'FAILED',
            providerTxId: `DOKU-FAIL-${dokuStatus.originalRequestId || sessionId}`,
            eventType: 'DOKU_STATUS_FAILED',
          });
        } else if (dokuStatus.status === 'EXPIRED') {
          await expirePaymentAndDonation(req, sessionId);
        }
      } catch (syncErr: any) {
        console.warn('[DOKU STATUS SYNC]', syncErr?.message || 'Status lookup skipped');
      }
    }

    // A webhook may have committed while the provider lookup was in flight.
    const latest = await db.get('SELECT status FROM payments WHERE payment_session_id = ?', [sessionId]);
    const status = latest.status;
    let resumeFields: Record<string, unknown> = {};
    const clientStatus = toClientStatus(status, payment.expires_at);
    if (clientStatus === 'PENDING') {
      let dokuUrl: string | undefined;
      if (typeof payment.provider_tx_id === 'string' && payment.provider_tx_id.startsWith('DOKU-SESSION:')) {
        const dokuEvent = await (db as any).get(
          `SELECT payload FROM payment_events
           WHERE event_type = 'DOKU_CHECKOUT_CREATED'
             AND payload LIKE ? ESCAPE '\\'
           ORDER BY id DESC LIMIT 1`,
          [`%${escapeLike(sessionId)}%`]
        );
        if (dokuEvent?.payload) {
          try {
            const parsedPayload = JSON.parse(dokuEvent.payload);
            if (typeof parsedPayload?.checkoutUrl === 'string') {
              dokuUrl = parsedPayload.checkoutUrl;
            }
          } catch {
            // Ignore malformed payload.
          }
        }
      }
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
  } catch (error: any) {
    console.error('[PAYMENT STATUS ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to fetch payment status' });
  }
};

/**
 * Provider webhook.
 *
 * The provider event id (`provider_tx_id`) is the idempotency key: a duplicate
 * delivery of the same event is acknowledged with ALREADY_PROCESSED and never
 * applied twice. Both the session and any linked donation are updated inside a
 * single IMMEDIATE transaction.
 */
export const handlePaymentWebhook = async (req: Request, res: Response) => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: 'Payment webhook is not configured' });

  const signatureHeader = req.get('x-payment-signature') || '';
  const signature = signatureHeader.replace(/^sha256=/i, '');
  const rawBody = (req as any).rawBody as Buffer | undefined;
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
  } catch (error: any) {
    console.error('[PAYMENT WEBHOOK ERROR]', error?.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
};

/**
 * DOKU HTTP Notification handler (POST /api/payments/doku/notify).
 * Verifies DOKU HMACSHA256 signature over raw request body and components.
 */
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

  const rawBody = (req as any).rawBody as Buffer | undefined;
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

  if (!validSig) {
    return res.status(401).json({ error: 'Invalid DOKU signature' });
  }

  const body = req.body ?? {};
  const parsed = DokuNotificationSchema.safeParse(body);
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
  } catch (error: any) {
    console.error('[DOKU WEBHOOK ERROR]', error?.message);
    res.status(500).json({ error: 'DOKU webhook processing failed' });
  }
};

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
      sessionId, status: 'SUCCESS', providerTxId: `SANDBOX-${sessionId}`,
      eventType: 'SANDBOX_CONFIRMED', sandbox: 'owner',
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: any) {
    console.error('[SANDBOX CONFIRM ERROR]', error?.message);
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
    const row = await (db as any).get(
      `SELECT p.payment_session_id, p.amount, p.program_id, p.status, p.expires_at,
              c.title AS campaign_title
       FROM payments p
       LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
       LEFT JOIN campaigns c ON c.id = d.campaign_id
       WHERE p.payment_session_id = ?`,
      [sessionId]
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
  } catch (error: any) {
    console.error('[SANDBOX SESSION LOOKUP ERROR]', error?.message);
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
      sessionId, status: 'SUCCESS', providerTxId: `SANDBOX-QR-${sessionId}`,
      eventType: 'SANDBOX_QR_SCANNED', sandbox: 'scan',
    });
    res.status(outcome.code).json(outcome.body);
  } catch (error: any) {
    console.error('[SANDBOX QR CONFIRM ERROR]', error?.message);
    res.status(500).json({ error: 'Konfirmasi QR sandbox gagal' });
  }
};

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
        "(p.payment_session_id LIKE ? ESCAPE '\\' OR COALESCE(p.donor_name, '') LIKE ? ESCAPE '\\' OR COALESCE(u.username, '') LIKE ? ESCAPE '\\' OR COALESCE(p.provider_tx_id, '') LIKE ? ESCAPE '\\')"
      );
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rawRows, countRow, summaryRow] = await Promise.all([
      (db as any).all(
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
        [...params, limit, offset]
      ),
      (db as any).get(
        `SELECT COUNT(*) AS total
         FROM payments p
         LEFT JOIN donations d ON d.payment_reference = p.payment_session_id
         LEFT JOIN users u ON u.id = d.donor_id
         ${whereClause}`,
        params
      ),
      (db as any).get(
        `SELECT COUNT(*) AS totalCount,
                SUM(CASE WHEN UPPER(status) IN ('CONFIRMED', 'PAID', 'SUCCESS') THEN 1 ELSE 0 END) AS confirmedCount,
                SUM(CASE WHEN UPPER(status) = 'PENDING' THEN 1 ELSE 0 END) AS pendingCount,
                SUM(CASE WHEN UPPER(status) = 'EXPIRED' THEN 1 ELSE 0 END) AS expiredCount,
                SUM(CASE WHEN UPPER(status) = 'FAILED' THEN 1 ELSE 0 END) AS failedCount,
                COALESCE(SUM(CASE WHEN UPPER(status) IN ('CONFIRMED', 'PAID', 'SUCCESS') THEN amount ELSE 0 END), 0) AS confirmedVolume,
                SUM(CASE WHEN COALESCE(provider_tx_id, '') LIKE 'DOKU%' THEN 1 ELSE 0 END) AS dokuCount,
                SUM(CASE WHEN COALESCE(provider_tx_id, '') NOT LIKE 'DOKU%' THEN 1 ELSE 0 END) AS sandboxCount
         FROM payments`
      ),
    ]);

    const items = rawRows.map((row: any) => ({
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
  } catch (error: any) {
    console.error('[LIST PAYMENTS ERROR]', error?.message);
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
    const events = await (db as any).all(
      `SELECT pe.id, pe.donation_id, pe.provider_tx_id, pe.event_type, pe.payload, pe.timestamp
       FROM payment_events pe
       LEFT JOIN donations d ON d.id = pe.donation_id
       WHERE d.payment_reference = ?
          OR COALESCE(pe.payload, '') LIKE ? ESCAPE '\\'
       ORDER BY pe.timestamp DESC, pe.id DESC
       LIMIT 100`,
      [sessionId, escapedTerm]
    );
    res.json({ session_id: sessionId, events });
  } catch (error: any) {
    console.error('[PAYMENT EVENTS ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to load payment events' });
  }
};
