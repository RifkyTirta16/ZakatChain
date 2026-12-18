import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Request, Response } from 'express';
import { join } from 'node:path';
import { ethers } from 'ethers';
import { writeFile } from 'node:fs/promises';
import { CONTRACT_ABI } from '../utils/web3.js';
import { persistUpload, removeUpload, uploadDirectory } from '../middleware/upload.js';
import { initDb } from '../models/db.js';
import { createAuditSalt, hashNewRecord } from '../utils/recordIntegrity.js';
import { getTransactions, createTransaction, reconcileTransaction } from '../controllers/transactionController.js';
import { updateProofStatus } from '../controllers/proofController.js';
import { resolveAnomaly, getAnomalies, scanForAnomalies } from '../controllers/anomalyController.js';
import { getDashboardStats } from '../controllers/dashboardController.js';
import { listMustahik } from '../controllers/mustahikController.js';
import { performReconciliation } from '../controllers/reconciliationController.js';
import { getCampaignDetail, createCampaign } from '../controllers/campaignController.js';
import { getDonationTrace } from '../controllers/donationController.js';
import { getRegionalDistribution } from '../controllers/mappingController.js';
import { exportTransactionsCSV } from '../controllers/exportController.js';
import { getAuditLogs } from '../controllers/auditController.js';
import { verifyReportProof } from '../controllers/explorerController.js';

function mockResponse() {
  const result: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
    sent: string | null;
  } = { statusCode: 200, body: undefined, headers: {}, sent: null };
  const response = {
    status(code: number) { result.statusCode = code; return response; },
    json(body: unknown) { result.body = body; return response; },
    setHeader(name: string, value: string) { result.headers[name] = value; return response; },
    send(payload: string) { result.sent = payload; return response; },
  };
  return { response: response as unknown as Response, result };
}

type Db = Awaited<ReturnType<typeof initDb>>;

const req = (db: Db, overrides: Partial<Request> = {}) =>
  ({ db, body: {}, params: {}, query: {}, ...overrides } as unknown as Request);

const seedTransaction = (db: Db, values: Record<string, unknown> = {}) => {
  const row = {
    amount: 500000,
    donor_name: 'Hamba Allah',
    recipient_name: 'Budi Santoso',
    category: 'Konsumsi',
    region: 'Jawa Barat, Bandung',
    audit_hash: 'a'.repeat(64),
    blockchain_status: 'PENDING_BLOCKCHAIN',
    proof_url: '/uploads/x.png',
    ...values,
  };
  return db.run(
    `INSERT INTO transactions (amount, donor_name, recipient_name, category, region, audit_hash, blockchain_status, proof_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.amount, row.donor_name, row.recipient_name, row.category, row.region, row.audit_hash, row.blockchain_status, row.proof_url]
  );
};

/* ------------------------------- transactions ------------------------------ */

test('GET /api/transactions returns rows and applies literal filters', async () => {
  const db = await initDb(':memory:');
  try {
    await seedTransaction(db);
    await seedTransaction(db, { recipient_name: 'Siti', category: 'Pendidikan', region: 'DKI Jakarta' });

    const all = mockResponse();
    await getTransactions(req(db), all.response);
    assert.equal(all.result.statusCode, 200);
    assert.equal((all.result.body as unknown[]).length, 2);

    const filtered = mockResponse();
    await getTransactions(req(db, { query: { category: 'Pendidikan' } as any }), filtered.response);
    assert.equal((filtered.result.body as unknown[]).length, 1);

    // A `%` in the search term must be matched literally, not as a wildcard.
    const wildcard = mockResponse();
    await getTransactions(req(db, { query: { search: '%' } as any }), wildcard.response);
    assert.equal((wildcard.result.body as unknown[]).length, 0);
  } finally {
    await db.close();
  }
});

test('POST /api/transactions rejects invalid input with path-tagged issue details', async () => {
  const db = await initDb(':memory:');
  try {
    const response = mockResponse();
    await createTransaction(
      req(db, { body: { amount: '-1', recipient_name: 'Bu', category: 'Nope', region: 'J' } }),
      response.response
    );
    assert.equal(response.result.statusCode, 400);
    const body = response.result.body as any;
    assert.equal(body.error, 'Validation failed');
    // Regression: zod v4 removed `.errors`, so this was previously undefined and
    // the frontend could not render per-field messages.
    assert.ok(Array.isArray(body.details));
    assert.ok(body.details.length > 0);
    assert.ok(Array.isArray(body.details[0].path));
  } finally {
    await db.close();
  }
});

const simulatedProof = () => ({ buffer: Buffer.from('%PDF-1.7 simulated proof') }) as Express.Multer.File;

async function seedAuthenticTransaction(
  db: Db,
  t: TestContext,
  values: Record<string, unknown> = {},
  withProofFile = true
) {
  let proofUrl: string | null = null;
  let fileHash: string | null = null;
  let uploadPath: string | null = null;
  if (withProofFile) {
    const uploaded = persistUpload(simulatedProof());
    assert.ok(uploaded, 'simulated PDF proof must persist');
    proofUrl = '/uploads/' + uploaded.filename;
    fileHash = uploaded.sha256;
    uploadPath = uploaded.path;
    t.after(() => removeUpload(uploaded.path));
  }
  const row = {
    amount: 500000,
    donor_name: 'Hamba Allah',
    recipient_name: 'Budi Santoso',
    category: 'Konsumsi',
    region: 'Jawa Barat, Bandung',
    blockchain_status: 'PENDING_BLOCKCHAIN',
    proof_status: 'PENDING',
    tx_hash: null as string | null,
    mustahik_id: null as number | null,
    proof_url: proofUrl,
    file_hash: fileHash,
    timestamp: null as string | null,
    ...values,
  };
  const inserted = await db.run(
    `INSERT INTO transactions (
       amount, donor_name, recipient_name, category, region,
       proof_url, file_hash, proof_status, blockchain_status, tx_hash, mustahik_id, audit_salt, timestamp
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
    [
      row.amount, row.donor_name, row.recipient_name, row.category, row.region,
      row.proof_url, row.file_hash, row.proof_status, row.blockchain_status, row.tx_hash, row.mustahik_id,
      createAuditSalt(), row.timestamp,
    ]
  );
  const id = Number(inserted.lastID);
  const hash = await hashNewRecord(db, id);
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [hash, id]);
  return { id, hash, proofUrl, uploadPath };
}

