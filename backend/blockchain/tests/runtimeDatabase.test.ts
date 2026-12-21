import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runtimeDatabaseConfig } from '../models/runtimeDatabase.js';

const file = { explicit: true, envFileNodeEnv: 'staging' };
const local = { explicit: false, envFileNodeEnv: null };
const random = () => randomBytes(32).toString('hex');
const sample = {
  NODE_ENV: 'staging', DATABASE_DRIVER: 'postgres', ZC_PG_PROJECT_REF: 'x'.repeat(20),
  ZC_PG_CA_FILE: '/unreadable/test-ca.crt', ZC_PG_PASSWORD: random(), JWT_SECRET: random(),
  AUTH_ENCRYPTION_KEY: random(), UPLOAD_DIR: '/tmp/db10-fixture', BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:1',
};
const invalid = /Invalid staging database configuration/;

function hostedConfig() {
  const origin = 'http://127.0.0.1:5173';
  return {
    ...sample, ZC_PROXY_TOKEN: random(),
    HOST: '0.0.0.0', PORT: '10000', TRUST_PROXY: '1', ZC_PG_SCHEMA: 'zakatchain',
    PROOF_STORAGE_DRIVER: 'supabase', SUPABASE_PROOF_BUCKET: 'zc-staging-proofs',
    SUPABASE_URL: 'https://' + sample.ZC_PG_PROJECT_REF + '.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + random(), SUPABASE_STORAGE_SECRET_KEY: 'sb_secret_' + random(),
    CORS_ORIGIN: origin, PUBLIC_FRONTEND_URL: origin, AUTH_REDIRECT_ORIGIN: origin,
  };
}

test('OP2: Railway fails closed before startup on incomplete, mixed or unsafe configuration', () => {
  const ids = { RAILWAY_PROJECT_ID: 'project', RAILWAY_SERVICE_ID: 'service', RAILWAY_ENVIRONMENT_ID: 'env' };
  const config = { ...hostedConfig(), ...ids };
  assert.throws(() => runtimeDatabaseConfig(config, file), /Unapproved staging host/);
  assert.throws(() => runtimeDatabaseConfig(hostedConfig(), file), invalid);
  for (const key of [...Object.keys(ids), 'RAILWAY_DEPLOYMENT_ID']) {
    assert.throws(() => runtimeDatabaseConfig({ [key]: 'partial' }, local), invalid);
  }
  for (const override of [
    { RAILWAY_PROJECT_ID: undefined }, { RAILWAY_SERVICE_ID: '' }, { RAILWAY_ENVIRONMENT_ID: ' ' },
    { RENDER: 'true', RENDER_SERVICE_TYPE: 'web' }, { ZC_PROXY_TOKEN: undefined }, { ZC_PROXY_TOKEN: 'test' },
    { DATABASE_DRIVER: 'sqlite' }, { PROOF_STORAGE_DRIVER: 'local' }, { CORS_ORIGIN: '*' },
    { PORT: '' }, { TRUST_PROXY: 'true' }, { BLOCKCHAIN_PRIVATE_KEY: random() }, { ZAKAT_CONTRACT_ADDRESS: random() },
  ]) assert.throws(() => runtimeDatabaseConfig({ ...config, ...override }, file), invalid);
});

test('OP2: Railway Sepolia staging pins contract, public HTTPS RPC and delegated registrar only', () => {
  const ids = { RAILWAY_PROJECT_ID: 'project', RAILWAY_SERVICE_ID: 'service', RAILWAY_ENVIRONMENT_ID: 'env' };
  const sepolia = {
    ...hostedConfig(),
    ...ids,
    BLOCKCHAIN_RPC_URL: 'https://ethereum-sepolia-rpc.publicnode.com',
    ZAKAT_CONTRACT_ADDRESS: '0x156c9910cb71de95C167a9731eE352A69E83fF5D',
    BLOCKCHAIN_PRIVATE_KEY: '0x' + '11'.repeat(32),
  };
  // Passes RPC, contract and format guards, then rejects any key other than the delegated registrar.
  assert.throws(() => runtimeDatabaseConfig(sepolia, file), /Unapproved staging registrar/);
  for (const override of [
    { BLOCKCHAIN_RPC_URL: 'http://ethereum-sepolia-rpc.publicnode.com' },
    { BLOCKCHAIN_RPC_URL: 'https://127.0.0.1:8545' },
    { BLOCKCHAIN_RPC_URL: 'https://user:pass@ethereum-sepolia-rpc.publicnode.com' },
    { ZAKAT_CONTRACT_ADDRESS: '0x0000000000000000000000000000000000000001' },
    { ZAKAT_CONTRACT_ADDRESS: '' },
    { BLOCKCHAIN_PRIVATE_KEY: '' },
    { BLOCKCHAIN_PRIVATE_KEY: 'not-a-private-key' },
    { RAILWAY_PROJECT_ID: undefined, RAILWAY_SERVICE_ID: undefined, RAILWAY_ENVIRONMENT_ID: undefined, RENDER: 'true', RENDER_SERVICE_TYPE: 'web' },
  ]) assert.throws(() => runtimeDatabaseConfig({ ...sepolia, ...override }, file), invalid);
});

