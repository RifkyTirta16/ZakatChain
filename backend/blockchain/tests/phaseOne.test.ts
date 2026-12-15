import { strict as assert } from 'node:assert';
import test, { type TestContext } from 'node:test';
import { writeFile } from 'node:fs/promises';
import type { Request, Response } from 'express';
import { ethers } from 'ethers';
import { initDb, runInTransaction, type Database } from '../models/db.js';
import { resolveAnomaly, scanForAnomalies } from '../controllers/anomalyController.js';
import { getThreeWayReconciliation, performReconciliation } from '../controllers/reconciliationController.js';
import { updateProofStatus } from '../controllers/proofController.js';
import { createTransaction, reconcileTransaction } from '../controllers/transactionController.js';
import { verifyReportProof } from '../controllers/explorerController.js';
import { persistUpload, removeUpload } from '../middleware/upload.js';
import { generateRecordAuditHash, generateAuditHash } from '../utils/crypto.js';
import { checkRecord, createAuditSalt, hashNewRecord, type AuditRecord } from '../utils/recordIntegrity.js';

async function database(t: TestContext) {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  return db;
}

type Endpoint = (req: Request, res: Response) => Promise<unknown>;
async function invoke(db: Database, endpoint: Endpoint, body: object = {}, params = { id: '1' } as Record<string, string>) {
  const result = { code: 200, body: {} as Record<string, unknown> };
  const response = {
    status(code: number) { result.code = code; return this; },
    json(data: Record<string, unknown>) { result.body = data; },
  };
  await endpoint({ db, params, body, query: {} } as Request, response as unknown as Response);
  return result;
}

async function insertReport(db: Database) {
  await db.run(
    `INSERT INTO transactions(amount, category, region, recipient_name, audit_salt, timestamp)
     VALUES (100, 'Konsumsi', 'Bali', 'Test', ?, '2026-02-03 00:00:00')`, [createAuditSalt()]
  );
  await db.run("INSERT INTO transaction_allocations(transaction_id, region, amount, notes) VALUES(1, 'Bali', 100, 'internal')");
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = 1', [await hashNewRecord(db, 1)]);
}

function mockChain(t: TestContext) {
  t.mock.method(ethers.JsonRpcProvider.prototype, 'getNetwork', async () => ethers.Network.from(31337));
  t.mock.method(ethers.JsonRpcProvider.prototype, 'call', async () =>
    ethers.AbiCoder.defaultAbiCoder().encode(['bool', 'uint256', 'bool'], [true, 1000, false]));
}

test('parallel transactions share one connection without lost writes', async t => {
  const db = await database(t);
  await Promise.all(Array.from({ length: 25 }, (_, index) => runInTransaction(db, async () => {
    await db.run('INSERT INTO campaigns(title, target_amount) VALUES (?, ?)', [String(index), 100]);
  })));
  assert.equal((await db.get('SELECT COUNT(*) n FROM campaigns')).n, 25);
});

test('standalone readers and writers cannot join a transaction that rolls back', async t => {
  const db = await database(t);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const failed = runInTransaction(db, async () => {
    await db.run("INSERT INTO campaigns(title, target_amount) VALUES ('rollback', 1)");
    started.resolve();
    await finish.promise;
    throw new Error('intentional rollback');
  });
  await started.promise;
  const read = db.get('SELECT COUNT(*) n FROM campaigns');
  const write = db.run("INSERT INTO campaigns(title, target_amount) VALUES ('independent', 2)");
  finish.resolve();
  await assert.rejects(failed, /intentional rollback/);
  assert.equal((await read).n, 0);
  await write;
  assert.deepEqual(await db.all('SELECT title FROM campaigns'), [{ title: 'independent' }]);
});

