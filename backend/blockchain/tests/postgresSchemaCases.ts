import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { runInTransaction, type Database } from '../models/db.js';
import { PostgresDatabase, type PostgresConfig } from '../models/postgresAdapter.js';
import { hashNewRecord } from '../utils/recordIntegrity.js';

interface Context {
  pg: PostgresDatabase;
  admin: PostgresDatabase;
  sqlite: Database;
  browser: PostgresConfig;
}

async function compareCatalog(pg: PostgresDatabase, sqlite: Database) {
  const columns = await sqlite.all(`
    SELECT m.name AS tbl, c.name AS col FROM sqlite_master m, pragma_table_info(m.name) c
    WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' ORDER BY 1,2`);
  assert.deepEqual(await pg.all(`
    SELECT table_name AS tbl, column_name AS col FROM information_schema.columns
    WHERE table_schema='zakatchain' AND table_name<>'sealed_distribution_ids' ORDER BY 1,2`), columns);
  assert.deepEqual(await pg.all(`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.connamespace='zakatchain'::regnamespace AND c.contype='p' ORDER BY 1,2`),
    await sqlite.all(`
      SELECT m.name AS tbl, c.name AS col FROM sqlite_master m, pragma_table_info(m.name) c
      WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' AND c.pk=1 ORDER BY 1,2`));
  const keys = await sqlite.all(`
    SELECT m.name AS tbl, k."from" AS col, k."table" AS parent, k."to" AS ref
    FROM sqlite_master m, pragma_foreign_key_list(m.name) k WHERE m.type='table' ORDER BY 1,2`);
  assert.deepEqual(await pg.all(`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col,
      c.confrelid::regclass::text AS parent, b.attname AS ref
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
    WHERE c.connamespace='zakatchain'::regnamespace AND c.contype='f' ORDER BY 1,2`), keys);
  const indexes = await sqlite.all(`
    SELECT m.name AS idx, i.name AS col, i.seqno AS pos, l."unique" AS uniq
    FROM sqlite_master m, pragma_index_info(m.name) i, pragma_index_list(m.tbl_name) l
    WHERE m.type='index' AND m.name LIKE 'idx_%' AND l.name=m.name ORDER BY 1,3`);
  assert.deepEqual(await pg.all(`
    SELECT c.relname AS idx, a.attname AS col, k.ord-1 AS pos, i.indisunique::int AS uniq
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(num,ord)
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num
    WHERE c.relnamespace='zakatchain'::regnamespace AND c.relname LIKE 'idx_%' ORDER BY 1,3`), indexes);
  assert.deepEqual(await pg.all(`
    SELECT tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relnamespace='zakatchain'::regnamespace AND NOT t.tgisinternal ORDER BY 1`),
    await sqlite.all("SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name"));
}

async function checkAccess({ admin, pg, browser }: Context) {
  assert.deepEqual(await pg.get(`
    SELECT current_user AS actor, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`),
    { actor: 'zc_backend', rolsuper: false, rolbypassrls: false });
  assert.deepEqual(await pg.get(`
    SELECT count(*) AS tables, count(*) FILTER (WHERE relrowsecurity) AS protected
    FROM pg_class WHERE relnamespace='zakatchain'::regnamespace AND relkind='r'`), { tables: 16, protected: 16 });
  const web = new PostgresDatabase(browser);
  try {
    await assert.rejects(web.all('SELECT id FROM zakatchain.users'), { code: '42501' });
    await assert.rejects(web.all('SELECT id FROM zakatchain.sealed_distribution_ids'), { code: '42501' });
  } finally {
    await web.close();
  }
  await assert.rejects(pg.exec('CREATE TABLE zakatchain.forbidden (id bigint)'), { code: '42501' });
  await assert.rejects(pg.run('UPDATE audit_logs SET action=? WHERE id=?', 'invalid', -1), { code: '42501' });
  // Even an accidental SELECT grant must not expose rows. Roll back the test grants.
  const rollback = new Error('undo temporary grants');
  await assert.rejects(runInTransaction(admin, async () => {
    await admin.exec(`
      GRANT USAGE ON SCHEMA zakatchain TO zc_browser;
      GRANT SELECT ON zakatchain.campaigns TO zc_browser;
      SET LOCAL ROLE zc_browser`);
    assert.deepEqual(await admin.all('SELECT id FROM zakatchain.campaigns'), []);
    throw rollback;
  }), rollback);
}

