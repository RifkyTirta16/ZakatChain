import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Database } from '../models/db.js';
import { AuthFailure, refreshEmailSession, verifyEmailSession, type EmailSession } from './supabaseAuth.js';

export const SESSION_COOKIE_NAME = 'zakat_session';
export const PENDING_COOKIE = 'zakat_pending';
export const RECOVERY_COOKIE = 'zakat_recovery';
export const LOGIN_TTL = 24 * 60 * 60;
export const CHALLENGE_TTL = 5 * 60;
const REFRESH_MARGIN = 60_000;
export const requiresMfa = (role: string) => role === 'ADMIN' || role === 'AUDITOR';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const invalidSession = () => new AuthFailure(401, 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.');

export type Account = { id: number; role: string; username: string; token_version: number };
export type StoredSession = {
  id: string;
  user_id: number;
  token_version: number;
  role: string;
  encrypted: string;
  expires_at: number;
  mfa_verified: number;
  attempts: number;
};
type Provider = { access: string; refresh: string; expires: number; uuid: string };
export type SessionData = {
  provider?: Provider;
  setup?: { secret: string; recoveryHash: string; replacing?: string };
};

export const cookieOptions = () => ({
  httpOnly: true, secure: process.env.NODE_ENV === 'production' || process.env.ZC_STAGING_PUBLIC_HOST === '1', sameSite: 'lax' as const, path: '/',
});

export function cookie(req: Request, name: string) {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const item = pair.trim();
    if (item.startsWith(name + '=')) return item.slice(name.length + 1);
  }
  return null;
}

function key() {
  const value = process.env.AUTH_ENCRYPTION_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new AuthFailure(503, 'Kunci autentikasi belum dikonfigurasi.');
  return Buffer.from(value, 'hex');
}

// Bind every ciphertext to its row and purpose so encrypted values cannot be swapped.
export function seal(plain: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function unseal(value: string, context: string) {
  const bytes = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export function emailData(session: EmailSession): SessionData {
  return { provider: {
    access: session.access_token, refresh: session.refresh_token, uuid: session.user.id,
    expires: Date.now() + session.expires_in * 1000,
  } };
}

export function readData(row: StoredSession): SessionData {
  return JSON.parse(unseal(row.encrypted, 'session:' + row.id + ':' + row.user_id));
}

export async function storeSession(db: Database, user: Account, data: SessionData, pending: boolean, mfa: boolean) {
  // Reclaim one expired ticket per new ticket to bound growth without a bulk purge.
  await db.run('DELETE FROM auth_sessions WHERE id = (SELECT id FROM auth_sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 1)', [Date.now()]);
  const id = randomUUID();
  const ttl = pending ? CHALLENGE_TTL : LOGIN_TTL;
  const encrypted = seal(JSON.stringify(data), 'session:' + id + ':' + user.id);
  await db.run(
    `INSERT INTO auth_sessions (id, user_id, token_version, role, state, mfa_verified, encrypted, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, user.id, user.token_version, user.role, pending ? 'pending' : 'active', Number(mfa), encrypted, Date.now() + ttl * 1000]
  );
  return id;
}

export function signSession(user: Account, sid: string, pending = false) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new AuthFailure(503, 'Autentikasi belum dikonfigurasi.');
  return jwt.sign({
    sid, id: user.id, role: user.role, tv: user.token_version, purpose: pending ? 'mfa' : 'session',
  }, secret, { algorithm: 'HS256', expiresIn: pending ? CHALLENGE_TTL : LOGIN_TTL });
}

export function parseSession(token: string, pending = false) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new AuthFailure(503, 'Autentikasi belum dikonfigurasi.');
  let payload;
  try {
    payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    throw invalidSession();
  }
  if (typeof payload !== 'object' || typeof payload.sid !== 'string' || !Number.isSafeInteger(payload.id) ||
      typeof payload.tv !== 'number' || payload.purpose !== (pending ? 'mfa' : 'session')) {
    throw invalidSession();
  }
  return { sid: payload.sid as string, id: Number(payload.id), tv: payload.tv, role: String(payload.role) };
}

export async function findSession(db: Database, token: string, pending = false) {
  const { sid, id, tv, role } = parseSession(token, pending);
  const row = await db.get<StoredSession & { username: string; supabase_id: string | null }>(
    `SELECT s.*, u.username, u.supabase_id FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.user_id = ? AND s.token_version = ? AND s.role = ?
       AND s.state = ? AND s.expires_at > ? AND u.token_version = s.token_version AND u.role = s.role`,
    [sid, id, tv, role, pending ? 'pending' : 'active', Date.now()]
  );
  if (!row || (!pending && requiresMfa(row.role) && !row.mfa_verified)) throw invalidSession();
  return row;
}

export function sendSession(res: Response, user: Account, sid: string) {
  res.cookie(SESSION_COOKIE_NAME, signSession(user, sid), { ...cookieOptions(), maxAge: LOGIN_TTL * 1000 });
  res.clearCookie(PENDING_COOKIE, cookieOptions());
  return res.json({ user: { id: user.id, username: user.username, role: user.role } });
}

const refreshing = new Map<string, Promise<Provider>>();
async function rotate(db: Database, id: string, uuid: string) {
  // Re-read after other requests finish so an old token is never reused.
  const row = await db.get<StoredSession>(
    "SELECT * FROM auth_sessions WHERE id = ? AND state = 'active' AND expires_at > ?", [id, Date.now()]
  );
  if (!row) throw invalidSession();
  const previous = readData(row).provider;
  if (!previous || previous.uuid !== uuid) throw invalidSession();
  if (previous.expires > Date.now() + REFRESH_MARGIN) return previous;
  const session = await refreshEmailSession(previous.refresh);
  const data = emailData(session);
  if (!data.provider || data.provider.uuid !== uuid) throw invalidSession();
  const encrypted = seal(JSON.stringify(data), 'session:' + id + ':' + row.user_id);
  const write = await db.run(
    'UPDATE auth_sessions SET encrypted = ? WHERE id = ? AND encrypted = ? AND expires_at > ?',
    [encrypted, id, row.encrypted, Date.now()]
  );
  if (write.changes !== 1) throw invalidSession();
  return data.provider;
}

export async function resolveEmail(db: Database, row: StoredSession, uuid: string) {
  let provider = readData(row).provider;
  if (!provider || provider.uuid !== uuid) throw invalidSession();
  if (provider.expires <= Date.now() + REFRESH_MARGIN) {
    const rotation = refreshing.get(row.id) ?? rotate(db, row.id, uuid).finally(() => refreshing.delete(row.id));
    refreshing.set(row.id, rotation);
    provider = await rotation;
  }
  return verifyEmailSession(provider.access, uuid);
}

// A revoked row no longer contains recoverable provider credentials.
export async function revokeSessions(db: Database, userId: number, sid?: string) {
  if (sid) {
    await db.run("UPDATE auth_sessions SET expires_at = 0, encrypted = '' WHERE id = ? AND user_id = ?", [sid, userId]);
    return;
  }
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [userId]);
  await db.run("UPDATE auth_sessions SET expires_at = 0, encrypted = '' WHERE user_id = ? AND expires_at > 0", [userId]);
}
