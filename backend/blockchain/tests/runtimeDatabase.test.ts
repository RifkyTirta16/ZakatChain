import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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

const publicSample = {
  ...sample, ZC_STAGING_PUBLIC_HOST: '1', HOST: '0.0.0.0', PORT: '10000', TRUST_PROXY: '1',
  CORS_ORIGIN: 'https://zakatchain-staging.example.com', PUBLIC_FRONTEND_URL: 'https://zakatchain-staging.example.com',
};

test('Public staging host: valid config reaches the project-host check without an env file', () => {
  // Fake project ref: reaching "Unapproved staging host" proves every earlier guard passed.
  assert.throws(() => runtimeDatabaseConfig(publicSample, local), /Unapproved staging host/);
});

test('Public staging host: stays opt-in, HTTPS-only and keeps every other staging guard', () => {
  const changes: NodeJS.ProcessEnv[] = [
    { ZC_STAGING_PUBLIC_HOST: '0' }, { HOST: '127.0.0.1' }, { HOST: '' }, { PORT: '' }, { TRUST_PROXY: '' },
    { TRUST_PROXY: 'true' }, { CORS_ORIGIN: '*' }, { CORS_ORIGIN: 'http://zakatchain-staging.example.com' },
    { CORS_ORIGIN: 'https://a.example.com,https://b.example.com' }, { CORS_ORIGIN: 'https://a.example.com/path' },
    { PUBLIC_FRONTEND_URL: '' }, { NODE_ENV: 'production' }, { BLOCKCHAIN_RPC_URL: 'https://rpc.example.com' },
    { BLOCKCHAIN_PRIVATE_KEY: 'not-allowed' }, { DOKU_SECRET_KEY: 'not-allowed' }, { DATABASE_URL: 'invalid' },
    { ZC_PG_SCHEMA: 'public' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
  ];
  for (const override of changes) {
    assert.throws(() => runtimeDatabaseConfig({ ...publicSample, ...override }, local), invalid, Object.keys(override).join(','));
  }
  assert.throws(() => runtimeDatabaseConfig(publicSample, { ...local, envFileNodeEnv: 'production' }), invalid);
  assert.throws(() => runtimeDatabaseConfig({ ZC_STAGING_PUBLIC_HOST: '1' }, local), invalid);
  assert.throws(() => runtimeDatabaseConfig({ DATABASE_DRIVER: 'sqlite', ZC_STAGING_PUBLIC_HOST: '1' }, local), invalid);
  // Without the flag, DB-10 behaviour is unchanged: public bind is still refused.
  const { ZC_STAGING_PUBLIC_HOST: _flag, ...withoutFlag } = publicSample;
  assert.throws(() => runtimeDatabaseConfig(withoutFlag, file), invalid);
});
