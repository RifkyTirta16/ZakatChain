import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PENDING_COOKIE, SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { totpAtStep } from '../utils/totp.js';
import { removeUpload, uploadDirectory } from '../middleware/upload.js';

const TEST_PASS = 'SuperSecret123';

function extractCookie(response: Response, name: string): string | null {
  const header = response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
  if (!header) return null;
  const pair = header.split(';')[0] ?? '';
  return pair.length > name.length + 1 ? pair : null;
}

/**
 * Boots the real Express application against a temporary SQLite file and drives
 * it over HTTP. This covers the full middleware chain (auth cookies, MFA, multer,
 * validation, the 404 handler and the central error handler) that the controller-level
 * unit tests bypass.
 */
async function startServer() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zakat-api-test-'));
  const savedEnv: Record<string, string | undefined> = {
    DATABASE_PATH: process.env.DATABASE_PATH,
    JWT_SECRET: process.env.JWT_SECRET,
    AUTH_ENCRYPTION_KEY: process.env.AUTH_ENCRYPTION_KEY,
    ALLOW_PUBLIC_REGISTRATION: process.env.ALLOW_PUBLIC_REGISTRATION,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    NODE_ENV: process.env.NODE_ENV,
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    BLOCKCHAIN_PRIVATE_KEY: process.env.BLOCKCHAIN_PRIVATE_KEY,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };

  process.env.DATABASE_PATH = path.join(directory, 'test.sqlite');
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.AUTH_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  process.env.ALLOW_PUBLIC_REGISTRATION = 'true';
  process.env.SUPABASE_URL = '';
  process.env.SUPABASE_PUBLISHABLE_KEY = '';
  process.env.NODE_ENV = 'test';
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  delete process.env.BLOCKCHAIN_PRIVATE_KEY;

  const { app, resetDbForTests } = await import('../index.js');
  // Ensure test isolation regardless of developer backend/.env values.
  delete process.env.BLOCKCHAIN_PRIVATE_KEY;
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  await resetDbForTests();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    base: `http://127.0.0.1:${port}`,
    async close() {
      try {
        const { initDb } = await import('../models/db.js');
        const cleanupDb = await initDb(process.env.DATABASE_PATH as string);
        const rows = await cleanupDb.all<{ proof_url: string }[]>(
          "SELECT proof_url FROM transactions WHERE proof_url LIKE '/uploads/%'"
        );
        await cleanupDb.close();
        for (const row of rows) {
          removeUpload(path.join(uploadDirectory, row.proof_url.slice('/uploads/'.length)));
        }
      } catch {
        // Ignore if DB was not initialized or already closed.
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await resetDbForTests();
      await rm(directory, { recursive: true, force: true });
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    },
  };
}

const request = async (
  base: string,
  method: string,
  routePath: string,
  options: { cookie?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {}
) => {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.cookie) headers.Cookie = options.cookie;
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.form) {
    body = options.form;
  }

  const requestInit: RequestInit = { method, headers };
  if (body !== undefined) requestInit.body = body;
  const response = await fetch(`${base}${routePath}`, requestInit);
  const text = await response.text();
  let parsed: any = undefined;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return {
    status: response.status,
    body: parsed,
    text,
    sessionCookie: extractCookie(response, SESSION_COOKIE_NAME),
    pendingCookie: extractCookie(response, PENDING_COOKIE),
    headers: response.headers,
  };
};

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32ToHex(input: string): string {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input.toUpperCase()) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out).toString('hex');
}

/**
 * Signs in via Express cookie sessions and completes TOTP MFA enrollment when
 * the account holds a privileged role (ADMIN / AUDITOR).
 */
const signIn = async (base: string, username: string, password: string): Promise<string> => {
  const login = await request(base, 'POST', '/api/auth/login', { json: { username, password } });
  if (login.status === 200) {
    assert.ok(login.sessionCookie, `expected ${SESSION_COOKIE_NAME} cookie for ${username}`);
    return login.sessionCookie;
  }
  assert.equal(login.status, 202, `unexpected login response for ${username}: ${login.status} ${login.text}`);
  assert.equal(login.body?.mfaRequired, true);
  assert.ok(login.pendingCookie, `expected ${PENDING_COOKIE} cookie for ${username}`);

  // Pending MFA ticket must not grant access to private API endpoints
  const blocked = await request(base, 'GET', '/api/auth/me', { cookie: login.pendingCookie });
  assert.equal(blocked.status, 401);

  const uri = login.body?.setup?.uri as string | undefined;
  assert.ok(uri, 'privileged first login must provide authenticator setup URI');
  const base32Secret = new URL(uri).searchParams.get('secret');
  assert.ok(base32Secret, 'setup URI must include TOTP secret');
  const hexSecret = decodeBase32ToHex(base32Secret);
  const code = totpAtStep(hexSecret, Math.floor(Date.now() / 30_000));

  const verified = await request(base, 'POST', '/api/auth/mfa/verify', {
    cookie: login.pendingCookie,
    json: { code },
  });
  assert.equal(verified.status, 200, `MFA verification failed for ${username}: ${verified.text}`);
  assert.ok(verified.sessionCookie, `expected ${SESSION_COOKIE_NAME} after MFA for ${username}`);
  return verified.sessionCookie;
};