async function checkSeal({ pg, admin }: Context) {
  await pg.run(`INSERT INTO transactions(id,amount,audit_salt,blockchain_status)
    VALUES (101,100,'v2:protected','PENDING_BLOCKCHAIN'), (102,100,'v2:open','PENDING_BLOCKCHAIN')`);
  await pg.run(`INSERT INTO transaction_allocations(id,transaction_id,region,amount)
    VALUES (103,101,'Bali',100),(104,102,'Bali',100)`);
  const hash = await hashNewRecord(pg, 101);
  await pg.run('UPDATE transactions SET audit_hash=? WHERE id=?', hash, 101);
  assert.deepEqual(await pg.all('SELECT id FROM sealed_distribution_ids WHERE id IN (101,102)'), [{ id: 101 }]);
  for (const field of ['id', 'amount', 'donor_name', 'recipient_name', 'category', 'region', 'timestamp',
    'proof_url', 'file_hash', 'audit_salt', 'audit_hash', 'campaign_id', 'mustahik_id']) {
    await assert.rejects(pg.run(`UPDATE transactions SET ${field}=${field} WHERE id=?`, 101), /Final report is immutable/);
  }
  await assert.rejects(pg.run('UPDATE transactions SET blockchain_status=NULL WHERE id=?', 101), /Invalid report transition/);
  await assert.rejects(pg.run('DELETE FROM transactions WHERE id=?', 101), { code: '42501' });
  await assert.rejects(admin.run('DELETE FROM zakatchain.transactions WHERE id=?', 101), /Revoke final reports/);
  await assert.rejects(pg.run("INSERT INTO transaction_allocations(transaction_id,region,amount) VALUES (101,'Bali',1)"),
    /Final allocation is immutable/);
  // Exercise the trigger itself even for operations denied by the API role's ACL.
  for (const statement of [
    'UPDATE zakatchain.transaction_allocations SET amount=10 WHERE id=103',
    'UPDATE zakatchain.transaction_allocations SET transaction_id=102 WHERE id=103',
    'UPDATE zakatchain.transaction_allocations SET transaction_id=101 WHERE id=104',
    'DELETE FROM zakatchain.transaction_allocations WHERE id=103',
  ]) await assert.rejects(admin.run(statement), /Final allocation is immutable/);
  await pg.run("UPDATE transactions SET blockchain_status='CONFIRMED', block_number=11 WHERE id=?", 101);
  await assert.rejects(pg.run("UPDATE transactions SET blockchain_status='PENDING_BLOCKCHAIN' WHERE id=?", 101),
    /Invalid report transition/);
  await pg.run("UPDATE transactions SET blockchain_status='REVOKED' WHERE id=?", 101);
  for (const status of ['PENDING_BLOCKCHAIN', 'CONFIRMED', null]) {
    await assert.rejects(pg.run('UPDATE transactions SET blockchain_status=? WHERE id=?', status, 101),
      /Invalid report transition/);
  }
  assert.equal(await hashNewRecord(pg, 101), hash);
}

async function checkSealRace({ pg, admin }: Context) {
  await pg.run("INSERT INTO transactions(id,amount,audit_salt,blockchain_status) VALUES(201,500,'v2:race','PENDING_BLOCKCHAIN')");
  const locked = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const sealing = runInTransaction(pg, async () => {
    const hash = await hashNewRecord(pg, 201);
    await pg.run('UPDATE transactions SET audit_hash=? WHERE id=201', hash);
    const row = await pg.get<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    locked.resolve(row!.pid);
    await release.promise;
    return hash;
  });
  const pid = await Promise.race([locked.promise, sealing.then(() => { throw new Error('Lock released early'); })]);
  const pending = pg.run("INSERT INTO transaction_allocations(transaction_id,region,amount) VALUES(201,'Bali',500)")
    .then(() => 'inserted', (err: Error) => err.message);
  try {
    // Wait for observed contention instead of assuming a sleep was long enough.
    let waiting = false;
    for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
      const row = await admin.get<{ waiting: boolean }>(`
        SELECT EXISTS(SELECT 1 FROM pg_stat_activity
          WHERE ?::integer = ANY(pg_blocking_pids(pid))) AS waiting`, pid);
      waiting = row?.waiting === true;
      if (!waiting) await delay(10);
    }
    assert.ok(waiting, 'allocation should wait for sealing');
  } finally {
    release.resolve();
  }
  const original = await sealing;
  assert.match(await pending, /Final allocation is immutable/);
  assert.equal(await hashNewRecord(pg, 201), original);
}

