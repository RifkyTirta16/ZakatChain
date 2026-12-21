import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { PostgresConfig, PostgresDatabase } from '../models/postgresAdapter.js';

const tables = [
  'users', 'local_profiles', 'auth_sessions', 'mfa_factors', 'transactions', 'payments',
  'reconciliation_logs', 'anomalies', 'poverty_stats', 'campaigns', 'donations', 'payment_events',
  'audit_logs', 'mustahik', 'transaction_allocations', 'distribution_drafts',
] as const;
type Counts = { rows: number; digest: string };

export async function manifest(pg: PostgresDatabase) {
  return pg.transaction(async () => {
    // Only compile-time identifiers. Preserve timestamps, nulls and integers in PostgreSQL.
    const contents: Counts[] = [];
    for (const table of tables) {
      const row = await pg.get<Counts>(`SELECT count(*) AS rows,
        encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t))::text,'[]'),'UTF8')),'hex') AS digest
        FROM ${table} AS t`);
      assert.ok(row);
      contents.push(row);
    }
    const sequences = await pg.all<{ sequencename: string; last_value: number | null }[]>(
      'SELECT sequencename,last_value FROM pg_sequences WHERE schemaname=current_schema() ORDER BY sequencename');
    assert.ok(sequences.length > 0);
    return { contents, sequences, rows: contents.reduce((sum, item) => sum + item.rows, 0) };
  });
}

function databaseTool(binary: 'pg_dump' | 'psql', args: string[], config: PostgresConfig, input?: string) {
  const ca = process.env.ZC_DB07_CA_FILE;
  assert.ok(ca && config.password && config.database === 'postgres');
  // No shell, password arguments, inherited libpq settings, persistent dump or raw stderr.
  const output = spawnSync(binary, ['-w', ...args], {
    env: {
      PATH: process.env.PATH, PGHOST: config.host, PGPORT: String(config.port), PGDATABASE: config.database,
      PGUSER: config.user, PGPASSWORD: config.password, PGSSLMODE: 'verify-full', PGSSLROOTCERT: ca,
      PGCONNECT_TIMEOUT: '8', PGCLIENTENCODING: 'UTF8', LC_ALL: 'C',
    },
    input, encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
  });
  if (output.status !== 0) {
    const line = output.stderr?.match(/(?:line |<stdin>:)(\d+)/)?.[1];
    throw new Error(binary + ' failed' + (line ? ' at line ' + line : ''));
  }
  return output.stdout;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export function backup(source: PostgresConfig, rows: number) {
  assert.equal(source.user, 'zc_db09_writer');
  // INSERT is required for restoring into tables with RLS. The writer has no BYPASSRLS.
  const sql = databaseTool('pg_dump', [
    '--schema=zc_db09_source', '--data-only', '--inserts', '--enable-row-security',
    '--no-owner', '--no-privileges', '--no-comments', '--no-security-labels',
  ], source);
  const inserts = sql.match(/^INSERT INTO zc_db09_source\./gm);
  assert.ok(rows > 0 && inserts?.length === rows && sql.includes('SET row_security = on;'));
  return { sql, checksum: digest(sql) };
}

export function restore(target: PostgresConfig, archive: ReturnType<typeof backup>) {
  assert.equal(target.user, 'zc_db09_recovery');
  assert.ok(archive.checksum === digest(archive.sql), 'Corrupt DB-09 snapshot');
  // Keep literal data untouched. Only rewrite the two object qualifiers emitted by pg_dump.
  const sql = archive.sql
    .replace(/^INSERT INTO zc_db09_source\./gm, 'INSERT INTO zc_db09_restore.')
    .replace(/^SELECT pg_catalog\.setval\('zc_db09_source\./gm, "SELECT pg_catalog.setval('zc_db09_restore.");
  assert.ok(!sql.includes('zc_db09_source.') && !/^SET row_security = off/m.test(sql));
  databaseTool('psql', ['-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1', '-f', '-'], target, sql);
}
