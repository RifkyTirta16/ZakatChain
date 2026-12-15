import { Request, Response, NextFunction } from 'express';
import { AuthFailure, type EmailPrincipal } from '../utils/supabaseAuth.js';
import { cookie, cookieOptions, findSession, PENDING_COOKIE, resolveEmail, SESSION_COOKIE_NAME } from '../utils/authSession.js';

export type Role = 'ADMIN' | 'AMIL' | 'AUDITOR' | 'USER';
export const ALLOWED_ROLES: readonly Role[] = ['ADMIN', 'AMIL', 'AUDITOR', 'USER'];
export { SESSION_COOKIE_NAME };

export interface AuthRequest extends Request {
  emailPrincipal?: EmailPrincipal;
  user?: { id: number; username: string; role: Role };
}

export const readSessionCookie = (req: Request) => cookie(req, SESSION_COOKIE_NAME);
export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE_NAME, cookieOptions());
  res.clearCookie(PENDING_COOKIE, cookieOptions());
}

export const extractToken = (req: Request): string | null => {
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
  const token = extractToken(req);
  if (!token) return { ok: false, status: 401, error: 'Silakan masuk terlebih dahulu.' };
  try {
    const row = await findSession(req.db, token);
    const role = row.role as Role;
    if (!ALLOWED_ROLES.includes(role)) return { ok: false, status: 401, error: 'Peran tidak valid.' };
    if (row.supabase_id) {
      req.emailPrincipal = await resolveEmail(req.db, row, row.supabase_id);
      // A concurrent logout or role change may have occurred during the provider call.
      await findSession(req.db, token);
    }
    return { ok: true, user: { id: row.user_id, username: row.username, role } };
  } catch (error) {
    if (error instanceof AuthFailure && error.status === 401) {
      return { ok: false, status: 401, error: 'Sesi berakhir. Silakan masuk kembali.' };
    }
    return { ok: false, status: 503, error: 'Layanan autentikasi sedang tidak tersedia.' };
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
