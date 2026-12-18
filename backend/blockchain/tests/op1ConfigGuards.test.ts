import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { initDb } from '../models/db.js';
import {
  isLoopbackRpcUrl,
  isValidContractAddress,
  loadBackendEnv,
  validateNonProductionTarget,
  validatePovertyTarget,
} from '../utils/runtimeEnv.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const TSX_IMPORT_URL = pathToFileURL(require.resolve('tsx')).href;
const BLOCKCHAIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = path.resolve(BLOCKCHAIN_DIR, '..');
const VALID_CONTRACT = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(
  scriptName: string,
  args: string[],
  envOverrides: Record<string, string | undefined>,
  cwd = BACKEND_DIR
): Promise<CliResult> {
  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if ([
      'NODE_ENV', 'DATABASE_PATH', 'UPLOAD_DIR', 'ENV_FILE',
      'BLOCKCHAIN_RPC_URL', 'ZAKAT_CONTRACT_ADDRESS', 'BLOCKCHAIN_PRIVATE_KEY',
      'ALLOW_LOCAL_CHAIN_REPLAY', 'PROOF_STORAGE_DRIVER', 'DOKU_BASE_URL',
      'JWT_SECRET', 'AUTH_ENCRYPTION_KEY', 'PORT', 'DEMO_PASSWORD',
    ].includes(k)) {
      continue;
    }
    cleanEnv[k] = v;
  }
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete cleanEnv[k];
    else cleanEnv[k] = v;
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['--import', TSX_IMPORT_URL, path.join(BLOCKCHAIN_DIR, scriptName), ...args],
      { cwd, env: cleanEnv, timeout: 25_000 }
    );
    return { code: 0, stdout, stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

async function startRpcTrap(chainIdHex = '0x7a69') {
  const methods: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method?: string };
        methods.push(body.method ?? 'unknown');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (body.method === 'eth_chainId') {
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result: chainIdHex }));
          return;
        }
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result: '0x' }));
      } catch {
        res.writeHead(400).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    methods,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startRealApiProcess(envOverrides: Record<string, string>) {
  const probe = http.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));

  const cleanEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if ([
      'NODE_ENV', 'DATABASE_PATH', 'UPLOAD_DIR', 'ENV_FILE',
      'BLOCKCHAIN_RPC_URL', 'ZAKAT_CONTRACT_ADDRESS', 'BLOCKCHAIN_PRIVATE_KEY',
      'PROOF_STORAGE_DRIVER', 'DOKU_BASE_URL', 'JWT_SECRET', 'AUTH_ENCRYPTION_KEY',
      'PORT', 'CORS_ORIGIN', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY',
    ].includes(k)) {
      continue;
    }
    cleanEnv[k] = v;
  }
  Object.assign(cleanEnv, envOverrides, { PORT: String(port) });

  const child = spawn(
    process.execPath,
    ['--import', 'tsx', path.join(BLOCKCHAIN_DIR, 'index.ts')],
    { cwd: BACKEND_DIR, env: cleanEnv, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API process exited early (${child.exitCode}): ${logs}`);
    }
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // Wait for Express to listen.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!ready) {
    child.kill('SIGTERM');
    throw new Error(`Timed out waiting for API server: ${logs}`);
  }

  return {
    base,
    close: async () => {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise<void>((resolve) => {
          child.once('exit', () => resolve());
          setTimeout(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
            resolve();
          }, 3000);
        });
      }
    },
  };
}

test('op1: runtimeEnv validators reject production, ambiguous env, non-loopback RPC, and missing opt-in', () => {
  assert.equal(isLoopbackRpcUrl('http://127.0.0.1:8545'), true);
  assert.equal(isLoopbackRpcUrl('http://localhost:8545'), true);
  assert.equal(isLoopbackRpcUrl('https://sepolia.infura.io/v3/abc'), false);
  assert.equal(isValidContractAddress(VALID_CONTRACT), true);
  assert.equal(isValidContractAddress('0x1234'), false);

  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    DOKU_BASE_URL: process.env.DOKU_BASE_URL,
    PROOF_STORAGE_DRIVER: process.env.PROOF_STORAGE_DRIVER,
  };
  try {
    process.env.NODE_ENV = 'staging';
    const ambiguous = validateNonProductionTarget({ tool: 'SEED DEMO', dbPath: '/tmp/test.sqlite' });
    assert.equal(ambiguous.ok, false);

    process.env.NODE_ENV = 'development';
    const prodPath = validateNonProductionTarget({ tool: 'SEED DEMO', dbPath: '/var/data/production.sqlite' });
    assert.equal(prodPath.ok, false);

    const conflict = validateNonProductionTarget({
      tool: 'SEED DEMO',
      dbPath: '/tmp/dev.sqlite',
      envFileNodeEnv: 'production',
    });
    assert.equal(conflict.ok, false);

    process.env.DOKU_BASE_URL = 'https://api.doku.com';
    const liveDoku = validateNonProductionTarget({ tool: 'SEED DEMO', dbPath: '/tmp/dev.sqlite' });
    assert.equal(liveDoku.ok, false);
    delete process.env.DOKU_BASE_URL;

    process.env.PROOF_STORAGE_DRIVER = 'supabase';
    const remoteProof = validateNonProductionTarget({
      tool: 'SEED DEMO',
      dbPath: '/tmp/dev.sqlite',
      forbidRemoteProofDriver: true,
    });
    assert.equal(remoteProof.ok, false);
    delete process.env.PROOF_STORAGE_DRIVER;

    const missingReplayOptIn = validateNonProductionTarget({
      tool: 'SYNC LOCAL CHAIN',
      dbPath: '/tmp/dev.sqlite',
      requireExplicitReplayOptIn: true,
      replayOptIn: false,
      rpcRequested: true,
      rpcUrl: 'http://127.0.0.1:8545',
      contractAddress: VALID_CONTRACT,
    });
    assert.equal(missingReplayOptIn.ok, false);

    process.env.NODE_ENV = 'production';
    const prodPovertyNoConfirm = validatePovertyTarget({
      dbPath: '/tmp/db.sqlite',
      explicitDb: true,
      confirmProduction: false,
    });
    assert.equal(prodPovertyNoConfirm.ok, false);

    const prodPovertyConfirmed = validatePovertyTarget({
      dbPath: '/tmp/db.sqlite',
      explicitDb: true,
      confirmProduction: true,
    });
    assert.equal(prodPovertyConfirmed.ok, true);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('op1: loadBackendEnv resolves relative dotenv paths against env file dir and rejects missing explicit env file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'op1-env-'));
  const envFile = path.join(dir, 'custom.env');
  fs.writeFileSync(envFile, 'DATABASE_PATH=./nested/data.sqlite\nUPLOAD_DIR=./nested/uploads\n');

  const prev = {
    DATABASE_PATH: process.env.DATABASE_PATH,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    ENV_FILE: process.env.ENV_FILE,
  };
  try {
    delete process.env.DATABASE_PATH;
    delete process.env.UPLOAD_DIR;
    delete process.env.ENV_FILE;

    const res = loadBackendEnv({ envFile });
    assert.equal(res.loaded, true);
    assert.equal(process.env.DATABASE_PATH, path.join(dir, 'nested', 'data.sqlite'));
    assert.equal(process.env.UPLOAD_DIR, path.join(dir, 'nested', 'uploads'));

    assert.throws(() => loadBackendEnv({ envFile: path.join(dir, 'missing.env') }), /tidak ditemukan/);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('op1: production guards evaluate AFTER dotenv and block demo, replay, and unconfirmed poverty writes', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'op1-prod-sim-'));
  const trap = await startRpcTrap();
  try {
    const prodEnv = path.join(dir, 'prod.env');
    const dbPath = path.join(dir, 'target.sqlite');
    const uploadDir = path.join(dir, 'uploads');
    fs.writeFileSync(
      prodEnv,
      [
        'NODE_ENV=production',
        `DATABASE_PATH=${dbPath}`,
        `UPLOAD_DIR=${uploadDir}`,
        `BLOCKCHAIN_RPC_URL=${trap.url}`,
        `ZAKAT_CONTRACT_ADDRESS=${VALID_CONTRACT}`,
      ].join('\n')
    );

    // 1. seed_demo must reject NODE_ENV=production from .env even when process NODE_ENV is unset.
    const demoFromDotenv = await runCli('seed_demo.ts', ['--env-file', prodEnv], {});
    assert.notEqual(demoFromDotenv.code, 0);
    assert.match(demoFromDotenv.stderr, /Ditolak/i);
    assert.equal(fs.existsSync(dbPath), false, 'must not create SQLite when rejected');
    assert.equal(fs.existsSync(uploadDir), false, 'must not create uploads dir when rejected');

    // 2. seed_demo must reject conflicting process NODE_ENV=development vs dotenv NODE_ENV=production.
    const demoConflict = await runCli('seed_demo.ts', ['--env-file', prodEnv], { NODE_ENV: 'development' });
    assert.notEqual(demoConflict.code, 0);
    assert.match(demoConflict.stderr, /konflik|produksi/i);

    // 3. sync_local_chain must reject NODE_ENV=production from .env even with opt-in flag.
    const syncProd = await runCli('sync_local_chain.ts', ['--env-file', prodEnv, '--confirm-local-replay'], {});
    assert.notEqual(syncProd.code, 0);
    assert.match(syncProd.stderr, /Ditolak/i);

    // 4. seed_poverty must reject NODE_ENV=production from .env without --confirm-production.
    const povertyProd = await runCli('seed_poverty.ts', ['--env-file', prodEnv], {});
    assert.notEqual(povertyProd.code, 0);
    assert.match(povertyProd.stderr, /confirm-production/i);
    assert.equal(fs.existsSync(dbPath), false);

    // 5. Verify zero RPC traffic was ever sent by any rejected run.
    assert.equal(trap.methods.length, 0);
  } finally {
    await trap.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('op1: no implicit RPC connections for seed_demo or sync_local_chain; chainId guard rejects non-31337', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'op1-rpc-guard-'));
  const trapLocal = await startRpcTrap('0x7a69');
  const trapSepolia = await startRpcTrap('0xaa36a7'); // 11155111
  try {
    const envFile = path.join(dir, 'dev.env');
    const dbPath = path.join(dir, 'demo.sqlite');
    const uploadDir = path.join(dir, 'uploads');
    fs.writeFileSync(
      envFile,
      [
        'NODE_ENV=development',
        `DATABASE_PATH=${dbPath}`,
        `UPLOAD_DIR=${uploadDir}`,
        `BLOCKCHAIN_RPC_URL=${trapLocal.url}`,
        `ZAKAT_CONTRACT_ADDRESS=${VALID_CONTRACT}`,
      ].join('\n')
    );

    // 1. sync_local_chain without explicit opt-in refuses BEFORE contacting RPC.
    const syncNoOptIn = await runCli('sync_local_chain.ts', ['--env-file', envFile], {});
    assert.notEqual(syncNoOptIn.code, 0);
    assert.match(syncNoOptIn.stderr, /confirm-local-replay/i);
    assert.equal(trapLocal.methods.length, 0);

    // 2. sync_local_chain with opt-in + --dry-run validates without contacting RPC.
    const syncDryRun = await runCli('sync_local_chain.ts', ['--env-file', envFile, '--confirm-local-replay', '--dry-run'], {});
    assert.equal(syncDryRun.code, 0, syncDryRun.stderr);
    assert.match(syncDryRun.stdout, /DRY-RUN/);
    assert.equal(trapLocal.methods.length, 0);

    // 3. sync_local_chain rejects remote RPC URL before contacting network.
    const syncRemote = await runCli(
      'sync_local_chain.ts',
      ['--env-file', envFile, '--confirm-local-replay', '--rpc-url', 'https://sepolia.example.invalid'],
      {}
    );
    assert.notEqual(syncRemote.code, 0);
    assert.match(syncRemote.stderr, /bukan localhost/i);

    // 4. seed_demo default run must NEVER contact RPC even when BLOCKCHAIN_RPC_URL is configured.
    const demoDefault = await runCli('seed_demo.ts', ['--env-file', envFile], {});
    assert.equal(demoDefault.code, 0, demoDefault.stderr);
    assert.equal(trapLocal.methods.length, 0, 'seed_demo default must not contact RPC');
    assert.equal(fs.existsSync(path.join(uploadDir, 'demo-proof-konsumsi.png')), true);

    // 5. seed_demo with explicit --anchor-local-chain pointing at non-31337 localhost tunnel must reject cleanly.
    const db2 = path.join(dir, 'demo-sepolia.sqlite');
    const uploads2 = path.join(dir, 'uploads-sepolia');
    const demoWrongChain = await runCli(
      'seed_demo.ts',
      [
        '--env-file', envFile,
        '--db', db2,
        '--upload-dir', uploads2,
        '--anchor-local-chain',
        '--rpc-url', trapSepolia.url,
        '--contract', VALID_CONTRACT,
      ],
      {}
    );
    assert.notEqual(demoWrongChain.code, 0);
    assert.match(demoWrongChain.stderr, /chainId 31337/i);
    assert.equal(trapSepolia.methods.includes('eth_sendRawTransaction'), false);
  } finally {
    await trapLocal.close();
    await trapSepolia.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('op1: API, upload, and CLI resolve identical paths across two isolated temporary locations (dotenv vs process env)', async () => {
  const locA = await mkdtemp(path.join(os.tmpdir(), 'op1-loc-a-'));
  const locB = await mkdtemp(path.join(os.tmpdir(), 'op1-loc-b-'));
  const jwtSecret = crypto.randomBytes(24).toString('hex');
  const encKey = crypto.randomBytes(32).toString('hex');
  const demoPass = 'DemoPass1234';

  try {
    // Location A: configured strictly through a dotenv file with RELATIVE paths (from a different cwd).
    const envA = path.join(locA, '.env');
    fs.writeFileSync(
      envA,
      [
        'NODE_ENV=development',
        'DATABASE_PATH=./db-a.sqlite',
        'UPLOAD_DIR=./uploads-a',
        `JWT_SECRET=${jwtSecret}`,
        `AUTH_ENCRYPTION_KEY=${encKey}`,
        'BLOCKCHAIN_RPC_URL=http://127.0.0.1:1',
        'BLOCKCHAIN_PRIVATE_KEY=',
      ].join('\n')
    );

    const povertyA = await runCli('seed_poverty.ts', ['--env-file', envA], {}, os.tmpdir());
    assert.equal(povertyA.code, 0, povertyA.stderr);
    const dbAPath = path.join(locA, 'db-a.sqlite');
    assert.equal(fs.existsSync(dbAPath), true, 'seed_poverty should write to relative dotenv DB path');

    const demoA = await runCli('seed_demo.ts', ['--env-file', envA, '--with-users'], { DEMO_PASSWORD: demoPass }, os.tmpdir());
    assert.equal(demoA.code, 0, demoA.stderr);
    assert.equal(fs.existsSync(path.join(locA, 'uploads-a', 'demo-proof-konsumsi.png')), true);

    // Boot real API process pointing ONLY to ENV_FILE=envA and verify DB + protected /uploads consistency.
    const apiA = await startRealApiProcess({ ENV_FILE: envA });
    try {
      const pubA = await fetch(`${apiA.base}/api/public/transparency`);
      assert.equal(pubA.status, 200);
      const loginA = await fetch(`${apiA.base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo_amil', password: demoPass }),
      });
      assert.equal(loginA.status, 200);
      const cookieA = loginA.headers.getSetCookie().find((c) => c.startsWith('zakat_session='))?.split(';')[0] ?? '';
      assert.ok(cookieA.startsWith('zakat_session='));

      const proofA = await fetch(`${apiA.base}/uploads/demo-proof-konsumsi.png`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(proofA.status, 200, 'API must read proof from dotenv UPLOAD_DIR loaded before upload.ts');
      const bytesA = Buffer.from(await proofA.arrayBuffer());
      assert.equal(bytesA[0], 0x89);
      assert.equal(bytesA[1], 0x50);
    } finally {
      await apiA.close();
    }

    // Location B: process env overrides envA cleanly.
    const dbBPath = path.join(locB, 'db-b.sqlite');
    const uploadsBPath = path.join(locB, 'uploads-b');
    const demoB = await runCli(
      'seed_demo.ts',
      ['--env-file', envA, '--with-users'],
      {
        DATABASE_PATH: dbBPath,
        UPLOAD_DIR: uploadsBPath,
        DEMO_PASSWORD: demoPass,
      },
      os.tmpdir()
    );
    assert.equal(demoB.code, 0, demoB.stderr);
    assert.equal(fs.existsSync(dbBPath), true);
    assert.equal(fs.existsSync(path.join(uploadsBPath, 'demo-proof-pendidikan.png')), true);

    const dbB = await initDb(dbBPath);
    try {
      const povCount = await dbB.get<{ total: number }>('SELECT COUNT(*) AS total FROM poverty_stats');
      const txCount = await dbB.get<{ total: number }>('SELECT COUNT(*) AS total FROM transactions');
      assert.equal(povCount?.total, 552);
      assert.equal(txCount?.total, 3);
    } finally {
      await dbB.close();
    }

    const apiB = await startRealApiProcess({
      ENV_FILE: envA,
      DATABASE_PATH: dbBPath,
      UPLOAD_DIR: uploadsBPath,
    });
    try {
      const loginB = await fetch(`${apiB.base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo_amil', password: demoPass }),
      });
      assert.equal(loginB.status, 200);
      const cookieB = loginB.headers.getSetCookie().find((c) => c.startsWith('zakat_session='))?.split(';')[0] ?? '';
      const proofB = await fetch(`${apiB.base}/uploads/demo-proof-pendidikan.png`, {
        headers: { Cookie: cookieB },
      });
      assert.equal(proofB.status, 200, 'API must respect process UPLOAD_DIR overriding dotenv');
    } finally {
      await apiB.close();
    }
  } finally {
    await rm(locA, { recursive: true, force: true });
    await rm(locB, { recursive: true, force: true });
  }
});