const registerAndLogin = async (base: string, username: string, password = TEST_PASS): Promise<string> => {
  const reg = await request(base, 'POST', '/api/auth/register', { json: { username, password } });
  assert.equal(reg.status, 201, `register failed for ${username}: ${reg.text}`);
  return signIn(base, username, password);
};

test('integration: health, 404 and JSON body parsing', async () => {
  const server = await startServer();
  try {
    const health = await request(server.base, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    const missing = await request(server.base, 'GET', '/api/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Endpoint not found');
  } finally {
    await server.close();
  }
});

test('integration: endpoints require authentication', async () => {
  const server = await startServer();
  try {
    for (const route of ['/api/transactions', '/api/dashboard/stats', '/api/campaigns', '/api/donations']) {
      const anonymous = await request(server.base, 'GET', route);
      if (route === '/api/campaigns') {
        // Campaigns are intentionally public (Campaigns.tsx loads before login state settles).
        assert.equal(anonymous.status, 200, `${route} should be public`);
      } else {
        assert.equal(anonymous.status, 401, `${route} should require auth`);
      }
    }
  } finally {
    await server.close();
  }
});

test('integration: frontend payment routes exist and return the expected shape', async () => {
  const server = await startServer();
  try {
    const cookie = await registerAndLogin(server.base, 'donor01');

    // Campaigns.tsx creates campaigns; CampaignDetail.tsx reads one back.
    const created = await request(server.base, 'POST', '/api/campaigns', {
      cookie,
      json: { title: 'Banjir Jakarta', target_amount: 200000000 },
    });
    // A freshly registered user is a USER, so this is expected to be forbidden.
    assert.equal(created.status, 403, 'only ADMIN/AMIL may create campaigns');

    // Seed a campaign directly through the same DB the app is using.
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("INSERT INTO campaigns (title, target_amount, status) VALUES ('Banjir', 1000, 'ACTIVE')");
    await db.close();

    // DonationPayment.tsx: POST /api/payments/session then GET /api/payments/status/:id
    const session = await request(server.base, 'POST', '/api/payments/session', {
      cookie,
      json: { amount: '250000', donor_name: 'Ani', program_id: 'general' },
    });
    assert.equal(session.status, 201, session.text);
    assert.ok(session.body.session_id);
    assert.ok(session.body.qris_url);

    const status = await request(server.base, 'GET', `/api/payments/status/${session.body.session_id}`, { cookie });
    assert.equal(status.status, 200);
    assert.equal(status.body.status, 'PENDING');
    assert.equal(status.body.session_id, session.body.session_id);

    // PaymentModal.tsx: POST /api/payments/create then GET /api/payments/verify/:id
    const legacyCreate = await request(server.base, 'POST', '/api/payments/create', {
      cookie,
      json: { amount: 10000, program_id: 'Zakat-General', donor_name: 'Anonymous' },
    });
    assert.equal(legacyCreate.status, 201, legacyCreate.text);
    assert.ok(legacyCreate.body.qrCodeUrl, 'PaymentModal.tsx reads qrCodeUrl');
    assert.ok(legacyCreate.body.paymentId, 'PaymentModal.tsx reads paymentId');

    const legacyVerify = await request(server.base, 'GET', `/api/payments/verify/${legacyCreate.body.paymentId}`, { cookie });
    assert.equal(legacyVerify.status, 200);
    assert.equal(legacyVerify.body.status, 'PENDING');

    // CampaignDetail.tsx: POST /api/payment/generate (legacy singular prefix)
    const singular = await request(server.base, 'POST', '/api/payment/generate', {
      cookie,
      json: { campaign_id: 1, amount: 50000, donor_id: 999 },
    });
    assert.equal(singular.status, 201, singular.text);
    assert.ok(singular.body.session_id);
    assert.equal(singular.body.donationId > 0, true);

    const verificationDb = await initDb(process.env.DATABASE_PATH as string);
    const linkedDonation = await verificationDb.get(
      'SELECT donor_id FROM donations WHERE payment_reference = ?',
      [singular.body.session_id]
    );
    await verificationDb.close();
    assert.equal(linkedDonation.donor_id, 1, 'donation ownership must come from the authenticated user, not request data');
  } finally {
    await server.close();
  }
});

test('integration: distribution upload flows end to end and rejects bad files', async () => {
  const server = await startServer();
  try {
    const donorCookie = await registerAndLogin(server.base, 'donorProofGuard');
    await registerAndLogin(server.base, 'amil01');

    // POST /api/transactions is AMIL/ADMIN only; promote via the same DB the app uses and re-login.
    const { initDb } = await import('../models/db.js');
    const promoteDb = await initDb(process.env.DATABASE_PATH as string);
    await promoteDb.run("UPDATE users SET role = 'AMIL' WHERE username = 'amil01'");
    await promoteDb.close();
    const amilCookie = await signIn(server.base, 'amil01', TEST_PASS);

    const form = new FormData();
    form.append('amount', '500000');
    form.append('donor_name', 'Hamba Allah');
    form.append('recipient_name', 'Budi Santoso');
    form.append('category', 'Konsumsi');
    form.append('region', 'Jawa Barat, Bandung');
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    form.append('proof_file', new Blob([pngBytes], { type: 'image/png' }), 'proof.png');

    const created = await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.body.blockchain_status, 'PENDING_BLOCKCHAIN');
    assert.match(created.body.audit_hash, /^[a-f0-9]{64}$/);

    const listed = await request(server.base, 'GET', '/api/transactions', { cookie: amilCookie });
    assert.equal(listed.status, 200);
    const stored = listed.body.find((row: any) => row.id === created.body.id);
    assert.ok(stored);
    assert.ok(stored.file_hash, 'the uploaded file must be hashed');
    assert.equal(stored.anomaly_flag, 0, 'a record with proof is not an anomaly');
    assert.match(stored.proof_url, /^\/uploads\/[a-f0-9]{32}\.png$/);

    // The stored proof must be protected from anonymous/USER access and served to authorized roles.
    const anonProof = await fetch(`${server.base}${stored.proof_url}`);
    assert.equal(anonProof.status, 401);
    const userProof = await fetch(`${server.base}${stored.proof_url}`, {
      headers: { Cookie: donorCookie },
    });
    assert.equal(userProof.status, 403);
    const staffProof = await fetch(`${server.base}${stored.proof_url}`, {
      headers: { Cookie: amilCookie },
    });
    assert.equal(staffProof.status, 200);

    // A file whose content is not a real image must be rejected.
    const evilForm = new FormData();
    evilForm.append('amount', '1000');
    evilForm.append('recipient_name', 'Budi Santoso');
    evilForm.append('category', 'Konsumsi');
    evilForm.append('region', 'Jawa Barat');
    evilForm.append('proof_file', new Blob([new TextEncoder().encode('<script>alert(1)</script>')], { type: 'image/png' }), 'evil.png');
    const rejected = await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form: evilForm });
    assert.equal(rejected.status, 400, rejected.text);
    assert.match(rejected.body.error, /tidak valid/i);

    // Validation failures return path-tagged details for the form UI.
    const invalidForm = new FormData();
    invalidForm.append('amount', 'abc');
    invalidForm.append('recipient_name', 'Bu');
    invalidForm.append('category', 'Nope');
    invalidForm.append('region', 'J');
    const invalid = await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form: invalidForm });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, 'Validation failed');
    assert.ok(Array.isArray(invalid.body.details));
    assert.ok(invalid.body.details.length > 0);
  } finally {
    await server.close();
  }
});

