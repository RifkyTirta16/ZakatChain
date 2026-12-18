import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { initDb } from '../models/db.js';
import { refreshUploadDirectory } from '../middleware/upload.js';

const BLOCKCHAIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = path.resolve(BLOCKCHAIN_DIR, '..');
const CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

async function startHealthyRpcStub() {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const items = Array.isArray(raw) ? raw : [raw];
      const replies = items.map((call: { id: number; method: string }) => {
        if (call.method === 'eth_chainId') return { jsonrpc: '2.0', id: call.id, result: '0x7a69' };
        if (call.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: call.id, result: '0x5' };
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

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', () => resolve()));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

test('op2: /health distinguishes liveness from /health/ready across config, storage, DB, and RPC states without leaking PII or secrets', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zakat-op2-ready-'));
  const dbPath = path.join(dir, 'op2.sqlite');
  const uploadDir = path.join(dir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_PATH: process.env.DATABASE_PATH,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    JWT_SECRET: process.env.JWT_SECRET,
    AUTH_ENCRYPTION_KEY: process.env.AUTH_ENCRYPTION_KEY,
    PROOF_STORAGE_DRIVER: process.env.PROOF_STORAGE_DRIVER,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_STORAGE_SECRET_KEY: process.env.SUPABASE_STORAGE_SECRET_KEY,
    SUPABASE_PROOF_BUCKET: process.env.SUPABASE_PROOF_BUCKET,
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    ZAKAT_CONTRACT_ADDRESS: process.env.ZAKAT_CONTRACT_ADDRESS,
    CORS_ORIGIN: process.env.CORS_ORIGIN,
  };

  const secretJwt = 'super-secret-jwt-value-op2';
  const secretEnc = crypto.randomBytes(32).toString('hex');

  try {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_PATH = dbPath;
    process.env.UPLOAD_DIR = uploadDir;
    process.env.JWT_SECRET = secretJwt;
    process.env.AUTH_ENCRYPTION_KEY = secretEnc;
    process.env.PROOF_STORAGE_DRIVER = 'local';
    process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
    process.env.ZAKAT_CONTRACT_ADDRESS = CONTRACT_ADDRESS;
    refreshUploadDirectory();

    const db = await initDb(dbPath);
    await db.run(
      `INSERT INTO transactions (amount, donor_name, recipient_name, category, region, proof_status, blockchain_status)
       VALUES (500000, 'Rahasia Donatur OP2', 'Rahasia Mustahik OP2', 'Konsumsi', 'Jawa Barat', 'APPROVED', 'PENDING_BLOCKCHAIN')`
    );
    await db.close();

    const { app, resetDbForTests } = await import('../index.js');
    await resetDbForTests();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Liveness always 200 with Cache-Control: no-store and exact backward-compatible payload.
      const live = await fetch(`${base}/health`);
      assert.equal(live.status, 200);
      assert.equal(live.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await live.json(), { status: 'ok' });

      // 2. DB + config + storage valid, RPC unreachable -> 200 degraded (ready=true), pending queue count reported, 0 PII/secrets.
      const degraded = await fetch(`${base}/health/ready`);
      assert.equal(degraded.status, 200);
      const degradedText = await degraded.text();
      assert.equal(degradedText.includes(secretJwt), false);
      assert.equal(degradedText.includes(secretEnc), false);
      assert.equal(degradedText.includes('Rahasia'), false);
      assert.equal(degradedText.includes(dbPath), false);
      const degradedBody = JSON.parse(degradedText) as {
        status: string;
        ready: boolean;
        checks: Record<string, string>;
        queues: { pendingBlockchain: number };
      };
      assert.equal(degradedBody.status, 'degraded');
      assert.equal(degradedBody.ready, true);
      assert.equal(degradedBody.checks.database, 'ok');
      assert.equal(degradedBody.checks.config, 'ok');
      assert.equal(degradedBody.checks.storage, 'ok');
      assert.equal(degradedBody.checks.blockchain, 'degraded');
      assert.equal(degradedBody.queues.pendingBlockchain, 1);

      // 3. Healthy simulated RPC -> 200 ready.
      const rpc = await startHealthyRpcStub();
      try {
        process.env.BLOCKCHAIN_RPC_URL = rpc.url;
        const ready = await fetch(`${base}/health/ready`);
        assert.equal(ready.status, 200);
        const readyBody = (await ready.json()) as { status: string; checks: Record<string, string> };
        assert.equal(readyBody.status, 'ready');
        assert.equal(readyBody.checks.blockchain, 'healthy');
      } finally {
        await rpc.close();
      }
      process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';

      // 4. Incomplete core config -> /health still 200 (alive), /health/ready returns 503 not_ready.
      process.env.JWT_SECRET = '';
      const badConfig = await fetch(`${base}/health/ready`);
      assert.equal(badConfig.status, 503);
      const badConfigBody = (await badConfig.json()) as { status: string; ready: boolean; checks: Record<string, string> };
      assert.equal(badConfigBody.status, 'not_ready');
      assert.equal(badConfigBody.ready, false);
      assert.equal(badConfigBody.checks.config, 'incomplete');
      assert.equal((await fetch(`${base}/health`)).status, 200);
      process.env.JWT_SECRET = secretJwt;

      // 5. Misconfigured Supabase storage driver -> 503 not_ready.
      process.env.PROOF_STORAGE_DRIVER = 'supabase';
      process.env.SUPABASE_URL = '';
      const badStorage = await fetch(`${base}/health/ready`);
      assert.equal(badStorage.status, 503);
      const badStorageBody = (await badStorage.json()) as { checks: Record<string, string> };
      assert.equal(badStorageBody.checks.storage, 'misconfigured');
      process.env.PROOF_STORAGE_DRIVER = 'local';

      // 6. Simulated DB unavailability -> 503 not_ready, /health still 200.
      await resetDbForTests();
      process.env.DATABASE_PATH = path.join(dir, 'missing-parent', 'nested', 'cannot-open.sqlite');
      const dbDown = await fetch(`${base}/health/ready`);
      assert.equal(dbDown.status, 503);
      const dbDownBody = (await dbDown.json()) as { status: string; checks: Record<string, string> };
      assert.equal(dbDownBody.status, 'not_ready');
      assert.equal(dbDownBody.checks.database, 'unavailable');
      assert.equal((await fetch(`${base}/health`)).status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await resetDbForTests();
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    refreshUploadDirectory();
    await rm(dir, { recursive: true, force: true });
  }
});

test('op2: server binds loopback 127.0.0.1 by default, shuts down cleanly on SIGTERM, and recovers ready after restart', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zakat-op2-restart-'));
  const dbPath = path.join(dir, 'restart.sqlite');
  const uploadDir = path.join(dir, 'uploads');
  const envFile = path.join(dir, '.env');
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(
    envFile,
    [
      'NODE_ENV=development',
      `DATABASE_PATH=${dbPath}`,
      `UPLOAD_DIR=${uploadDir}`,
      `JWT_SECRET=${crypto.randomBytes(24).toString('hex')}`,
      `AUTH_ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`,
      'PROOF_STORAGE_DRIVER=local',
      'BLOCKCHAIN_RPC_URL=http://127.0.0.1:1',
      'BLOCKCHAIN_PRIVATE_KEY=',
    ].join('\n')
  );

  const bootOnce = async (port: number) => {
    const cleanEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (['NODE_ENV', 'DATABASE_PATH', 'UPLOAD_DIR', 'ENV_FILE', 'HOST', 'PORT', 'JWT_SECRET', 'AUTH_ENCRYPTION_KEY'].includes(k)) continue;
      cleanEnv[k] = v;
    }
    cleanEnv.ENV_FILE = envFile;
    cleanEnv.PORT = String(port);

    const child = spawn(process.execPath, ['--import', 'tsx', path.join(BLOCKCHAIN_DIR, 'index.ts')], {
      cwd: BACKEND_DIR,
      env: cleanEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', (d) => { logs += d.toString(); });
    child.stderr.on('data', (d) => { logs += d.toString(); });

    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Server exited early (${child.exitCode}): ${logs}`);
      try {
        const res = await fetch(`${base}/health/ready`);
        if (res.status === 200) return { child, base, getLogs: () => logs };
      } catch {
        // Wait for startup.
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    child.kill('SIGKILL');
    throw new Error(`Timed out waiting for readiness: ${logs}`);
  };

  try {
    const port1 = await freePort();
    const run1 = await bootOnce(port1);
    assert.match(run1.getLogs(), /http:\/\/127\.0\.0\.1:/);

    const exitCode = await new Promise<number | null>((resolve) => {
      run1.child.once('exit', (code) => resolve(code));
      run1.child.kill('SIGTERM');
    });
    assert.equal(exitCode, 0, 'SIGTERM must trigger clean graceful shutdown (exit 0)');

    // Restart against the same SQLite DB and verify immediate readiness.
    const port2 = await freePort();
    const run2 = await bootOnce(port2);
    try {
      const readyAfterRestart = await fetch(`${run2.base}/health/ready`);
      assert.equal(readyAfterRestart.status, 200);
      const body = (await readyAfterRestart.json()) as { ready: boolean; checks: Record<string, string> };
      assert.equal(body.ready, true);
      assert.equal(body.checks.database, 'ok');
    } finally {
      await new Promise<void>((resolve) => {
        run2.child.once('exit', () => resolve());
        run2.child.kill('SIGTERM');
      });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
