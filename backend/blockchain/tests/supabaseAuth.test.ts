import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import authRoutes from '../routes/authRoutes.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { newFactor, totpAtStep } from '../utils/totp.js';
import { digest, seal, PENDING_COOKIE } from '../utils/authSession.js';
import { initDb } from '../models/db.js';

const testEmail = 'test@example.invalid';
const newPassword = () => randomBytes(18).toString('hex') + 'Aa1';
const password = newPassword();
const testIdentity = () => ({
  id: randomUUID(),
  email: testEmail,
  email_confirmed_at: new Date().toISOString(),
  user_metadata: { role: 'ADMIN', username: 'local-admin' },
});

function provider() {
  const user = testIdentity();
  const token = randomUUID();
  const calls: string[] = [];
  const refresh = randomUUID();
  const code = randomUUID();
  const state = { user, token, calls, unavailable: false, invalid: false, expires: 3600,
    challenge: '', code, refresh, wrongUser: false, logoutFails: false };
  const session = () => ({ access_token: token, refresh_token: state.refresh, expires_in: state.expires, user });
  const fetchAuth: typeof fetch = async (url, options) => {
    const path = String(url).split('/auth/v1')[1];
    const action = options?.method + ' ' + path;
    calls.push(action);
    if (state.unavailable) throw new Error('offline');
    if (action === 'POST /signup') {
      const signup = JSON.parse(String(options?.body)) as { data: Record<string, unknown> };
      assert.ok(!('phone' in signup) && !('full_name' in signup));
      assert.deepEqual(Object.keys(signup.data).sort(), ['contact_phone', 'full_name']);
      Object.assign(user.user_metadata, signup.data);
      return Response.json({ id: user.id });
    }
    if (action === 'POST /token?grant_type=password') {
      if (state.invalid) return Response.json({}, { status: 400 });
      return Response.json(session());
    }
    const body = JSON.parse(String(options?.body ?? '{}')) as Record<string, string>;
    if (path?.startsWith('/recover?')) {
      const redirect = new URL(String(url)).searchParams.get('redirect_to');
      if (redirect !== process.env.AUTH_REDIRECT_ORIGIN + '/reset-password' ||
          body.code_challenge_method !== 's256' || !body.code_challenge) throw new Error('Malformed recovery');
      state.challenge = body.code_challenge;
      return Response.json({}, { status: state.invalid ? 400 : 200 });
    }
    if (action === 'POST /token?grant_type=pkce') {
      const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
      if (body.auth_code !== code || challenge !== state.challenge) return Response.json({}, { status: 400 });
      state.challenge = '';
      return Response.json(state.wrongUser ? { ...session(), user: { ...user, email: 'other@example.invalid' } } : session());
    }
    if (action === 'POST /token?grant_type=refresh_token') {
      if (state.invalid || body.refresh_token !== state.refresh) return Response.json({}, { status: 400 });
      state.refresh = randomUUID();
      state.expires = 3600;
      return Response.json(session());
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token);
    if (action === 'GET /user' || action === 'PUT /user') return Response.json(state.user);
    if (state.logoutFails && path === '/logout?scope=global') return new Response(null, { status: 503 });
    if (path?.startsWith('/logout?')) return new Response(null, { status: 204 });
    throw new Error('Unexpected Auth request');
  };
  return { state, fetchAuth };
}

