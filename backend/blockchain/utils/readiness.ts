import fs from 'node:fs';
import path from 'node:path';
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

/**
 * Evaluates service readiness without exposing PII, secrets, filesystem paths,
 * or raw internal error messages. Distinguishes fatal unready states (503) from
 * graceful blockchain RPC degradation (200 degraded, writes queued locally).
 */
export async function evaluateReadiness(getDb: () => Promise<Database>): Promise<ReadinessSnapshot> {
  let database: 'ok' | 'unavailable' = 'unavailable';
  let pendingBlockchain: number | null = null;

  try {
    const db = await getDb();
    const ping = await db.get<{ ok: number }>('SELECT 1 AS ok');
    const fk = await db.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
    if (ping?.ok === 1 && Number(fk?.foreign_keys ?? 0) === 1) {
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
