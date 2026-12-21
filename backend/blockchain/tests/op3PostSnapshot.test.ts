import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { refreshUploadDirectory } from '../middleware/upload.js';
import {
  restoreEnv, seedReleaseBaseline, snapshotEnv, startHealthyRpcStub, startLoopbackHttpApp,
} from './op3Fixture.js';
import { createCoordinatedSnapshot, readInventory, restoreCoordinatedSnapshot, sha256File } from './op3Snapshot.js';

type Target = { dbPath: string; uploadDir: string };
type Receipt = {
  donation_id: number;
  session_id: string;
  provider_tx_id: string;
  amount: number;
  status: 'SUCCESS' | 'FAILED';
};

type Row = Record<string, string | number | null>;
type LedgerEvent = Omit<Receipt, 'status'> & { status: string };

async function prepareDrill(t: TestContext) {
  const saved = snapshotEnv();
  const root = await mkdtemp(join(tmpdir(), 'op3-reconcile-'));
  const candidate = { dbPath: join(root, 'candidate.sqlite'), uploadDir: join(root, 'uploads') };
  const rpc = await startHealthyRpcStub();
  t.after(async () => {
    restoreEnv(saved);
    await rpc.close();
    await rm(root, { recursive: true, force: true });
  });
  const key = randomBytes(32).toString('hex');
  const secret = randomBytes(32).toString('hex');
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET: randomBytes(32).toString('hex'),
    AUTH_ENCRYPTION_KEY: key, PAYMENT_WEBHOOK_SECRET: secret, PROOF_STORAGE_DRIVER: 'local',
    ZAKAT_CONTRACT_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    BLOCKCHAIN_RPC_URL: rpc.url, BLOCKCHAIN_PRIVATE_KEY: '',
  });
  await mkdir(candidate.uploadDir);
  await seedReleaseBaseline(candidate.dbPath, candidate.uploadDir);
  const snapshot = await createCoordinatedSnapshot(
    'before', candidate.dbPath, candidate.uploadDir, join(root, 'backup'), key
  );
  return { candidate, secret, restore: () => restoreCoordinatedSnapshot(snapshot, root, key) };
}

// Compare business fields, not generated timestamps or local event row IDs.
async function inspect({ dbPath, uploadDir }: Target) {
  const db = await open({ filename: dbPath, driver: sqlite3.Database, mode: sqlite3.OPEN_READONLY });
  try {
    const names = (await readdir(uploadDir)).sort();
    return {
      ...await readInventory(db),
      payments: await db.all<Row[]>(`SELECT payment_session_id, status, amount, provider_tx_id
        FROM payments ORDER BY payment_session_id`),
      donations: await db.all<Row[]>('SELECT id, payment_reference, amount, status FROM donations ORDER BY id'),
      events: await db.all<LedgerEvent[]>(`SELECT e.donation_id, e.provider_tx_id, e.event_type AS status,
        d.payment_reference AS session_id, d.amount FROM payment_events e
        JOIN donations d ON d.id = e.donation_id ORDER BY e.provider_tx_id`),
      audit: await db.all<Row[]>('SELECT action, entity_id, entity_type, old_value, new_value FROM audit_logs ORDER BY id'),
      reports: await db.all<Row[]>('SELECT id, proof_url, file_hash, audit_hash, tx_hash FROM transactions ORDER BY id'),
      proofs: names.map(name => [name, sha256File(join(uploadDir, name))]),
    };
  } finally {
    await db.close();
  }
}

type Inventory = Awaited<ReturnType<typeof inspect>>;

function missingEvents(source: Inventory, target: Inventory) {
  const present = new Map(target.events.map(event => [event.provider_tx_id, event]));
  return source.events.filter(event => {
    const existing = present.get(event.provider_tx_id);
    if (!existing) return true;
    assert.deepEqual(existing, event, 'Provider event identity conflict');
    return false;
  });
}

