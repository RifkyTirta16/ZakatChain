import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { initDb, type Database } from '../models/db.js';
import { signSession, storeSession } from '../utils/authSession.js';

const evidence = Buffer.from('%PDF-1.7 simulated proof');
const project = 'https://simulation.supabase.co';
const bucket = 'test-proofs';
const prefix = project + '/storage/v1/';
const http = globalThis.fetch;

function mockStorage(t: TestContext) {
  const objects = new Map<string, Buffer>();
  const state = {
    objects, public: false, offline: false, failWrite: false, wrongKey: false, calls: 0, deletes: 0,
    beforeRead: async () => {},
  };
  const storage: typeof fetch = async (url, options) => {
    state.calls++;
    assert.ok(String(url).startsWith(prefix));
    assert.equal(options?.redirect, 'error');
    const headers = new Headers(options?.headers);
    assert.ok(headers.get('apikey') === process.env.SUPABASE_STORAGE_SECRET_KEY);
    assert.equal(headers.has('Authorization'), false);
    if (state.offline) throw new Error('simulated outage');
    const path = String(url).slice(prefix.length);
    if (path === 'bucket/' + bucket) return Response.json({ id: bucket, public: state.public });
    const name = path.split('/').at(-1)!;
    assert.match(name, /^sb-[0-9a-f]{32}\.pdf$/);
    if (options?.method === 'POST') {
      assert.equal(path, 'object/' + bucket + '/' + name);
      assert.equal(headers.get('x-upsert'), 'false');
      assert.equal(headers.get('content-type'), 'application/pdf');
      if (state.failWrite) return Response.json({}, { status: 409 });
      assert.ok(options.body instanceof Uint8Array);
      objects.set(name, Buffer.from(options.body));
      return Response.json({ Key: state.wrongKey ? 'different' : bucket + '/' + name, Id: randomUUID() });
    }
    if (options?.method === 'DELETE') {
      assert.equal(path, 'object/' + bucket + '/' + name);
      state.deletes++;
      assert.ok(objects.delete(name));
      return Response.json({ message: 'Deleted' });
    }
    assert.equal(path, 'object/authenticated/' + bucket + '/' + name);
    await state.beforeRead();
    const bytes = objects.get(name);
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
  };
  t.mock.method(globalThis, 'fetch', storage);
  return state;
}

async function session(db: Database, role: string) {
  const username = randomUUID();
  const result = await db.run('INSERT INTO users(username, password, role) VALUES (?, ?, ?)', [username, randomUUID(), role]);
  const account = { id: result.lastID!, username, role, token_version: 1 };
  const sid = await storeSession(db, account, {}, false, true);
  return { Authorization: 'Bearer ' + signSession(account, sid) };
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'proof-storage-'));
  const env = {
    NODE_ENV: 'test', DATABASE_PATH: join(dir, 'test.sqlite'), JWT_SECRET: randomUUID(),
    AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'), BLOCKCHAIN_PRIVATE_KEY: '',
    BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:1', SUPABASE_URL: project, PROOF_STORAGE_DRIVER: 'supabase',
    SUPABASE_STORAGE_SECRET_KEY: 'sb_secret_' + randomUUID(), SUPABASE_PROOF_BUCKET: bucket,
  };
  const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const state = mockStorage(t);
  const { app, resetDbForTests } = await import('../index.js');
  const db = await initDb(env.DATABASE_PATH);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.close();
    await resetDbForTests();
    await db.close();
    await rm(dir, { recursive: true, force: true });
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  const staff = await session(db, 'AMIL');
  const auditor = await session(db, 'AUDITOR');
  const donor = await session(db, 'USER');
  const download = (path: string, headers: Record<string, string> = staff) => http(base + path, { headers });
  const approve = () => http(base + '/api/proofs/verify/1', {
    method: 'PATCH', headers: { ...auditor, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'APPROVED' }),
  });
  const submit = (body: FormData | string) => http(base + '/api/transactions', {
    headers: typeof body === 'string' ? { ...staff, 'Content-Type': 'application/json' } : staff,
    method: 'POST', body,
  });
  const upload = (bytes = evidence) => {
    const body = new FormData();
    body.set('amount', '50000');
    body.set('recipient_name', 'Simulasi');
    body.set('region', 'Bali');
    body.set('category', 'Konsumsi');
    body.set('proof_expected', '1');
    body.set('proof_file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'private-name.png');
    return submit(body);
  };
  return { db, state, base, staff, submit, upload, download, approve, auditor, donor };
}