test('POST /api/transactions persists a pending record when the chain is unreachable', async () => {
  const db = await initDb(':memory:');
  const previousRpc = process.env.BLOCKCHAIN_RPC_URL;
  // Port 1 is closed, so the RPC call fails immediately.
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  try {
    const response = mockResponse();
    await createTransaction(
      req(db, {
        file: simulatedProof(),
        body: {
          amount: '250000',
          recipient_name: 'Budi Santoso',
          category: 'Konsumsi',
          region: 'Jawa Barat, Bandung',
        },
      }),
      response.response
    );

    assert.equal(response.result.statusCode, 201, JSON.stringify(response.result.body));
    const body = response.result.body as any;
    assert.equal(body.blockchain_status, 'PENDING_BLOCKCHAIN');
    assert.equal(body.tx_hash, null);
    assert.match(body.audit_hash, /^[a-f0-9]{64}$/);

    const stored = await db.get('SELECT * FROM transactions WHERE id = ?', [body.id]);
    assert.equal(stored.amount, 250000);
    assert.equal(stored.audit_hash, body.audit_hash);
    assert.ok(stored.file_hash);
    assert.equal(stored.anomaly_flag, 0);
    assert.equal(stored.is_reconciled, 0);
  } finally {
    if (previousRpc === undefined) delete process.env.BLOCKCHAIN_RPC_URL;
    else process.env.BLOCKCHAIN_RPC_URL = previousRpc;
    const proofs = await db.all<{ proof_url: string }[]>('SELECT proof_url FROM transactions WHERE proof_url IS NOT NULL');
    for (const row of proofs) removeUpload(join(uploadDirectory, row.proof_url.slice('/uploads/'.length)));
    await db.close();
  }
});

test('POST /api/transactions produces a distinct audit hash for identical content', async () => {
  const db = await initDb(':memory:');
  const previousRpc = process.env.BLOCKCHAIN_RPC_URL;
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  try {
    const payload = {
      amount: '100000',
      recipient_name: 'Budi Santoso',
      category: 'Konsumsi',
      region: 'Jawa Barat, Bandung',
    };
    const first = mockResponse();
    await createTransaction(req(db, { file: simulatedProof(), body: { ...payload } }), first.response);
    const second = mockResponse();
    await createTransaction(req(db, { file: simulatedProof(), body: { ...payload } }), second.response);

    const firstHash = (first.result.body as any).audit_hash;
    const secondHash = (second.result.body as any).audit_hash;
    assert.notEqual(firstHash, secondHash);
    assert.equal((await db.get('SELECT COUNT(*) as total FROM transactions')).total, 2);
  } finally {
    if (previousRpc === undefined) delete process.env.BLOCKCHAIN_RPC_URL;
    else process.env.BLOCKCHAIN_RPC_URL = previousRpc;
    const proofs = await db.all<{ proof_url: string }[]>('SELECT proof_url FROM transactions WHERE proof_url IS NOT NULL');
    for (const row of proofs) removeUpload(join(uploadDirectory, row.proof_url.slice('/uploads/'.length)));
    await db.close();
  }
});

/* ---------------------------------- proofs --------------------------------- */

// Keep the real contract ABI and isolate all provider I/O, including the dashboard probe.
function mockReportReads(t: TestContext, lookup: (hash: string) => 'missing' | 'active' | 'revoked') {
  const provider = ethers.JsonRpcProvider.prototype;
  const abi = new ethers.Interface(CONTRACT_ABI);
  const send = t.mock.method(provider, 'send', async () => { throw new Error('Unexpected RPC transport'); });
  t.after(() => assert.equal(send.mock.callCount(), 0));
  t.mock.method(provider, 'getNetwork', async () => ethers.Network.from(31337));
  t.mock.method(provider, 'getBlockNumber', async () => 1);
  t.mock.method(provider, 'getCode', async () => '0x01');
  return t.mock.method(provider, 'call', async (tx: ethers.TransactionRequest) => {
    const [hash] = abi.decodeFunctionData('verifyReport', tx.data ?? '');
    const state = lookup(hash);
    const exists = state !== 'missing';
    return abi.encodeFunctionResult('verifyReport', [exists, exists ? 1000 : 0, state === 'revoked']);
  });
}