test('integration: POST /api/transactions allows AMIL, rejects USER with 403 and anonymous with 401', async () => {
  const server = await startServer();
  try {
    const distributionForm = () => {
      const form = new FormData();
      form.append('amount', '500000');
      form.append('recipient_name', 'Budi Santoso');
      form.append('category', 'Konsumsi');
      form.append('region', 'Jawa Barat, Bandung');
      form.append('proof_file', new Blob(['%PDF-1.7 simulated proof'], { type: 'application/pdf' }), 'test.pdf');
      return form;
    };

    // Anonymous: 401 before any role check.
    const anonymous = await request(server.base, 'POST', '/api/transactions', { form: distributionForm() });
    assert.equal(anonymous.status, 401);

    // Registered user (role USER): authenticated but forbidden.
    const userCookie = await registerAndLogin(server.base, 'donorRole');
    const asUser = await request(server.base, 'POST', '/api/transactions', { cookie: userCookie, form: distributionForm() });
    assert.equal(asUser.status, 403);

    // AMIL: allowed to create distribution records after re-login.
    const { initDb } = await import('../models/db.js');
    const promoteDb = await initDb(process.env.DATABASE_PATH as string);
    await promoteDb.run("UPDATE users SET role = 'AMIL' WHERE username = 'donorRole'");
    await promoteDb.close();
    const amilCookie = await signIn(server.base, 'donorRole', TEST_PASS);

    const asAmil = await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form: distributionForm() });
    assert.equal(asAmil.status, 201, asAmil.text);
    assert.equal(asAmil.body.blockchain_status, 'PENDING_BLOCKCHAIN');
  } finally {
    await server.close();
  }
});

