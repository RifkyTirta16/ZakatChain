
import { envLoadResult } from './utils/loadEnv.js';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import type { Database } from './models/db.js';
import { openRuntimeDatabase, runtimeDatabaseConfig } from './models/runtimeDatabase.js';
import { evaluateReadiness } from './utils/readiness.js';
import transactionRoutes from './routes/transactionRoutes.js';
import authRoutes from './routes/authRoutes.js';
import anomalyRoutes from './routes/anomalyRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import explorerRoutes from './routes/explorerRoutes.js';
import proofRoutes from './routes/proofRoutes.js';
import mappingRoutes from './routes/mappingRoutes.js';
import reconciliationRoutes from './routes/reconciliationRoutes.js';
import auditRoutes from './routes/auditRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import exportRoutes from './routes/exportRoutes.js';
import donationRoutes from './routes/donationRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';
import publicRoutes from './routes/publicRoutes.js';
import userRoutes from './routes/userRoutes.js';
import mustahikRoutes from './routes/mustahikRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { createPaymentSession } from './controllers/paymentController.js';
import { cookie, PENDING_COOKIE, RECOVERY_COOKIE } from './utils/authSession.js';
import { authenticate, authorize, readSessionCookie } from './middleware/auth.js';
import { rateLimit, AUTH_LIMIT } from './middleware/rateLimit.js';
import { downloadProof } from './utils/proofStorage.js';

const app = express();
const PORT = Number(process.env.PORT || 5000);
const resolveListenHost = (): string => process.env.HOST?.trim() || '127.0.0.1';

// Default 'loopback' safely reads X-Forwarded-For from a local reverse proxy
// without trusting spoofed headers from untrusted external clients.
const resolveTrustProxy = (raw?: string): boolean | number | string => {
  const val = raw?.trim();
  if (!val) return 'loopback';
  if (val === 'true') return true;
  if (val === 'false') return false;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
};

app.disable('x-powered-by');
app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));
const runtime = runtimeDatabaseConfig(process.env, envLoadResult);

export function stagingProxy(token: string): express.RequestHandler {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid staging token');
  const expected = Buffer.from(token);
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method === 'GET' && req.path === '/health') return next();
    const supplied = Buffer.from(req.get('x-zc-proxy-token') ?? '');
    delete req.headers['x-zc-proxy-token'];
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    next();
  };
}

// Runtime validation requires a token on every supported hosting platform.
if (process.env.ZC_PROXY_TOKEN !== undefined) app.use(stagingProxy(process.env.ZC_PROXY_TOKEN));

// Security headers standar tanpa dependency eksternal.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const explicitCorsOrigins = process.env.CORS_ORIGIN?.trim() ?? '';
const allowLocalDevOrigin = process.env.NODE_ENV !== 'production' && !explicitCorsOrigins;
const rawCorsOrigins = explicitCorsOrigins
  || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173');

const corsOrigin = rawCorsOrigins
  .split(',')
  .map((o) => o.trim())
  .filter((o) => Boolean(o) && o !== '*');

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const isAllowedOrigin = (origin: string): boolean =>
  corsOrigin.includes(origin) || (allowLocalDevOrigin && LOCAL_DEV_ORIGIN_RE.test(origin));

app.use(cors({
  origin: (origin, callback) => {
    // Allow same-origin/CLI requests (no Origin), explicit allowlist, or any loopback Vite port in non-production.
    if (!origin || isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      const err = Object.assign(new Error('Origin tidak diizinkan oleh kebijakan CORS'), {
        statusCode: 403,
        code: 'CORS_ORIGIN_DENIED',
      });
      callback(err);
    }
  },
  credentials: true,
}));

// Defense-in-depth CSRF guard for cookie-authenticated mutations: verify Origin/Referer
// matches an allowed frontend origin (skipping HMAC-signed provider webhooks).
app.use((req, res, next) => {
  const mutating = req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE';
  if (!mutating || !(readSessionCookie(req) || cookie(req, PENDING_COOKIE) || cookie(req, RECOVERY_COOKIE))) return next();
  if (req.path === '/api/payments/webhook' || req.path === '/api/payments/doku/notify') return next();

  const rawOrigin = req.get('origin');
  const rawReferer = req.get('referer');
  let candidateOrigin = rawOrigin?.trim() || '';
  if (!candidateOrigin && rawReferer) {
    try {
      candidateOrigin = new URL(rawReferer).origin;
    } catch {
      return res.status(403).json({ error: 'Invalid Referer origin' });
    }
  }
  if (candidateOrigin) {
    const requestHost = req.get('host');
    const sameServerOrigin = requestHost ? `${req.protocol}://${requestHost}` : '';
    if (!isAllowedOrigin(candidateOrigin) && candidateOrigin !== sameServerOrigin) {
      return res.status(403).json({ error: 'Cross-site request blocked' });
    }
  } else if (process.env.NODE_ENV === 'production' && !req.headers.authorization?.startsWith('Bearer ')) {
    return res.status(403).json({ error: 'Origin header required' });
  }
  next();
});

