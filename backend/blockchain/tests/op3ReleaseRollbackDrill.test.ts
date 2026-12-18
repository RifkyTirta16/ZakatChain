import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { initDb, type Database } from '../models/db.js';
import { refreshUploadDirectory } from '../middleware/upload.js';
import { createAuditSalt, hashNewRecord } from '../utils/recordIntegrity.js';

const CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const DB1_RTO_TARGET_MS = 15 * 60 * 1000;

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

const TRACKED_TABLES = [
  'campaigns',
  'donations',
  'payments',
  'payment_events',
  'transactions',
  'transaction_allocations',
  'audit_logs',
] as const;

const MANAGED_ENV_KEYS = [
  'NODE_ENV',
  'DATABASE_PATH',
  'UPLOAD_DIR',
  'JWT_SECRET',
  'AUTH_ENCRYPTION_KEY',
  'PAYMENT_WEBHOOK_SECRET',
  'PROOF_STORAGE_DRIVER',
  'SUPABASE_URL',
  'SUPABASE_STORAGE_SECRET_KEY',
  'SUPABASE_PROOF_BUCKET',
  'BLOCKCHAIN_RPC_URL',
  'ZAKAT_CONTRACT_ADDRESS',
  'BLOCKCHAIN_PRIVATE_KEY',
] as const;

interface ProofEntry {
  filename: string;
  sha256: string;
  size: number;
}

interface ReleaseSnapshot {
  version: string;
  dbBackupPath: string;
  proofsDir: string;
  keyFingerprint: string;
  tableCounts: Record<string, number>;
  campaignBalance: number;
  confirmedTxHashes: string[];
  proofs: ProofEntry[];
  backupDurationMs: number;
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function keyFingerprint(secret: string): string {
  return crypto.createHash('sha256').update(`zakatchain-op3-fp:${secret}`).digest('hex').slice(0, 16);
}

function snapshotEnv(): Record<string, string | undefined> {
  const saved: Record<string, string | undefined> = {};
  for (const key of MANAGED_ENV_KEYS) saved[key] = process.env[key];
  return saved;
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  refreshUploadDirectory();
}

async function startHealthyRpcStub() {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const calls = Array.isArray(raw) ? raw : [raw];
      const replies = calls.map((call: { id: number; method: string }) => {
        if (call.method === 'eth_chainId') return { jsonrpc: '2.0', id: call.id, result: '0x7a69' };
        if (call.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: call.id, result: '0x10' };
        if (call.method === 'eth_getCode') return { jsonrpc: '2.0', id: call.id, result: '0x60806040' };
        return { jsonrpc: '2.0', id: call.id, result: null };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(raw) ? replies : replies[0]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startLoopbackHttpApp() {
  const { app, resetDbForTests } = await import('../index.js');
  await resetDbForTests();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await resetDbForTests();
    },
  };
}

async function readInventory(db: Database) {
  const tableCounts: Record<string, number> = {};
  for (const table of TRACKED_TABLES) {
    const row = (await db.get(`SELECT COUNT(*) AS count FROM ${table}`)) as { count: number };
    tableCounts[table] = row.count;
  }
  const campaign = (await db.get('SELECT current_amount FROM campaigns WHERE id = 1')) as { current_amount: number };
  const confirmed = (await db.all(
    "SELECT tx_hash FROM transactions WHERE blockchain_status = 'CONFIRMED' ORDER BY id ASC"
  )) as Array<{ tx_hash: string }>;
  return {
    tableCounts,
    campaignBalance: campaign.current_amount,
    confirmedTxHashes: confirmed.map((r) => r.tx_hash),
  };
}

async function seedReleaseBaseline(dbPath: string, uploadDir: string): Promise<void> {
  const db = await initDb(dbPath);
  try {
    const passwordHash = await bcrypt.hash('ReleaseDrill#2026', 4);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_admin', ?, 'ADMIN')", [passwordHash]);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_amil', ?, 'AMIL')", [passwordHash]);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_donor', ?, 'USER')", [passwordHash]);

    await db.run(
      "INSERT INTO campaigns (title, description, target_amount, current_amount, status) VALUES ('Program Zakat OP3', 'Simulasi rilis terisolasi', 10000000, 500000, 'ACTIVE')"
    );
    await db.run(
      "INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (1, 3, 500000, 'OP3-SESS-V1', 'CONFIRMED')"
    );
    await db.run(
      "INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (1, 3, 250000, 'OP3-SESS-V2', 'PENDING')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status, provider_tx_id) VALUES ('OP3-SESS-V1', 'op3_donor', 500000, '1', 'CONFIRMED', 'prov-op3-v1')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status) VALUES ('OP3-SESS-V2', 'op3_donor', 250000, '1', 'PENDING')"
    );
    await db.run(
      "INSERT INTO payment_events (donation_id, provider_tx_id, event_type, payload) VALUES (1, 'prov-op3-v1', 'PAYMENT_CONFIRMED', '{\"v\":1}')"
    );

    const proofName = 'op3-baseline-proof.png';
    const proofPath = path.join(uploadDir, proofName);
    fs.writeFileSync(proofPath, PNG_BYTES);
    const fileHash = sha256File(proofPath);
    const auditSalt = createAuditSalt();
    const createdAt = '2026-12-19 01:00:00';
    const txInsert = await db.run(
      `INSERT INTO transactions
        (amount, donor_name, recipient_name, category, region, timestamp, proof_url, file_hash, audit_salt,
         is_reconciled, tx_hash, blockchain_status, block_number, campaign_id, proof_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'CONFIRMED', 16, 1, 'APPROVED')`,
      [
        200000,
        'Program Zakat OP3',
        'Penerima Simulasi OP3',
        'Fakir',
        'Jawa Barat',
        createdAt,
        `/uploads/${proofName}`,
        fileHash,
        auditSalt,
        '0x' + 'ab'.repeat(32),
      ]
    );
    const txId = Number(txInsert.lastID);
    await db.run(
      "INSERT INTO transaction_allocations (transaction_id, region, amount) VALUES (?, 'Jawa Barat', 200000)",
      [txId]
    );
    const auditHash = await hashNewRecord(db, txId);
    await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [auditHash, txId]);
    await db.run(
      "INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, new_value) VALUES (1, 'RELEASE_BASELINE_SEED', 'transaction', ?, '{\"baseline\":\"v1\"}')",
      [txId]
    );
  } finally {
    await db.close();
  }
}