test('integration: proof review, audit trail, anomaly scan and explorer are wired', async () => {
  const server = await startServer();
  try {
    await registerAndLogin(server.base, 'admin02');
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    // Promote to ADMIN directly; there is no admin-creation endpoint by design.
    await db.run("UPDATE users SET role = 'ADMIN' WHERE username = 'admin02'");
    await db.close();

    const adminCookie = await signIn(server.base, 'admin02', TEST_PASS);

    // Create transaction #1 through the real multipart API so proof file + v2 audit hash are authentic
    const form = new FormData();
    form.append('amount', '500000');
    form.append('recipient_name', 'Budi Santoso');
    form.append('category', 'Konsumsi');
    form.append('region', 'Jawa Barat');
    form.append('proof_file', new Blob(['%PDF-1.7 authentic proof'], { type: 'application/pdf' }), 'proof.pdf');
    const createdTx = await request(server.base, 'POST', '/api/transactions', { cookie: adminCookie, form });
    assert.equal(createdTx.status, 201, createdTx.text);
    const txId = createdTx.body.id as number;
    const txHash = createdTx.body.audit_hash as string;

    // Seed an additional proofless legacy row to trigger MISSING_PROOF during anomaly scan
    const seedDb = await initDb(process.env.DATABASE_PATH as string);
    await seedDb.run(
      `INSERT INTO transactions (amount, recipient_name, category, region, blockchain_status)
       VALUES (250000, 'Siti Aminah', 'Kesehatan', 'Jawa Barat', 'PENDING_BLOCKCHAIN')`
    );
    await seedDb.close();

    const approved = await request(server.base, 'PATCH', `/api/proofs/verify/${txId}`, {
      cookie: adminCookie,
      json: { status: 'APPROVED' },
    });
    assert.equal(approved.status, 200, approved.text);

    const rejectionWithoutReason = await request(server.base, 'PATCH', `/api/proofs/verify/${txId}`, {
      cookie: adminCookie,
      json: { status: 'REJECTED' },
    });
    assert.equal(rejectionWithoutReason.status, 400);

    const audit = await request(server.base, 'GET', '/api/audit', { cookie: adminCookie });
    assert.equal(audit.status, 200, audit.text);
    assert.ok(Array.isArray(audit.body));
    assert.ok(audit.body.some((entry: any) => entry.action === 'UPDATE_PROOF_STATUS'));

    const scan = await request(server.base, 'POST', '/api/anomalies/scan', { cookie: adminCookie, json: {} });
    assert.equal(scan.status, 200, scan.text);
    // Anomaly count must reflect real findings, not a permanently-zero counter.
    assert.equal(typeof scan.body.anomaliesFound, 'number');
    assert.ok(scan.body.anomaliesFound > 0, 'a transaction without proof should be flagged');

    const anomalies = await request(server.base, 'GET', '/api/anomalies', { cookie: adminCookie });
    assert.equal(anomalies.status, 200);
    assert.ok(anomalies.body.length > 0);

    const explorer = await request(server.base, 'GET', `/api/explorer/verify/${txId}`);
    assert.equal(explorer.status, 200);
    assert.equal(explorer.body.status, 'CHAIN_UNAVAILABLE', 'the RPC is intentionally unreachable in tests');
    assert.equal(explorer.body.data.id, txId, 'PublicVerify.tsx reads result.data');

    const explorerByHash = await request(server.base, 'GET', `/api/explorer/verify/hash/0x${txHash}`);
    assert.equal(explorerByHash.status, 200, 'OnChainExplorer sends a 0x-prefixed hash');

    const csv = await fetch(`${server.base}/api/export/csv`, { headers: { Cookie: adminCookie } });
    assert.equal(csv.status, 200);
    const csvText = await csv.text();
    assert.ok(csvText.startsWith('id,amount,'), 'decoded CSV must include a header');
  } finally {
    await server.close();
  }
});

test('integration: a donor cannot read another donor history', async () => {
  const server = await startServer();
  try {
    const cookie = await registerAndLogin(server.base, 'donor03');
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('X', 1000)");
    await db.run("INSERT INTO users (username, password, role) VALUES ('other-donor', 'unused-test-hash', 'USER')");
    await db.run("INSERT INTO donations (campaign_id, donor_id, amount) VALUES (1, 2, 500)");
    await db.close();

    // Own history is allowed.
    const own = await request(server.base, 'GET', '/api/donations/donor/1', { cookie });
    assert.equal(own.status, 200);

    // Another donor's history must be refused.
    const other = await request(server.base, 'GET', '/api/donations/donor/2', { cookie });
    assert.equal(other.status, 403);

    const malformed = await request(server.base, 'GET', '/api/donations/donor/abc', { cookie });
    assert.equal(malformed.status, 403, 'unauthorized callers do not receive donor-id validation details');
  } finally {
    await server.close();
  }
});

test('integration: webhook signature verification rejects unsigned and tampered bodies', async () => {
  const server = await startServer();
  try {
    process.env.PAYMENT_WEBHOOK_SECRET = 'integration-webhook-secret';

    const unsigned = await request(server.base, 'POST', '/api/payments/webhook', {
      json: { donation_id: 1, status: 'SUCCESS', amount: 100, provider_tx_id: 'p1' },
    });
    assert.equal(unsigned.status, 401);

    const tampered = await fetch(`${server.base}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-payment-signature': 'f'.repeat(64) },
      body: JSON.stringify({ donation_id: 1, status: 'SUCCESS', amount: 100, provider_tx_id: 'p1' }),
    });
    assert.equal(tampered.status, 401);

    const payload = JSON.stringify({ donation_id: 1, status: 'SUCCESS', amount: 100, provider_tx_id: 'p1' });
    const signature = crypto.createHmac('sha256', 'integration-webhook-secret').update(Buffer.from(payload)).digest('hex');
    const signed = await fetch(`${server.base}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-payment-signature': signature },
      body: payload,
    });
    // Signature and payload shape are valid, but donation 1 does not exist in this fresh database.
    assert.equal(signed.status, 404);
  } finally {
    await server.close();
  }
});

