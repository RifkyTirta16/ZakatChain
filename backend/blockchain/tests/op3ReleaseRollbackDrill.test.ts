import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { initDb } from '../models/db.js';
import { refreshUploadDirectory } from '../middleware/upload.js';
import { createCoordinatedSnapshot, readInventory, restoreCoordinatedSnapshot, sha256File } from './op3Snapshot.js';
import {
  restoreEnv, seedReleaseBaseline, snapshotEnv, startHealthyRpcStub, startLoopbackHttpApp,
} from './op3Fixture.js';

const CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const DB1_RTO_TARGET_MS = 15 * 60 * 1000;

test('op3: isolated release upgrade, concurrent load-smoke, idempotent webhook replay, and controlled rollback without duplicating records, proofs, or on-chain hashes', async t => {
  const saved = snapshotEnv();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zakat-op3-drill-'));
  const liveDbPath = path.join(dir, 'live.sqlite');
  const liveUploadDir = path.join(dir, 'live-uploads');
  const snapshotDir = path.join(dir, 'snapshots');
  await mkdir(liveUploadDir, { recursive: true });

  const jwtSecret = crypto.randomBytes(24).toString('hex');
  const authKey = crypto.randomBytes(32).toString('hex');
  const webhookSecret = crypto.randomBytes(24).toString('hex');
  const rpc = await startHealthyRpcStub();

  try {
    // Phase 1: Baseline v1 + coordinated pre-release snapshot.
    await seedReleaseBaseline(liveDbPath, liveUploadDir);
    const snapshotV1 = await createCoordinatedSnapshot('v1', liveDbPath, liveUploadDir, snapshotDir, authKey);
    assert.equal(snapshotV1.campaignBalance, 500000);
    assert.equal(snapshotV1.tableCounts.donations, 2);
    assert.equal(snapshotV1.tableCounts.payment_events, 1);
    assert.equal(snapshotV1.tableCounts.transactions, 1);
    assert.equal(snapshotV1.proofs.length, 1);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_PATH = liveDbPath;
    process.env.UPLOAD_DIR = liveUploadDir;
    process.env.JWT_SECRET = jwtSecret;
    process.env.AUTH_ENCRYPTION_KEY = authKey;
    process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
    process.env.PROOF_STORAGE_DRIVER = 'local';
    process.env.BLOCKCHAIN_RPC_URL = rpc.url;
    process.env.ZAKAT_CONTRACT_ADDRESS = CONTRACT_ADDRESS;
    process.env.BLOCKCHAIN_PRIVATE_KEY = '';
    refreshUploadDirectory();

    // Phase 2: Candidate v2 loopback server + 24 concurrent reads + 6 identical signed webhook replays.
    const serverV2 = await startLoopbackHttpApp();
    let candidateP95Ms = 0;
    try {
      const readyRes = await fetch(`${serverV2.base}/health/ready`);
      assert.equal(readyRes.status, 200);
      const readyBody = (await readyRes.json()) as { status: string; checks: Record<string, string> };
      assert.equal(readyBody.status, 'ready');
      assert.equal(readyBody.checks.blockchain, 'healthy');

      const webhookBody = JSON.stringify({
        donation_id: 2,
        status: 'SUCCESS',
        amount: 250000,
        provider_tx_id: 'prov-op3-v2-burst',
      });
      const webhookSig = crypto.createHmac('sha256', webhookSecret).update(webhookBody).digest('hex');

      const readPaths = [
        '/health',
        '/api/public/transparency',
        '/api/public/distributions',
        '/api/campaigns',
      ];
      const latencies: number[] = [];
      const burstPromises: Array<Promise<{ kind: string; status: number }>> = [];

      for (let i = 0; i < 24; i += 1) {
        const target = readPaths[i % readPaths.length] ?? '/health/ready';
        burstPromises.push(
          (async () => {
            const t0 = performance.now();
            const res = await fetch(`${serverV2.base}${target}`);
            await res.text();
            latencies.push(performance.now() - t0);
            return { kind: target, status: res.status };
          })()
        );
      }

      for (let i = 0; i < 6; i += 1) {
        burstPromises.push(
          (async () => {
            const t0 = performance.now();
            const res = await fetch(`${serverV2.base}/api/payments/webhook`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-payment-signature': webhookSig,
              },
              body: webhookBody,
            });
            await res.text();
            latencies.push(performance.now() - t0);
            return { kind: 'webhook', status: res.status };
          })()
        );
      }

      const results = await Promise.all(burstPromises);
      const serverErrors = results.filter((r) => r.status >= 500);
      assert.equal(serverErrors.length, 0, `Load-smoke produced 5xx responses: ${JSON.stringify(serverErrors)}`);
      for (const r of results) {
        assert.equal(r.status, 200, `Expected 200 for ${r.kind}, got ${r.status}`);
      }
      latencies.sort((a, b) => a - b);
      candidateP95Ms = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;
      assert.ok(candidateP95Ms < 30_000, `Candidate p95 latency too high: ${candidateP95Ms.toFixed(1)} ms`);
      assert.equal((await fetch(`${serverV2.base}/health/ready`)).status, 200);
    } finally {
      await serverV2.stop();
    }

    // Verify v2 settled donation 2 EXACTLY ONCE despite 6 concurrent identical webhook callbacks.
    const dbAfterV2 = await initDb(liveDbPath);
    try {
      const afterV2 = await readInventory(dbAfterV2);
      assert.equal(afterV2.campaignBalance, 750000, 'Concurrent webhook burst must credit campaign balance exactly once');
      assert.equal(afterV2.tableCounts.payment_events, 2, 'Concurrent webhook burst must insert exactly 1 new payment_event');
      assert.equal(afterV2.tableCounts.donations, 2);
      assert.equal(afterV2.tableCounts.transactions, 1);
    } finally {
      await dbAfterV2.close();
    }

    // Phase 3: Controlled rollback to coordinated v1 snapshot + verify exact zero-duplication parity & RTO.
    const rollbackStart = performance.now();
    const originalDigest = sha256File(liveDbPath);
    const restored = await restoreCoordinatedSnapshot(snapshotV1, dir, authKey);
    assert.notEqual(restored.dbPath, liveDbPath);
    assert.equal(sha256File(liveDbPath), originalDigest);
    process.env.DATABASE_PATH = restored.dbPath;
    process.env.UPLOAD_DIR = restored.uploadDir;
    refreshUploadDirectory();

    const serverV1 = await startLoopbackHttpApp(true);
    try {
      assert.equal((await fetch(`${serverV1.base}/health/ready`)).status, 200);
      const rollbackDurationMs = performance.now() - rollbackStart;
      t.diagnostic(`Rollback to ready: ${rollbackDurationMs.toFixed(1)} ms, mixed p95: ${candidateP95Ms.toFixed(1)} ms`);
      assert.ok(
        rollbackDurationMs < DB1_RTO_TARGET_MS,
        `Rollback exceeded DB1 RTO target (${rollbackDurationMs.toFixed(1)} ms)`
      );
      assert.equal((await fetch(`${serverV1.base}/health`)).status, 200);
      assert.equal((await fetch(`${serverV1.base}/api/public/distributions`)).status, 200);
    } finally {
      await serverV1.stop();
    }

    const dbAfterRollback = await initDb(restored.dbPath);
    try {
      const afterRollback = await readInventory(dbAfterRollback);
      assert.deepEqual(afterRollback.tableCounts, snapshotV1.tableCounts);
      assert.equal(afterRollback.campaignBalance, snapshotV1.campaignBalance);
      assert.deepEqual(afterRollback.confirmedTxHashes, snapshotV1.confirmedTxHashes);
      const restoredFiles = (await readdir(restored.uploadDir)).filter((f) => !f.startsWith('.')).sort();
      assert.deepEqual(restoredFiles, snapshotV1.proofs.map((p) => p.filename));
      for (const entry of snapshotV1.proofs) {
        assert.equal(sha256File(path.join(restored.uploadDir, entry.filename)), entry.sha256);
      }
      assert.ok(candidateP95Ms >= 0);
      assert.ok(snapshotV1.backupDurationMs >= 0);
    } finally {
      await dbAfterRollback.close();
    }
  } finally {
    await rpc.close();
    restoreEnv(saved);
    await rm(dir, { recursive: true, force: true });
  }
});