async function createCoordinatedSnapshot(
  version: string,
  dbPath: string,
  uploadDir: string,
  snapshotRoot: string,
  authKey: string
): Promise<ReleaseSnapshot> {
  const start = performance.now();
  await mkdir(snapshotRoot, { recursive: true });
  const dbBackupPath = path.join(snapshotRoot, `${version}.sqlite`);
  const proofsDir = path.join(snapshotRoot, `${version}-uploads`);
  await mkdir(proofsDir, { recursive: true });

  execFileSync('sqlite3', [dbPath, `.backup '${dbBackupPath.replace(/'/g, "''")}'`]);
  const files = (await readdir(uploadDir)).filter((f) => !f.startsWith('.')).sort();
  const proofs: ProofEntry[] = [];
  for (const filename of files) {
    const src = path.join(uploadDir, filename);
    const dst = path.join(proofsDir, filename);
    await copyFile(src, dst);
    proofs.push({ filename, sha256: sha256File(dst), size: fs.statSync(dst).size });
  }

  const db = await initDb(dbBackupPath);
  try {
    const inv = await readInventory(db);
    return {
      version,
      dbBackupPath,
      proofsDir,
      keyFingerprint: keyFingerprint(authKey),
      ...inv,
      proofs,
      backupDurationMs: performance.now() - start,
    };
  } finally {
    await db.close();
  }
}

function verifySnapshotManifest(snapshot: ReleaseSnapshot): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  for (const entry of snapshot.proofs) {
    const filePath = path.join(snapshot.proofsDir, entry.filename);
    if (!fs.existsSync(filePath)) {
      mismatches.push(`missing:${entry.filename}`);
      continue;
    }
    if (sha256File(filePath) !== entry.sha256) {
      mismatches.push(`checksum:${entry.filename}`);
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}

async function restoreCoordinatedSnapshot(
  snapshot: ReleaseSnapshot,
  targetDbPath: string,
  targetUploadDir: string
): Promise<void> {
  const check = verifySnapshotManifest(snapshot);
  if (!check.ok) {
    throw new Error(`Snapshot proof manifest verification failed: ${check.mismatches.join(', ')}`);
  }
  for (const suffix of ['', '-wal', '-shm']) {
    await rm(`${targetDbPath}${suffix}`, { force: true });
  }
  await rm(targetUploadDir, { recursive: true, force: true });
  await mkdir(targetUploadDir, { recursive: true });
  await copyFile(snapshot.dbBackupPath, targetDbPath);
  for (const entry of snapshot.proofs) {
    await copyFile(path.join(snapshot.proofsDir, entry.filename), path.join(targetUploadDir, entry.filename));
  }

  const db = await initDb(targetDbPath);
  try {
    const integrity = (await db.get('PRAGMA integrity_check')) as { integrity_check: string };
    assert.equal(integrity.integrity_check, 'ok');
    const fkIssues = await db.all('PRAGMA foreign_key_check');
    assert.equal(fkIssues.length, 0);
  } finally {
    await db.close();
  }
}

test('op3: isolated release upgrade, concurrent load-smoke, idempotent webhook replay, and controlled rollback without duplicating records, proofs, or on-chain hashes', async () => {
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
    await restoreCoordinatedSnapshot(snapshotV1, liveDbPath, liveUploadDir);

    const serverV1 = await startLoopbackHttpApp();
    const rollbackDurationMs = performance.now() - rollbackStart;
    try {
      assert.ok(
        rollbackDurationMs < DB1_RTO_TARGET_MS,
        `Rollback exceeded DB1 RTO target (${rollbackDurationMs.toFixed(1)} ms)`
      );
      assert.equal((await fetch(`${serverV1.base}/health`)).status, 200);
      assert.equal((await fetch(`${serverV1.base}/health/ready`)).status, 200);
      assert.equal((await fetch(`${serverV1.base}/api/public/distributions`)).status, 200);
    } finally {
      await serverV1.stop();
    }

    const dbAfterRollback = await initDb(liveDbPath);
    try {
      const afterRollback = await readInventory(dbAfterRollback);
      assert.deepEqual(afterRollback.tableCounts, snapshotV1.tableCounts);
      assert.equal(afterRollback.campaignBalance, snapshotV1.campaignBalance);
      assert.deepEqual(afterRollback.confirmedTxHashes, snapshotV1.confirmedTxHashes);
      const restoredFiles = (await readdir(liveUploadDir)).filter((f) => !f.startsWith('.')).sort();
      assert.deepEqual(restoredFiles, snapshotV1.proofs.map((p) => p.filename));
      for (const entry of snapshotV1.proofs) {
        assert.equal(sha256File(path.join(liveUploadDir, entry.filename)), entry.sha256);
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
      () => restoreCoordinatedSnapshot(snapshot, path.join(dir, 'target.sqlite'), path.join(dir, 'target-uploads')),
      /Snapshot proof manifest verification failed: checksum:/
    );
  } finally {
    restoreEnv(saved);
    await rm(dir, { recursive: true, force: true });
  }
});
