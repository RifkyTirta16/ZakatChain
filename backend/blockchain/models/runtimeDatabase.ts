import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Wallet } from 'ethers';
import { z } from 'zod';
import { initDb, type Database } from './db.js';
import { PostgresDatabase, type PostgresConfig } from './postgresAdapter.js';
import { databaseReady } from '../utils/readiness.js';
import { resolveDatabasePath, type EnvLoadResult } from '../utils/runtimeEnv.js';

const hostDigest = '0a6a2871884a2718ce63db0b57ac5076fea85539d980f2b27beae54c4e4159c7';
const sessionPooler = 'aws-1-ap-southeast-1.pooler.supabase.com';
const localOrigin = 'http://127.0.0.1:5173';
const disabledRpc = 'http://127.0.0.1:1';
const sepoliaContract = '0x156c9910cb71de95c167a9731ee352a69e83ff5d';
const sepoliaRegistrar = '0xe803833cd5e1017db45512cc13fbab3dd26e24d4';
const privateKeyPattern = /^(0x)?[0-9a-fA-F]{64}$/;
const invalid = () => new Error('Invalid staging database configuration');
const staging = z.object({
  NODE_ENV: z.literal('staging'),
  DATABASE_DRIVER: z.literal('postgres'),
  ZC_PG_PROJECT_REF: z.string().regex(/^[a-z0-9]{20}$/),
  ZC_PG_CA_FILE: z.string().refine(isAbsolute),
  ZC_PG_PASSWORD: z.string().min(32).max(256),
  ZC_PG_SCHEMA: z.enum(['zakatchain', 'zc_db10']).default('zakatchain'),
  HOST: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
  CORS_ORIGIN: z.string().regex(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/).optional(),
  BLOCKCHAIN_RPC_URL: z.string().trim().min(1),
  JWT_SECRET: z.string().trim().min(32),
  AUTH_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
  PROOF_STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
});

// A partially configured cloud service must never start as a local SQLite server.
const railway = z.object({
  RAILWAY_PROJECT_ID: z.string().trim().min(1),
  RAILWAY_ENVIRONMENT_ID: z.string().trim().min(1),
  RAILWAY_SERVICE_ID: z.string().trim().min(1),
});
const render = z.object({ RENDER: z.literal('true'), RENDER_SERVICE_TYPE: z.literal('web') });
const hostedStaging = z.object({
  ZC_PROXY_TOKEN: z.string().regex(/^[a-f0-9]{64}$/),
  HOST: z.literal('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535),
  TRUST_PROXY: z.literal('1'),
  PROOF_STORAGE_DRIVER: z.literal('supabase'),
  SUPABASE_PROOF_BUCKET: z.literal('zc-staging-proofs'),
  ZC_PG_SCHEMA: z.literal('zakatchain'),
  CORS_ORIGIN: z.literal(localOrigin),
  AUTH_REDIRECT_ORIGIN: z.literal(localOrigin),
  PUBLIC_FRONTEND_URL: z.literal(localOrigin),
});

type Runtime = { driver: 'sqlite' } | {
  driver: 'postgres';
  schema: 'zakatchain' | 'zc_db10';
  connection: PostgresConfig;
};

export function runtimeDatabaseConfig(env: NodeJS.ProcessEnv, file: Pick<EnvLoadResult, 'explicit' | 'envFileNodeEnv'>): Runtime {
  const driver = env.DATABASE_DRIVER ?? 'sqlite';
  const onRailway = Object.keys(env).some(key => key.startsWith('RAILWAY_'));
  const onRender = env.RENDER !== undefined || env.RENDER_SERVICE_TYPE !== undefined;
  const hosted = onRailway || onRender || env.ZC_PROXY_TOKEN !== undefined;
  if (hosted) {
    const provider = onRailway ? railway : render;
    if (onRailway === onRender || !provider.safeParse(env).success
      || driver !== 'postgres' || !hostedStaging.safeParse(env).success) throw invalid();
  }
  if (driver === 'sqlite') {
    if (env.NODE_ENV?.trim().toLowerCase() === 'staging' || file.envFileNodeEnv === 'staging'
      || Object.keys(env).some(key => key.startsWith('ZC_PG_') && env[key])) throw invalid();
    return { driver };
  }
  const parsed = staging.safeParse(env);
  if (!parsed.success || !file.explicit || (file.envFileNodeEnv && file.envFileNodeEnv !== 'staging')) throw invalid();
  const cfg = parsed.data;
  if (!hosted && cfg.HOST === '0.0.0.0') throw invalid();
  const host = 'db.' + cfg.ZC_PG_PROJECT_REF + '.supabase.co';
  const forbidden = ['DATABASE_PATH', 'DATABASE_URL', 'DOKU_SECRET_KEY', 'DOKU_CLIENT_ID', 'PGOPTIONS', 'PGSSLMODE'];
  if (forbidden.some(key => env[key]?.trim()) || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw invalid();
  validateStagingBlockchain(env, onRailway);
  const project = 'https://' + cfg.ZC_PG_PROJECT_REF + '.supabase.co';
  if (env.SUPABASE_URL && env.SUPABASE_URL.replace(/\/$/, '') !== project) throw invalid();
  if (Boolean(env.SUPABASE_URL) !== Boolean(env.SUPABASE_PUBLISHABLE_KEY)) throw invalid();
  if (env.SUPABASE_URL && !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) throw invalid();
  if (cfg.PROOF_STORAGE_DRIVER === 'local' && !isAbsolute(env.UPLOAD_DIR ?? '')) throw invalid();
  if (cfg.PROOF_STORAGE_DRIVER === 'supabase' && (!env.SUPABASE_URL || !env.SUPABASE_PROOF_BUCKET
    || !env.SUPABASE_STORAGE_SECRET_KEY?.startsWith('sb_secret_'))) throw invalid();
  if (createHash('sha256').update(host).digest('hex') !== hostDigest) throw new Error('Unapproved staging host');
  const ca = readCA(cfg.ZC_PG_CA_FILE);
  // Check the direct host pin first. Only the corresponding tenant can use this pooler.
  const user = hosted ? 'zc_db10_runtime.' + cfg.ZC_PG_PROJECT_REF : 'zc_db10_runtime';
  return { driver: 'postgres', schema: cfg.ZC_PG_SCHEMA, connection: {
    host: hosted ? sessionPooler : host, port: 5432, database: 'postgres', user,
    max: hosted ? 2 : 4, ca, password: cfg.ZC_PG_PASSWORD,
  } };
}

function isPublicHttpsRpc(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return Boolean(host) && host !== 'localhost' && !host.endsWith('.local')
      && !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|\[::1\]$)/.test(host);
  } catch {
    return false;
  }
}