async function setup(t: import('node:test').TestContext) {
  const db = await initDb(':memory:');
  const { state, fetchAuth } = provider();
  const http = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', fetchAuth);
  const env = {
    JWT_SECRET: randomUUID(),
    AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    AUTH_REDIRECT_ORIGIN: 'https://example.invalid',
    SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + randomUUID(),
    ALLOW_PUBLIC_REGISTRATION: 'true',
  };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.db = db; next(); });
  app.use('/api/auth', authRoutes);
  app.get('/admin', authenticate, authorize(['ADMIN']), (_req, res) => res.sendStatus(200));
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
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const request = (path: string, body?: object, cookie = '') =>
    http('http://127.0.0.1:' + addr.port + path, {
      method: body ? (path.endsWith('/password') ? 'PATCH' : 'POST') : 'GET',
      headers: { cookie, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const login = () => request('/api/auth/login', { email: testEmail, password });
  return { db, state, request, login };
}

const cookieOf = (response: Response) => response.headers.get('set-cookie')?.split(';')[0] ?? '';

test('signup validates contact fields, waits for confirmation and exposes only the owner profile', async t => {
  const { db, state, request, login } = await setup(t);
  const input = { email: testEmail, password, full_name: '  Nur  Aini  ', phone: '0812-3456-7890' };
  const register = (body: object) => request('/api/auth/register', body);
  for (const patch of [
    { email: 'bad' }, { role: 'ADMIN' }, { full_name: undefined }, { full_name: '   ' },
    { full_name: '123' }, { full_name: 'A'.repeat(101) }, { phone: undefined },
    { phone: '08' }, { phone: '0812abc34567890' }, { phone: '+62081234567890' },
  ]) {
    assert.equal((await register({ ...input, ...patch })).status, 400);
  }
  const signup = await register(input);
  assert.equal(signup.status, 201);
  assert.equal(cookieOf(signup), '');
  assert.deepEqual(state.calls, ['POST /signup']);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, 0);
  const profile = '/api/auth/profile';
  assert.equal((await request(profile)).status, 401);
  const signedIn = await login();
  const cookie = cookieOf(signedIn);
  const me = await request('/api/auth/me', undefined, cookie);
  for (const response of [signedIn, me]) {
    const { user } = await response.json() as { user: { role: string } };
    assert.equal(user.role, 'USER');
    assert.deepEqual(Object.keys(user).sort(), ['id', 'role', 'username']);
  }
  const result = await request(profile + '?id=999', undefined, cookie);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const { id } = await db.get('SELECT id FROM users WHERE supabase_id = ?', [state.user.id]);
  assert.deepEqual(await result.json(), { id, email: testEmail, full_name: 'Nur Aini', phone: '+6281234567890' });
  Object.assign(state.user.user_metadata, { full_name: '<invalid>', contact_phone: {}, role: 'ADMIN' });
  const changed = await request(profile, undefined, cookie);
  assert.deepEqual(await changed.json(), { id, email: testEmail, full_name: null, phone: null });
  assert.equal((await request('/admin', undefined, cookie)).status, 403);
});

test('legacy username accounts keep their login and have no email profile', async t => {
  const { db, request } = await setup(t);
  const account = await db.run('INSERT INTO users(username, password, role) VALUES (?, ?, ?)',
    ['existing', await bcrypt.hash(password, 4), 'USER']);
  const login = await request('/api/auth/login', { username: 'existing', password });
  const result = await request('/api/auth/profile', undefined, cookieOf(login));
  assert.deepEqual(await result.json(), { id: account.lastID, full_name: null, phone: null, email: null });
});

test('verified UUID owns a separate USER account and live checks protect routes', async t => {
  const { db, state, request, login } = await setup(t);
  await db.run('INSERT INTO users(username, password, role) VALUES (?, ?, ?)',
    ['local-admin', await bcrypt.hash(password, 4), 'ADMIN']);
  assert.equal((await request('/admin')).status, 401);
  const local = await request('/api/auth/login', { username: 'local-admin', password });
  assert.equal(local.status, 202);
  assert.equal((await request('/admin', undefined, cookieOf(local))).status, 401);
  assert.equal(state.calls.length, 0);
  const response = await login();
  assert.equal(response.status, 200);
  const user = (await response.json() as { user: { role: string; id: number } }).user;
  assert.equal(user.role, 'USER');
  assert.notEqual(user.id, 1);
  assert.ok(response.headers.get('set-cookie')?.includes('HttpOnly'));
  const cookie = cookieOf(response);
  assert.equal((await request('/admin', undefined, cookie)).status, 403);
  assert.deepEqual(await (await request('/api/auth/me', undefined, cookie)).json(), { user });
  assert.deepEqual(await (await login()).json(), { user });
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [user.id]);
  assert.equal((await request('/api/auth/me', undefined, cookie)).status, 401);
});

test('invalid credentials, disabled registration and provider failures fail closed', async t => {
  const { state, login, request } = await setup(t);
  state.invalid = true;
  assert.equal((await login()).status, 401);
  state.invalid = false;
  process.env.ALLOW_PUBLIC_REGISTRATION = 'false';
  assert.equal((await login()).status, 403);
  process.env.ALLOW_PUBLIC_REGISTRATION = 'true';
  const cookie = cookieOf(await login());
  state.unavailable = true;
  assert.equal((await request('/api/auth/me', undefined, cookie)).status, 503);
  state.unavailable = false;
  state.user = testIdentity();
  assert.equal((await request('/api/auth/me', undefined, cookie)).status, 401);
});

test('password changes and global sign-out revoke earlier cookies', async t => {
  const { state, request, login } = await setup(t);
  const initial = cookieOf(await login());
  const changed = await request('/api/auth/password', {
    current_password: password, new_password: newPassword(),
  }, initial);
  assert.equal(changed.status, 200);
  assert.ok(state.calls.includes('PUT /user'));
  assert.equal((await request('/api/auth/me', undefined, initial)).status, 401);
  const refreshed = cookieOf(changed);
  const logout = await request('/api/auth/logout?all=true', {}, refreshed);
  assert.equal(logout.status, 200);
  assert.ok(state.calls.includes('POST /logout?scope=global'));
  assert.equal((await request('/api/auth/me', undefined, refreshed)).status, 401);
});

