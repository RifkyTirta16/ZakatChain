import type { Request } from 'express';
import crypto from 'node:crypto';
import os from 'node:os';
import { applyProviderSettlement, expirePaymentAndDonation } from './paymentSettlement.js';
import { fetchDokuOrderStatus, isDokuConfigured } from './doku.js';

// Sandbox payment provider. No real QRIS/acquirer call is made.
export const QRIS_SANDBOX_CONFIG = {
  provider: 'ZakatChain-Sandbox-Pay',
  version: '1.0',
  merchantId: 'MCH-ZAKAT-001',
  sessionTtlMinutes: 15,
};

export interface PaymentLookupRow {
  payment_session_id: string;
  donor_name: string | null;
  amount: number;
  program_id: string | null;
  status: string;
  provider_tx_id: string | null;
  expires_at: string | null;
  donor_id: number | null;
}

export const DOKU_MAX_TIMESTAMP_SKEW_MS = 15 * 60_000;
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

export const isoFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

export const generateSessionId = () =>
  `ZCK-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

const EPHEMERAL_SANDBOX_KEY = crypto.randomBytes(32).toString('hex');

const getSandboxSigningKey = () =>
  process.env.PAYMENT_WEBHOOK_SECRET || process.env.JWT_SECRET || EPHEMERAL_SANDBOX_KEY;

export const signSandboxSessionToken = (sessionId: string): string =>
  crypto.createHmac('sha256', getSandboxSigningKey()).update(sessionId).digest('hex').slice(0, 24);

export const verifySandboxSessionToken = (sessionId: string, token: string | undefined): boolean => {
  if (!token || typeof token !== 'string') return false;
  const expected = signSandboxSessionToken(sessionId);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

export const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

export const resolveFrontendOrigin = (req: Request): string => {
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
export const toClientStatus = (
  status: string,
  expiresAt: string | null,
): 'PAID' | 'PENDING' | 'FAILED' | 'EXPIRED' => {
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
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  return null;
};

export const buildSessionPayload = (input: {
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

export const syncDokuOrderIfEligible = async (
  req: Request,
  payment: PaymentLookupRow,
  sessionId: string,
) => {
  if (
    payment.status !== 'PENDING' ||
    !isDokuConfigured() ||
    process.env.NODE_ENV === 'test' ||
    typeof payment.provider_tx_id !== 'string' ||
    !payment.provider_tx_id.startsWith('DOKU-SESSION:') ||
    Date.now() - (dokuPollCooldown.get(sessionId) ?? 0) < DOKU_POLL_COOLDOWN_MS
  ) {
    return;
  }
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
  } catch (syncErr: unknown) {
    console.warn('[DOKU STATUS SYNC]', syncErr instanceof Error ? syncErr.message : 'Status lookup skipped');
  }
};

export const lookupSavedDokuCheckoutUrl = async (
  req: Request,
  payment: PaymentLookupRow,
  sessionId: string,
) => {
  if (typeof payment.provider_tx_id !== 'string' || !payment.provider_tx_id.startsWith('DOKU-SESSION:')) {
    return undefined;
  }
  const dokuEvent: { payload?: string } | undefined = await req.db.get(
    `SELECT payload FROM payment_events
     WHERE event_type = 'DOKU_CHECKOUT_CREATED'
       AND payload LIKE ? ESCAPE '\\'
     ORDER BY id DESC LIMIT 1`,
    [`%${escapeLike(sessionId)}%`],
  );
  if (!dokuEvent?.payload) return undefined;
  try {
    const parsedPayload = JSON.parse(dokuEvent.payload) as { checkoutUrl?: unknown };
    return typeof parsedPayload.checkoutUrl === 'string' ? parsedPayload.checkoutUrl : undefined;
  } catch {
    return undefined;
  }
};