test('integration: USER cannot list private transactions, donations, or uploads; search uses OR; admin manages roles', async () => {
  const server = await startServer();
  try {
    const donorCookie = await registerAndLogin(server.base, 'donor_sec');
    await registerAndLogin(server.base, 'admin_sec');
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("UPDATE users SET role = 'ADMIN' WHERE username = 'admin_sec'");
    await db.run(
      `INSERT INTO transactions (amount, donor_name, recipient_name, category, region, audit_hash)
       VALUES (100000, 'DonaturSatu', 'MustahikRahasia', 'Konsumsi', 'Jawa Barat', ?)`,
      ['a'.repeat(64)]
    );
    await db.run(
      `INSERT INTO anomalies (transaction_id, type, reason, priority, status)
       VALUES (1, 'MISSING_PROOF', 'Test anomaly', 'HIGH', 'OPEN')`
    );
    await db.close();

    // Re-login as ADMIN with MFA after promotion
    const freshAdminCookie = await signIn(server.base, 'admin_sec', TEST_PASS);

    // 1. USER blocked from PII endpoints
    assert.equal((await request(server.base, 'GET', '/api/transactions', { cookie: donorCookie })).status, 403);
    assert.equal((await request(server.base, 'GET', '/api/donations', { cookie: donorCookie })).status, 403);
    assert.equal((await request(server.base, 'GET', '/api/users', { cookie: donorCookie })).status, 403);

    // 2. Search matches recipient_name OR donor_name OR audit_hash
    const byRecipient = await request(server.base, 'GET', '/api/transactions?search=MustahikRahasia', { cookie: freshAdminCookie });
    assert.equal(byRecipient.status, 200);
    assert.equal(byRecipient.body.length, 1);

    const byDonor = await request(server.base, 'GET', '/api/transactions?search=DonaturSatu', { cookie: freshAdminCookie });
    assert.equal(byDonor.status, 200);
    assert.equal(byDonor.body.length, 1);

    // 3. General zakat session records in donations & sandbox confirm marks CONFIRMED
    const generalPay = await request(server.base, 'POST', '/api/payments/session', {
      cookie: donorCookie,
      json: { amount: 150000, program_id: 'zakat-penghasilan' },
    });
    assert.equal(generalPay.status, 201);
    assert.ok(generalPay.body.donationId > 0);
    const confirm = await request(server.base, 'POST', `/api/payments/sandbox/confirm/${generalPay.body.session_id}`, {
      cookie: donorCookie,
    });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.status, 'PAID');
    const donorHist = await request(server.base, 'GET', '/api/donations/donor/1', { cookie: donorCookie });
    assert.equal(donorHist.status, 200);
    assert.equal(donorHist.body[0].status, 'CONFIRMED');

    // 4. Anomaly resolution writes audit log
    const resolved = await request(server.base, 'PATCH', '/api/anomalies/1/resolve', {
      cookie: freshAdminCookie,
      json: { status: 'RESOLVED', follow_up: 'Bukti dilengkapi' },
    });
    assert.equal(resolved.status, 200);

    // 5. ADMIN user management: list without passwords + role update + self-update blocked + old session revoked
    const usersRes = await request(server.base, 'GET', '/api/users', { cookie: freshAdminCookie });
    assert.equal(usersRes.status, 200);
    assert.equal('password' in usersRes.body[0], false, 'password hash must never be exposed');
    const selfDemote = await request(server.base, 'PATCH', '/api/users/2/role', {
      cookie: freshAdminCookie,
      json: { role: 'USER' },
    });
    assert.equal(selfDemote.status, 409);
    const promoteDonor = await request(server.base, 'PATCH', '/api/users/1/role', {
      cookie: freshAdminCookie,
      json: { role: 'AMIL' },
    });
    assert.equal(promoteDonor.status, 200);
    assert.equal(promoteDonor.body.user.role, 'AMIL');

    // Previous USER session must be rejected after role change; fresh login reflects AMIL
    assert.equal((await request(server.base, 'GET', '/api/auth/me', { cookie: donorCookie })).status, 401);
    const reloggedAmil = await signIn(server.base, 'donor_sec', TEST_PASS);
    const amilMe = await request(server.base, 'GET', '/api/auth/me', { cookie: reloggedAmil });
    assert.equal(amilMe.status, 200);
    assert.equal(amilMe.body.user.role, 'AMIL');

    const logs = await request(server.base, 'GET', '/api/audit', { cookie: freshAdminCookie });
    assert.equal(logs.status, 200);
    const actions = logs.body.map((l: any) => l.action);
    assert.ok(actions.includes('RESOLVE_ANOMALY'));
    assert.ok(actions.includes('UPDATE_USER_ROLE'));
  } finally {
    await server.close();
  }
});