// Rate limit global: 100 permintaan per 15 menit per IP. Rute auth lebih ketat.
app.use(rateLimit());
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buffer) => {
    // Raw body retained for HMAC webhook signature verification.
    (req as any).rawBody = Buffer.from(buffer);
  }
}));

let dbInstance: Promise<Database> | undefined;

// Test servers borrow an already isolated database. Only the caller owns its lifetime.
let testDatabase: Database | undefined;
export function setDatabaseForTests(database: Database | undefined) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Test database injection is disabled');
  testDatabase = database;
}

const getSharedDb = () => {
  if (process.env.NODE_ENV === 'test' && testDatabase) return Promise.resolve(testDatabase);
  // Concurrent first requests must share the same migration and connection.
  dbInstance ??= openRuntimeDatabase(runtime).catch(error => {
    dbInstance = undefined;
    throw error;
  });
  return dbInstance;
};

app.get('/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ status: 'ok' });
});

app.get('/health/ready', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const snapshot = await evaluateReadiness(getSharedDb, runtime.driver === 'postgres' ? runtime.schema : 'zakatchain');
  res.status(snapshot.ready ? 200 : 503).json(snapshot);
});

/** Close the cached database between HTTP integration tests using temp files. */
export const resetDbForTests = async () => {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Database reset is only available in the test environment');
  }
  testDatabase = undefined;
  if (dbInstance) {
    await (await dbInstance).close();
    dbInstance = undefined;
  }
};

app.use(async (req, res, next) => {
  try {
    req.db = await getSharedDb();
    next();
  } catch {
    console.error('[DATABASE INITIALIZATION ERROR]');
    res.status(503).json({ error: 'Database is unavailable' });
  }
});

// Resolve the storage location only after verifying the live session and staff role.
app.get('/uploads/:filename', authenticate, authorize(['AMIL', 'AUDITOR', 'ADMIN']), downloadProof);

// Must stay after express.json() and the DB middleware: auth needs req.body and req.db.
app.use('/api/auth', rateLimit({ limit: AUTH_LIMIT }), authRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/anomalies', anomalyRoutes);
app.use('/api/payments', paymentRoutes);

// Legacy singular path used by CampaignDetail.tsx (POST /api/payment/generate).
app.post('/api/payment/generate', authenticate, createPaymentSession);

app.use('/api/explorer', explorerRoutes);
app.use('/api/proofs', proofRoutes);
app.use('/api/mapping', mappingRoutes);
app.use('/api/reconciliation', reconciliationRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/donations', donationRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/users', userRoutes);
app.use('/api/mustahik', mustahikRoutes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Central error handler. Multer errors (file too large, wrong type) become 4xx
// responses instead of an unhandled rejection or a generic 500.
app.use((error: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Ukuran berkas melebihi batas 5 MB.'
      : 'Berkas yang diunggah tidak valid.';
    return res.status(400).json({ error: message });
  }
  if (typeof error?.message === 'string' && error.message.includes('Format berkas tidak didukung')) {
    return res.status(400).json({ error: error.message });
  }
  if (error?.type === 'entity.parse.failed' || error?.status === 400) {
    return res.status(400).json({ error: 'Format JSON tidak valid.' });
  }
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload terlalu besar.' });
  }
  if (error?.code === 'CORS_ORIGIN_DENIED' || error?.statusCode === 403) {
    return res.status(403).json({ error: error.message || 'Forbidden' });
  }
  console.error('[UNHANDLED ERROR]', error?.stack || error?.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error' });
});

export { app };

if (process.env.NODE_ENV !== 'test') {
  if (!process.env.JWT_SECRET?.trim()) {
    console.warn(`[CONFIG WARNING] JWT_SECRET is not configured. Server will start, but login and protected API routes will return 503. Configure the process environment or ${envLoadResult.envPath}.`);
  }
  if (!/^[a-f0-9]{64}$/i.test(process.env.AUTH_ENCRYPTION_KEY ?? '')) {
    console.warn('[CONFIG WARNING] AUTH_ENCRYPTION_KEY must be configured before login.');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.CORS_ORIGIN?.trim()) {
    console.warn('[CONFIG WARNING] CORS_ORIGIN is not configured in production; cross-origin browser requests will be rejected.');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.ZAKAT_CONTRACT_ADDRESS?.trim()) {
    console.warn('[CONFIG WARNING] ZAKAT_CONTRACT_ADDRESS is not configured in production; on-chain verification will report Degraded.');
  }
  // PostgreSQL must pass all checks before any routes are reachable. SQLite stays lazy.
  if (runtime.driver === 'postgres') await getSharedDb();
  const listenHost = resolveListenHost();
  const server = app.listen(PORT, listenHost, (err?: Error) => {
    if (err) {
      console.error('[SERVER START ERROR]', err.message);
      if (dbInstance) void dbInstance.then(db => db.close()).catch(() => undefined);
      process.exitCode = 1;
      return;
    }
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : PORT;
    console.log(`Server running on http://${listenHost}:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`[SHUTDOWN] Received ${signal}, closing HTTP server and database...`);
    server.close(async () => {
      try {
        if (dbInstance) {
          const db = await dbInstance;
          await db.close();
          dbInstance = undefined;
        }
      } catch {
        // Ignore close error on shutdown.
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}
