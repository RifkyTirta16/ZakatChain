import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Database } from '../models/db.js';
import { runWithSerializationRetry } from '../models/postgresAdapter.js';
import {
  CHALLENGE_TTL, PENDING_COOKIE, SESSION_COOKIE_NAME, cookie, cookieOptions, digest, emailData, findSession,
  invalidSession, readData, requiresMfa, revokeSessions, seal, sendSession, signSession, storeSession, unseal,
  type Account, type SessionData,
} from '../utils/authSession.js';
import { authenticatorUri, newFactor, verifyTotp } from '../utils/totp.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { MfaCodeSchema } from '../utils/validation.js';
import { sendAuthFailure, type EmailSession } from '../utils/supabaseAuth.js';

type Factor = { encrypted_secret: string; recovery_hash: string; last_step: number };
const MAX_ATTEMPTS = 5;

async function getFactor(db: Database, id: number) {
  return db.get<Factor>('SELECT encrypted_secret, recovery_hash, last_step FROM mfa_factors WHERE user_id = ?', [id]);
}

function enrollment(data: SessionData, user: Account, replacing?: string) {
  const { secret, recovery } = newFactor();
  data.setup = { secret, recoveryHash: digest(recovery), ...(replacing ? { replacing } : {}) };
  return { uri: authenticatorUri(secret, user.username), recovery };
}

export async function completeFirstFactor(req: Request, res: Response, account: Account, session?: EmailSession) {
  const db: Database = req.db;
  const data = session ? emailData(session) : {};
  const pending = requiresMfa(account.role);
  const setup = pending && !await getFactor(db, account.id) ? enrollment(data, account) : undefined;
  const sid = await storeSession(db, account, data, pending, false);
  if (!pending) return sendSession(res, account, sid);
  res.clearCookie(SESSION_COOKIE_NAME, cookieOptions());
  res.cookie(PENDING_COOKIE, signSession(account, sid, true), {
    ...cookieOptions(), maxAge: CHALLENGE_TTL * 1000,
  });
  return res.status(202).json({ mfaRequired: true, setup });
}

async function rejected(req: Request, userId: number, sid: string) {
  await req.db.run(
    `UPDATE auth_sessions SET attempts = attempts + 1,
       encrypted = CASE WHEN attempts + 1 >= ? THEN '' ELSE encrypted END,
       expires_at = CASE WHEN attempts + 1 >= ? THEN 0 ELSE expires_at END
     WHERE id = ?`, [MAX_ATTEMPTS, MAX_ATTEMPTS, sid]
  );
  await requireAuditLog(req, 'MFA_FAILED', 'USER', userId);
  return { kind: 'invalid' } as const;
}

async function saveFactor(db: Database, user: Account, data: SessionData, step: number) {
  if (!data.setup) {
    await db.run('UPDATE mfa_factors SET last_step = ? WHERE user_id = ?', [step, user.id]);
    return;
  }
  await db.run(
    `INSERT INTO mfa_factors (user_id, encrypted_secret, recovery_hash, last_step) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET encrypted_secret=excluded.encrypted_secret,
       recovery_hash=excluded.recovery_hash, last_step=excluded.last_step`,
    [user.id, seal(data.setup.secret, 'factor:' + user.id), data.setup.recoveryHash, step]
  );
  // Enrollment invalidates every other pending setup, including parallel logins.
  await revokeSessions(db, user.id);
  user.token_version += 1;
}

async function acceptChallenge(req: Request, ticket: string, code: string) {
  const db: Database = req.db;
  const row = await findSession(db, ticket, true);
  if (!requiresMfa(row.role) || row.attempts >= MAX_ATTEMPTS) throw invalidSession();
  const user = { id: row.user_id, username: row.username, role: row.role, token_version: row.token_version };
  const data = readData(row);
  const factor = await getFactor(db, user.id);
  if (factor && !data.setup && code.length === 32) {
    if (!timingSafeEqual(Buffer.from(digest(code.toLowerCase())), Buffer.from(factor.recovery_hash))) {
      return rejected(req, user.id, row.id);
    }
    // A backup code permits new pairing only. The new authenticator must still prove possession.
    const setup = enrollment(data, user, factor.recovery_hash);
    const encrypted = seal(JSON.stringify(data), 'session:' + row.id + ':' + user.id);
    await db.run('UPDATE auth_sessions SET encrypted = ? WHERE id = ?', [encrypted, row.id]);
    await requireAuditLog(req, 'MFA_RECOVERY_STARTED', 'USER', user.id);
    return { kind: 'setup', setup } as const;
  }
  if (data.setup && data.setup.replacing !== factor?.recovery_hash) throw invalidSession();
  if (!data.setup && !factor) throw invalidSession();
  const secret = data.setup?.secret ?? unseal(factor!.encrypted_secret, 'factor:' + user.id);
  const step = verifyTotp(secret, code, data.setup ? -1 : factor!.last_step);
  if (step === null) return rejected(req, user.id, row.id);
  await saveFactor(db, user, data, step);
  await revokeSessions(db, user.id, row.id);
  const sid = await storeSession(db, user, data.provider ? { provider: data.provider } : {}, false, true);
  await requireAuditLog(req, data.setup ? 'MFA_ENROLLED' : 'MFA_VERIFIED', 'USER', user.id);
  return { kind: 'authenticated', user, sid } as const;
}

export async function verifyMfa(req: Request, res: Response) {
  const parsed = MfaCodeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Masukkan 6 angka atau kode pemulihan.' });
  try {
    const ticket = cookie(req, PENDING_COOKIE);
    if (!ticket) throw invalidSession();
    // Retry only the DB work. A fresh read rejects a ticket consumed by a concurrent request.
    const result = await runWithSerializationRetry(req.db, () => acceptChallenge(req, ticket, parsed.data.code));
    if (result.kind === 'invalid') return res.status(401).json({ error: 'Kode salah atau telah digunakan. Coba kode baru.' });
    if (result.kind === 'setup') return res.status(202).json({ mfaRequired: true, setup: result.setup });
    return sendSession(res, result.user, result.sid);
  } catch (error) {
    return sendAuthFailure(res, error);
  }
}