test('OP2: Render requires protected staging, exact local origin and remote proof storage', () => {
  const config = { ...hostedConfig(), RENDER: 'true', RENDER_SERVICE_TYPE: 'web' };
  // Passing all hosting guards must still reach the original project pin.
  assert.throws(() => runtimeDatabaseConfig(config, file), /Unapproved staging host/);
  for (const override of [
    { RENDER: '' }, { RENDER_SERVICE_TYPE: 'worker' }, { ZC_PROXY_TOKEN: '' }, { ZC_PROXY_TOKEN: 'test' },
    { DATABASE_DRIVER: 'sqlite' }, { HOST: '127.0.0.1' }, { PORT: '65536' }, { TRUST_PROXY: 'true' },
    { ZC_PG_SCHEMA: 'zc_db10' }, { CORS_ORIGIN: '*' }, { AUTH_REDIRECT_ORIGIN: 'https://example.com' },
    { PROOF_STORAGE_DRIVER: 'local' }, { BLOCKCHAIN_PRIVATE_KEY: random() }, { BLOCKCHAIN_RPC_URL: 'https://example.com' },
  ]) assert.throws(() => runtimeDatabaseConfig({ ...config, ...override }, file), invalid);
  assert.throws(() => runtimeDatabaseConfig({ RENDER: 'true' }, local), invalid);
});

test('OP3: staging proxy only exposes liveness and strips its token before application handlers', async () => {
  const { stagingProxy } = await import('../index.js');
  const app = express();
  const token = random();
  assert.throws(() => stagingProxy(''));
  app.use(stagingProxy(token));
  app.use((req, res) => res.sendStatus(req.get('x-zc-proxy-token') ? 500 : 204));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    assert.equal((await fetch(base + '/health')).status, 204);
    assert.equal((await fetch(base + '/health', { method: 'POST' })).status, 403);
    for (const route of ['/health/ready', '/api/campaigns', '/uploads/fixture.png', '/api/auth/login']) {
      for (const value of ['', 'short', random(), token]) {
        const response = await fetch(base + route, { headers: { 'x-zc-proxy-token': value } });
        assert.equal(response.status, value === token ? 204 : 403);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/);
        await response.body?.cancel();
      }
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('DB-10: SQLite remains the default for existing servers', () => {
  for (const env of [{}, { DATABASE_DRIVER: 'sqlite', DATABASE_PATH: ':memory:' }, { NODE_ENV: 'production' }]) {
    assert.equal(runtimeDatabaseConfig(env, local).driver, 'sqlite');
  }
});

test('DB-10: missing or ambiguous selectors never silently choose SQLite', () => {
  for (const env of [{ NODE_ENV: 'staging' }, { DATABASE_DRIVER: 'unknown' }, { DATABASE_DRIVER: '' },
    { ZC_PG_PASSWORD: random() }, { DATABASE_DRIVER: 'sqlite', ZC_PG_PROJECT_REF: sample.ZC_PG_PROJECT_REF }]) {
    assert.throws(() => runtimeDatabaseConfig(env, local), invalid);
  }
  assert.throws(() => runtimeDatabaseConfig({ NODE_ENV: 'development' }, file), invalid);
  assert.throws(() => runtimeDatabaseConfig(sample, local), invalid);
  assert.throws(() => runtimeDatabaseConfig(sample, { ...file, envFileNodeEnv: 'production' }), invalid);
});

test('DB-10: reject wrong project, missing secrets, mixed providers and external services before connecting', () => {
  assert.throws(() => runtimeDatabaseConfig(sample, file), /Unapproved staging host/);
  const changes: NodeJS.ProcessEnv[] = [
    { NODE_ENV: 'production' }, { NODE_ENV: 'development' }, { ZC_PG_SCHEMA: 'public' }, { HOST: '0.0.0.0' },
    { DATABASE_PATH: ':memory:' }, { DATABASE_URL: 'invalid' }, { ZC_PG_PASSWORD: '' }, { JWT_SECRET: '' },
    { AUTH_ENCRYPTION_KEY: '' }, { ZC_PG_CA_FILE: 'relative' }, { ZC_PG_PROJECT_REF: '../' }, { PGSSLMODE: 'disable' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { PGOPTIONS: '-c search_path=public' }, { CORS_ORIGIN: '*' },
    { BLOCKCHAIN_PRIVATE_KEY: 'not-allowed' }, { BLOCKCHAIN_RPC_URL: '' }, { ZAKAT_CONTRACT_ADDRESS: 'not-allowed' },
    { DOKU_CLIENT_ID: 'not-allowed' }, { DOKU_SECRET_KEY: 'not-allowed' }, { UPLOAD_DIR: 'relative' },
    { SUPABASE_URL: 'https://other.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
    { SUPABASE_PUBLISHABLE_KEY: 'unpaired' }, { PROOF_STORAGE_DRIVER: 'supabase' },
  ];
  for (const override of changes) {
    assert.throws(() => runtimeDatabaseConfig({ ...sample, ...override }, file), invalid, Object.keys(override).join(','));
  }
});

test('DB-10: the real server refuses an ambiguous target before listen and does not create SQLite', () => {
  const root = mkdtempSync(join(tmpdir(), 'zc-db10-guard-'));
  try {
    const envFile = join(root, 'empty.env');
    const path = join(root, 'unexpected.sqlite');
    writeFileSync(envFile, '');
    const child = spawnSync(process.execPath, ['--import', 'tsx', 'blockchain/index.ts'], {
      env: { PATH: process.env.PATH, ...sample, ENV_FILE: envFile, UPLOAD_DIR: root, DATABASE_PATH: path, PORT: '0' },
      encoding: 'utf8', timeout: 20_000,
    });
    assert.equal(child.status, 1);
    assert.ok(invalid.test(child.stderr) && !child.stdout.includes('Server running'));
    assert.ok(!existsSync(path));
    for (const value of [sample.JWT_SECRET, sample.ZC_PG_PASSWORD, sample.AUTH_ENCRYPTION_KEY]) {
      assert.ok(!child.stderr.includes(value) && !child.stdout.includes(value));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