async function withServer(target: Target, rollback: boolean, run: (base: string) => Promise<void>) {
  process.env.DATABASE_PATH = target.dbPath;
  process.env.UPLOAD_DIR = target.uploadDir;
  refreshUploadDirectory();
  const server = await startLoopbackHttpApp(rollback);
  try {
    await run(server.base);
  } finally {
    await server.stop();
  }
}

// Only the synthetic provider issues callbacks. No replay of captured payloads or database writes.
async function deliver(base: string, receipt: Receipt, secret: string) {
  const body = JSON.stringify({ ...receipt, timestamp: Date.now() });
  const response = await fetch(base + '/api/payments/webhook', {
    method: 'POST', body,
    headers: {
      'Content-Type': 'application/json',
      'x-payment-signature': createHmac('sha256', secret).update(body).digest('hex'),
    },
  });
  const result = await response.json() as { status?: string };
  return response.ok ? result.status : response.status;
}

function checkSettlement(before: Inventory, settled: Inventory, receipt: Receipt) {
  const success = receipt.status === 'SUCCESS';
  const status = success ? 'CONFIRMED' : 'FAILED';
  assert.equal(before.campaignBalance, 500000);
  assert.equal(settled.campaignBalance - before.campaignBalance, success ? receipt.amount : 0);
  assert.deepEqual(missingEvents(settled, before), [receipt]);
  assert.deepEqual(missingEvents(before, settled), []);
  assert.equal(settled.tableCounts.payment_events, before.events.length + 1);
  assert.equal(settled.tableCounts.audit_logs, before.audit.length + 1);
  assert.equal(settled.audit.at(-1)?.action, 'PAYMENT_' + status);
  assert.equal(settled.payments.find(row => row.payment_session_id === receipt.session_id)?.status, status);
  assert.equal(settled.donations.find(row => row.id === receipt.donation_id)?.status, status);
  assert.deepEqual(settled.reports, before.reports);
  assert.deepEqual(settled.proofs, before.proofs);
}

for (const status of ['SUCCESS', 'FAILED'] as const) {
  test('op3: reconcile a post-snapshot ' + status + ' exactly once after rollback', async t => {
    const { candidate, secret, restore } = await prepareDrill(t);
    const receipt: Receipt = {
      donation_id: 2, session_id: 'OP3-SESS-V2', amount: 250000,
      provider_tx_id: 'op3-post-snapshot-' + status, status,
    };
    const before = await inspect(candidate);
    await withServer(candidate, false, async base => {
      assert.equal(await deliver(base, receipt, secret), 'EVENT_PROCESSED');
    });
    const settled = await inspect(candidate);
    checkSettlement(before, settled, receipt);
    const restored = await restore();
    assert.deepEqual(await inspect(restored), before);

    await withServer(restored, true, async base => {
      // Readiness alone does not prove the ledger is current.
      assert.equal((await fetch(base + '/health/ready')).status, 200);
      assert.deepEqual(missingEvents(settled, await inspect(restored)), [receipt]);
      assert.equal(await deliver(base, receipt, 'invalid'), 401);
      assert.equal(await deliver(base, { ...receipt, amount: receipt.amount + 1 }, secret), 409);
      assert.equal(await deliver(base, { ...receipt, provider_tx_id: 'prov-op3-v1' }, secret), 409);
      assert.deepEqual(await inspect(restored), before);

      const results = await Promise.all(Array.from({ length: 6 }, () => deliver(base, receipt, secret)));
      assert.equal(results.filter(value => value === 'EVENT_PROCESSED').length, 1);
      assert.equal(results.filter(value => value === 'ALREADY_PROCESSED').length, 5);
      assert.deepEqual(missingEvents(settled, await inspect(restored)), []);
      assert.equal(await deliver(base, receipt, secret), 'ALREADY_PROCESSED');
    });
    assert.deepEqual(await inspect(restored), settled);
    assert.deepEqual(await inspect(candidate), settled);
  });
}