test('a missing attachment never creates a final report', async t => {
  const { db, state, submit } = await setup(t);
  const fields = { amount: '50000', recipient_name: 'Simulasi', region: 'Bali', category: 'Konsumsi' };
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  body.set('proof_expected', '1');
  assert.equal((await submit(body)).status, 400);
  assert.equal((await submit(JSON.stringify({ ...fields, proof_file: {} }))).status, 400);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
  assert.equal(state.calls, 0);
  body.delete('proof_expected');
  assert.equal((await submit(body)).status, 400);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
});

test('drafts are owner-only, encrypted and finalized just once even across retries', async t => {
  const { base, staff, db, state, auditor, donor } = await setup(t);
  const other = await session(db, 'ADMIN');
  const url = base + '/api/transactions/drafts';
  const list = (headers: Record<string, string>) => http(url, { headers });
  const fields = {
    recipientName: 'Simulasi', amountDigits: '', donorName: '', category: 'Konsumsi', province: '',
    city: '', campaignId: '', mustahikId: '', multiRegion: false,
    allocations: Array.from({ length: 2 }, () => ({ province: '', city: '', amountDigits: '' })),
  };
  const save = (current?: { id: number; version: number }, headers = staff) => http(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields, current }),
  });
  assert.equal((await list({})).status, 401);
  assert.equal((await list(donor)).status, 403);
  assert.equal((await save(undefined, auditor)).status, 403);
  const created = await save();
  assert.equal(created.status, 201);
  const key = await created.json();
  assert.deepEqual(await (await list(other)).json(), []);
  assert.deepEqual((await (await list(staff)).json())[0].fields, fields);
  assert.equal((await save(key, other)).status, 409);
  assert.equal((await db.get('SELECT encrypted FROM distribution_drafts')).encrypted.includes(fields.recipientName), false);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
  assert.equal(state.calls, 0);
  fields.amountDigits = '50000';
  const latest = await (await save(key)).json();
  assert.equal(latest.version, 2);
  assert.equal((await save(key)).status, 409);
  const finalize = (headers = staff) => {
    const body = new FormData();
    body.set('draft_id', String(latest.id));
    body.set('draft_version', String(latest.version));
    body.set('amount', fields.amountDigits);
    body.set('recipient_name', fields.recipientName);
    body.set('category', fields.category);
    body.set('region', 'Bali');
    body.set('proof_file', new Blob([new Uint8Array(evidence)], { type: 'application/pdf' }), 'proof.pdf');
    return http(base + '/api/transactions', { method: 'POST', headers, body });
  };
  assert.equal((await finalize(other)).status, 409);
  state.failWrite = true;
  assert.equal((await finalize()).status, 503);
  assert.equal((await (await list(staff)).json()).length, 1);
  state.failWrite = false;
  const pair = await Promise.all([finalize(), finalize()]);
  assert.deepEqual(pair.map(response => response.status).sort(), [201, 409]);
  assert.equal(state.objects.size, 1);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 1);
  assert.deepEqual(await (await list(staff)).json(), []);
  assert.equal((await save(latest)).status, 409);
  assert.deepEqual(await db.get('SELECT encrypted, transaction_id FROM distribution_drafts'), { encrypted: null, transaction_id: 1 });
  assert.ok(!JSON.stringify(await db.all('SELECT * FROM audit_logs')).includes(fields.recipientName));
});

