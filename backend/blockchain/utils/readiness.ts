import fs from 'node:fs';
import path from 'node:path';
import { isPostgres } from '../models/sqlDialect.js';
import type { Database } from '../models/db.js';
import { resolveUploadDirectory } from '../middleware/upload.js';
import { probeNetworkStatus } from './web3.js';

const HEX_64_RE = /^[a-f0-9]{64}$/i;
const SUPABASE_URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/;
const SUPABASE_SECRET_RE = /^sb_secret_[\w.-]+$/;
const BUCKET_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export interface ReadinessSnapshot {
  status: 'ready' | 'degraded' | 'not_ready';
  ready: boolean;
  checks: {
    database: 'ok' | 'unavailable';
    config: 'ok' | 'incomplete';
    storage: 'ok' | 'misconfigured';
    blockchain: 'healthy' | 'degraded';
  };
  queues: {
    pendingBlockchain: number | null;
  };
  timestamp: string;
}

function checkCoreConfig(): 'ok' | 'incomplete' {
  const hasJwt = Boolean(process.env.JWT_SECRET?.trim());
  const hasEncKey = HEX_64_RE.test(process.env.AUTH_ENCRYPTION_KEY?.trim() ?? '');
  if (!hasJwt || !hasEncKey) return 'incomplete';
  if (process.env.NODE_ENV === 'production' && !process.env.CORS_ORIGIN?.trim()) {
    return 'incomplete';
  }
  return 'ok';
}

function checkStorageDriver(): 'ok' | 'misconfigured' {
  const driver = (process.env.PROOF_STORAGE_DRIVER ?? 'local').trim().toLowerCase();
  if (driver === 'supabase') {
    const ok =
      SUPABASE_URL_RE.test(process.env.SUPABASE_URL?.trim() ?? '') &&
      SUPABASE_SECRET_RE.test(process.env.SUPABASE_STORAGE_SECRET_KEY?.trim() ?? '') &&
      BUCKET_RE.test(process.env.SUPABASE_PROOF_BUCKET?.trim() ?? '');
    return ok ? 'ok' : 'misconfigured';
  }
  if (driver !== 'local' && driver !== '') {
    return 'misconfigured';
  }

  try {
    const uploadDir = resolveUploadDirectory();
    const target = fs.existsSync(uploadDir) ? uploadDir : path.dirname(uploadDir);
    fs.accessSync(target, fs.constants.R_OK | fs.constants.W_OK);
    return 'ok';
  } catch {
    return 'misconfigured';
  }
}

export async function databaseReady(db: Database, schema = 'zakatchain') {
  if (!isPostgres(db)) {
    const ping = await db.get<{ ok: number }>('SELECT 1 AS ok');
    const fk = await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
    return ping?.ok === 1 && Number(fk?.foreign_keys ?? 0) === 1;
  }
  // A reachable server alone is insufficient if the pool points at an unprotected schema.
  const row = await db.get<{ ready: boolean }>(`
    SELECT current_schema() = ?
      AND (SELECT NOT rolsuper AND NOT rolbypassrls FROM pg_roles WHERE rolname=current_user)
      AND (SELECT COUNT(*) = 16 FROM pg_class
           WHERE relnamespace=current_schema()::regnamespace AND relkind='r' AND relrowsecurity
             AND relname IN ('users','local_profiles','auth_sessions','mfa_factors','distribution_drafts',
               'transactions','transaction_allocations','mustahik','campaigns','donations','payments',
               'payment_events','anomalies','audit_logs','reconciliation_logs','poverty_stats')
             AND has_table_privilege(oid,'SELECT') AND has_table_privilege(oid,'INSERT'))
      AND has_table_privilege('transactions','UPDATE')
      AND NOT has_table_privilege('transactions','DELETE')
      AND (SELECT COUNT(*) = 12 FROM pg_constraint
           WHERE connamespace=current_schema()::regnamespace AND contype='f' AND convalidated)
      AND (SELECT COUNT(*) = 6 FROM pg_trigger
           WHERE tgenabled IN ('O','A') AND NOT tgisinternal AND (
             (tgrelid='transactions'::regclass AND tgname IN
               ('protect_report_fields','protect_report_state','protect_report_delete'))
             OR (tgrelid='transaction_allocations'::regclass AND tgname IN
               ('protect_allocation_insert','protect_allocation_update','protect_allocation_delete'))))
      AS ready`, schema);
  return row?.ready === true;
}

/**
 * Evaluates service readiness without exposing PII, secrets, filesystem paths,
 * or raw internal error messages. Distinguishes fatal unready states (503) from
 * graceful blockchain RPC degradation (200 degraded, writes queued locally).
 */
export async function evaluateReadiness(getDb: () => Promise<Database>, schema = 'zakatchain'): Promise<ReadinessSnapshot> {
  let database: 'ok' | 'unavailable' = 'unavailable';
  let pendingBlockchain: number | null = null;

  try {
    const db = await getDb();
    if (await databaseReady(db, schema)) {
      database = 'ok';
      const row = await db.get<{ pending: number }>(
        `SELECT COALESCE(SUM(CASE WHEN COALESCE(blockchain_status, 'PENDING_BLOCKCHAIN') = 'PENDING_BLOCKCHAIN'
           AND COALESCE(proof_status, 'PENDING') != 'REJECTED' THEN 1 ELSE 0 END), 0) AS pending
         FROM transactions`
      );
      pendingBlockchain = Number(row?.pending ?? 0);
    }
  } catch {
    database = 'unavailable';
  }

  const config = checkCoreConfig();
  const storage = checkStorageDriver();
  const probe = await probeNetworkStatus(1500);
  const blockchain: 'healthy' | 'degraded' = probe.status === 'Healthy' ? 'healthy' : 'degraded';

  const ready = database === 'ok' && config === 'ok' && storage === 'ok';
  const status: ReadinessSnapshot['status'] = !ready
    ? 'not_ready'
    : blockchain === 'healthy'
      ? 'ready'
      : 'degraded';

  return {
    status,
    ready,
    checks: { database, config, storage, blockchain },
    queues: { pendingBlockchain },
    timestamp: new Date().toISOString(),
  };
}