test('op3: pre-cutover readiness gate fails closed on incomplete config and rollback rejects corrupted snapshot proofs', async () => {
  const saved = snapshotEnv();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zakat-op3-gate-'));
  const liveDbPath = path.join(dir, 'gate.sqlite');
  const liveUploadDir = path.join(dir, 'uploads');
  const snapshotDir = path.join(dir, 'snapshots');
  await mkdir(liveUploadDir, { recursive: true });

  const authKey = crypto.randomBytes(32).toString('hex');
  try {
    await seedReleaseBaseline(liveDbPath, liveUploadDir);
    const snapshot = await createCoordinatedSnapshot('v1-gate', liveDbPath, liveUploadDir, snapshotDir, authKey);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_PATH = liveDbPath;
    process.env.UPLOAD_DIR = liveUploadDir;
    process.env.JWT_SECRET = '';
    process.env.AUTH_ENCRYPTION_KEY = authKey;
    process.env.PROOF_STORAGE_DRIVER = 'supabase';
    process.env.SUPABASE_URL = '';
    process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
    refreshUploadDirectory();

    const badServer = await startLoopbackHttpApp();
    try {
      assert.equal((await fetch(`${badServer.base}/health`)).status, 200);
      const readyRes = await fetch(`${badServer.base}/health/ready`);
      assert.equal(readyRes.status, 503);
      const body = (await readyRes.json()) as { ready: boolean; checks: Record<string, string> };
      assert.equal(body.ready, false);
      assert.equal(body.checks.config, 'incomplete');
      assert.equal(body.checks.storage, 'misconfigured');
    } finally {
      await badServer.stop();
    }

    const firstProof = snapshot.proofs[0];
    assert.ok(firstProof, 'Expected baseline proof entry in snapshot');
    const proofInSnapshot = path.join(snapshot.proofsDir, firstProof.filename);
    fs.appendFileSync(proofInSnapshot, Buffer.from([0xff]));
    await assert.rejects(
      () => restoreCoordinatedSnapshot(snapshot, dir, authKey),
      /proof checksum/
    );
  } finally {
    restoreEnv(saved);
    await rm(dir, { recursive: true, force: true });
  }
});