test('concurrent requests refresh once and store only encrypted rotated credentials', async t => {
  const { db, state, login, request } = await setup(t);
  state.expires = 10;
  const first = state.refresh;
  const cookie = cookieOf(await login());
  const results = await Promise.all(Array.from({ length: 5 }, () => request('/api/auth/me', undefined, cookie)));
  assert.ok(results.every(result => result.status === 200));
  assert.equal(state.calls.filter(path => path.endsWith('grant_type=refresh_token')).length, 1);
  assert.ok(first !== state.refresh);
  const row = await db.get<{ encrypted: string }>('SELECT encrypted FROM auth_sessions');
  assert.ok(row && [state.token, state.refresh, first].every(value => !row.encrypted.includes(value) && !cookie.includes(value)));
  state.expires = 1;
  const next = cookieOf(await login());
  state.invalid = true;
  assert.equal((await request('/api/auth/me', undefined, next)).status, 401);
});

for (const logoutFails of [false, true]) {
  test(`PKCE recovery revokes local sessions without login when global logout ${logoutFails ? 'fails' : 'succeeds'}`, async t => {
    const { state, login, request } = await setup(t);
    const old = cookieOf(await login());
    const forgot = () => request('/api/auth/forgot-password', { email: testEmail });
    const reset = (cookie = '') => request('/api/auth/reset-password', { code: state.code, password: newPassword() }, cookie);
    assert.equal((await request('/api/auth/forgot-password', { email: 'bad' })).status, 400);
    state.invalid = true;
    const unknown = await forgot();
    assert.equal(unknown.status, 202);
    state.invalid = false;
    const accepted = await forgot();
    assert.equal(accepted.status, 202);
    assert.deepEqual(await accepted.json(), await unknown.json());
    assert.equal((await reset()).status, 400);
    assert.equal((await reset(cookieOf(unknown))).status, 400);
    state.wrongUser = true;
    assert.equal((await reset(cookieOf(accepted))).status, 400);
    assert.ok(!state.calls.includes('PUT /user'));
    state.wrongUser = false;
    const cookie = cookieOf(await forgot());
    state.logoutFails = logoutFails;
    const response = await reset(cookie);
    assert.equal(response.status, logoutFails ? 503 : 200);
    assert.ok(!response.headers.get('set-cookie')?.includes('zakat_session='));
    assert.ok(state.calls.includes('POST /logout?scope=global'));
    assert.equal((await reset(cookie)).status, 400);
    assert.equal(state.calls.filter(call => call === 'PUT /user').length, 1);
    assert.equal((await request('/api/auth/me', undefined, old)).status, 401);
  });
}

test('local revocation on logout survives provider failure', async t => {
  const { login, state, request } = await setup(t);
  const cookie = cookieOf(await login());
  state.unavailable = true;
  assert.equal((await request('/api/auth/logout', {}, cookie)).status, 200);
  state.unavailable = false;
  assert.equal((await request('/api/auth/me', undefined, cookie)).status, 401);
});

test('email password reset preserves the admin factor and cancels outstanding MFA tickets', async t => {
  const { db, state, login, request } = await setup(t);
  const account = await db.run('INSERT INTO users (username, password, role, supabase_id) VALUES (?, ?, ?, ?)',
    ['operator', '', 'ADMIN', state.user.id]);
  const { secret, recovery } = newFactor();
  await db.run('INSERT INTO mfa_factors (user_id, encrypted_secret, recovery_hash, last_step) VALUES (?, ?, ?, ?)',
    [account.lastID, seal(secret, 'factor:' + account.lastID), digest(recovery), -1]);
  async function ticket() {
    const reply = await login();
    assert.equal(reply.status, 202);
    assert.deepEqual(await reply.json(), { mfaRequired: true });
    return reply.headers.getSetCookie().find(value => value.startsWith(PENDING_COOKIE + '='))?.split(';')[0] ?? '';
  }
  const old = await ticket();
  const forgot = await request('/api/auth/forgot-password', { email: testEmail });
  const result = await request('/api/auth/reset-password', { code: state.code, password: newPassword() }, cookieOf(forgot));
  assert.equal(result.status, 200);
  const code = totpAtStep(secret, Math.floor(Date.now() / 30000));
  assert.equal((await request('/api/auth/mfa/verify', { code }, old)).status, 401);
  const valid = await request('/api/auth/mfa/verify', { code }, await ticket());
  assert.equal(valid.status, 200);
  assert.equal((await request('/admin', undefined, cookieOf(valid))).status, 200);
});
