import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthFailure, verifyEmailSession, type EmailPrincipal } from '../utils/supabaseAuth.js';

export type Role = 'ADMIN' | 'AMIL' | 'AUDITOR' | 'USER';
export const ALLOWED_ROLES: readonly Role[] = ['ADMIN', 'AMIL', 'AUDITOR', 'USER'];
export const SESSION_COOKIE_NAME = 'zakat_session';
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface AuthRequest extends Request {
  emailPrincipal?: EmailPrincipal;
  user?: { id: number; username: string; role: Role };
}

export const getJwtSecret = (): string | undefined => process.env.JWT_SECRET;

export const readSessionCookie = (req: Request): string | null => {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
};

export const setSessionCookie = (res: Response, token: string, maxAge = SESSION_MAX_AGE_MS) => {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
};

export const clearSessionCookie = (res: Response) => {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
};

const extractToken = (req: Request): string | null => {
  const cookieToken = readSessionCookie(req);
  if (cookieToken) return cookieToken;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring('Bearer '.length).trim() || null;
  }
  return null;
};

type VerifyTokenResult =
  | { ok: true; user: { id: number; username: string; role: Role } }
  | { ok: false; status: 401 | 503; error: string };

const verifyActiveUserToken = async (req: AuthRequest): Promise<VerifyTokenResult> => {
  const jwtSecret = getJwtSecret();
  if (!jwtSecret) {
    return { ok: false, status: 503, error: 'Authentication is not configured' };
  }
  const token = extractToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Authentication token required' };
  }

  try {
    const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }) as any;
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      typeof decoded.id !== 'number' ||
      typeof decoded.tv !== 'number' ||
      typeof decoded.role !== 'string' ||
      !ALLOWED_ROLES.includes(decoded.role as Role)
    ) {
      return { ok: false, status: 401, error: 'Invalid or expired token' };
    }

    const db = (req as any).db;
    if (!db) {
      return { ok: false, status: 503, error: 'Database is unavailable' };
    }
    const userRow = await db.get(
      'SELECT id, username, role, supabase_id, COALESCE(token_version, 1) AS token_version FROM users WHERE id = ?',
      [decoded.id]
    );
    if (
      !userRow ||
      typeof userRow.role !== 'string' ||
      !ALLOWED_ROLES.includes(userRow.role as Role) ||
      Number(userRow.token_version) !== decoded.tv
    ) {
      return { ok: false, status: 401, error: 'Session expired or revoked' };
    }

    if (userRow.supabase_id) {
      if (typeof decoded.providerToken !== 'string') {
        return { ok: false, status: 401, error: 'Sesi email tidak valid.' };
      }
      try {
        req.emailPrincipal = await verifyEmailSession(decoded.providerToken, userRow.supabase_id);
      } catch (error) {
        if (error instanceof AuthFailure && error.status === 401) {
          return { ok: false, status: 401, error: 'Sesi email berakhir. Silakan masuk kembali.' };
        }
        return { ok: false, status: 503, error: 'Layanan autentikasi sedang tidak tersedia.' };
      }
    } else if (decoded.providerToken !== undefined) {
      return { ok: false, status: 401, error: 'Sesi tidak valid.' };
    }
    return { ok: true, user: { id: userRow.id, username: userRow.username, role: userRow.role as Role } };
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired token' };
  }
};

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const outcome = await verifyActiveUserToken(req);
  if (!outcome.ok) {
    return res.status(outcome.status).json({ error: outcome.error });
  }
  req.user = outcome.user;
  next();
};

/** Populates `req.user` when a valid session exists without rejecting anonymous callers. */
export const optionalAuthenticate = async (req: AuthRequest, _res: Response, next: NextFunction) => {
  const outcome = await verifyActiveUserToken(req);
  if (outcome.ok) {
    req.user = outcome.user;
  }
  next();
};

export const authorize = (roles: Role[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
};

/**
 * Allows access when the requester is the resource owner or holds one of the
 * privileged roles. Prevents one authenticated donor from reading another
 * donor's history by changing the id in the URL.
 */
export const authorizeSelfOr = (roles: Role[], paramName: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication token required' });
    if (roles.includes(req.user.role)) return next();
    const paramValue = Number(req.params[paramName]);
    if (Number.isSafeInteger(paramValue) && paramValue === req.user.id) return next();
    return res.status(403).json({ error: 'Insufficient permissions' });
  };
};