const failures = [
  ['wrong key', /snapshot key mismatch/],
  ['missing proof', /missing snapshot proof/],
  ['incomplete manifest', /snapshot proof does not match database/],
  ['corrupted database', /snapshot database checksum/],
  ['missing database', /ENOENT/],
  ['invalid foreign key', /snapshot foreign key violation/],
] as const;

for (const [scenario, reason] of failures) {
  test('op3: preserve candidate and reject ' + scenario, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'zakat-op3-refusal-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, 'candidate.sqlite');
    const uploads = path.join(dir, 'uploads');
    await mkdir(uploads);
    const key = crypto.randomBytes(32).toString('hex');
    await seedReleaseBaseline(dbPath, uploads);
    const snapshot = await createCoordinatedSnapshot('v1', dbPath, uploads, path.join(dir, 'backup'), key);
    const file = snapshot.proofs[0]?.filename;
    assert.ok(file);
    const before = [sha256File(dbPath), sha256File(path.join(uploads, file))];
    const restoreKey = scenario === 'wrong key' ? crypto.randomBytes(32).toString('hex') : key;
    if (scenario === 'missing proof') await rm(path.join(snapshot.proofsDir, file));
    if (scenario === 'incomplete manifest') snapshot.proofs = [];
    if (scenario === 'corrupted database') fs.truncateSync(snapshot.dbBackupPath, 64);
    if (scenario === 'missing database') await rm(snapshot.dbBackupPath);
    if (scenario === 'invalid foreign key') {
      const db = await initDb(snapshot.dbBackupPath);
      try {
        await db.exec('PRAGMA foreign_keys = OFF');
        await db.exec('CREATE TABLE op3_orphan (parent_id INTEGER REFERENCES campaigns(id))');
        await db.run('INSERT INTO op3_orphan (parent_id) VALUES (?)', [999]);
      } finally {
        await db.close();
      }
      snapshot.dbDigest = sha256File(snapshot.dbBackupPath);
    }

    await assert.rejects(restoreCoordinatedSnapshot(snapshot, dir, restoreKey), reason);
    assert.deepEqual([sha256File(dbPath), sha256File(path.join(uploads, file))], before);
    assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('restored-')), []);
  });
}
