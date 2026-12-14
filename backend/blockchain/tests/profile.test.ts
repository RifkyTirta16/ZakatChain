import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import express from 'express';
import { initDb } from '../models/db.js';
import authRoutes from '../routes/authRoutes.js';
import { emailData, signSession, storeSession } from '../utils/authSession.js';

const input = { full_name: '  Nur  Aini ', phone: '0812 3456-7890' };
const saved = { full_name: 'Nur Aini', phone: '+6281234567890' };

async function setup(t: TestContext) {
  const db = await initDb(':memory:');
  const env = {
    JWT_SECRET: randomUUID(), AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    SUPABASE_URL: 'https://test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + randomUUID(),
  };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.db = db; next(); });
  app.use('/api/auth', authRoutes);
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
  const http = globalThis.fetch;
  const request = (token = '', body?: object, owner?: number) =>
    http('http://127.0.0.1:' + address.port + '/api/auth/profile', {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        ...(owner === undefined ? {} : { 'X-Profile-Owner': String(owner) }) },
      ...(body ? { method: 'PATCH', body: JSON.stringify(body) } : {}),
    });
  return { db, request };
}

type Db = Awaited<ReturnType<typeof initDb>>;
async function account(db: Db, uuid: string | null = null) {
  const username = randomUUID();
  const result = await db.run(
    'INSERT INTO users (username, password, role, supabase_id) VALUES (?, ?, ?, ?)',
    [username, randomUUID(), 'USER', uuid]
  );
  assert.ok(result.lastID);
  const user = { id: result.lastID, username, role: 'USER', token_version: 1 };
  const session = async (data = {}) => signSession(user, await storeSession(db, user, data, false, false));
  return { id: user.id, session };
}

test('only the active owner can write a complete validated profile', async t => {
  const { db, request } = await setup(t);
  const owner = await account(db);
  const token = await owner.session();
  assert.equal((await request('', input)).status, 401);
  assert.equal((await request(token, input, owner.id + 1)).status, 409);
  for (const patch of [
    { id: 7 }, { role: 'ADMIN' }, { email: 'x@example.invalid' }, { username: 'x' },
    { full_name: undefined }, { full_name: ' ' }, { phone: undefined }, { phone: '081' },
  ]) {
    assert.equal((await request(token, { ...input, ...patch })).status, 400);
  }
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM local_profiles')).n, 0);
});

test('legacy profiles persist across sessions, update in place and never expose contacts in audit', async t => {
  const { db, request } = await setup(t);
  const owner = await account(db);
  const token = await owner.session();
  const result = await request(token, input, owner.id);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const expected = { id: owner.id, email: null, ...saved };
  assert.deepEqual(await result.json(), expected);
  assert.deepEqual(await (await request(await owner.session())).json(), expected);
  const other = await account(db);
  assert.deepEqual(await (await request(await other.session())).json(),
    { id: other.id, email: null, full_name: null, phone: null });
  const edited = { full_name: 'Budi', phone: '+6281234567891' };
  assert.equal((await request(token, edited)).status, 200);
  assert.deepEqual(await (await request(token)).json(), { ...expected, ...edited });
  const rows = await db.all('SELECT * FROM local_profiles');
  const logs = await db.all('SELECT * FROM audit_logs WHERE action = ?', ['PROFILE_UPDATED']);
  assert.equal(rows.length, 1);
  assert.equal(logs.length, 2);
  for (const value of [...Object.values(saved), ...Object.values(edited)]) {
    assert.ok(!JSON.stringify([rows, logs]).includes(value));
  }
  await db.run('UPDATE local_profiles SET user_id = ? WHERE user_id = ?', [other.id, owner.id]);
  assert.equal((await request(await other.session())).status, 500);
});

test('an audit failure rolls back the local contact change', async t => {
  const { db, request } = await setup(t);
  const token = await (await account(db)).session();
  await db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'test'); END");
  assert.equal((await request(token, input)).status, 503);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM local_profiles')).n, 0);
});

test('email contact updates use the verified session and only contact metadata', async t => {
  const { db, request } = await setup(t);
  const user = { id: randomUUID(), email: 'owner@example.invalid', email_confirmed_at: new Date().toISOString(),
    user_metadata: { role: 'ADMIN' } };
  const provider = { access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600, user };
  const owner = await account(db, user.id);
  const session = () => owner.session(emailData(provider));
  let mode = 'ok';
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.ok(url.endsWith('/auth/v1/user'));
    assert.ok(new Headers(options.headers).get('Authorization') === 'Bearer ' + provider.access_token);
    if (options.method === 'PUT') {
      const body = JSON.parse(String(options.body));
      assert.deepEqual(body, { data: { full_name: saved.full_name, contact_phone: saved.phone } });
      if (mode === 'offline') return Response.json({}, { status: 500 });
      if (mode === 'mismatch') return Response.json({ ...user, id: randomUUID() });
      Object.assign(user.user_metadata, body.data);
    }
    return Response.json(user);
  });
  const token = await session();
  const expected = { id: owner.id, email: user.email, ...saved };
  assert.deepEqual(await (await request(token, input)).json(), expected);
  assert.deepEqual(await (await request(await session())).json(), expected);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM local_profiles')).n, 0);
  assert.equal((await db.get('SELECT role FROM users WHERE id = ?', [owner.id])).role, 'USER');
  for (mode of ['offline', 'mismatch']) {
    assert.equal((await request(token, input)).status, 503);
  }
  const logs = await db.all('SELECT * FROM audit_logs WHERE action = ?', ['PROFILE_UPDATED']);
  assert.equal(logs.length, 1);
  assert.ok(!JSON.stringify(logs).includes(saved.phone));
});