async function checkDraft(pg: PostgresDatabase) {
  await pg.run("INSERT INTO users(id,username,password,role) VALUES (310,'draft-owner',?,'AMIL')", crypto.randomUUID());
  await assert.rejects(pg.run("INSERT INTO distribution_drafts(owner_id,encrypted) VALUES(-1,'x')"), { code: '23503' });
  await assert.rejects(pg.run('INSERT INTO distribution_drafts(owner_id) VALUES(310)'), { code: '23514' });
  const draft = await pg.run("INSERT INTO distribution_drafts(owner_id,encrypted) VALUES(310,'fixture-only')");
  const report = await pg.get<{ timestamp: string }>(`
    INSERT INTO transactions(id,amount,blockchain_status) VALUES(310,100,'PENDING_BLOCKCHAIN') RETURNING timestamp`);
  assert.match(report!.timestamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  await assert.rejects(pg.run('UPDATE distribution_drafts SET transaction_id=310 WHERE id=?', draft.lastID),
    { code: '23514' });
  const finalize = () => pg.run(`
    UPDATE distribution_drafts SET encrypted=NULL, transaction_id=310
    WHERE id=? AND owner_id=310 AND version=1 AND transaction_id IS NULL`, draft.lastID);
  const writes = await Promise.all([finalize(), finalize()]);
  assert.deepEqual(writes.map(w => w.changes).sort(), [0, 1]);
  await assert.rejects(pg.run('INSERT INTO distribution_drafts(owner_id,transaction_id) VALUES(310,310)'),
    { code: '23505' });
}

async function checkProviderIndex(pg: PostgresDatabase) {
  const insert = (provider: string | null) => pg.run(
    "INSERT INTO payment_events(provider_tx_id,event_type) VALUES(?,'SYNTHETIC')", provider);
  await Promise.all([insert(null), insert(null)]);
  const outcomes = await Promise.allSettled([insert('parallel-event'), insert('parallel-event')]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  const failure = outcomes.find(result => result.status === 'rejected');
  assert.equal(failure?.reason.code, '23505');
  assert.deepEqual(await pg.get("SELECT COUNT(*) AS total FROM payment_events WHERE provider_tx_id='parallel-event'"), { total: 1 });
}

async function checkAtomicity(pg: PostgresDatabase) {
  await assert.rejects(runInTransaction(pg, async () => {
    await pg.run("INSERT INTO transactions(id,amount,blockchain_status) VALUES(410,800,'PENDING_BLOCKCHAIN')");
    await pg.run("INSERT INTO transaction_allocations(transaction_id,region,amount) VALUES(410,'Bali',800)");
    await pg.run("INSERT INTO audit_logs(actor_id,action,entity_type) VALUES(-1,'CREATE_TRANSACTION','TRANSACTION')");
  }), { code: '23503' });
  assert.equal(await pg.get('SELECT id FROM transactions WHERE id=410'), undefined);
  assert.equal(await pg.get('SELECT id FROM transaction_allocations WHERE transaction_id=410'), undefined);
}

export function registerSchemaCases(context: () => Context) {
  test('DB-04: SQLite columns, FK targets, ordered indexes and trigger names match', async () => {
    const { pg, sqlite } = context();
    await compareCatalog(pg, sqlite);
  });
  test('DB-04: private schema, restricted API permissions and browser RLS', () => checkAccess(context()));
  test('DB-04: draft constraints and competing finalizations', () => checkDraft(context().pg));
  test('DB-04: parallel provider events stay unique and allow multiple NULL references',
    () => checkProviderIndex(context().pg));
  test('DB-04: failed audit rolls back a report and all allocations', () => checkAtomicity(context().pg));
  test('DB-04: sealed reports and allocations cannot be edited, moved, deleted or reactivated',
    () => checkSeal(context()));
  test('DB-04: a parallel allocation waits for finalization and cannot change the sealed payload',
    () => checkSealRace(context()));
}