// Allow either disabled RPC or the pinned Sepolia deployment with its delegated registrar only.
function validateStagingBlockchain(env: NodeJS.ProcessEnv, onRailway: boolean): void {
  const rpc = env.BLOCKCHAIN_RPC_URL?.trim() ?? '';
  const contract = env.ZAKAT_CONTRACT_ADDRESS?.trim() ?? '';
  const key = env.BLOCKCHAIN_PRIVATE_KEY?.trim() ?? '';
  if (rpc === disabledRpc) {
    if (contract || key) throw invalid();
    return;
  }
  if (!onRailway || !isPublicHttpsRpc(rpc)) throw invalid();
  if (contract.toLowerCase() !== sepoliaContract || !privateKeyPattern.test(key)) throw invalid();
  let signerAddress: string;
  try {
    signerAddress = new Wallet(key).address.toLowerCase();
  } catch {
    throw invalid();
  }
  if (signerAddress !== sepoliaRegistrar) throw new Error('Unapproved staging registrar');
}

function readCA(path: string) {
  try {
    const ca = readFileSync(path, 'utf8');
    if (new X509Certificate(ca).ca) return ca;
  } catch {
    // File paths and certificate details stay out of startup diagnostics.
  }
  throw invalid();
}

export async function openRuntimeDatabase(runtime: Runtime): Promise<Database> {
  if (runtime.driver === 'sqlite') return initDb(resolveDatabasePath());
  const db = new PostgresDatabase(runtime.connection);
  try {
    const row = await db.get<{ safe: boolean }>(`
      SELECT s.ssl AND s.version IN ('TLSv1.2','TLSv1.3')
        AND current_database()='postgres' AND current_user=session_user AND current_user='zc_db10_runtime'
        AND current_setting('search_path')=? AND current_setting('transaction_read_only')='off'
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
        AND NOT has_schema_privilege(current_schema(),'CREATE')
        AND NOT has_table_privilege('audit_logs','UPDATE,DELETE,TRUNCATE')
        AND NOT has_table_privilege('transactions','DELETE,TRUNCATE')
        AND (current_schema()='zakatchain' OR NOT has_schema_privilege('zakatchain','USAGE,CREATE')) AS safe
      FROM pg_stat_ssl s JOIN pg_roles r ON r.rolname=session_user WHERE s.pid=pg_backend_pid()`, runtime.schema);
    if (!row?.safe || !await databaseReady(db, runtime.schema)) throw invalid();
    return db;
  } catch {
    await db.close();
    throw new Error('Staging database unavailable or unsafe');
  }
}
