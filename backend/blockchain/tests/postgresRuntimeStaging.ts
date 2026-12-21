import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runtimeDatabaseConfig } from '../models/runtimeDatabase.js';
import { SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { client } from './postgresHttpCases.js';

const random = () => randomBytes(32).toString('hex');

function stagingEnvironment(root: string, write: boolean): NodeJS.ProcessEnv {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(!process.stdin.isTTY);
  const envFile = join(root, 'empty.env');
  writeFileSync(envFile, '');
  const env = {
    PATH: process.env.PATH, NODE_ENV: 'staging', HOST: '127.0.0.1', PORT: '0',
    ENV_FILE: envFile, DATABASE_DRIVER: 'postgres', ZC_PG_SCHEMA: write ? 'zc_db10' : 'zakatchain',
    ZC_PG_PROJECT_REF: process.env.ZC_PG_PROJECT_REF, ZC_PG_CA_FILE: process.env.ZC_PG_CA_FILE,
    ZC_PG_PASSWORD: readFileSync(0, 'utf8').trim(), BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:1',
    JWT_SECRET: random(), AUTH_ENCRYPTION_KEY: random(), PAYMENT_WEBHOOK_SECRET: random(),
    UPLOAD_DIR: root, PROOF_STORAGE_DRIVER: 'local', ALLOW_PUBLIC_REGISTRATION: String(write),
    CORS_ORIGIN: 'http://127.0.0.1:5173',
  };
  assert.equal(runtimeDatabaseConfig(env, { explicit: true, envFileNodeEnv: null }).driver, 'postgres');
  return env;
}

function expectWrongSchemaRejected(env: NodeJS.ProcessEnv) {
  const other = env.ZC_PG_SCHEMA === 'zakatchain' ? 'zc_db10' : 'zakatchain';
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'blockchain/index.ts'], {
    env: { ...env, ZC_PG_SCHEMA: other }, encoding: 'utf8', timeout: 25_000,
  });
  assert.equal(child.status, 1);
  assert.ok(child.stderr.includes('Staging database unavailable or unsafe') && !child.stdout.includes('Server running'));
  assert.ok(!child.stderr.includes(env.ZC_PG_PASSWORD!));
}

async function withServer<T>(env: NodeJS.ProcessEnv, run: (base: string) => Promise<T>) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'blockchain/index.ts'], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', part => { output += String(part); });
  child.stderr.on('data', part => { output += String(part); });
  const closed = once(child, 'close');
  try {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && child.exitCode === null) {
      const address = output.match(/Server running on (http:\/\/127\.0\.0\.1:\d+)\s/);
      if (address?.[1]) return await run(address[1]);
      await delay(100);
    }
    throw new Error('Startup failed');
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
    const [code] = await closed;
    clearTimeout(timer);
    assert.ok(![env.JWT_SECRET, env.ZC_PG_PASSWORD, env.AUTH_ENCRYPTION_KEY].some(v => v && output.includes(v)));
    assert.ok(code === 0 && output.includes('[SHUTDOWN]'));
  }
}

function curlStatus(base: string, path: string, status: number, cookie = '') {
  const response = spawnSync('curl', ['-q', '--noproxy', '*', '-sS', '--max-time', '10', '-o', '/dev/null',
    '-w', '%{http_code}', '-H', '@-', base + path], { input: cookie ? 'Cookie: ' + cookie + '\n' : '', encoding: 'utf8' });
  assert.equal(response.status, 0);
  assert.equal(response.stdout, String(status));
}

async function checkReads(base: string) {
  curlStatus(base, '/health', 200);
  curlStatus(base, '/api/transactions', 401);
  curlStatus(base, '/api/campaigns/invalid', 400);
  const request = client(base);
  const { body } = await request('/health/ready');
  assert.equal(body.ready, true);
  assert.equal((body.checks as Record<string, string>).database, 'ok');
  assert.equal((body.checks as Record<string, string>).blockchain, 'degraded');
  const reads = await Promise.all(Array.from({ length: 4 }, () => request('/api/campaigns')));
  assert.ok(reads.every(row => Array.isArray(row.body) && row.body.length === 0));
}

async function writeAndRestart(env: NodeJS.ProcessEnv) {
  assert.equal(env.ZC_PG_SCHEMA, 'zc_db10');
  const credentials = { username: 'db10-' + random().slice(0, 12), password: random().slice(0, 32) + 'Aa1!' };
  const session = await withServer(env, async base => {
    await checkReads(base);
    const request = client(base);
    await request('/api/auth/register', 201, '', credentials);
    const login = await request('/api/auth/login', 200, '', credentials);
    const cookie = login.cookie(SESSION_COOKIE_NAME);
    curlStatus(base, '/api/transactions', 403, cookie);
    const user = login.body.user as { id: number; role: string };
    assert.ok(user.role === 'USER' && Number.isSafeInteger(user.id));
    return { cookie, user };
  });
  await withServer(env, async base => {
    await checkReads(base);
    const request = client(base);
    const me = await request('/api/auth/me', 200, session.cookie);
    assert.deepEqual(me.body.user, session.user);
    await request('/api/auth/logout', 200, session.cookie, {});
    await request('/api/auth/me', 401, session.cookie);
  });
}

async function main() {
  const mode = process.argv[2];
  assert.ok(mode === '--read' || mode === '--write-fixture');
  const root = mkdtempSync(join(tmpdir(), 'zc-db10-runtime-'));
  try {
    const env = stagingEnvironment(root, mode === '--write-fixture');
    expectWrongSchemaRejected(env);
    console.log('DB-10 wrong schema rejected before listen');
    if (mode === '--read') await withServer(env, checkReads);
    else await writeAndRestart(env);
    console.log('DB-10 runtime passed', mode, 'including SIGTERM');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  const frame = error instanceof Error ? error.stack?.match(/(?:postgres\w+|runtimeDatabase)\.ts:\d+:\d+/)?.[0] : '';
  console.error('DB-10 failed', frame ?? 'Check staging configuration');
  process.exitCode = 1;
});
