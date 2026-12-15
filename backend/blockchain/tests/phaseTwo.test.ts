import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import { initDb } from '../models/db.js';
import authRoutes from '../routes/authRoutes.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { totpAtStep, verifyTotp } from '../utils/totp.js';
import { seal, unseal, PENDING_COOKIE, SESSION_COOKIE_NAME } from '../utils/authSession.js';

const otpStep = () => Math.floor(Date.now() / 30000);
const getCookie = (res: Response, name: string) =>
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

async function readSetup(response: Response) {
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json() as { setup: { uri: string; recovery: string }; mfaRequired: boolean };
  assert.ok(body.mfaRequired && !('user' in body) && !('token' in body));
  assert.ok(/^[0-9a-f]{32}$/.test(body.setup.recovery));
  const secret = secretFromUri(body.setup.uri);
  const pending = getCookie(response, PENDING_COOKIE);
  return { pending, secret, recovery: body.setup.recovery, code: totpAtStep(secret, otpStep()) };
}

async function setup(t: TestContext, role: string, remote = false) {
  const env = {
    AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'), JWT_SECRET: randomUUID(),
    SUPABASE_URL: 'https://test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + randomUUID(),
  };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const db = await initDb(':memory:');
  const password = randomUUID();
  const user = { id: randomUUID(), email: 'mfa@example.invalid', email_confirmed_at: new Date().toISOString() };
  const username = 'test-operator';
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
    await db.close();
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
  return { db, login, verify, access: (cookie: string) => request('/private', cookie) };
}

test('RFC 6238 SHA-1 vector, clock window and replay guard', () => {
  const key = Buffer.from('1234567890'.repeat(2)).toString('hex');
  assert.equal(totpAtStep(key, 1), '287082');
  assert.equal(verifyTotp(key, '287082', -1, 59_000), 1);
  assert.equal(verifyTotp(key, '287082', 1, 59_000), null);
  assert.equal(verifyTotp(key, '287082', -1, 90_000), null);
});

for (const role of ['ADMIN', 'AUDITOR']) {
  for (const remote of [false, true]) {
    test(role + (remote ? ' Supabase' : ' local') + ' requires MFA on enrollment and subsequent logins', async t => {
      const { login, verify, access, db } = await setup(t, role, remote);
      const { code, pending, secret, recovery } = await readSetup(await login());
      assert.ok(pending);
      assert.equal((await access(pending)).status, 401);
      assert.equal((await access(pending.replace(PENDING_COOKIE, SESSION_COOKIE_NAME))).status, 401);
      assert.equal((await verify('', code)).status, 401);
      assert.equal((await verify(pending, 'bad')).status, 400);
      const results = await Promise.all([verify(pending, code), verify(pending, code)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
      const session = getCookie(results.find(result => result.ok)!, SESSION_COOKIE_NAME);
      assert.equal((await access(session)).status, 200);
      const factor = await db.get('SELECT * FROM mfa_factors');
      assert.ok(!JSON.stringify(factor).includes(secret) && !JSON.stringify(factor).includes(recovery));
      const repeat = await login();
      assert.equal(repeat.status, 202);
      assert.ok(!('setup' in (await repeat.json() as object)));
      const ticket = getCookie(repeat, PENDING_COOKIE);
      assert.equal((await verify(ticket, code)).status, 401);
      const next = totpAtStep(secret, otpStep() + 1);
      assert.equal((await verify(ticket, next)).status, 200);
      await db.run('UPDATE auth_sessions SET mfa_verified = 0 WHERE state = ?', ['active']);
      assert.equal((await access(session)).status, 401);
      await db.run('UPDATE auth_sessions SET mfa_verified = 1 WHERE state = ?', ['active']);
      await db.run('UPDATE users SET role = ? WHERE username = ?', ['USER', 'test-operator']);
      assert.equal((await access(session)).status, 401);
    });
  }
}

test('expired tickets, fifth failure and revoked credentials cannot complete enrollment', async t => {
  const { login, verify, db } = await setup(t, 'ADMIN');
  const first = await readSetup(await login());
  await db.run('UPDATE auth_sessions SET expires_at = ? WHERE state = ?', [Date.now() - 1, 'pending']);
  assert.equal((await verify(first.pending, first.code)).status, 401);
  const second = await readSetup(await login());
  for (let i = 0; i < 5; i++) assert.equal((await verify(second.pending, randomBytes(16).toString('hex'))).status, 401);
  assert.equal((await verify(second.pending, second.code)).status, 401);
  const third = await readSetup(await login());
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE username = ?', ['test-operator']);
  assert.equal((await verify(third.pending, third.code)).status, 401);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM mfa_factors')).n, 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM audit_logs WHERE action = ?', ['MFA_FAILED'])).n, 5);
  assert.throws(() => unseal(seal(randomUUID(), 'source'), 'different'));
});

test('backup code requires new pairing and becomes invalid after replacement', async t => {
  const { login, verify, access } = await setup(t, 'AUDITOR');
  const first = await readSetup(await login());
  const session = getCookie(await verify(first.pending, first.code), SESSION_COOKIE_NAME);
  const ticket = getCookie(await login(), PENDING_COOKIE);
  const next = await readSetup(await verify(ticket, first.recovery));
  assert.equal((await access(ticket)).status, 401);
  assert.ok(first.secret !== next.secret && first.recovery !== next.recovery);
  assert.equal((await verify(ticket, next.code)).status, 200);
  assert.equal((await access(session)).status, 401);
  assert.equal((await verify(getCookie(await login(), PENDING_COOKIE), first.recovery)).status, 401);
});

test('AMIL still logs in with a password and cannot enter privileged routes', async t => {
  const { login, access } = await setup(t, 'AMIL');
  const response = await login();
  assert.equal(response.status, 200);
  assert.equal((await access(getCookie(response, SESSION_COOKIE_NAME))).status, 403);
});