test('audit failure rolls back proof, anomaly, scan, snapshot and distribution', async t => {
  const db = await database(t);
  await insertReport(db);
  await db.run("INSERT INTO anomalies(transaction_id, status) VALUES (1, 'OPEN')");
  await db.exec("CREATE TEMP TRIGGER block_log BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  t.mock.method(console, 'error', () => undefined);
  assert.equal((await invoke(db, updateProofStatus, { status: 'REJECTED', reason: 'test' })).code, 500);
  assert.equal((await invoke(db, resolveAnomaly, { status: 'RESOLVED' })).code, 500);
  assert.equal((await invoke(db, scanForAnomalies)).code, 500);
  assert.equal((await invoke(db, performReconciliation)).code, 500);
  const created = { code: 200 };
  const response = { status(code: number) { created.code = code; return this; }, json() {} };
  await createTransaction({ db, body: { amount: 100, category: 'Konsumsi', region: 'Bali', recipient_name: 'Test' },
    file: { buffer: Buffer.from('%PDF-1.7 simulated') } } as unknown as Request, response as unknown as Response);
  assert.equal(created.code, 500);
  assert.deepEqual(await db.all('SELECT proof_status FROM transactions'), [{ proof_status: 'PENDING' }]);
  assert.deepEqual(await db.all('SELECT status FROM anomalies'), [{ status: 'OPEN' }]);
  assert.equal((await db.get('SELECT COUNT(*) n FROM reconciliation_logs')).n, 0);
});

test('approved proof commits with audit and replacement file invalidates the match', async t => {
  const db = await database(t);
  await insertReport(db);
  const upload = persistUpload({ buffer: Buffer.from('%PDF-1.4 mock') } as Express.Multer.File);
  assert.ok(upload);
  t.after(() => removeUpload(upload.path));
  await db.run('UPDATE transactions SET proof_url = ?, file_hash = ? WHERE id = 1', ['/uploads/' + upload.filename, upload.sha256]);
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = 1', [await hashNewRecord(db, 1)]);
  assert.equal((await invoke(db, updateProofStatus, { status: 'APPROVED' })).code, 200);
  assert.equal((await db.get('SELECT action FROM audit_logs')).action, 'UPDATE_PROOF_STATUS');
  mockChain(t);
  assert.equal((await invoke(db, verifyReportProof)).body.verified, true);
  await writeFile(upload.path, '%PDF-1.4 changed');
  assert.equal((await invoke(db, updateProofStatus, { status: 'APPROVED' })).code, 409);
  assert.equal((await db.get('SELECT COUNT(*) n FROM audit_logs')).n, 1);
});

test('legacy hash formats are recomputed without overwriting hashes', async t => {
  const db = await database(t);
  const fields = { amount: 100, donor_name: null, recipient_name: 'Test', category: 'Konsumsi',
    region: 'Bali', proof_url: null, file_hash: null };
  const row: AuditRecord = { ...fields, id: 1, audit_salt: null, campaign_id: null,
    mustahik_id: null, timestamp: '2026-01-01', audit_hash: generateAuditHash(fields) };
  assert.equal(await checkRecord(db, row), 'LEGACY_MATCH');
  row.audit_hash = generateRecordAuditHash(fields, row.id);
  assert.equal(await checkRecord(db, row), 'LEGACY_MATCH');
  row.audit_salt = 'legacy';
  row.audit_hash = generateRecordAuditHash({ ...fields, audit_salt: row.audit_salt }, row.id);
  assert.equal(await checkRecord(db, row), 'LEGACY_MATCH');
  assert.equal(await checkRecord(db, { ...row, amount: 101 }), 'MISMATCH');
});

test('public lookup checks content even when the chain reports the stored hash as active', async t => {
  const db = await database(t);
  mockChain(t);
  await insertReport(db);
  await db.run("UPDATE transactions SET revoke_reason = 'internal' WHERE id = 1");
  const verified = await invoke(db, verifyReportProof);
  assert.equal(verified.body.match, true);
  assert.equal(verified.body.verified, false);
  assert.equal(verified.body.status, 'PROOF_PENDING');
  assert.ok(!JSON.stringify(verified.body).includes('internal'));
  await db.run('UPDATE transaction_allocations SET amount = 1 WHERE transaction_id = 1');
  const mismatch = await invoke(db, verifyReportProof);
  assert.equal(mismatch.body.status, 'INTEGRITY_MISMATCH');
  assert.equal(mismatch.body.verified, false);
  assert.equal(mismatch.body.match, false);
  assert.equal((await invoke(db, reconcileTransaction)).code, 409);
});

test('BSZ must match its year and a paid donation before showing any pooled report', async t => {
  const db = await database(t);
  mockChain(t);
  await insertReport(db);
  await db.run("UPDATE transactions SET proof_status = 'APPROVED' WHERE id = 1");
  await db.run("INSERT INTO donations(amount,status,timestamp) VALUES(100,'PENDING','2026-02-01')");
  const lookup = (year: number) => invoke(db, verifyReportProof, {}, { query: 'BSZ-' + year + '-00001' });
  assert.equal((await lookup(2025)).code, 404);
  assert.equal((await lookup(2026)).body.data, null);
  await db.run("UPDATE donations SET status = 'CONFIRMED' WHERE id = 1");
  const paid = await lookup(2026);
  assert.equal(paid.body.report_scope, 'CAMPAIGN_POOL');
  assert.equal(paid.body.verified, false);
  assert.equal(paid.body.status, 'INTEGRITY_UNAVAILABLE');
  await db.run("UPDATE donations SET timestamp = '2026-03-01' WHERE id = 1");
  assert.equal((await lookup(2026)).body.status, 'AWAITING_REPORT');
});

test('an approved proof cannot commit when its audit insert fails', async t => {
  const db = await database(t);
  await insertReport(db);
  const upload = persistUpload({ buffer: Buffer.from('%PDF-1.4 fixture') } as Express.Multer.File);
  assert.ok(upload);
  t.after(() => removeUpload(upload.path));
  await db.run('UPDATE transactions SET proof_url = ?, file_hash = ? WHERE id = 1', ['/uploads/' + upload.filename, upload.sha256]);
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = 1', [await hashNewRecord(db, 1)]);
  t.mock.method(console, 'error', () => undefined);
  await db.exec("CREATE TEMP TRIGGER reject_log BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  const approved = await invoke(db, updateProofStatus, { status: 'APPROVED' });
  assert.equal(approved.code, 500);
  assert.equal((await db.get('SELECT proof_status FROM transactions WHERE id = 1')).proof_status, 'PENDING');
});

test('three-way review flags an amount mismatch even when both statuses match', async t => {
  const db = await database(t);
  await db.run("INSERT INTO payments(payment_session_id,amount,status) VALUES ('test',100,'CONFIRMED')");
  await db.run("INSERT INTO donations(payment_reference,amount,status) VALUES ('test',99,'CONFIRMED')");
  const result = await invoke(db, getThreeWayReconciliation);
  assert.equal(result.code, 200);
  const gateway = result.body.gateway as { mismatchedSessions: { payment_session_id: string }[] };
  assert.deepEqual(gateway.mismatchedSessions.map(row => row.payment_session_id), ['test']);
});

test('proofless archives cannot be registered and sealed fields survive confirmation and revocation', async t => {
  const db = await database(t);
  await insertReport(db);
  assert.equal((await invoke(db, reconcileTransaction)).code, 409);
  await db.run("UPDATE transactions SET blockchain_status='PENDING_BLOCKCHAIN' WHERE id=1");
  for (const status of ['PENDING_BLOCKCHAIN', 'CONFIRMED', 'REVOKED']) {
    await db.run('UPDATE transactions SET blockchain_status=? WHERE id=1', status);
    await assert.rejects(db.run('UPDATE transactions SET amount=12 WHERE id=1'), /immutable/);
    await assert.rejects(db.run('UPDATE transactions SET proof_url=NULL WHERE id=1'), /immutable/);
    await assert.rejects(db.run('UPDATE transaction_allocations SET amount=1 WHERE transaction_id=1'), /immutable/);
    await assert.rejects(db.run('INSERT INTO transaction_allocations(transaction_id,region,amount) VALUES(1,?,1)', 'Bali'), /immutable/);
    await assert.rejects(db.run('DELETE FROM transaction_allocations WHERE transaction_id=1'), /immutable/);
    await assert.rejects(db.run('DELETE FROM transactions WHERE id=1'), /Revoke/);
  }
  await assert.rejects(db.run("UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=1"), /Invalid report transition/);
});