test('integration: security headers present, CORS rejects untrusted origins with 403, and contract address requires env in production', async () => {
  const server = await startServer();
  try {
    const okRes = await fetch(`${server.base}/health`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-powered-by'), null);
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(okRes.headers.get('x-frame-options'), 'DENY');

    const denied = await fetch(`${server.base}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(denied.status, 403);

    const { getContractAddress } = await import('../utils/web3.js');
    const prevEnv = process.env.NODE_ENV;
    const prevAddr = process.env.ZAKAT_CONTRACT_ADDRESS;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ZAKAT_CONTRACT_ADDRESS;
      assert.equal(getContractAddress(), '');
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevAddr !== undefined) process.env.ZAKAT_CONTRACT_ADDRESS = prevAddr;
      else delete process.env.ZAKAT_CONTRACT_ADDRESS;
    }
  } finally {
    await server.close();
  }
});

test('integration: mustahik CRUD, multi-region distribution trace, QRIS scan-confirm, and revoke RBAC', async () => {
  const server = await startServer();
  try {
    const donorCookie = await registerAndLogin(server.base, 'donorTrace');
    const otherDonorCookie = await registerAndLogin(server.base, 'donorOther');
    await registerAndLogin(server.base, 'amilTrace');
    await registerAndLogin(server.base, 'adminTrace');

    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("UPDATE users SET role = 'AMIL' WHERE username = 'amilTrace'");
    await db.run("UPDATE users SET role = 'ADMIN' WHERE username = 'adminTrace'");
    const campRes = await db.run(
      "INSERT INTO campaigns (title, description, target_amount, current_amount, status) VALUES ('Program Beasiswa', 'Bantuan', 5000000, 0, 'ACTIVE')"
    );
    const campaignId = campRes.lastID as number;
    await db.close();

    // Refresh cookie sessions after role update (ADMIN completes MFA)
    const amilCookie = await signIn(server.base, 'amilTrace', TEST_PASS);
    const adminCookie = await signIn(server.base, 'adminTrace', TEST_PASS);

    // 1. Mustahik registry privacy & CRUD
    assert.equal((await request(server.base, 'GET', '/api/mustahik', { cookie: donorCookie })).status, 403);
    const createdM = await request(server.base, 'POST', '/api/mustahik', {
      cookie: amilCookie,
      json: { full_name: 'Ibu Aminah', category_asnaf: 'Miskin', region: 'Jawa Barat, Bandung', phone_masked: '0812****890' },
    });
    assert.equal(createdM.status, 201, createdM.text);
    const mustahikId = createdM.body.id;

    // 2. Multi-region distribution validation + creation linked to campaign & mustahik
    const badAllocForm = new FormData();
    badAllocForm.append('amount', '1000000');
    badAllocForm.append('recipient_name', 'Ibu Aminah');
    badAllocForm.append('category', 'Pendidikan');
    badAllocForm.append('region', 'Jawa Barat, Bandung');
    badAllocForm.append('allocations', JSON.stringify([{ region: 'Jawa Barat, Bandung', amount: 400000 }]));
    assert.equal((await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form: badAllocForm })).status, 400);

    const goodAllocForm = new FormData();
    goodAllocForm.append('amount', '1000000');
    goodAllocForm.append('recipient_name', 'Ibu Aminah');
    goodAllocForm.append('category', 'Pendidikan');
    goodAllocForm.append('region', 'Jawa Barat, Bandung');
    goodAllocForm.append('campaign_id', String(campaignId));
    goodAllocForm.append('mustahik_id', String(mustahikId));
    const allocPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    goodAllocForm.append('proof_file', new Blob([allocPng], { type: 'image/png' }), 'alloc-proof.png');
    goodAllocForm.append(
      'allocations',
      JSON.stringify([
        { region: 'Jawa Barat, Bandung', amount: 600000 },
        { region: 'Nusa Tenggara Timur, Kupang', amount: 400000 },
      ])
    );
    const txCreated = await request(server.base, 'POST', '/api/transactions', { cookie: amilCookie, form: goodAllocForm });
    assert.equal(txCreated.status, 201, txCreated.text);

    // Approve proof so it counts toward verified regional trace
    assert.equal(
      (await request(server.base, 'PATCH', `/api/proofs/verify/${txCreated.body.id}`, { cookie: adminCookie, json: { status: 'APPROVED' } })).status,
      200
    );

    // 3. QRIS Scan-to-Pay flow (create session -> scan lookup -> HMAC scan-confirm -> campaign amount updated)
    const payRes = await request(server.base, 'POST', '/api/payments/session', {
      cookie: donorCookie,
      json: { amount: 500000, campaign_id: campaignId },
    });
    assert.equal(payRes.status, 201);
    const qrisUrl = new URL(payRes.body.qris_url);
    const scanToken = qrisUrl.searchParams.get('t');
    assert.ok(scanToken, 'QRIS URL must contain HMAC scan token');

    assert.equal((await request(server.base, 'GET', `/api/payments/sandbox/session/${payRes.body.session_id}?t=wrong`)).status, 403);
    const sessionLookup = await request(server.base, 'GET', `/api/payments/sandbox/session/${payRes.body.session_id}?t=${scanToken}`);
    assert.equal(sessionLookup.status, 200);
    assert.equal(sessionLookup.body.amount, 500000);

    const scanConfirm = await request(server.base, 'POST', `/api/payments/sandbox/scan-confirm/${payRes.body.session_id}`, {
      json: { token: scanToken },
    });
    assert.equal(scanConfirm.status, 200);
    assert.equal(scanConfirm.body.status, 'PAID');

    // 4. Multi-region donation trace: donor sees 60% Jawa Barat / 40% NTT without PII; other donor blocked
    assert.equal((await request(server.base, 'GET', `/api/donations/${payRes.body.donationId}/trace`, { cookie: otherDonorCookie })).status, 403);
    const trace = await request(server.base, 'GET', `/api/donations/${payRes.body.donationId}/trace`, { cookie: donorCookie });
    assert.equal(trace.status, 200, trace.text);
    assert.equal(trace.body.regions.length, 2);
    assert.equal(trace.body.regions[0].region, 'Jawa Barat, Bandung');
    assert.equal(trace.body.regions[0].share_percent, 60);
    assert.equal(trace.body.regions[0].estimated_allocation_idr, 300000);
    assert.equal(trace.body.regions[1].region, 'Nusa Tenggara Timur, Kupang');
    assert.equal(trace.body.regions[1].estimated_allocation_idr, 200000);
    assert.equal('recipient_name' in trace.body.reports[0], false, 'Trace must not expose recipient_name');

    // 5. Revoke on-chain RBAC & validation (ADMIN required; 503 when signer absent)
    assert.equal(
      (await request(server.base, 'PATCH', `/api/transactions/${txCreated.body.id}/revoke`, { cookie: amilCookie, json: { reason: 'Alasan uji valid' } })).status,
      403
    );
    assert.equal(
      (await request(server.base, 'PATCH', `/api/transactions/${txCreated.body.id}/revoke`, { cookie: adminCookie, json: { reason: 'ok' } })).status,
      400
    );
    const revokeNoSigner = await request(server.base, 'PATCH', `/api/transactions/${txCreated.body.id}/revoke`, {
      cookie: adminCookie,
      json: { reason: 'Bukti ditemukan ganda saat audit' },
    });
    assert.equal(revokeNoSigner.status, 503);
  } finally {
    await server.close();
  }
});

test('integration: mapping stats calibrate CRITICAL/WARNING/STABLE and aggregate multi-region allocations excluding revoked/rejected', async () => {
  const server = await startServer();
  try {
    await registerAndLogin(server.base, 'amil_map');
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("UPDATE users SET role = 'AMIL' WHERE username = 'amil_map'");
    const amilCookie = await signIn(server.base, 'amil_map', TEST_PASS);

    // Import 3 contrasting provinces in raw BPS nested JSON array format
    const importRes = await request(server.base, 'POST', '/api/mapping/import', {
      cookie: amilCookie,
      json: [
        {
          region_code: '95',
          region_name: 'Papua Pegunungan',
          poverty_rate: 30.03,
          poverty: { poor_population_thousand: 337.32, poverty_depth_index_p1: 5.624, poverty_line_rp_per_capita_month: 1132178 },
        },
        {
          region_code: '32',
          region_name: 'Jawa Barat',
          poverty_rate: 7.02,
          poverty: { poor_population_thousand: 3654.74, poverty_depth_index_p1: 1.168, poverty_line_rp_per_capita_month: 547752 },
        },
        {
          region_code: '51',
          region_name: 'Bali',
          poverty_rate: 3.72,
          poverty: { poor_population_thousand: 173.24, poverty_depth_index_p1: 0.56, poverty_line_rp_per_capita_month: 607847 },
        },
        {
          region_code: '3273',
          region_name: 'Bandung',
          province_name: 'Jawa Barat',
          level: 'Kota/Kabupaten',
          poverty_rate: 4.07,
          poor_population: 219000,
        },
        {
          region_code: '3271',
          region_name: 'Bogor',
          province_name: 'Jawa Barat',
          level: 'Kota/Kabupaten',
          poverty_rate: 6.46,
          poor_population: 219000,
        },
        {
          region_code: '5171',
          region_name: 'Denpasar',
          province_name: 'Bali',
          level: 'Kota/Kabupaten',
          poverty_rate: 2.68,
          poor_population: 31180,
        },
        {
          region_code: '5105',
          region_name: 'Klungkung',
          province_name: 'Bali',
          level: 'Kota/Kabupaten',
          poverty_rate: 4.91,
          poor_population: 24250,
        },
      ],
    });
    assert.equal(importRes.status, 200, importRes.text);

    // Insert 1 multi-region approved transaction (seal audit_hash AFTER allocations per immutability trigger)
    // + 1 revoked + 1 rejected transaction
    const tx1 = await db.run(
      "INSERT INTO transactions (recipient_name, amount, category, region, proof_status, blockchain_status) VALUES ('Split Uji', 1000000, 'Konsumsi', 'Jawa Barat, Bandung', 'APPROVED', 'CONFIRMED')"
    );
    await db.run("INSERT INTO transaction_allocations (transaction_id, region, amount) VALUES (?, 'Jawa Barat, Bandung', 700000)", [tx1.lastID]);
    await db.run("INSERT INTO transaction_allocations (transaction_id, region, amount) VALUES (?, 'Bali, Denpasar', 300000)", [tx1.lastID]);
    await db.run("UPDATE transactions SET audit_hash = '0x111' WHERE id = ?", [tx1.lastID]);
    await db.run(
      "INSERT INTO transactions (recipient_name, amount, category, region, audit_hash, proof_status, blockchain_status) VALUES ('Revoked Uji', 5000000, 'Pendidikan', 'Bali, Klungkung', '0x222', 'APPROVED', 'REVOKED')"
    );
    await db.run(
      "INSERT INTO transactions (recipient_name, amount, category, region, audit_hash, proof_status, blockchain_status) VALUES ('Rejected Uji', 400000, 'Kesehatan', 'Jawa Barat, Bogor', '0x333', 'REJECTED', 'PENDING_BLOCKCHAIN')"
    );
    await db.close();

    // Default /mapping/stats stays province-level without double-counting cities
    const statsRes = await request(server.base, 'GET', '/api/mapping/stats', { cookie: amilCookie });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.length, 3);
    const byCode = Object.fromEntries(statsRes.body.map((r: any) => [r.region_code, r]));
    assert.equal(byCode['95'].status, 'CRITICAL');
    assert.equal(byCode['32'].status, 'WARNING');
    assert.equal(byCode['51'].status, 'STABLE');
    assert.equal(byCode['32'].total_distributed, 700000);
    assert.equal(byCode['51'].total_distributed, 300000);

    // City-level filtering & exact city distribution matching
    const cityJabarRes = await request(
      server.base,
      'GET',
      '/api/mapping/stats?level=Kota/Kabupaten&province=Jawa%20Barat',
      { cookie: amilCookie }
    );
    assert.equal(cityJabarRes.status, 200);
    assert.equal(cityJabarRes.body.length, 2);
    const cityByCode = Object.fromEntries(cityJabarRes.body.map((r: any) => [r.region_code, r]));
    assert.equal(cityByCode['3273'].level, 'Kota/Kabupaten');
    assert.equal(cityByCode['3273'].total_distributed, 700000);
    assert.equal(cityByCode['3271'].total_distributed, 0);

    const cityBaliRecoRes = await request(
      server.base,
      'GET',
      '/api/mapping/recommendations?level=Kota/Kabupaten&province=Bali',
      { cookie: amilCookie }
    );
    assert.equal(cityBaliRecoRes.status, 200);
    assert.equal(cityBaliRecoRes.body.length, 2);
    const baliCityStatsRes = await request(
      server.base,
      'GET',
      '/api/mapping/stats?level=Kota/Kabupaten&province=Bali',
      { cookie: amilCookie }
    );
    const baliByCode = Object.fromEntries(baliCityStatsRes.body.map((r: any) => [r.region_code, r]));
    assert.equal(baliByCode['5171'].total_distributed, 300000);
    assert.equal(baliByCode['5105'].total_distributed, 0);
  } finally {
    await server.close();
  }
});

test('integration: dev loopback CORS allows 5174/127.0.0.1, PATCH /campaigns/:id closes campaign, and PATCH /auth/password updates password safely', async () => {
  const server = await startServer();
  try {
    // Dev CORS accepts alternate localhost ports (e.g. 5174) & 127.0.0.1
    const cors5174 = await fetch(`${server.base}/health`, { headers: { Origin: 'http://localhost:5174' } });
    assert.equal(cors5174.status, 200);
    const corsLoop = await fetch(`${server.base}/health`, { headers: { Origin: 'http://127.0.0.1:5173' } });
    assert.equal(corsLoop.status, 200);

    // Self-service password change
    const initialPass = 'InitialPass123';
    const updatedPass = 'UpdatedPass456';
    const userCookie = await registerAndLogin(server.base, 'user_pw', initialPass);
    const unauthPw = await request(server.base, 'PATCH', '/api/auth/password', {
      json: { current_password: initialPass, new_password: updatedPass },
    });
    assert.equal(unauthPw.status, 401);

    const wrongPw = await request(server.base, 'PATCH', '/api/auth/password', {
      cookie: userCookie,
      json: { current_password: 'WrongPass999', new_password: updatedPass },
    });
    assert.equal(wrongPw.status, 401);

    const okPw = await request(server.base, 'PATCH', '/api/auth/password', {
      cookie: userCookie,
      json: { current_password: initialPass, new_password: updatedPass },
    });
    assert.equal(okPw.status, 200, okPw.text);

    // Old cookie is invalidated after password rotation
    assert.equal((await request(server.base, 'GET', '/api/auth/me', { cookie: userCookie })).status, 401);

    const oldLogin = await request(server.base, 'POST', '/api/auth/login', {
      json: { username: 'user_pw', password: initialPass },
    });
    assert.equal(oldLogin.status, 401);
    const newUserCookie = await signIn(server.base, 'user_pw', updatedPass);

    // Campaign lifecycle PATCH /api/campaigns/:id
    await registerAndLogin(server.base, 'amil_camp');
    const { initDb } = await import('../models/db.js');
    const db = await initDb(process.env.DATABASE_PATH as string);
    await db.run("UPDATE users SET role = 'AMIL' WHERE username = 'amil_camp'");
    await db.close();

    const amilCookie = await signIn(server.base, 'amil_camp', TEST_PASS);

    const createdCamp = await request(server.base, 'POST', '/api/campaigns', {
      cookie: amilCookie,
      json: { title: 'Program Uji Tutup', target_amount: 1000000 },
    });
    assert.equal(createdCamp.status, 201);
    const campId = createdCamp.body.id;

    // USER cannot modify campaign
    const userPatch = await request(server.base, 'PATCH', `/api/campaigns/${campId}`, {
      cookie: newUserCookie,
      json: { status: 'CLOSED' },
    });
    assert.equal(userPatch.status, 403);

    // AMIL closes campaign and adjusts target
    const closedPatch = await request(server.base, 'PATCH', `/api/campaigns/${campId}`, {
      cookie: amilCookie,
      json: { status: 'CLOSED', target_amount: 1500000 },
    });
    assert.equal(closedPatch.status, 200);
    assert.equal(closedPatch.body.status, 'CLOSED');
    assert.equal(closedPatch.body.target_amount, 1500000);

    // Donations to a CLOSED campaign are rejected (404 inactive/not active)
    const donateClosed = await request(server.base, 'POST', '/api/payments/session', {
      cookie: newUserCookie,
      json: { campaign_id: campId, amount: 50000 },
    });
    assert.equal(donateClosed.status, 404);
  } finally {
    await server.close();
  }
});
