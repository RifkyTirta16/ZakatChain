
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PostgresDatabase } from './postgresAdapter.js';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

type Db = Awaited<ReturnType<typeof open>>;

async function ensureColumn(db: Db, table: string, column: string, definition: string) {
  const columns = await db.all(`PRAGMA table_info(${table})`);
  if (!columns.some((item: { name: string }) => item.name === column)) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Creates a UNIQUE index only when the existing data cannot violate it.
 * The guard query returns the number of offending rows; anything above zero
 * means the migration is skipped and reported instead of failing startup.
 * This keeps legacy databases bootable even if they already contain duplicates.
 */
async function ensureUniqueIndex(db: Db, name: string, column: string, guardSql: string) {
  const conflict = await db.get(guardSql);
  const conflicts = Number(Object.values(conflict ?? {})[0] ?? 0);
  if (conflicts > 0) {
    console.warn(`[MIGRATION] Skipping unique index ${name}: ${conflicts} conflicting row(s) already exist.`);
    return;
  }
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ON ${column}`);
}

export const initDb = async (filename = process.env.DATABASE_PATH || path.join(backendRoot, 'database.sqlite')) => {
  const db = await open({
    filename,
    driver: sqlite3.Database
  });

  // Enforce the foreign keys that were already declared but never applied.
  await db.exec('PRAGMA foreign_keys = ON');
  await db.exec('PRAGMA busy_timeout = 5000');

  // WAL improves concurrent read/write behaviour for the webhook path.
  // File-backed databases only: ':memory:' does not support WAL.
  if (filename !== ':memory:' && !filename.startsWith('file::memory:')) {
    try {
      await db.exec('PRAGMA journal_mode = WAL');
    } catch (error) {
      console.warn('[MIGRATION] WAL mode unavailable, continuing with default journal.', error);
    }
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      encrypted_contact TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_version INTEGER NOT NULL,
      role TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending', 'active')),
      mfa_verified INTEGER NOT NULL DEFAULT 0,
      encrypted TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS mfa_factors (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      encrypted_secret TEXT NOT NULL,
      recovery_hash TEXT NOT NULL,
      last_step INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL,
      donor_name TEXT,
      recipient_name TEXT,
      category TEXT,
      region TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      proof_url TEXT,
      file_hash TEXT,
      audit_hash TEXT,
      is_reconciled BOOLEAN DEFAULT 0,
      anomaly_flag BOOLEAN DEFAULT 0,
      anomaly_reason TEXT,
      tx_hash TEXT,
      blockchain_status TEXT,
      block_number INTEGER
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_session_id TEXT UNIQUE NOT NULL,
      donor_name TEXT,
      amount REAL NOT NULL,
      program_id TEXT,
      status TEXT DEFAULT 'PENDING',
      provider_tx_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS reconciliation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reconciliation_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      total_donations REAL,
      total_distributions REAL,
      balance REAL,
      status TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS anomalies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER,
      type TEXT,
      reason TEXT,
      priority TEXT,
      detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'OPEN',
      follow_up TEXT,
      FOREIGN KEY (transaction_id) REFERENCES transactions(id)
    );

    CREATE TABLE IF NOT EXISTS poverty_stats (
      region_code TEXT PRIMARY KEY,
      region_name TEXT NOT NULL,
      province_name TEXT NOT NULL,
      poverty_rate REAL NOT NULL,
      poor_population INTEGER,
      poverty_line REAL,
      reference_year INTEGER,
      source_name TEXT,
      source_url TEXT,
      imported_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      target_amount REAL NOT NULL,
      current_amount REAL DEFAULT 0,
      deadline DATETIME,
      status TEXT DEFAULT 'ACTIVE',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS donations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER,
      donor_id INTEGER,
      amount REAL NOT NULL,
      payment_reference TEXT,
      status TEXT DEFAULT 'PENDING',
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id),
      FOREIGN KEY (donor_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS payment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donation_id INTEGER,
      provider_tx_id TEXT,
      event_type TEXT,
      payload TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (donation_id) REFERENCES donations(id)
    );

    -- Required by utils/auditLogger.ts and controllers/auditController.ts.
    -- Previously missing, which made GET /api/audit fail for every request.
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      old_value TEXT,
      new_value TEXT,
      ip_address TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (actor_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS mustahik (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      category_asnaf TEXT NOT NULL,
      region TEXT NOT NULL,
      phone_masked TEXT,
      verification_status TEXT DEFAULT 'VERIFIED',
      notes TEXT,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS transaction_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL,
      region TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT,
      FOREIGN KEY (transaction_id) REFERENCES transactions(id)
    );
  `);

  // Additive migrations keep existing SQLite files and records intact.
  await ensureColumn(db, 'transactions', 'proof_status', "TEXT DEFAULT 'PENDING'");
  await ensureColumn(db, 'transactions', 'proof_rejection_reason', 'TEXT');
  await ensureColumn(db, 'transactions', 'is_reconciled', 'BOOLEAN DEFAULT 0');
  await ensureColumn(db, 'transactions', 'blockchain_status', 'TEXT');
  await ensureColumn(db, 'transactions', 'tx_hash', 'TEXT');
  await ensureColumn(db, 'transactions', 'block_number', 'INTEGER');
  await ensureColumn(db, 'transactions', 'campaign_id', 'INTEGER');
  await ensureColumn(db, 'transactions', 'mustahik_id', 'INTEGER');
  await ensureColumn(db, 'transactions', 'revoke_tx_hash', 'TEXT');
  await ensureColumn(db, 'transactions', 'revoke_reason', 'TEXT');
  await ensureColumn(db, 'transactions', 'audit_salt', 'TEXT');
  await ensureColumn(db, 'poverty_stats', 'level', 'TEXT');
  await ensureColumn(db, 'poverty_stats', 'indicators_json', 'TEXT');
  await ensureColumn(db, 'users', 'token_version', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn(db, 'users', 'failed_login_attempts', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn(db, 'users', 'locked_until', 'DATETIME');

  await ensureColumn(db, 'users', 'supabase_id', 'TEXT');
  await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_id ON users(supabase_id)');

  await db.exec(`
    CREATE TABLE IF NOT EXISTS distribution_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      version INTEGER NOT NULL DEFAULT 1,
      encrypted TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      transaction_id INTEGER UNIQUE REFERENCES transactions(id),
      CHECK ((transaction_id IS NULL) <> (encrypted IS NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_draft_owner ON distribution_drafts(owner_id, transaction_id, updated_at);

    -- The audit hash seals the payload. Receipts, review decisions and revocation remain writable.
    CREATE TRIGGER IF NOT EXISTS protect_report_fields
    BEFORE UPDATE OF id, amount, donor_name, recipient_name, category, region, timestamp,
      proof_url, file_hash, audit_salt, audit_hash, campaign_id, mustahik_id ON transactions
    WHEN OLD.audit_hash IS NOT NULL AND OLD.blockchain_status IN ('PENDING_BLOCKCHAIN','CONFIRMED','REVOKED')
    BEGIN SELECT RAISE(ABORT, 'Final report is immutable'); END;

    CREATE TRIGGER IF NOT EXISTS protect_report_state BEFORE UPDATE OF blockchain_status ON transactions
    WHEN (OLD.blockchain_status = 'REVOKED' AND NEW.blockchain_status IS NOT 'REVOKED')
      OR (OLD.blockchain_status = 'CONFIRMED' AND COALESCE(NEW.blockchain_status,'') NOT IN ('CONFIRMED','REVOKED'))
      OR (OLD.blockchain_status = 'PENDING_BLOCKCHAIN' AND COALESCE(NEW.blockchain_status,'') NOT IN ('PENDING_BLOCKCHAIN','CONFIRMED','REVOKED'))
    BEGIN SELECT RAISE(ABORT, 'Invalid report transition'); END;

    CREATE TRIGGER IF NOT EXISTS protect_report_delete BEFORE DELETE ON transactions
    WHEN OLD.blockchain_status IN ('PENDING_BLOCKCHAIN','CONFIRMED','REVOKED')
    BEGIN SELECT RAISE(ABORT, 'Revoke final reports instead'); END;

    CREATE VIEW IF NOT EXISTS sealed_distribution_ids AS
      SELECT id FROM transactions WHERE audit_hash IS NOT NULL
        AND blockchain_status IN ('PENDING_BLOCKCHAIN','CONFIRMED','REVOKED');

    CREATE TRIGGER IF NOT EXISTS protect_allocation_insert BEFORE INSERT ON transaction_allocations
    WHEN NEW.transaction_id IN (SELECT id FROM sealed_distribution_ids)
    BEGIN SELECT RAISE(ABORT, 'Final allocation is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS protect_allocation_update BEFORE UPDATE ON transaction_allocations
    WHEN OLD.transaction_id IN (SELECT id FROM sealed_distribution_ids)
      OR NEW.transaction_id IN (SELECT id FROM sealed_distribution_ids)
    BEGIN SELECT RAISE(ABORT, 'Final allocation is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS protect_allocation_delete BEFORE DELETE ON transaction_allocations
    WHEN OLD.transaction_id IN (SELECT id FROM sealed_distribution_ids)
    BEGIN SELECT RAISE(ABORT, 'Final allocation is immutable'); END;
  `);

  // Lookup indexes. `audit_hash` is intentionally NOT unique: two legitimate
  // distributions to the same recipient for the same amount produce identical
  // hashes, so uniqueness would reject valid records.
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_audit_hash ON transactions(audit_hash)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_region ON transactions(region)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(blockchain_status)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON transactions(timestamp)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_campaign ON transactions(campaign_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_mustahik ON transactions(mustahik_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_tx_allocations_tx ON transaction_allocations(transaction_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_tx_allocations_region ON transaction_allocations(region)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_mustahik_region ON mustahik(region)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_anomalies_transaction ON anomalies(transaction_id, type, status)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_donations_campaign ON donations(campaign_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_payment_events_provider_tx ON payment_events(provider_tx_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_payments_session ON payments(payment_session_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations(donor_id)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_donations_payment_ref ON donations(payment_reference)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_proof_status ON transactions(proof_status)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_reconciled ON transactions(is_reconciled)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_anomalies_status ON anomalies(status)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id)');

  // `provider_tx_id` is the webhook idempotency key. SQLite treats NULLs as
  // distinct, so INTENT_CREATED rows without a provider reference are unaffected.
  await ensureUniqueIndex(
    db,
    'idx_payment_events_provider_tx_unique',
    'payment_events(provider_tx_id)',
    `SELECT COUNT(*) AS total FROM (
       SELECT provider_tx_id FROM payment_events
       WHERE provider_tx_id IS NOT NULL
       GROUP BY provider_tx_id HAVING COUNT(*) > 1
     )`
  );

  return isolateStatements(db);
};

const pending = new WeakMap<Db, Promise<void>>();
const owner = new AsyncLocalStorage<{ db: Db; active: boolean }>();

// SQLite transactions belong to the connection. A standalone statement from a
// different request must also wait, or it could be committed/rolled back with it.
function enqueue<T>(db: Db, operation: () => Promise<T>): Promise<T> {
  const previous = pending.get(db) ?? Promise.resolve();
  const task = previous.then(operation);
  pending.set(db, task.then(() => undefined, () => undefined));
  return task;
}

const statementMethods = new Set(['get', 'all', 'run', 'exec', 'each', 'prepare', 'close']);

function isolateStatements(connection: Db): Db {
  const db: Db = new Proxy(connection, {
    get(target, key) {
      const method = Reflect.get(target, key);
      if (typeof key !== 'string' || !statementMethods.has(key)) return method;
      return (...args: unknown[]) => {
        const execute = () => Reflect.apply(method, target, args) as Promise<unknown>;
        const scope = owner.getStore();
        return scope?.active && scope.db === db ? execute() : enqueue(db, execute);
      };
    },
  });
  return db;
}

export async function runInTransaction<T>(db: Database, operation: () => Promise<T>): Promise<T> {
  if ('transaction' in db) return db.transaction(operation);
  const scope = owner.getStore();
  if (scope?.active && scope.db === db) throw new Error('Nested transactions are not supported');
  const transaction = { db, active: true };
  return enqueue(db, () => owner.run(transaction, async () => {
    try {
      await db.exec('BEGIN IMMEDIATE');
      try {
        const result = await operation();
        await db.exec('COMMIT');
        return result;
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    } finally {
      transaction.active = false;
    }
  }));
}

export type Database = Db | PostgresDatabase;
