import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import bcrypt from 'bcrypt';
import express, { type NextFunction, type Response as ExpressResponse } from 'express';
import jwt from 'jsonwebtoken';
import { initDb } from '../models/db.js';
import { authorize, authorizeSelfOr, type AuthRequest } from '../middleware/auth.js';
import authRoutes from '../routes/authRoutes.js';
import donationRoutes from '../routes/donationRoutes.js';
import { digest, PENDING_COOKIE, seal, SESSION_COOKIE_NAME, signSession, storeSession } from '../utils/authSession.js';
import { newFactor, totpAtStep } from '../utils/totp.js';

const randomKey = () => randomBytes(32).toString('hex');
const credentials = () => ({ username: 'local-user', password: 'Aa1' + randomKey() });

function localConfig(t: TestContext) {
  const config = {
    JWT_SECRET: randomKey(), AUTH_ENCRYPTION_KEY: randomKey(),
    ALLOW_PUBLIC_REGISTRATION: 'true', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '',
  };
  const previous = Object.keys(config).map(key => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, config);
  return config.JWT_SECRET;
}

async function setup(t: TestContext) {
  const signingKey = localConfig(t);
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.db = db; next(); });
  app.use('/api/auth', authRoutes);
  app.use('/api/donations', donationRoutes);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port + '/api';
  const get = (path: string, headers: HeadersInit = {}) => fetch(base + path, { headers });
  const post = (path: string, body: object, cookie = '') => fetch(base + '/auth/' + path, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { db, signingKey, get, post };
}

type Api = Awaited<ReturnType<typeof setup>>;

function readCookie(response: Response, name = SESSION_COOKIE_NAME) {
  const header = response.headers.getSetCookie().find(line => line.startsWith(name + '='));
  assert.ok(header && /;\s*HttpOnly\b/i.test(header) && /;\s*SameSite=Lax\b/i.test(header));
  const pair = header.split(';')[0];
  assert.ok(pair && pair.length > name.length + 1);
  return pair;
}

async function registerUser(api: Api) {
  const account = credentials();
  assert.equal((await api.post('register', account)).status, 201);
  return account;
}

async function activeUser(api: Api) {
  const account = await registerUser(api);
  const response = await api.post('login', account);
  assert.equal(response.status, 200);
  const cookie = readCookie(response);
  assert.equal((await api.get('/auth/me', { cookie })).status, 200);
  return cookie;
}

test('register hashes the password and never stores it in plain text', async t => {
  const { db, post } = await setup(t);
  const account = credentials();
  const response = await post('register', { ...account, username: '  amil01  ' });
  assert.equal(response.status, 201);
  const user = await db.get<{ username: string; password: string; role: string }>(
    'SELECT username, password, role FROM users WHERE id = 1'
  );
  assert.ok(user);
  assert.equal(user.username, 'amil01');
  assert.equal(user.role, 'USER');
  assert.ok(user.password !== account.password && await bcrypt.compare(account.password, user.password));
});

test('register rejects weak passwords, short usernames and duplicates', async t => {
  const { db, post } = await setup(t);
  const account = credentials();
  for (const body of [
    { ...account, username: 'ab' },
    { ...account, password: randomKey().slice(0, 5) },
    { ...account, password: randomKey() },
    { ...account, username: 'bad name!' },
    { username: account.username },
  ]) {
    assert.equal((await post('register', body)).status, 400);
  }
  assert.equal((await post('register', account)).status, 201);
  assert.equal((await post('register', account)).status, 400);
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM users')).total, 1);
});

test('login sets a private session cookie and rejects invalid credentials uniformly', async t => {
  const api = await setup(t);
  const account = await registerUser(api);
  const ok = await api.post('login', account);
  assert.equal(ok.status, 200);
  const cookie = readCookie(ok);
  const user = { id: 1, username: account.username, role: 'USER' };
  const body = await ok.json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ['user']);
  assert.ok(body.user && typeof body.user === 'object');
  assert.deepEqual(Object.keys(body.user).sort(), ['id', 'role', 'username']);
  assert.deepEqual(body.user, user);
  const me = await api.get('/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { user });
  assert.equal((await api.get('/donations', { cookie })).status, 403);

  const unknown = await api.post('login', { ...account, username: 'nobody' });
  const wrong = await api.post('login', credentials());
  for (const response of [unknown, wrong]) {
    assert.equal(response.status, 401);
    assert.equal(response.headers.has('set-cookie'), false);
  }
  assert.deepEqual(await unknown.json(), await wrong.json());
});

test('login reports 503 when no JWT secret is configured', async t => {
  const { post } = await setup(t);
  delete process.env.JWT_SECRET;
  assert.equal((await post('login', credentials())).status, 503);
});

test('authenticate rejects missing, malformed, incorrectly signed and expired tokens', async t => {
  const api = await setup(t);
  const cookie = await activeUser(api);
  const token = cookie.slice(SESSION_COOKIE_NAME.length + 1);
  const decoded = jwt.verify(token, api.signingKey);
  assert.ok(typeof decoded === 'object');
  const { sid, id, role, tv, purpose } = decoded;
  assert.ok(typeof sid === 'string' && id === 1 && role === 'USER' && tv === 1 && purpose === 'session');
  const claims = { sid, id, role, tv, purpose };
  const badSignature = jwt.sign(claims, randomKey());
  const expired = jwt.sign(claims, api.signingKey, { expiresIn: -1 });
  assert.equal((await api.get('/auth/me')).status, 401);
  for (const authorization of ['Token abc', 'Bearer ', 'Bearer invalid', 'Bearer ' + badSignature, 'Bearer ' + expired]) {
    assert.equal((await api.get('/auth/me', { authorization })).status, 401);
  }
});