test('proof review validates input and audits only accepted decisions', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { id } = await seedAuthenticTransaction(db, t);
  const review = async (body: object, target = String(id)) => {
    const { response, result } = mockResponse();
    await updateProofStatus(req(db, { params: { id: target }, body }), response);
    return result.statusCode;
  };
  const approve = { status: 'APPROVED' };
  const invalid = await seedTransaction(db);
  assert.equal(await review(approve, String(invalid.lastID)), 409);
  assert.equal((await db.get('SELECT proof_status FROM transactions WHERE id = ?', [invalid.lastID])).proof_status, 'PENDING');
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM audit_logs')).total, 0);
  assert.equal(await review(approve, 'abc'), 400);
  assert.equal(await review(approve, '9999'), 404);
  assert.equal(await review({ status: 'WHATEVER' }), 400);
  assert.equal(await review(approve), 200);
  assert.equal(await review({ status: 'REJECTED' }), 400);
  assert.equal((await db.get('SELECT proof_status FROM transactions WHERE id = ?', [id])).proof_status, 'APPROVED');
  assert.equal(await review({ status: 'REJECTED', reason: 'Foto buram' }), 200);
  assert.deepEqual(await db.get('SELECT proof_status, proof_rejection_reason FROM transactions WHERE id = ?', [id]),
    { proof_status: 'REJECTED', proof_rejection_reason: 'Foto buram' });
  assert.deepEqual(await db.all('SELECT action, entity_id, old_value, new_value FROM audit_logs ORDER BY id'), [
    { action: 'UPDATE_PROOF_STATUS', entity_id: id, old_value: '"PENDING"', new_value: '"APPROVED"' },
    { action: 'UPDATE_PROOF_STATUS', entity_id: id, old_value: '"APPROVED"', new_value: '"REJECTED"' },
  ]);
});

test('changed or unavailable proof cannot be approved and leaves no review audit', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { id, uploadPath } = await seedAuthenticTransaction(db, t);
  assert.ok(uploadPath);
  const params = { id: String(id) };
  const reads = mockReportReads(t, () => 'active');
  for (const status of ['INTEGRITY_MISMATCH', 'INTEGRITY_UNAVAILABLE']) {
    if (status === 'INTEGRITY_MISMATCH') await writeFile(uploadPath, '%PDF-1.4 changed');
    else removeUpload(uploadPath);
    const review = mockResponse();
    await updateProofStatus(req(db, { params, body: { status: 'APPROVED' } }), review.response);
    assert.equal(review.result.statusCode, 409);
    const lookup = mockResponse();
    await verifyReportProof(req(db, { params }), lookup.response);
    assert.equal(lookup.result.statusCode, 200);
    assert.partialDeepStrictEqual(lookup.result.body, { status, verified: false, match: false, blockchain: { exists: true } });
  }
  assert.equal(reads.mock.callCount(), 2);
  assert.equal((await db.get('SELECT proof_status FROM transactions WHERE id = ?', [id])).proof_status, 'PENDING');
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM audit_logs')).total, 0);
});

/* --------------------------------- anomalies ------------------------------- */

test('PATCH /api/anomalies/:id/resolve validates status and reports missing rows', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run(
      "INSERT INTO anomalies (transaction_id, type, reason, priority, status) VALUES (NULL, 'MISSING_PROOF', 'x', 'HIGH', 'OPEN')"
    );

    const ok = mockResponse();
    await resolveAnomaly(req(db, { params: { id: '1' } as any, body: { status: 'RESOLVED', follow_up: 'Checked' } }), ok.response);
    assert.equal(ok.result.statusCode, 200);
    const stored = await db.get('SELECT status, follow_up FROM anomalies WHERE id = 1');
    assert.equal(stored.status, 'RESOLVED');
    assert.equal(stored.follow_up, 'Checked');

    for (const body of [{ status: 'NOPE' }, {}]) {
      const bad = mockResponse();
      await resolveAnomaly(req(db, { params: { id: '1' } as any, body }), bad.response);
      assert.equal(bad.result.statusCode, 400);
    }

    const missing = mockResponse();
    await resolveAnomaly(req(db, { params: { id: '4321' } as any, body: { status: 'CLOSED' } }), missing.response);
    assert.equal(missing.result.statusCode, 404);
  } finally {
    await db.close();
  }
});

test('GET /api/anomalies does not drop rows whose transaction is missing', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run(
      "INSERT INTO anomalies (transaction_id, type, reason, priority, status) VALUES (NULL, 'ORPHAN', 'x', 'LOW', 'OPEN')"
    );
    const response = mockResponse();
    await getAnomalies(req(db), response.response);
    // A plain INNER JOIN previously hid this row entirely.
    assert.equal((response.result.body as unknown[]).length, 1);
  } finally {
    await db.close();
  }
});

