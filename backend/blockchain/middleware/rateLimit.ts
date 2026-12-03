import { Request, Response, NextFunction } from 'express';

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

const WINDOW_MS = 15 * 60 * 1000; // 15 menit
const MAX_STORE_ENTRIES = 10_000;
export const DEFAULT_LIMIT = process.env.NODE_ENV === 'production' ? 120 : 500;
export const AUTH_LIMIT = 20;

const clientKey = (req: Request): string =>
  req.ip ?? req.socket?.remoteAddress ?? 'unknown';

const checkLimit = (
  store: Map<string, RateLimitEntry>,
  req: Request,
  limit: number,
): { allowed: boolean; retryAfter?: number } => {
  const key = clientKey(req);
  const now = Date.now();
  const entry = store.get(key);

  if (!entry || now > entry.resetTime) {
    if (!entry && store.size >= MAX_STORE_ENTRIES) {
      for (const [k, v] of store.entries()) {
        if (now > v.resetTime) store.delete(k);
      }
      if (store.size >= MAX_STORE_ENTRIES) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) store.delete(oldestKey);
      }
    }
    store.set(key, { count: 1, resetTime: now + WINDOW_MS });
    return { allowed: true };
  }

  if (entry.count >= limit) {
    return { allowed: false, retryAfter: Math.ceil((entry.resetTime - now) / 1000) };
  }

  entry.count += 1;
  return { allowed: true };
};

export const rateLimit = (options?: { limit?: number }) => {
  const defaultLimit = process.env.NODE_ENV === 'production' ? 120 : 500;
  const limit = options?.limit ?? defaultLimit;
  // Each limiter instance keeps its own counter store so normal API traffic
  // does not consume the stricter /api/auth login/register quota.
  const store = new Map<string, RateLimitEntry>();

  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (now > entry.resetTime) {
        store.delete(key);
      }
    }
  }, WINDOW_MS).unref();

  // Dalam lingkungan tes, nonaktifkan pematok agar aliran integrasi cepat
  // tidak terhalang dan hasil tes deterministic.
  if (process.env.NODE_ENV === 'test') {
    return (_req: Request, _res: Response, next: NextFunction) => next();
  }
  return (req: Request, res: Response, next: NextFunction) => {
    const result = checkLimit(store, req, limit);
    if (!result.allowed) {
      res.set('Retry-After', String(result.retryAfter));
      return res.status(429).json({
        error: 'Terlalu banyak permintaan. Coba lagi nanti.',
      });
    }
    next();
  };
};
