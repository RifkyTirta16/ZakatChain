import type { Request, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { runInTransaction } from '../models/db.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { cookie, cookieOptions, digest, RECOVERY_COOKIE, revokeSessions, seal, unseal } from '../utils/authSession.js';
import { RecoveryRequestSchema, RecoveryResetSchema } from '../utils/validation.js';
import {
  AuthFailure, exchangeRecoveryCode, logoutEmail, requestPasswordRecovery, resetEmailPassword, sendAuthFailure,
} from '../utils/supabaseAuth.js';

const TTL_MS = 60 * 60_000;
const CONTEXT = 'password-recovery';
const invalidLink = () => new AuthFailure(400, 'Tautan tidak berlaku. Minta tautan baru dari peramban ini.');

export async function forgotPassword(req: Request, res: Response) {
  const parsed = RecoveryRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Periksa alamat email Anda.' });
  const email = parsed.data.email.toLowerCase();
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  try {
    const state = seal(JSON.stringify({ verifier, target: digest(email), until: Date.now() + TTL_MS }), CONTEXT);
    // Supabase may return an account-specific error. Keep the response uniform.
    try {
      await requestPasswordRecovery(email, challenge);
    } catch (error) {
      if (!(error instanceof AuthFailure) || error.status >= 500 || error.status === 429) throw error;
    }
    res.cookie(RECOVERY_COOKIE, state, { ...cookieOptions(), maxAge: TTL_MS });
    return res.status(202).json({ message: 'Jika akun tersedia, tautan pemulihan akan dikirim ke email Anda.' });
  } catch (error) {
    return sendAuthFailure(res, error);
  }
}

function recoveryState(req: Request) {
  try {
    const state = JSON.parse(unseal(cookie(req, RECOVERY_COOKIE) ?? '', CONTEXT)) as {
      verifier: string; target: string; until: number;
    };
    if (state.until <= Date.now()) throw invalidLink();
    return state;
  } catch {
    throw invalidLink();
  }
}

async function invalidateUser(req: Request, uuid: string, action: string) {
  await runInTransaction(req.db, async () => {
    const account = await req.db.get('SELECT id FROM users WHERE supabase_id = ?', [uuid]);
    if (!account) return;
    await revokeSessions(req.db, account.id);
    await requireAuditLog(req, action, 'USER', account.id);
  });
}

async function revokeProviderSessions(token: string) {
  try {
    await logoutEmail(token, true);
  } catch {
    throw new AuthFailure(503, 'Kata sandi sudah berubah. Pengakhiran semua sesi belum terkonfirmasi. Hubungi petugas.');
  }
}

export async function resetPassword(req: Request, res: Response) {
  const parsed = RecoveryResetSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Periksa tautan dan persyaratan kata sandi.' });
  try {
    const state = recoveryState(req);
    const session = await exchangeRecoveryCode(parsed.data.code, state.verifier);
    res.clearCookie(RECOVERY_COOKIE, cookieOptions());
    if (digest(session.user.email.toLowerCase()) !== state.target) throw invalidLink();
    // Deny old sessions even if the remote password change succeeds and a later SQL write fails.
    await invalidateUser(req, session.user.id, 'PASSWORD_RECOVERY_AUTHORIZED');
    await resetEmailPassword(session.access_token, parsed.data.password);
    // Attempt provider revocation even if the final local audit transaction fails.
    try {
      await invalidateUser(req, session.user.id, 'PASSWORD_RECOVERED');
    } finally {
      await revokeProviderSessions(session.access_token);
    }
    return res.json({ message: 'Kata sandi diperbarui. Silakan masuk kembali.' });
  } catch (error) {
    if (error instanceof AuthFailure && error.status === 401) return sendAuthFailure(res, invalidLink());
    return sendAuthFailure(res, error);
  }
}
