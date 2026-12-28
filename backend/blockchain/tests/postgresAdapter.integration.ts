import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ethers } from 'ethers';
import type { Request } from 'express';
import { initDb, runInTransaction, type Database } from '../models/db.js';
import { PostgresDatabase } from '../models/postgresAdapter.js';
import { registerSchemaCases } from './postgresSchemaCases.js';
import { rehearseStaging } from './postgresStagingCases.js';
import { runConcurrencyCases, runMfaRaces } from './postgresConcurrencyCases.js';
import { compareHttp, withPostgresHttp } from './postgresHttpCases.js';
import { generateAuditHash } from '../utils/crypto.js';
import { requireAuditLog } from '../utils/auditLogger.js';
import { recordChainChange } from '../services/chainWriteService.js';
import { applyProviderSettlement } from '../utils/paymentSettlement.js';
import {
  canRegisterReport, checkRecord, hashNewRecord, loadAllocations, recordHash, type AuditRecord,
} from '../utils/recordIntegrity.js';

// Opt-in suite. Never consume a configured PG target, signer, or real proof directory.
assert.equal(process.env.NODE_ENV, 'test');
const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
const root = mkdtempSync('/tmp/zc-db04-');
const data = join(root, 'data');
const options = { env: { PATH: process.env.PATH, LC_ALL: 'C' } };
const connection = { host: root, port: 55478, user: 'zc_backend', database: 'postgres' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const digest = createHash('sha256').update(png).digest('hex');
let started = false;
let admin: PostgresDatabase;
let pg: PostgresDatabase;
let sqlite: Database;

before(async () => {
  process.env.UPLOAD_DIR = root;
  writeFileSync(join(root, 'fixture.png'), png);
  execFileSync(join(bin, 'initdb'), [
    '-D', data, '--auth-local=peer', '--auth-host=reject', '--no-locale', '--encoding=UTF8',
  ], options);
  // Limit the temporary cluster to this OS user and the test-only database roles.
  const user = userInfo().username;
  assert.match(user, /^[a-zA-Z_][a-zA-Z0-9_-]*$/);
  writeFileSync(join(data, 'pg_hba.conf'), 'local postgres,zc_restore,zc_http,zc_races all peer map=fixture\n');
  writeFileSync(join(data, 'pg_ident.conf'), [user, 'zc_backend', 'zc_browser']
    .map(role => `fixture ${user} ${role}\n`).join(''));
  execFileSync(join(bin, 'pg_ctl'), [
    '-D', data, '-l', join(root, 'postgres.log'), '-o',
    `-c listen_addresses='' -k ${root} -p ${connection.port}`, '-w', 'start',
  ], options);
  started = true;
  admin = new PostgresDatabase({ ...connection, user });
  assert.deepEqual(await admin.get("SELECT inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AS local"), { local: true });
  await rehearseStaging(admin);
  const ddl = readFileSync(new URL('../models/postgresSchema.sql', import.meta.url), 'utf8');
  await runInTransaction(admin, async () => {
    await admin.exec(`
      CREATE ROLE zc_backend LOGIN;
      CREATE ROLE zc_browser LOGIN;
      ALTER ROLE zc_backend SET search_path = zakatchain;
    `);
    await admin.exec(ddl);
  });
  pg = new PostgresDatabase(connection);
  sqlite = await initDb(':memory:');
  for (const db of [sqlite, pg]) {
    await db.run("INSERT INTO campaigns (id,title,target_amount) VALUES (22,'Fixture',?)", 1_000_000_000_000);
    await db.run("INSERT INTO mustahik (id,full_name,category_asnaf,region) VALUES (6,'Penerima Uji','Miskin','Bali')");
  }
});

after(async () => {
  try {
    await pg?.close();
    await admin?.close();
    await sqlite?.close();
  } finally {
    if (started) execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-w', 'stop', '-m', 'fast'], options);
    rmSync(root, { recursive: true, force: true });
  }
});

const fixtures = [
  { id: 1, label: 'v2 nulls', amount: 20000 },
  { id: 8, label: 'v2 maximum and ordered allocations', amount: 1_000_000_000_000 },
  { id: 9, label: 'v2 minimum and empty text', amount: 1 },
  { id: 12, label: 'legacy salt', amount: 20000 },
  { id: 30, label: 'legacy record ID', amount: 20000 },
  { id: 46, label: 'legacy content without proof', amount: 20000 },
  { id: 47, label: 'v2 revoked', amount: 20000 },
];

async function store(db: Database, { id, amount }: typeof fixtures[number]) {
  const legacy = id === 46;
  const multi = id === 8;
  const rejected = legacy || id === 47;
  const salt = id === 12 ? 'fixture-old' : legacy || id === 30 ? null : 'v2:fixture';
  const fields = {
    amount, donor_name: multi ? "Uji É ' / 甲" : id === 9 ? '' : null,
    recipient_name: 'Penerima Uji', category: 'Konsumsi', region: multi ? 'Multi-Wilayah (2 daerah)' : 'Bali',
    proof_url: legacy ? null : '/uploads/fixture.png', file_hash: legacy ? null : digest,
  };
  await db.run(`INSERT INTO transactions
    (id, amount, donor_name, recipient_name, category, region, proof_url, file_hash, audit_salt,
     campaign_id, mustahik_id, timestamp, proof_status, blockchain_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, ...Object.values(fields), salt, multi ? 22 : null, multi ? 6 : null, '2026-12-31 17:00:00',
      rejected ? 'REJECTED' : 'PENDING', id === 47 ? 'REVOKED' : 'PENDING_BLOCKCHAIN']);
  if (multi) {
    const statement = await db.prepare(`INSERT INTO transaction_allocations
      (id,transaction_id,region,amount,notes) VALUES (?,?,?,?,?)`);
    await statement.run(22, id, 'Bali', 300_000_000_000, 'Uji');
    await statement.run(11, id, 'Jawa Barat', 700_000_000_000, null);
    await statement.finalize();
  }
  const row = await db.get<AuditRecord>('SELECT * FROM transactions WHERE id = ?', id);
  assert.ok(row);
  const hash = legacy ? generateAuditHash(fields) : salt?.startsWith('v2:')
    ? await hashNewRecord(db, id) : recordHash(row, []);
  const update = await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', hash, id);
  assert.equal(update.changes, 1);
}

async function read(db: Database, id: number) {
  const row = await db.get<AuditRecord>(`SELECT id, amount, donor_name, recipient_name, category, region,
    proof_url, file_hash, audit_salt, campaign_id, mustahik_id, timestamp, proof_status, audit_hash,
    blockchain_status FROM transactions WHERE id = ?`, [id]);
  assert.ok(row?.audit_hash);
  return {
    row, key: ethers.id(row.audit_hash), allocations: await loadAllocations(db, id),
    integrity: await checkRecord(db, row), eligible: await canRegisterReport(db, row),
  };
}

for (const fixture of fixtures) {
  test('SQLite and pg parity: ' + fixture.label, async () => {
    for (const db of [sqlite, pg]) await runInTransaction(db, () => store(db, fixture));
    const result = await read(pg, fixture.id);
    assert.deepEqual(result, await read(sqlite, fixture.id));
    assert.equal(result.integrity, fixture.label.startsWith('legacy') ? 'LEGACY_MATCH' : 'MATCH');
    assert.equal(result.eligible, fixture.id !== 46 && fixture.id !== 47);
    if (fixture.id === 8) {
      assert.deepEqual(result.allocations.map(a => a.region), ['Jawa Barat', 'Bali']);
      assert.notEqual(recordHash(result.row, result.allocations.toReversed()), result.row.audit_hash);
    }
  });
}

test('safe integers, aggregate types, timestamps, bind parameters and generated IDs', async () => {
  const data = await pg.get("SELECT ?::bigint AS amount, ?::timestamp AS stamp, ?::text AS name, SUM(id) AS total FROM (VALUES (53::bigint), (100::bigint)) AS fixture(id)",
    1_000_000_000_000, '2026-12-31 17:00:00', "O'Neil?");
  assert.deepEqual(data, { amount: 1_000_000_000_000, stamp: '2026-12-31 17:00:00', name: "O'Neil?", total: 153 });
  await assert.rejects(pg.get('SELECT 9007199254740992::bigint'), /safe/);
  await assert.rejects(pg.get('SELECT 9007199254740992::numeric'), /safe/);
  const inserted = await pg.run("INSERT INTO users (username,password,role) VALUES ('fixture',?,'USER')", crypto.randomUUID());
  assert.deepEqual(inserted, { lastID: 1, changes: 1 });
  assert.equal(await pg.get('SELECT id FROM users WHERE id=?', 100), undefined);
});

test('one client per transaction, concurrent readers stay outside and rollback includes audit', async () => {
  const pid = () => pg.get<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  const outside = Promise.withResolvers<void>();
  const written = Promise.withResolvers<number>();
  const writer = runInTransaction(pg, async () => {
    const first = await pid();
    assert.ok(first);
    await requireAuditLog({ db: pg } as Request, 'TEST', 'TRANSACTION', 8);
    await assert.rejects(runInTransaction(pg, async () => 1), /Nested/);
    assert.deepEqual(await pid(), first);
    written.resolve(first.pid);
    await outside.promise;
    throw new Error('rollback fixture');
  });
  try {
    const writerPid = await Promise.race([written.promise, writer]);
    assert.notEqual((await pid())?.pid, writerPid);
    assert.deepEqual(await pg.all('SELECT action FROM audit_logs'), []);
  } finally {
    outside.resolve();
    await assert.rejects(writer, /rollback fixture/);
  }
  assert.deepEqual(await pg.all('SELECT action FROM audit_logs'), []);
});

test('a swallowed SQL failure cannot commit and the next checkout works', async () => {
  const single = new PostgresDatabase({ ...connection, max: 1 });
  try {
    await assert.rejects(runInTransaction(single, async () => {
      await single.run("INSERT INTO audit_logs(action,entity_type) VALUES ('ROLLBACK','TEST')");
      await assert.rejects(single.get('SELECT 1/0'), /division by zero/);
    }), /aborted/);
    assert.deepEqual(await single.all('SELECT action FROM audit_logs'), []);
  } finally {
    await single.close();
  }
});

test('existing settlement and audit use the same client, duplicate event credits once', async () => {
  for (const db of [sqlite, pg]) await db.exec(`
    INSERT INTO campaigns(id,title,target_amount) VALUES(1,'Synthetic campaign',50000);
    INSERT INTO donations(id,campaign_id,amount,status,payment_reference) VALUES(1,1,50000,'PENDING','test');
    INSERT INTO payments(payment_session_id,status,amount) VALUES('test','PENDING',50000);
  `);
  const settle = (db: Database) => applyProviderSettlement({ db } as Request, {
    sessionId: 'test', status: 'SUCCESS', expectedAmount: 50000, providerTxId: 'synthetic-event',
  });
  for (const db of [sqlite, pg]) {
    assert.equal((await settle(db)).body.status, 'EVENT_PROCESSED');
    assert.equal((await settle(db)).body.status, 'ALREADY_PROCESSED');
  }
  const state = (db: Database) => db.all(`
    SELECT c.current_amount, d.status AS donation, p.status AS payment, e.event_type
    FROM donations d JOIN campaigns c ON c.id=d.campaign_id JOIN payments p ON p.payment_session_id=d.payment_reference
    JOIN payment_events e ON e.donation_id=d.id WHERE c.id=1`);
  assert.deepEqual(await state(pg), await state(sqlite));
  assert.deepEqual(await pg.all('SELECT current_amount FROM campaigns WHERE id=1'), [{ current_amount: 50000 }]);
  assert.deepEqual(await pg.all('SELECT action FROM audit_logs'), [{ action: 'PAYMENT_CONFIRMED' }]);
});

test('recordChainChange preserves hash and sticky revocation without RPC', async () => {
  const fixture = { id: 51, label: 'v2 transitions', amount: 42000 };
  for (const db of [sqlite, pg]) {
    const req = { db } as Request;
    await runInTransaction(db, () => store(db, fixture));
    const original = await read(db, fixture.id);
    const ref = { id: fixture.id, hash: original.row.audit_hash! };
    const confirm = () => recordChainChange(req, {
      ...ref, action: 'REGISTER_CONFIRMED', status: 'CONFIRMED', block: 5, txHash: 'fixture-receipt',
    });
    await confirm();
    const confirmed = await read(db, fixture.id);
    assert.equal(confirmed.key, original.key);
    assert.equal(confirmed.integrity, 'MATCH');
    await recordChainChange(req, {
      ...ref, action: 'REVOKE_ON_CHAIN', status: 'REVOKED', reason: 'synthetic',
    });
    await assert.rejects(confirm(), /Report changed/);
    const revoked = await read(db, fixture.id);
    assert.equal(revoked.key, original.key);
    assert.equal(revoked.eligible, false);
    assert.deepEqual(await db.get('SELECT blockchain_status, proof_status FROM transactions WHERE id=?', fixture.id),
      { blockchain_status: 'REVOKED', proof_status: 'REJECTED' });
    assert.deepEqual(await db.all('SELECT action FROM audit_logs WHERE entity_id = ? ORDER BY id', fixture.id),
      [{ action: 'REGISTER_CONFIRMED' }, { action: 'REVOKE_ON_CHAIN' }]);
  }
  const history = (db: Database) => db.all(
    'SELECT action,entity_type,entity_id,old_value,new_value FROM audit_logs WHERE entity_id=? ORDER BY id', fixture.id);
  assert.deepEqual(await history(pg), await history(sqlite));
  assert.deepEqual(await read(pg, fixture.id), await read(sqlite, fixture.id));
});

registerSchemaCases(() => ({ pg, sqlite, admin, browser: { ...connection, user: 'zc_browser' } }));

test('DB-04: restoring the isolated schema preserves a revoked report, proof and permissions', async () => {
  const fixture = { id: 901, label: 'v2 restore', amount: 17000 };
  await runInTransaction(pg, () => store(pg, fixture));
  const original = await read(pg, fixture.id);
  await recordChainChange({ db: pg } as Request, {
    id: fixture.id, hash: original.row.audit_hash!, status: 'REVOKED', action: 'REVOKE_ON_CHAIN',
  });
  const source = await read(pg, fixture.id);
  const args = ['--no-password', '-h', root, '-p', String(connection.port), '-U', userInfo().username];
  const dump = execFileSync(join(bin, 'pg_dump'), [
    ...args, '--format=custom', '--schema=zakatchain', '-d', connection.database,
  ], options);
  await admin.exec('CREATE DATABASE zc_restore');
  execFileSync(join(bin, 'pg_restore'), [
    ...args, '--exit-on-error', '--single-transaction', '-d', 'zc_restore',
  ], { ...options, input: dump });
  const restored = new PostgresDatabase({ ...connection, database: 'zc_restore' });
  try {
    const result = await read(restored, fixture.id);
    assert.deepEqual(result, source);
    assert.equal(result.integrity, 'MATCH');
    assert.equal(result.key, original.key);
    assert.equal(result.eligible, false);
    await assert.rejects(restored.run("UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=?", fixture.id),
      /Invalid report transition/);
    await assert.rejects(restored.run('DELETE FROM transactions WHERE id=?', fixture.id), { code: '42501' });
  } finally {
    await restored.close();
  }
});

test('DB-04.5 Express parity with private PostgreSQL and SQLite', async () => {
  await admin.exec('CREATE DATABASE zc_http');
  await compareHttp(root, { ...connection, database: 'zc_http' }, png);
});

test('DB-05: isolated PostgreSQL under contention and service failures', async t => {
  await admin.exec('CREATE DATABASE zc_races');
  await withPostgresHttp(root, { ...connection, database: 'zc_races' },
    context => runConcurrencyCases(t, context, digest));
});

test('AU2-02: concurrent MFA enrollment consumes one ticket once', t => runMfaRaces(t, pg, admin));
