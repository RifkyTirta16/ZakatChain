import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Response } from 'express';
import type { Database } from '../models/db.js';
import { ContactMetadataSchema, type EmailRegisterSchema, type ProfileContact } from './validation.js';

const verifiedIdentity = z.object({
  id: z.uuid(),
  email: z.email(),
  email_confirmed_at: z.string().min(1),
});
const passwordSession = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  user: verifiedIdentity,
});
type Credentials = { email: string; password: string };
export type EmailSession = z.infer<typeof passwordSession>;
const profileIdentity = verifiedIdentity.extend({ user_metadata: ContactMetadataSchema });
export type EmailPrincipal = {
  id: string;
  email: string;
  token: string;
  contact: z.infer<typeof ContactMetadataSchema>;
};

export class AuthFailure extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function sendAuthFailure(res: Response, error: unknown) {
  if (error instanceof AuthFailure) return res.status(error.status).json({ error: error.message });
  return res.status(503).json({ error: 'Layanan autentikasi belum tersedia. Coba lagi nanti.' });
}

export const usesEmailRegistration = () =>
  Boolean(process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY);

async function requestAuth(path: string, method: 'GET' | 'POST' | 'PUT', body?: object, token?: string) {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key?.startsWith('sb_publishable_')) {
    throw new AuthFailure(503, 'Autentikasi email belum dikonfigurasi.');
  }
  const response = await fetch(url + '/auth/v1' + path, {
    method,
    headers: {
      apikey: key,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 429) throw new AuthFailure(429, 'Terlalu banyak permintaan. Coba lagi nanti.');
  if (response.status >= 500) throw new AuthFailure(503, 'Layanan autentikasi sedang tidak tersedia.');
  if (!response.ok) {
    if (method === 'PUT' && body && 'data' in body) {
      if (response.status === 401) throw new AuthFailure(401, 'Sesi berakhir. Silakan masuk kembali.');
      throw new AuthFailure(400, 'Profil tidak dapat diperbarui. Periksa data Anda.');
    }
    if (method === 'PUT' || path.startsWith('/signup')) {
      throw new AuthFailure(400, 'Periksa email dan ketentuan kata sandi Anda.');
    }
    throw new AuthFailure(401, 'Email atau kata sandi salah, sesi berakhir, atau email belum dikonfirmasi.');
  }
  return response;
}

export async function registerEmail({ email, password, full_name, phone }: z.infer<typeof EmailRegisterSchema>) {
  // Confirmation proves email ownership. Use a fresh password login afterwards,
  // so the confirmation redirect never needs to carry a browser session.
  await requestAuth('/signup', 'POST', {
    email, password,
    // A contact number is not a verified Supabase phone sign-in identity.
    data: { full_name, contact_phone: phone },
    code_challenge: randomBytes(32).toString('base64url'),
    code_challenge_method: 's256',
  });
}

export async function loginEmail(credentials: Credentials): Promise<EmailSession> {
  const response = await requestAuth('/token?grant_type=password', 'POST', credentials);
  return passwordSession.parse(await response.json());
}

export async function refreshEmailSession(refreshToken: string) {
  const response = await requestAuth('/token?grant_type=refresh_token', 'POST', { refresh_token: refreshToken });
  return passwordSession.parse(await response.json());
}

function recoveryOrigin(): string {
  const value = process.env.AUTH_REDIRECT_ORIGIN?.trim() ?? '';
  const invalid = () => new AuthFailure(503, 'Alamat pemulihan belum dikonfigurasi.');
  // Reject extra URL components before URL normalization can silently discard them.
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value) || !URL.canParse(value)) throw invalid();
  const origin = new URL(value);
  const localMode = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  const loopback = ['localhost', '127.0.0.1'].includes(origin.hostname);
  if (origin.protocol === 'http:' && !(localMode && loopback)) throw invalid();
  return origin.origin;
}

export async function requestPasswordRecovery(email: string, challenge: string) {
  const redirect = encodeURIComponent(new URL('/reset-password', recoveryOrigin()).href);
  await requestAuth('/recover?redirect_to=' + redirect, 'POST', {
    email, code_challenge: challenge, code_challenge_method: 's256',
  });
}

export async function exchangeRecoveryCode(code: string, verifier: string) {
  const response = await requestAuth('/token?grant_type=pkce', 'POST', {
    auth_code: code, code_verifier: verifier,
  });
  return passwordSession.parse(await response.json());
}

export async function resetEmailPassword(token: string, password: string) {
  await requestAuth('/user', 'PUT', { password }, token);
}

export async function updateEmailContact(principal: EmailPrincipal, contact: ProfileContact) {
  const response = await requestAuth('/user', 'PUT', {
    data: { full_name: contact.full_name, contact_phone: contact.phone },
  }, principal.token);
  const user = profileIdentity.safeParse(await response.json());
  if (!user.success || user.data.id !== principal.id ||
      user.data.user_metadata.full_name !== contact.full_name ||
      user.data.user_metadata.contact_phone !== contact.phone) {
    throw new AuthFailure(503, 'Perubahan profil belum dapat dikonfirmasi. Muat ulang profil Anda.');
  }
}

export async function verifyEmailSession(token: string, expectedId: string): Promise<EmailPrincipal> {
  const response = await requestAuth('/user', 'GET', undefined, token);
  const user = profileIdentity.safeParse(await response.json());
  if (!user.success || user.data.id !== expectedId) throw new AuthFailure(401, 'Sesi tidak valid.');
  return { id: user.data.id, email: user.data.email, token, contact: user.data.user_metadata };
}

export async function logoutEmail(token: string, all: boolean) {
  await requestAuth(all ? '/logout?scope=global' : '/logout?scope=local', 'POST', undefined, token);
}

export async function changeEmailPassword(principal: EmailPrincipal, current: string, next: string) {
  const session = await loginEmail({ email: principal.email, password: current }).catch((error: unknown) => {
    if (error instanceof AuthFailure && error.status === 401) {
      throw new AuthFailure(401, 'Kata sandi saat ini tidak sesuai');
    }
    throw error;
  });
  if (session.user.id !== principal.id) throw new AuthFailure(401, 'Sesi tidak valid.');
  await requestAuth('/user', 'PUT', { password: next, current_password: current }, session.access_token);
  return session;
}

type LocalUser = { id: number; username: string; role: string; token_version: number };

export async function getEmailAccount(db: Database, id: string) {
  // Only the verified UUID links accounts. Never use email, username or user_metadata for authorization.
  const lookup = () => db.get<LocalUser>(
    'SELECT id, username, role, token_version FROM users WHERE supabase_id = ?', [id]
  );
  const existing = await lookup();
  if (existing) return { user: existing, created: false };
  if (process.env.ALLOW_PUBLIC_REGISTRATION === 'false') {
    throw new AuthFailure(403, 'Pendaftaran akun publik dinonaktifkan');
  }
  // The legacy schema requires a password. Email accounts are excluded from bcrypt login.
  const result = await db.run(
    'INSERT INTO users (username, password, role, supabase_id) VALUES (?, ?, ?, ?) ON CONFLICT(supabase_id) DO NOTHING',
    ['Muzakki-' + randomBytes(8).toString('hex'), '', 'USER', id]
  );
  const user = await lookup();
  if (!user) throw new AuthFailure(503, 'Akun tidak tersedia.');
  return { user, created: result.changes === 1 };
}