test('authenticate rejects a validly signed token with an unusable payload shape', async t => {
  const { get, signingKey } = await setup(t);
  const token = jwt.sign({ name: 'no-id-or-role' }, signingKey);
  assert.equal((await get('/auth/me', { authorization: 'Bearer ' + token })).status, 401);
});

for (const role of ['ADMIN', 'AUDITOR']) {
  test(role + ' must complete MFA before the session exposes the identity', async t => {
    const api = await setup(t);
    const account = await registerUser(api);
    const { secret, recovery } = newFactor();
    await api.db.run('UPDATE users SET role = ? WHERE id = 1', [role]);
    await api.db.run(
      'INSERT INTO mfa_factors (user_id, encrypted_secret, recovery_hash, last_step) VALUES (1, ?, ?, -1)',
      [seal(secret, 'factor:1'), digest(recovery)]
    );
    const login = await api.post('login', account);
    assert.equal(login.status, 202);
    const ticket = readCookie(login, PENDING_COOKIE);
    const value = ticket.slice(PENDING_COOKIE.length + 1);
    for (const headers of [{ cookie: ticket }, { cookie: SESSION_COOKIE_NAME + '=' + value }, { authorization: 'Bearer ' + value }]) {
      assert.equal((await api.get('/auth/me', headers)).status, 401);
    }
    const code = totpAtStep(secret, Math.floor(Date.now() / 30_000));
    const verified = await api.post('mfa/verify', { code }, ticket);
    assert.equal(verified.status, 200);
    const cookie = readCookie(verified);
    const me = await api.get('/auth/me', { authorization: 'Bearer ' + cookie.slice(SESSION_COOKIE_NAME.length + 1) });
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), { user: { id: 1, username: account.username, role } });
    assert.equal((await api.get('/donations/donor/abc', { cookie })).status, 400);
  });
}

test('logout invalidates the original session even if its cookie is retained', async t => {
  const api = await setup(t);
  const cookie = await activeUser(api);
  assert.equal((await api.post('logout', {}, cookie)).status, 200);
  assert.equal((await api.get('/auth/me', { cookie })).status, 401);
});

for (const [reason, update] of [
  ['database expiry', 'UPDATE auth_sessions SET expires_at = 0 WHERE user_id = 1'],
  ['role change', "UPDATE users SET role = 'AMIL' WHERE id = 1"],
  ['version change', 'UPDATE users SET token_version = token_version + 1 WHERE id = 1'],
] as const) {
  test('authenticate rejects a previously active session after ' + reason, async t => {
    const api = await setup(t);
    const cookie = await activeUser(api);
    const result = await api.db.run(update);
    assert.equal(result.changes, 1);
    assert.equal((await api.get('/auth/me', { cookie })).status, 401);
  });
}

test('authenticate rejects an unknown role even if the stored session matches', async t => {
  const api = await setup(t);
  const account = await registerUser(api);
  await api.db.run('UPDATE users SET role = ? WHERE id = 1', ['DONOR']);
  const user = { id: 1, username: account.username, role: 'DONOR', token_version: 1 };
  const sid = await storeSession(api.db, user, {}, false, false);
  const cookie = SESSION_COOKIE_NAME + '=' + signSession(user, sid);
  assert.equal((await api.get('/auth/me', { cookie })).status, 401);
});

test('register blocks public signups when ALLOW_PUBLIC_REGISTRATION=false', async t => {
  const { post } = await setup(t);
  process.env.ALLOW_PUBLIC_REGISTRATION = 'false';
  assert.equal((await post('register', credentials())).status, 403);
});

function callMiddleware(
  middleware: (req: AuthRequest, res: ExpressResponse, next: NextFunction) => void,
  request: AuthRequest
) {
  const result = { statusCode: 200 };
  let nextCalled = false;
  const response = {
    status(code: number) { result.statusCode = code; return response; },
    json() { return response; },
  };
  middleware(request, response as unknown as ExpressResponse, () => { nextCalled = true; });
  return { result, nextCalled };
}

test('authorize enforces the role allowlist', () => {
  const admin = { user: { id: 1, username: 'a', role: 'ADMIN' } } as AuthRequest;
  const donor = { user: { id: 2, username: 'd', role: 'USER' } } as AuthRequest;

  assert.equal(callMiddleware(authorize(['ADMIN']), admin).nextCalled, true);
  assert.equal(callMiddleware(authorize(['ADMIN']), donor).result.statusCode, 403);
  assert.equal(callMiddleware(authorize(['ADMIN']), { } as AuthRequest).result.statusCode, 403);
});

test('authorizeSelfOr permits the owner and privileged roles only', () => {
  const donor = { user: { id: 7, username: 'd', role: 'USER' }, params: { donor_id: '7' } } as unknown as AuthRequest;
  const otherDonor = { user: { id: 8, username: 'e', role: 'USER' }, params: { donor_id: '7' } } as unknown as AuthRequest;
  const admin = { user: { id: 1, username: 'a', role: 'ADMIN' }, params: { donor_id: '7' } } as unknown as AuthRequest;

  assert.equal(callMiddleware(authorizeSelfOr(['ADMIN', 'AUDITOR'], 'donor_id'), donor).nextCalled, true);
  assert.equal(callMiddleware(authorizeSelfOr(['ADMIN', 'AUDITOR'], 'donor_id'), otherDonor).result.statusCode, 403);
  assert.equal(callMiddleware(authorizeSelfOr(['ADMIN', 'AUDITOR'], 'donor_id'), admin).nextCalled, true);
});
