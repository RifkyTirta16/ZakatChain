import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { initDb, runInTransaction, type Database } from '../models/db.js';
import { donationMatch } from '../models/sqlDialect.js';
import { PostgresDatabase, type PostgresConfig } from '../models/postgresAdapter.js';
import { seal, PENDING_COOKIE, SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { newFactor, totpAtStep } from '../utils/totp.js';
import { checkRecord, type AuditRecord } from '../utils/recordIntegrity.js';

export function configure(root: string) {
  assert.equal(process.env.NODE_ENV, 'test');
  const env = join(root, 'empty.env');
  writeFileSync(env, '');
  Object.assign(process.env, {
    ENV_FILE: env, DATABASE_PATH: ':memory:', PROOF_STORAGE_DRIVER: 'local', UPLOAD_DIR: root,
    JWT_SECRET: randomBytes(32).toString('hex'), AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', ALLOW_PUBLIC_REGISTRATION: 'true',
    BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:1', BLOCKCHAIN_PRIVATE_KEY: '', ZAKAT_CONTRACT_ADDRESS: '',
    DOKU_CLIENT_ID: '', DOKU_SECRET_KEY: '', PAYMENT_WEBHOOK_SECRET: randomBytes(32).toString('hex'), CORS_ORIGIN: '',
  });
}

type Json = Record<string, unknown>;
export function client(base: string) {
  return async (path: string, status = 200, cookie = '', data?: Json | FormData) => {
    const form = data instanceof FormData;
    const headers = new Headers();
    if (cookie) headers.set('cookie', cookie);
    if (data && !form) headers.set('content-type', 'application/json');
    const result = await fetch(base + path, {
      headers, method: data ? 'POST' : 'GET', body: form ? data : JSON.stringify(data),
    });
    assert.equal(result.status, status, path + ' returned ' + result.status);
    const body = await result.json() as Json;
    return { body, cookie(name: string) {
      const pair = result.headers.getSetCookie().find(c => c.startsWith(name + '='))?.split(';')[0];
      assert.ok(pair && pair.length > name.length + 1);
      return pair;
    } };
  };
}
type Request = ReturnType<typeof client>;

export async function signIn(db: Database, request: Request, admin: boolean) {
  const username = admin ? 'localstaff' : 'localdonor';
  const password = randomBytes(14).toString('hex') + 'Aa1!';
  await request('/api/auth/register', 201, '', { username, password });
  const user = await db.get<{ id: number }>('SELECT id FROM users WHERE username=?', username);
  assert.ok(user);
  const { secret } = newFactor();
  if (admin) {
    await db.run("UPDATE users SET role='ADMIN' WHERE id=?", user.id);
    await db.run(`INSERT INTO mfa_factors (user_id, encrypted_secret, recovery_hash, last_step)
      VALUES (?, ?, ?, 0)`, user.id, seal(secret, 'factor:' + user.id), randomBytes(32).toString('hex'));
  }
  const login = await request('/api/auth/login', admin ? 202 : 200, '', { username, password });
  if (!admin) return { id: user.id, cookie: login.cookie(SESSION_COOKIE_NAME) };
  const ticket = login.cookie(PENDING_COOKIE);
  await request('/api/auth/me', 401, ticket);
  const code = totpAtStep(secret, Math.floor(Date.now() / 30_000));
  const verified = await request('/api/auth/mfa/verify', 200, ticket, { code });
  return { id: user.id, cookie: verified.cookie(SESSION_COOKIE_NAME) };
}

// Send test cookies on stdin so they never appear on the command line.
function curlStatus(url: string, expected: number, cookie = '') {
  return new Promise<void>((resolve, reject) => {
    const proc = execFile('curl', ['-q', '--noproxy', '*', '-sS', '--max-time', '5', '-o', '/dev/null',
      '-w', '%{http_code}', '-H', '@-', url], (error, status) => {
      if (error || status !== String(expected)) reject(error ?? new Error(url + ' returned ' + status));
      else resolve();
    });
    proc.stdin?.end(cookie ? 'Cookie: ' + cookie + '\n' : '');
  });
}

async function seed(db: Database, donor: number) {
  // At this instant BSZ and mapping already use 2026. Reconciliation still uses December UTC.
  const boundary = '2025-12-31 17:00:00';
  const donation = await db.run(`INSERT INTO donations (donor_id, amount, payment_reference, status, timestamp)
    VALUES (?, 90000, 'Case_01', 'CONFIRMED', ?)`, donor, boundary);
  await db.run(`INSERT INTO payments (payment_session_id, amount, status, created_at, provider_tx_id)
    VALUES ('Case_01', 90000, 'PAID', ?, 'doku-test')`, boundary);
  await db.run(`INSERT INTO mustahik (full_name, category_asnaf, region)
    VALUES ('Contoh Uji', 'Miskin', 'Bali')`);
  await db.run(`INSERT INTO poverty_stats
    (region_code, region_name, province_name, poverty_rate, poor_population, reference_year, level)
    VALUES ('51', 'Bali', 'Bali', 5, 1000, 2026, 'Provinsi')`);
  assert.ok(donation.lastID);
  return donation.lastID;
}

async function comparePeriods(db: Database, request: Request, admin: string, donor: string, donationId: number) {
  const lookup = '/api/explorer/verify/lookup/BSZ-';
  const serial = String(donationId).padStart(5, '0');
  await request(lookup + '2025-' + serial, 404);
  assert.equal((await request(lookup + '2026-' + serial)).body.status, 'AWAITING_REPORT');
  await db.run(`INSERT INTO transactions
    (amount, recipient_name, category, region, timestamp, proof_status, blockchain_status)
    VALUES (40000, 'Contoh Uji', 'Konsumsi', 'Bali', '2025-12-31 17:00:00', 'APPROVED', 'CONFIRMED')`);
  const matches = (campaign: number | null, timestamp: string) =>
    db.get(`SELECT amount FROM transactions WHERE ${donationMatch(db)}`, campaign, timestamp);
  assert.deepEqual(await matches(null, '2025-12-31 17:00:00.100'), { amount: 40000 });
  assert.equal(await matches(null, '2025-12-31 17:00:01'), undefined);
  assert.equal(await matches(1, '2025-12-31 17:00:00'), undefined);
  const mapping = (await request('/api/mapping/stats', 200, donor)).body;
  const row = mapping[0] as { comparison2026: Json };
  assert.equal(row.comparison2026.amount, 40000);
  const threeWay = '/api/reconciliation/three-way?period=';
  const december = (await request(threeWay + '2025-12', 200, admin)).body;
  const nextYear = (await request(threeWay + '2026', 200, admin)).body;
  assert.equal((december.gateway as Json).confirmedCount, 1);
  assert.deepEqual((december.gateway as Json).mismatchedSessions, []);
  assert.equal((december.ledger as Json).availableBalance, 50000);
  assert.equal((nextYear.ledger as Json).availableBalance, 0);
  const run = await request('/api/reconciliation/run', 200, admin, { period: '2025' });
  assert.equal((run.body.summary as Json).balance, 50000);
  const dashboard = (await request('/api/admin/overview', 200, admin)).body;
  const mine = (await request('/api/donations/me/overview', 200, donor)).body;
  assert.equal(mine.confirmedTotalAmount, 90000);
  assert.equal((dashboard.kpis as Json).totalUsers, 2);
  const { kpis, cashflowSeries, paymentSummary } = dashboard;
  return { december, nextYear, kpis, cashflowSeries, paymentSummary, comparison: row.comparison2026 };
}

async function sandboxPayment(db: Database, request: Request, donor: string) {
  const session = await request('/api/payments/session', 201, donor, {
    amount: 150000, program_id: 'zakat-penghasilan',
  });
  const id = session.body.session_id;
  assert.equal(typeof id, 'string');
  const confirm = () => request('/api/payments/sandbox/confirm/' + id, 200, donor, {});
  assert.equal((await confirm()).body.status, 'PAID');
  await confirm();
  const events = await db.get(`SELECT COUNT(*) AS n FROM payment_events
    WHERE donation_id=? AND event_type='SANDBOX_CONFIRMED'`, session.body.donationId);
  assert.deepEqual(events, { n: 1 });
  const mine = await request('/api/donations/me/overview', 200, donor);
  assert.equal(mine.body.confirmedTotalAmount, 240000);
}

async function saveDraft(request: Request, admin: string, donor: string) {
  const path = '/api/transactions/drafts';
  const fields = {
    recipientName: 'Contoh Baru', amountDigits: '', donorName: '', category: 'Konsumsi', province: '',
    city: '', campaignId: '', mustahikId: '', multiRegion: false,
    allocations: Array.from({ length: 2 }, () => ({ province: '', city: '', amountDigits: '' })),
  };
  await request(path, 403, donor);
  const { body: current } = await request(path, 201, admin, { fields });
  fields.amountDigits = '25000';
  const { body: latest } = await request(path, 200, admin, { current, fields });
  assert.equal(latest.version, 2);
  await request(path, 409, admin, { current, fields });
  return latest;
}

async function finalize(db: Database, request: Request, admin: string, donor: string, png: Buffer) {
  const draft = await saveDraft(request, admin, donor);
  const fields = { recipient_name: 'Contoh Baru', category: 'Konsumsi', amount: '25000', region: 'Bali' };
  await request('/api/transactions', 400, admin, { ...fields, draft_id: draft.id, draft_version: draft.version });
  const drafts = await request('/api/transactions/drafts', 200, admin);
  assert.equal((drafts.body[0] as Json).version, draft.version);
  const form = new FormData();
  form.set('draft_id', String(draft.id));
  form.set('draft_version', String(draft.version));
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set('proof_file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'proof.png');
  const { body } = await request('/api/transactions', 201, admin, form);
  assert.equal(body.proof_attached, true);
  assert.equal(body.blockchain_status, 'PENDING_BLOCKCHAIN');
  const row = await db.get<AuditRecord>('SELECT * FROM transactions WHERE id=?', body.id);
  assert.ok(row?.audit_hash && row.audit_hash === body.audit_hash);
  assert.equal(await checkRecord(db, row), 'MATCH');
  assert.ok(row.proof_url);
  await request(row.proof_url, 403, donor);
  await request('/api/transactions', 409, admin, form);
  assert.deepEqual((await request('/api/transactions/drafts', 200, admin)).body, []);
  return row.proof_url;
}

type Session = Awaited<ReturnType<typeof signIn>>;

export async function exercise(base: string, db: Database, png: Buffer, sessions?: { donor: Session; admin: Session }) {
  const request = client(base);
  await curlStatus(base + '/health', 200);
  await curlStatus(base + '/api/transactions', 401);
  const { checks } = (await request('/health/ready')).body;
  assert.equal((checks as Json).database, 'ok');
  assert.equal((checks as Json).storage, 'ok');
  const donor = sessions?.donor ?? await signIn(db, request, false);
  const { cookie } = sessions?.admin ?? await signIn(db, request, true);
  await curlStatus(base + '/api/transactions', 403, donor.cookie);
  await curlStatus(base + '/api/transactions/invalid', 400, cookie);
  const donationId = await seed(db, donor.id);
  const totals = await comparePeriods(db, request, cookie, donor.cookie, donationId);
  for (const path of ['payments?search=CASE_01', 'transactions?search=coNTOH', 'mustahik?search=coNTOH']) {
    const { body } = await request('/api/' + path + '&meta=1', 200, cookie);
    assert.equal(body.total, 1, path);
  }
  await request('/api/dashboard/stats', 200, donor.cookie);
  await request('/api/public/transparency');
  await sandboxPayment(db, request, donor.cookie);
  const proof = await finalize(db, request, cookie, donor.cookie, png);
  await curlStatus(base + proof, 200, cookie);
  return totals;
}

export type HttpContext = { base: string; pg: PostgresDatabase; owner: PostgresDatabase };

export async function withPostgresHttp(
  root: string, config: PostgresConfig, run: (context: HttpContext) => Promise<void>,
) {
  configure(root);
  const { app, setDatabaseForTests } = await import('../index.js');
  const owner = new PostgresDatabase({ ...config, user: userInfo().username });
  const pg = new PostgresDatabase(config);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = 'http://127.0.0.1:' + addr.port;
    setDatabaseForTests(pg);
    const missing = await client(base)('/health/ready', 503);
    assert.equal((missing.body.checks as Json).database, 'unavailable');
    const ddl = readFileSync(new URL('../models/postgresSchema.sql', import.meta.url), 'utf8');
    await runInTransaction(owner, () => owner.exec(ddl));
    await run({ base, pg, owner });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    setDatabaseForTests(undefined);
    await Promise.all([pg.close(), owner.close()]);
  }
}

export async function compareHttp(root: string, config: PostgresConfig, png: Buffer) {
  await withPostgresHttp(root, config, async ({ pg, base }) => {
    const { setDatabaseForTests } = await import('../index.js');
    const sqlite = await initDb(':memory:');
    try {
      setDatabaseForTests(sqlite);
      const reference = await exercise(base, sqlite, png);
      setDatabaseForTests(pg);
      assert.deepEqual(await exercise(base, pg, png), reference);
    } finally {
      await sqlite.close();
    }
  });
}