test('private upload, staff-only download and hash verification survive a write driver switch', async t => {
  const { db, state, upload, download, approve, auditor, donor } = await setup(t);
  const response = await upload();
  assert.equal(response.status, 201);
  assert.equal((await response.json()).proof_attached, true);
  const row = await db.get('SELECT * FROM transactions WHERE id = 1');
  assert.match(row.proof_url, /^\/uploads\/sb-[0-9a-f]{32}\.pdf$/);
  assert.equal(state.objects.size, 1);
  assert.equal(state.deletes, 0);
  assert.ok(!JSON.stringify(row).includes('private-name'));
  process.env.PROOF_STORAGE_DRIVER = 'local';
  const calls = state.calls;
  assert.equal((await download(row.proof_url, {})).status, 401);
  assert.equal((await download(row.proof_url, donor)).status, 403);
  assert.equal((await download('/uploads/sb-' + '0'.repeat(32) + '.pdf')).status, 404);
  assert.equal((await download('/uploads/..%2Fhidden.pdf')).status, 404);
  assert.equal(state.calls, calls);
  for (const headers of [undefined, auditor, await session(db, 'ADMIN')]) {
    const response = await download(row.proof_url, headers);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Disposition'), 'attachment');
    assert.match(response.headers.get('Cache-Control') ?? '', /no-store/);
    assert.match(response.headers.get('Content-Type') ?? '', /application\/pdf/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), evidence);
  }
  assert.equal((await approve()).status, 200);
  const { checkRecord } = await import('../utils/recordIntegrity.js');
  assert.equal(await checkRecord(db, row), 'MATCH');
  state.public = true;
  assert.equal((await download(row.proof_url)).status, 503);
  assert.equal(await checkRecord(db, row), 'UNAVAILABLE');
  state.public = false;
  const [key] = state.objects.keys();
  state.objects.set(key!, Buffer.from('%PDF-1.7 changed'));
  assert.equal(await checkRecord(db, row), 'MISMATCH');
  assert.equal((await download(row.proof_url)).status, 409);
  assert.equal((await approve()).status, 409);
  state.objects.set(key!, Buffer.alloc(5 * 1024 * 1024 + 1));
  assert.equal((await download(row.proof_url)).status, 503);
  state.offline = true;
  assert.equal(await checkRecord(db, row), 'UNAVAILABLE');
  assert.equal((await download(row.proof_url)).status, 503);
});

test('invalid file, public bucket, missing secret or provider failure never creates a report', async t => {
  const { db, state, upload } = await setup(t);
  assert.equal((await upload(Buffer.from('invalid'))).status, 400);
  assert.equal(state.calls, 0);
  state.public = true;
  assert.equal((await upload()).status, 503);
  assert.equal(state.calls, 1);
  state.public = false;
  state.failWrite = true;
  assert.equal((await upload()).status, 503);
  state.offline = true;
  assert.equal((await upload()).status, 503);
  const calls = state.calls;
  delete process.env.SUPABASE_STORAGE_SECRET_KEY;
  assert.equal((await upload()).status, 503);
  process.env.PROOF_STORAGE_DRIVER = 'unknown';
  assert.equal((await upload()).status, 503);
  assert.equal(state.calls, calls);
  assert.equal(state.deletes, 0);
  assert.equal(state.objects.size, 0);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
});

test('a mismatched Storage receipt cannot create a report', async t => {
  const { db, state, upload } = await setup(t);
  state.wrongKey = true;
  assert.equal((await upload()).status, 503);
  assert.equal(state.objects.size, 0);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 0);
});

test('rollback discards only the newly uploaded object when audit fails', async t => {
  const { db, state, upload } = await setup(t);
  t.mock.method(console, 'error', () => undefined);
  assert.equal((await upload()).status, 201);
  const [first] = state.objects.keys();
  await db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await upload()).status, 500);
  assert.equal(state.deletes, 1);
  assert.deepEqual([...state.objects.keys()], [first]);
  assert.equal((await db.get('SELECT COUNT(*) n FROM transactions')).n, 1);
});

test('a local proof remains readable without Storage and its URL stays unchanged', async t => {
  const { db, state, upload, download, approve } = await setup(t);
  const { removeUpload, uploadDirectory } = await import('../middleware/upload.js');
  delete process.env.PROOF_STORAGE_DRIVER;
  assert.equal((await upload()).status, 201);
  const { proof_url } = await db.get('SELECT proof_url FROM transactions WHERE id = 1');
  assert.match(proof_url, /^\/uploads\/[0-9a-f]{32}\.pdf$/);
  t.after(() => removeUpload(join(uploadDirectory, proof_url.slice('/uploads/'.length))));
  process.env.PROOF_STORAGE_DRIVER = 'supabase';
  state.offline = true;
  assert.equal((await download(proof_url)).status, 200);
  assert.equal((await approve()).status, 200);
  assert.equal(state.calls, 0);
  assert.equal((await db.get('SELECT proof_url FROM transactions WHERE id = 1')).proof_url, proof_url);
});

test('approval rechecks the record after a slow download without blocking database writes', async t => {
  const { db, state, upload, approve } = await setup(t);
  assert.equal((await upload()).status, 201);
  state.beforeRead = async () => {
    await db.run("UPDATE transactions SET blockchain_status = 'REVOKED' WHERE id = 1");
  };
  assert.equal((await approve()).status, 409);
  const row = await db.get('SELECT amount, proof_status FROM transactions WHERE id = 1');
  assert.equal(row.amount, 50000);
  assert.equal(row.proof_status, 'PENDING');
});
