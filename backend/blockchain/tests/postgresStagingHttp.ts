import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PostgresDatabase, type PostgresConfig } from '../models/postgresAdapter.js';
import { configure, exercise } from './postgresHttpCases.js';
import { stagingFixtures, type Fixtures } from './supabaseStagingFixtures.js';
import { exerciseSupabase } from './supabaseStagingCases.js';

// Pin the approved staging host. No generic DATABASE_URL or fallback to the main project.
const stagingHostDigest = '0a6a2871884a2718ce63db0b57ac5076fea85539d980f2b27beae54c4e4159c7';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

const integrated = process.argv[2] === '--supabase';
const phase = integrated ? 'DB-08' : 'DB-07';

function connection() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  const ref = process.env.ZC_DB07_PROJECT_REF ?? '';
  const host = 'db.' + ref + '.supabase.co';
  assert.ok(createHash('sha256').update(host).digest('hex') === stagingHostDigest, 'Unapproved staging host');
  const cert = process.env.ZC_DB07_CA_FILE;
  assert.ok(cert && !process.stdin.isTTY, 'Provide the Supabase CA file and pipe a short-lived password');
  const ca = readFileSync(cert, 'utf8');
  const lines = readFileSync(0, 'utf8').trim().split(/\r?\n/);
  assert.equal(lines.length, integrated ? 3 : 1, 'Unexpected staging input');
  const [password = '', publishable = '', key = ''] = lines;
  assert.ok(password.length >= 32 && ca.includes('BEGIN CERTIFICATE'), 'Missing staging credentials');
  const config: PostgresConfig = { host, user: 'zc_db07_test', database: 'postgres', port: 5432, ca, password, max: 1 };
  const fixtures = integrated ? stagingFixtures('https://' + ref + '.supabase.co', publishable, key) : undefined;
  return { config, fixtures };
}

async function selectStagingRole(db: PostgresDatabase) {
  const session = await db.get<{ tls: string; restricted: boolean }>(`
    SELECT s.version AS tls,
      s.ssl AND current_user = session_user AND session_user = 'zc_db07_test'
      AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolinherit)
      AND r.rolvaliduntil BETWEEN now() AND now() + interval '15 minutes'
      AND current_database() = 'postgres' AND current_setting('server_version_num')::int / 10000 = 17
      AND NOT has_schema_privilege('zakatchain', 'CREATE,USAGE')
      AND pg_has_role('zc_backend','SET') AS restricted
    FROM pg_stat_ssl s JOIN pg_roles r ON r.rolname=session_user WHERE s.pid=pg_backend_pid()`);
  assert.ok(session?.restricted && ['TLSv1.2','TLSv1.3'].includes(session.tls), 'Unexpected TLS session or role');
  await db.exec('SET LOCAL ROLE zc_backend; SET LOCAL search_path = zakatchain');
  const role = await db.get<{ restricted: boolean }>(`
    SELECT NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)
      AND current_schema()='zakatchain' AND NOT has_schema_privilege('zakatchain','CREATE')
      AND NOT has_table_privilege('transactions','DELETE,TRUNCATE')
      AND NOT has_table_privilege('audit_logs','UPDATE,DELETE,TRUNCATE') AS restricted
    FROM pg_roles WHERE rolname=current_user AND current_user='zc_backend'`);
  assert.ok(role?.restricted, 'Unexpected backend privileges');
  return session.tls;
}

async function requireEmpty(db: PostgresDatabase) {
  await db.exec(`DO $guard$
    DECLARE tbl regclass; occupied boolean; n integer := 0;
    BEGIN
      FOR tbl IN SELECT oid FROM pg_class WHERE relnamespace='zakatchain'::regnamespace
        AND relkind='r' AND relrowsecurity
      LOOP
        EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s)',tbl) INTO occupied;
        IF occupied THEN RAISE EXCEPTION 'Non-empty staging table'; END IF;
        n := n+1;
      END LOOP;
      IF n<>16 THEN RAISE EXCEPTION 'Staging schema mismatch'; END IF;
    END $guard$`);
}

// One sequential loopback scenario, never a server adapter. The outer transaction
// owns the only client. Application transactions can release savepoints, not commit.
class RollbackDatabase extends PostgresDatabase {
  private inOperation = false;

  override async transaction<T>(operation: () => Promise<T>): Promise<T> {
    if (this.inOperation) throw new Error('Concurrent or nested staging transaction');
    this.inOperation = true;
    try {
      await this.exec('SAVEPOINT db07_request');
      const result = await operation();
      await this.exec('RELEASE SAVEPOINT db07_request');
      return result;
    } catch (error) {
      await this.exec('ROLLBACK TO SAVEPOINT db07_request; RELEASE SAVEPOINT db07_request');
      throw error;
    } finally {
      this.inOperation = false;
    }
  }

  async probe(run: (db: RollbackDatabase) => Promise<void>) {
    const discard = new Error('DB-07 rollback');
    try {
      await super.transaction(async () => {
        const tls = await selectStagingRole(this);
        await requireEmpty(this);
        console.log(phase, 'connected over ' + tls + ' as restricted role on empty staging');
        await run(this);
        throw discard;
      });
    } catch (error) {
      if (error !== discard) throw error;
      return;
    }
    throw new Error('DB-07 expected rollback');
  }
}

async function exerciseHttp(db: RollbackDatabase, fixtures?: Fixtures) {
  const { app, setDatabaseForTests } = await import('../index.js');
  // HTTP handlers must retain the adapter's AsyncLocalStorage transaction context.
  const server = createServer(AsyncLocalStorage.bind(app));
  setDatabaseForTests(db);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    if (fixtures) await exerciseSupabase(base, db, png, fixtures);
    else await exercise(base, db, png);
    const summary = await db.get(`SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM payment_events WHERE event_type='SANDBOX_CONFIRMED') AS paid,
      (SELECT COUNT(*) FROM transactions WHERE blockchain_status='PENDING_BLOCKCHAIN'
        AND audit_hash IS NOT NULL AND file_hash IS NOT NULL AND tx_hash IS NULL) AS pending,
      (SELECT COUNT(*) FROM audit_logs WHERE action='FINALIZE_DRAFT') AS finalized`);
    assert.deepEqual(summary, { users: 2, paid: 1, pending: 1, finalized: 1 });
    console.log(phase, 'HTTP passed: MFA, access, BSZ, mapping, reconciliation, sandbox, drafts, proof MATCH, pending');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    setDatabaseForTests(undefined);
  }
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'zc-db07-http-'));
  try {
    configure(root);
    const { config, fixtures } = connection();
    const db = new RollbackDatabase(config);
    try {
      await db.probe(client => fixtures
        ? fixtures(data => exerciseHttp(client, data))
        : exerciseHttp(client));
    } finally {
      await db.close();
    }
    const verifier = new PostgresDatabase(config);
    try {
      await verifier.transaction(async () => {
        await selectStagingRole(verifier);
        await requireEmpty(verifier);
      });
    } finally {
      await verifier.close();
    }
    console.log(phase, 'rollback verified in a new TLS session: 16 empty tables');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'FAILED';
  // Never print assertion operands, provider responses or credentials.
  const frame = error instanceof Error ? error.stack?.match(/(?:supabaseStaging\w+|postgres\w+)\.ts:\d+:\d+/)?.[0] : '';
  console.error(phase, /^[A-Z0-9_]+$/.test(code) ? code : 'FAILED', frame ?? 'Check staging, role and TLS');
  process.exitCode = 1;
});
