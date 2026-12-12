import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import authRoutes from '../routes/authRoutes.js';
import { authenticate, authorize } from '../middleware/auth.js';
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
  const state = { user, token, calls, unavailable: false, invalid: false };
  const fetchAuth: typeof fetch = async (url, options) => {
    const path = String(url).split('/auth/v1')[1];
    const action = options?.method + ' ' + path;
    calls.push(action);
    if (state.unavailable) throw new Error('offline');
    if (action === 'POST /signup') return Response.json({ id: user.id });
    if (action === 'POST /token?grant_type=password') {
      if (state.invalid) return Response.json({}, { status: 400 });
      return Response.json({ access_token: token, expires_in: 3600, user });
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token);
    if (action === 'GET /user' || action === 'PUT /user') return Response.json(state.user);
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

test('signup validates input and waits for confirmation before provisioning', async t => {
  const { db, state, request } = await setup(t);
  assert.equal((await request('/api/auth/register', { email: 'bad', password })).status, 400);
  assert.equal((await request('/api/auth/register', { email: testEmail, password, role: 'ADMIN' })).status, 400);
  const signup = await request('/api/auth/register', { email: testEmail, password });
  assert.equal(signup.status, 201);
  assert.equal(cookieOf(signup), '');
  assert.deepEqual(state.calls, ['POST /signup']);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, 0);
});

test('verified UUID owns a separate USER account and live checks protect routes', async t => {
  const { db, state, request, login } = await setup(t);
  await db.run('INSERT INTO users(username, password, role) VALUES (?, ?, ?)',
    ['local-admin', await bcrypt.hash(password, 4), 'ADMIN']);
  assert.equal((await request('/admin')).status, 401);
  const local = await request('/api/auth/login', { username: 'local-admin', password });
  assert.equal((await request('/admin', undefined, cookieOf(local))).status, 200);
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
