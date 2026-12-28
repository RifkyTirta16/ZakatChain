import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import { initDb, type Database } from '../models/db.js';
import authRoutes from '../routes/authRoutes.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { totpAtStep } from '../utils/totp.js';
import { PENDING_COOKIE } from '../utils/authSession.js';

export const otpStep = () => Math.floor(Date.now() / 30000);
export const getCookie = (res: Response, name: string) =>
  res.headers.getSetCookie().find(value => value.startsWith(name + '='))?.split(';')[0] ?? '';

// Decode the public pairing format independently of server storage.
function secretFromUri(uri: string) {
  const url = new URL(uri);
  assert.ok(url.protocol === 'otpauth:' && url.hostname === 'totp');
  const secret = url.searchParams.get('secret') ?? '';
  assert.ok(/^[A-Z2-7]{32}$/.test(secret));
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(secret, letter => alphabet.indexOf(letter).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map(value => parseInt(value, 2))).toString('hex');
}

export async function readSetup(response: Response) {
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json() as { setup: { uri: string; recovery: string }; mfaRequired: boolean };
  assert.ok(body.mfaRequired && !('user' in body) && !('token' in body));
  assert.ok(/^[0-9a-f]{32}$/.test(body.setup.recovery));
  const secret = secretFromUri(body.setup.uri);
  const pending = getCookie(response, PENDING_COOKIE);
  return { pending, secret, recovery: body.setup.recovery, code: totpAtStep(secret, otpStep()) };
}

export async function setup(t: TestContext, role: string, remote = false, database?: Database) {
  const env = {
    AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'), JWT_SECRET: randomUUID(),
    SUPABASE_URL: 'https://test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + randomUUID(),
  };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const db = database ?? await initDb(':memory:');
  const password = randomUUID();
  const user = { id: randomUUID(), email: 'mfa@example.invalid', email_confirmed_at: new Date().toISOString() };
  const username = database ? 'operator-' + randomBytes(6).toString('hex') : 'test-operator';
  await db.run('INSERT INTO users (username, password, role, supabase_id) VALUES (?, ?, ?, ?)',
    [username, remote ? '' : await bcrypt.hash(password, 4), role, remote ? user.id : null]);
  const http = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (remote && url.endsWith('/token?grant_type=password')) {
      return Response.json({ user, access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600 });
    }
    if (remote && url.endsWith('/user')) return Response.json(user);
    throw new Error('Unexpected provider request');
  });
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.db = db; next(); });
  app.use('/auth', authRoutes);
  app.get('/private', authenticate, authorize(['ADMIN', 'AUDITOR']), (_req, res) => res.sendStatus(200));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    if (!database) await db.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const request = (path: string, cookie: string, body?: object) => http('http://127.0.0.1:' + address.port + path, {
    method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const login = () => request('/auth/login', '', remote ? { email: user.email, password } : { username, password });
  const verify = (cookie: string, code: string) => request('/auth/mfa/verify', cookie, { code });
  return { db, username, login, verify, access: (cookie: string) => request('/private', cookie) };
}