/* ----------------------------------- audit --------------------------------- */

test('GET /api/audit returns logs with the actor username', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO users (username, password, role) VALUES ('auditor1', 'x', 'AUDITOR')");
    await db.run(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip_address)
       VALUES (1, 'UPDATE_PROOF_STATUS', 'TRANSACTION', 5, '"PENDING"', '"APPROVED"', '127.0.0.1')`
    );
    const response = mockResponse();
    await getAuditLogs(req(db), response.response);
    assert.equal(response.result.statusCode, 200);
    const rows = response.result.body as any[];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_username, 'auditor1');
    assert.equal(rows[0].action, 'UPDATE_PROOF_STATUS');
  } finally {
    await db.close();
  }
});

/* ----------------------------------- export -------------------------------- */

test('GET /api/export/csv escapes quotes, newlines and formula prefixes', async () => {
  const db = await initDb(':memory:');
  try {
    await seedTransaction(db, {
      recipient_name: '=cmd|calc',
      donor_name: 'Quote " inside',
      region: 'Line1\nLine2',
    });
    const response = mockResponse();
    await exportTransactionsCSV(req(db), response.response);

    assert.equal(response.result.statusCode, 200);
    const csv = response.result.sent as string;
    // A formula-leading value must be neutralised.
    assert.ok(csv.includes(`"'=cmd|calc"`), 'formula prefix must be escaped');
    // Embedded quotes are doubled and the newline stays inside the quoted field.
    assert.ok(csv.includes(`"Quote "" inside"`));
    assert.ok(csv.includes('"Line1\nLine2"'));
    assert.match(response.result.headers['Content-Type'] ?? '', /text\/csv/);
  } finally {
    await db.close();
  }
});

test('GET /api/export/csv returns 404 when there is nothing to export', async () => {
  const db = await initDb(':memory:');
  try {
    const response = mockResponse();
    await exportTransactionsCSV(req(db), response.response);
    assert.equal(response.result.statusCode, 404);
  } finally {
    await db.close();
  }
});

/* --------------------------------- campaigns ------------------------------- */

test('POST /api/campaigns validates fields and returns the created id', async () => {
  const db = await initDb(':memory:');
  try {
    const ok = mockResponse();
    await createCampaign(req(db, { body: { title: '  Beasiswa  ', target_amount: '1000000', description: '  Yo  ' } }), ok.response);
    assert.equal(ok.result.statusCode, 201);
    assert.ok((ok.result.body as any).id);
    const stored = await db.get('SELECT title, target_amount FROM campaigns WHERE id = 1');
    assert.equal(stored.title, 'Beasiswa');
    assert.equal(stored.target_amount, 1000000);

    for (const body of [{ target_amount: 100 }, { title: 'X', target_amount: 0 }, { title: 'X', target_amount: 10, deadline: 'nope' }]) {
      const bad = mockResponse();
      await createCampaign(req(db, { body }), bad.response);
      assert.equal(bad.result.statusCode, 400, JSON.stringify(body));
    }
  } finally {
    await db.close();
  }
});

test('GET /api/campaigns/:id aggregates confirmed totals in SQL', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('X', 1000)");
    await db.run("INSERT INTO donations (campaign_id, amount, status) VALUES (1, 100, 'CONFIRMED')");
    await db.run("INSERT INTO donations (campaign_id, amount, status) VALUES (1, 900, 'PENDING')");

    const response = mockResponse();
    await getCampaignDetail(req(db, { params: { id: '1' } as any }), response.response);
    assert.equal(response.result.statusCode, 200);
    const body = response.result.body as any;
    assert.equal(body.total_confirmed, 100);
    assert.equal(body.donation_count, 2);
    assert.equal(body.donations.length, 2);

    const bad = mockResponse();
    await getCampaignDetail(req(db, { params: { id: 'abc' } as any }), bad.response);
    assert.equal(bad.result.statusCode, 400);

    const missing = mockResponse();
    await getCampaignDetail(req(db, { params: { id: '99' } as any }), missing.response);
    assert.equal(missing.result.statusCode, 404);
  } finally {
    await db.close();
  }
});

/* ---------------------------------- explorer ------------------------------- */

test('public verification distinguishes failed RPC from a successful lookup without a hash', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { id, hash } = await seedAuthenticTransaction(db, t, { proof_status: 'APPROVED' });
  const verify = async (target: string) => {
    const { result, response } = mockResponse();
    await verifyReportProof(req(db, { params: { id: target } }), response);
    return result;
  };
  const queried: string[] = [];
  let offline = true;
  mockReportReads(t, key => {
    queried.push(key);
    if (offline) throw new Error('Simulated RPC outage');
    return 'missing';
  });
  assert.equal((await verify('abc')).statusCode, 400);
  assert.equal((await verify('999')).statusCode, 404);
  assert.equal(queried.length, 0);
  // Integrity failures take precedence even if the provider also fails.
  const tampered = await seedTransaction(db, { audit_hash: 'b'.repeat(64) });
  const mismatch = await verify(String(tampered.lastID));
  assert.equal(mismatch.statusCode, 200);
  assert.partialDeepStrictEqual(mismatch.body, { status: 'INTEGRITY_MISMATCH', verified: false });
  const missing = await seedAuthenticTransaction(db, t);
  assert.ok(missing.uploadPath);
  removeUpload(missing.uploadPath);
  const unavailable = await verify(String(missing.id));
  assert.equal(unavailable.statusCode, 200);
  assert.partialDeepStrictEqual(unavailable.body, { status: 'INTEGRITY_UNAVAILABLE', verified: false });
  queried.length = 0;
  for (const status of ['CHAIN_UNAVAILABLE', 'NOT_FOUND_ON_CHAIN']) {
    const result = await verify(String(id));
    assert.equal(result.statusCode, 200);
    assert.partialDeepStrictEqual(result.body, {
      status, verified: false, match: false, integrity: 'MATCH',
      blockchain: { unavailable: offline, exists: false }, database: { id }, data: { id },
    });
    offline = false;
  }
  assert.deepEqual(queried, [ethers.id(hash), ethers.id(hash)]);
});

test('GET /api/explorer/verify/hash/:hash accepts a 0x-prefixed audit hash', async () => {
  const db = await initDb(':memory:');
  const previousRpc = process.env.BLOCKCHAIN_RPC_URL;
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  try {
    const hash = 'c'.repeat(64);
    await seedTransaction(db, { audit_hash: hash });

    // Regression: the explorer routes 0x-prefixed queries here, but the prefix
    // was rejected as malformed.
    const prefixed = mockResponse();
    await verifyReportProof(req(db, { params: { hash: `0x${hash}` } as any }), prefixed.response);
    assert.equal(prefixed.result.statusCode, 200);
    assert.equal((prefixed.result.body as any).database.id, 1);

    const bare = mockResponse();
    await verifyReportProof(req(db, { params: { hash } as any }), bare.response);
    assert.equal(bare.result.statusCode, 200);

    const malformed = mockResponse();
    await verifyReportProof(req(db, { params: { hash: 'zz' } as any }), malformed.response);
    assert.equal(malformed.result.statusCode, 400);
  } finally {
    if (previousRpc === undefined) delete process.env.BLOCKCHAIN_RPC_URL;
    else process.env.BLOCKCHAIN_RPC_URL = previousRpc;
    await db.close();
  }
});

/* ------------------------------ package 1 fixes ---------------------------- */

test('createCampaign accepts null deadline and getCampaignDetail omits donor_id & payment_reference', async () => {
  const db = await initDb(':memory:');
  try {
    const created = mockResponse();
    await createCampaign(
      req(db, { body: { title: 'Beasiswa Santri', description: 'Bantuan pendidikan', target_amount: 1000000, deadline: null } }),
      created.response
    );
    assert.equal(created.result.statusCode, 201);

    await db.run("INSERT INTO users (username, password, role) VALUES ('donor_camp', 'hash', 'USER')");
    await db.run(
      "INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (1, 1, 250000, 'SECRET-REF-1', 'CONFIRMED')"
    );
    const detail = mockResponse();
    await getCampaignDetail(req(db, { params: { id: '1' } as any }), detail.response);
    assert.equal(detail.result.statusCode, 200);
    const body = detail.result.body as any;
    assert.equal(body.donations.length, 1);
    assert.equal('donor_id' in body.donations[0], false);
    assert.equal('payment_reference' in body.donations[0], false);
  } finally {
    await db.close();
  }
});

test('PATCH /api/proofs/verify/:id refuses APPROVED when proof_url is missing', async () => {
  const db = await initDb(':memory:');
  try {
    const inserted = await seedTransaction(db, { proof_url: null });
    const blocked = mockResponse();
    await updateProofStatus(
      req(db, { params: { id: String(inserted.lastID) } as any, body: { status: 'APPROVED' } }),
      blocked.response
    );
    assert.equal(blocked.result.statusCode, 409);

    const rejected = mockResponse();
    await updateProofStatus(
      req(db, { params: { id: String(inserted.lastID) } as any, body: { status: 'REJECTED', reason: 'Belum ada foto bukti' } }),
      rejected.response
    );
    assert.equal(rejected.result.statusCode, 200);
  } finally {
    await db.close();
  }
});

test('GET /api/donations/:id/trace withholds distribution estimates until payment is CONFIRMED', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO users (username, password, role) VALUES ('donor_a', 'hash', 'USER')");
    await db.run("INSERT INTO donations (donor_id, amount, payment_reference, status) VALUES (1, 100000, 'REF-PENDING', 'PENDING')");
    await seedTransaction(db, { campaign_id: null, proof_status: 'APPROVED', blockchain_status: 'CONFIRMED' });

    const res = mockResponse();
    await getDonationTrace(req(db, { params: { id: '1' } as any, user: { id: 1, username: 'donor_a', role: 'USER' } } as any), res.response);
    assert.equal(res.result.statusCode, 200);
    const body = res.result.body as any;
    assert.deepEqual(body.regions, []);
    assert.deepEqual(body.reports, []);
    assert.equal(body.pool_distributed_total, 0);
  } finally {
    await db.close();
  }
});

test('GET /api/mapping/region/:region normalizes province names and strips PII for USER role', async () => {
  const db = await initDb(':memory:');
  try {
    await seedTransaction(db, { region: 'Jawa Barat, Bandung', proof_status: 'APPROVED', blockchain_status: 'CONFIRMED' });

    const userRes = mockResponse();
    await getRegionalDistribution(
      req(db, { params: { region: 'Jawa Barat' } as any, user: { id: 2, username: 'u', role: 'USER' } } as any),
      userRes.response
    );
    assert.equal(userRes.result.statusCode, 200);
    const userRows = userRes.result.body as any[];
    assert.equal(userRows.length, 1);
    assert.equal('recipient_name' in userRows[0], false);
    assert.equal('donor_name' in userRows[0], false);
    assert.equal('proof_url' in userRows[0], false);

    const amilRes = mockResponse();
    await getRegionalDistribution(
      req(db, { params: { region: 'Jawa Barat' } as any, user: { id: 3, username: 'a', role: 'AMIL' } } as any),
      amilRes.response
    );
    assert.equal(amilRes.result.statusCode, 200);
    const amilRows = amilRes.result.body as any[];
    assert.equal(amilRows.length, 1);
    assert.equal(amilRows[0].recipient_name, 'Budi Santoso');

    // City-specific query matches Bandung cleanly and excludes Bogor
    const bandungRes = mockResponse();
    await getRegionalDistribution(
      req(db, { params: { region: 'Bandung' } as any, user: { id: 2, username: 'u', role: 'USER' } } as any),
      bandungRes.response
    );
    assert.equal((bandungRes.result.body as any[]).length, 1);

    const bogorRes = mockResponse();
    await getRegionalDistribution(
      req(db, { params: { region: 'Jawa Barat, Bogor' } as any, user: { id: 2, username: 'u', role: 'USER' } } as any),
      bogorRes.response
    );
    assert.equal((bogorRes.result.body as any[]).length, 0);
  } finally {
    await db.close();
  }
});

test('Paket 5: dashboard, mustahik, reconciliation, and anomaly scan exclude REJECTED/REVOKED reports; reconcile rejects REJECTED and logs audit', async (t) => {
  const prevRpc = process.env.BLOCKCHAIN_RPC_URL;
  const prevKey = process.env.BLOCKCHAIN_PRIVATE_KEY;
  process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO users (username, password, role) VALUES ('auditor_p5', 'hash', 'AUDITOR')");
    await db.run("INSERT INTO users (username, password, role) VALUES ('admin_p5', 'hash', 'ADMIN')");
    await db.run(
      "INSERT INTO mustahik (full_name, category_asnaf, region, verification_status) VALUES ('Siti Aminah', 'Fakir', 'Jawa Barat, Bandung', 'VERIFIED')"
    );
    await db.run(
      "INSERT INTO donations (amount, payment_reference, status) VALUES (2000000, 'REF-P5', 'CONFIRMED')"
    );

    // 1 confirmed+approved tx (1.000.000), 1 rejected missing-proof tx (200.000), 1 revoked tx (500.000)
    const tx1 = await seedAuthenticTransaction(db, t, {
      amount: 1000000,
      donor_name: 'Donor',
      recipient_name: 'Siti Aminah',
      category: 'Pendidikan',
      region: 'Jawa Barat, Bandung',
      proof_status: 'APPROVED',
      blockchain_status: 'CONFIRMED',
      tx_hash: '0xtxok',
      mustahik_id: 1,
    }, true);
    const tx2 = await seedAuthenticTransaction(db, t, {
      amount: 200000,
      donor_name: 'Donor',
      recipient_name: 'Siti Aminah',
      category: 'Konsumsi',
      region: 'Jawa Barat, Bandung',
      proof_status: 'REJECTED',
      blockchain_status: 'PENDING_BLOCKCHAIN',
      mustahik_id: 1,
    }, false);
    await seedAuthenticTransaction(db, t, {
      amount: 500000,
      donor_name: 'Donor',
      recipient_name: 'Siti Aminah',
      category: 'Konsumsi',
      region: 'Jawa Barat, Bandung',
      proof_status: 'REJECTED',
      blockchain_status: 'REVOKED',
      tx_hash: '0xtxrev',
      mustahik_id: 1,
    }, true);

    // Dashboard KPIs & categoryDistribution must exclude REJECTED/REVOKED
    const dashRes = mockResponse();
    await getDashboardStats(req(db), dashRes.response);
    assert.equal(dashRes.result.statusCode, 200);
    const dash = dashRes.result.body as any;
    assert.equal(dash.kpis.totalDistributed, 1000000);
    assert.equal(dash.kpis.totalReports, 1);
    assert.equal(dash.kpis.verifiedReports, 1);
    assert.equal(dash.kpis.pendingReports, 0);
    assert.equal(dash.categoryDistribution.length, 1);
    assert.equal(dash.categoryDistribution[0].category, 'Pendidikan');
    assert.equal(dash.categoryDistribution[0].total, 1000000);

    // Mustahik summary must count only non-rejected, non-revoked distributions
    const mustahikRes = mockResponse();
    await listMustahik(req(db), mustahikRes.response);
    const mRows = mustahikRes.result.body as any[];
    assert.equal(mRows.length, 1);
    assert.equal(mRows[0].distribution_count, 1);
    assert.equal(mRows[0].total_received, 1000000);

    // Anomaly scan must not raise MISSING_PROOF on already-REJECTED tx #2 and finds 0 integrity issues
    const scanRes = mockResponse();
    await scanForAnomalies(req(db, { user: { id: 1, username: 'auditor_p5', role: 'AUDITOR' } } as any), scanRes.response);
    assert.equal(scanRes.result.statusCode, 200);
    assert.equal((scanRes.result.body as any).anomaliesFound, 0);

    // Reconcile must reject REJECTED tx #2 (409) and confirm authentic tx #1 against simulated RPC
    const rejReconcileRes = mockResponse();
    await reconcileTransaction(
      req(db, { params: { id: String(tx2.id) } as any, user: { id: 2, username: 'admin_p5', role: 'ADMIN' } } as any),
      rejReconcileRes.response
    );
    assert.equal(rejReconcileRes.result.statusCode, 409);

    process.env.BLOCKCHAIN_PRIVATE_KEY = ethers.Wallet.createRandom().privateKey;
    t.mock.method(ethers.JsonRpcProvider.prototype, 'getNetwork', async () => ethers.Network.from(31337));
    t.mock.method(ethers.JsonRpcProvider.prototype, 'call', async () =>
      ethers.AbiCoder.defaultAbiCoder().encode(['bool', 'uint256', 'bool'], [true, 1000, false])
    );

    const okReconcileRes = mockResponse();
    await reconcileTransaction(
      req(db, { params: { id: String(tx1.id) } as any, user: { id: 2, username: 'admin_p5', role: 'ADMIN' } } as any),
      okReconcileRes.response
    );
    assert.equal(okReconcileRes.result.statusCode, 200, JSON.stringify(okReconcileRes.result.body));

    // Run global reconciliation and verify totals match manual calculation (2.000.000 - 1.000.000 = 1.000.000)
    const runReconRes = mockResponse();
    await performReconciliation(
      req(db, { body: { period: 'Nov 2026' }, user: { id: 2, username: 'admin_p5', role: 'ADMIN' } } as any),
      runReconRes.response
    );
    assert.equal(runReconRes.result.statusCode, 200);
    const reconSummary = (runReconRes.result.body as any).summary;
    assert.equal(reconSummary.totalDonations, 2000000);
    assert.equal(reconSummary.totalDistributions, 1000000);
    assert.equal(reconSummary.balance, 1000000);
    assert.equal(reconSummary.status, 'BALANCED');

    const logs = await db.all('SELECT action, entity_type FROM audit_logs ORDER BY id ASC');
    assert.deepEqual(
      logs.map((l: any) => l.action),
      ['SCAN_ANOMALIES', 'RECONCILE_TRANSACTION', 'RUN_RECONCILIATION']
    );
  } finally {
    if (prevRpc === undefined) delete process.env.BLOCKCHAIN_RPC_URL;
    else process.env.BLOCKCHAIN_RPC_URL = prevRpc;
    if (prevKey === undefined) delete process.env.BLOCKCHAIN_PRIVATE_KEY;
    else process.env.BLOCKCHAIN_PRIVATE_KEY = prevKey;
    await db.close();
  }
});

async function mixedReports(t: TestContext, db: Db) {
  const admin = { id: 1, username: 'qa_admin', role: 'ADMIN' } as const;
  await db.run('INSERT INTO users (username, password, role) VALUES (?, ?, ?)', [admin.username, 'disabled', admin.role]);
  await db.run(
    `INSERT INTO mustahik (full_name, category_asnaf, region, verification_status)
     VALUES ('Penerima Uji', 'Fakir', 'Jawa Barat, Bandung', 'VERIFIED')`
  );
  await db.run(
    `INSERT INTO donations (amount, status, timestamp)
     VALUES (2000000, 'CONFIRMED', '2026-11-01'), (900000, 'PENDING', '2026-11-02')`
  );
  const fields = { mustahik_id: 1, category: 'Pendidikan', timestamp: '2026-11-10 12:00:00' };
  const active = await seedAuthenticTransaction(db, t, {
    ...fields, amount: 1_000_000, proof_status: 'APPROVED', blockchain_status: 'CONFIRMED', tx_hash: ethers.id('active'),
  });
  const rejected = await seedAuthenticTransaction(db, t, { ...fields, amount: 200_000, proof_status: 'REJECTED' }, false);
  const revoked = await seedAuthenticTransaction(db, t, {
    ...fields, amount: 500_000, proof_status: 'REJECTED', blockchain_status: 'REVOKED', tx_hash: ethers.id('revoked'),
  });
  await seedAuthenticTransaction(db, t, { ...fields, amount: 300_000 });
  return { admin, active, rejected, revoked };
}

test('operational totals include pending reports while financial totals only include approved confirmations', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { admin } = await mixedReports(t, db);
  mockReportReads(t, () => 'missing');
  const dashboard = mockResponse();
  await getDashboardStats(req(db, { user: admin }), dashboard.response);
  assert.equal(dashboard.result.statusCode, 200);
  assert.partialDeepStrictEqual(dashboard.result.body, {
    kpis: {
      totalDonations: 2_000_000, totalDistributed: 1_000_000, balance: 1_000_000,
      totalReports: 2, verifiedReports: 1, pendingReports: 1,
    },
  });
  const { categoryDistribution } = dashboard.result.body as { categoryDistribution: unknown };
  assert.deepEqual(categoryDistribution, [{ category: 'Pendidikan', total: 1_300_000 }]);

  const recipients = mockResponse();
  await listMustahik(req(db, { user: admin }), recipients.response);
  assert.equal(recipients.result.statusCode, 200);
  assert.ok(Array.isArray(recipients.result.body) && recipients.result.body.length === 1);
  assert.partialDeepStrictEqual(recipients.result.body[0], { distribution_count: 2, total_received: 1_300_000 });
});

test('scan ignores missing proof on rejected reports but still checks integrity after revocation', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { admin, active, revoked } = await mixedReports(t, db);
  mockReportReads(t, key => {
    if (key === ethers.id(revoked.hash)) return 'revoked';
    return key === ethers.id(active.hash) ? 'active' : 'missing';
  });
  const scan = async () => {
    const { result, response } = mockResponse();
    await scanForAnomalies(req(db, { user: admin }), response);
    assert.equal(result.statusCode, 200);
    return result.body;
  };
  assert.partialDeepStrictEqual(await scan(), { anomaliesFound: 0, anomalies: [] });
  assert.ok(revoked.uploadPath);
  await writeFile(revoked.uploadPath, '%PDF-1.4 changed');
  assert.partialDeepStrictEqual(await scan(), { anomaliesFound: 1 });
  assert.partialDeepStrictEqual(await scan(), { anomaliesFound: 0 });
  assert.deepEqual(await db.all('SELECT transaction_id, type, priority, status FROM anomalies'), [
    { transaction_id: revoked.id, type: 'AUDIT_INTEGRITY', priority: 'CRITICAL', status: 'OPEN' },
  ]);
  const logs = await db.all('SELECT action, actor_id, new_value FROM audit_logs ORDER BY id');
  assert.deepEqual(logs, [0, 1, 0].map(count => ({
    action: 'SCAN_ANOMALIES', actor_id: admin.id, new_value: JSON.stringify('found:' + count),
  })));
});

test('reconciliation refuses closed reports before RPC and audits a confirmed receipt and balance', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  const { admin, active, rejected, revoked } = await mixedReports(t, db);
  // Reconciliation requires a signer even for a read. Use an ephemeral test wallet and block transport.
  const original = process.env;
  process.env = { ...original, BLOCKCHAIN_PRIVATE_KEY: ethers.Wallet.createRandom().privateKey };
  t.after(() => { process.env = original; });
  const reads = mockReportReads(t, key => key === ethers.id(active.hash) ? 'active' : 'missing');
  const reconcile = async (id: number) => {
    const { result, response } = mockResponse();
    await reconcileTransaction(req(db, { params: { id: String(id) }, user: admin }), response);
    return result.statusCode;
  };
  assert.equal(await reconcile(rejected.id), 409);
  assert.equal(await reconcile(revoked.id), 409);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(await reconcile(active.id), 200);
  assert.equal(reads.mock.callCount(), 1);
  assert.deepEqual(await db.all('SELECT id FROM transactions WHERE is_reconciled = 1'), [{ id: active.id }]);

  const summary = mockResponse();
  await performReconciliation(req(db, { body: { period: '2026-11' }, user: admin }), summary.response);
  assert.equal(summary.result.statusCode, 200);
  assert.partialDeepStrictEqual(summary.result.body, { summary: {
    totalDonations: 2_000_000, totalDistributions: 1_000_000, balance: 1_000_000, status: 'BALANCED', period: '2026-11',
  } });
  assert.deepEqual(await db.all('SELECT total_donations, total_distributions, balance, status FROM reconciliation_logs'), [
    { total_donations: 2_000_000, total_distributions: 1_000_000, balance: 1_000_000, status: 'BALANCED' },
  ]);
  assert.deepEqual(await db.all('SELECT action, actor_id, entity_type, entity_id FROM audit_logs ORDER BY id'), [
    { action: 'RECONCILE_TRANSACTION', actor_id: admin.id, entity_type: 'TRANSACTION', entity_id: active.id },
    { action: 'RUN_RECONCILIATION', actor_id: admin.id, entity_type: 'RECONCILIATION', entity_id: 1 },
  ]);
});
