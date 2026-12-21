import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { Client } from 'pg';
import { PostgresDatabase, type PostgresConfig } from '../models/postgresAdapter.js';
import { unseal } from '../utils/authSession.js';
import { canRegisterReport, checkRecord, type AuditRecord } from '../utils/recordIntegrity.js';
import { client, configure, signIn } from './postgresHttpCases.js';
import { proofRace, webhookRace } from './postgresConcurrencyCases.js';
import { backup, manifest, restore } from './postgresStagingBackup.js';

const stagingHostDigest = '0a6a2871884a2718ce63db0b57ac5076fea85539d980f2b27beae54c4e4159c7';
const draftPath = '/api/transactions/drafts';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const fields = {
  recipientName: 'DB09 Sintetis', amountDigits: '25000', donorName: '', category: 'Konsumsi', province: '',
  city: '', campaignId: '', mustahikId: '', multiRegion: false,
  allocations: Array.from({ length: 2 }, () => ({ province: '', city: '', amountDigits: '' })),
};

// Offline rendering only. The operator separately authorizes bootstrap, login and cleanup.
function plan(marker: string) {
  assert.ok(/^[a-f0-9]{32}$/.test(marker));
  const ddl = readFileSync(new URL('../models/postgresSchema.sql', import.meta.url), 'utf8');
  const template = readFileSync(new URL('./postgresStagingDrill.sql', import.meta.url), 'utf8');
  const [setup, cleanup] = template.replaceAll('@run', marker).split('-- @cleanup');
  assert.ok(setup && cleanup);
  const source = ddl.replaceAll('zakatchain', 'zc_db09_source').replaceAll('zc_backend', 'zc_db09_writer');
  const target = ddl.replaceAll('zakatchain', 'zc_db09_restore').replaceAll('zc_backend', 'zc_db09_recovery');
  // String replacement callbacks preserve the dollar quoting of PostgreSQL functions.
  const provision = setup.replace('-- @source-schema', () => source).replace('-- @restore-schema', () => target);
  process.stdout.write(JSON.stringify({ provision, cleanup }));
}

function connections() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  const socket = process.env.ZC_DB09_LOCAL_SOCKET;
  const integrated = process.argv[2] === '--integrated';
  assert.ok(!integrated || !socket, 'Integrated recovery requires the pinned staging host');
  const host = socket ?? ('db.' + process.env.ZC_DB07_PROJECT_REF + '.supabase.co');
  assert.ok(socket ? /^\/tmp\/zc-db09\.[a-zA-Z0-9]+$/.test(host) : digest(host) === stagingHostDigest);
  const cert = process.env.ZC_DB07_CA_FILE;
  assert.ok(cert && !process.stdin.isTTY);
  const ca = readFileSync(cert, 'utf8');
  const lines = readFileSync(0, 'utf8').trim().split(/\r?\n/);
  const [first, second, marker, publishable, key] = lines;
  assert.ok(lines.length === (integrated ? 5 : 3) && first && second && first !== second && marker && /^[a-f0-9]{32}$/.test(marker));
  assert.ok(!integrated || (publishable && key));
  assert.ok([first, second].every(value => /^[a-f0-9]{96}$/.test(value)) && ca.includes('BEGIN CERTIFICATE'));
  const common = { host, port: socket ? 55479 : 5432, database: 'postgres', ca };
  return {
    auth: integrated && publishable && key ? { url: 'https://' + host.slice(3), publishable, key } : undefined,
    source: { ...common, user: 'zc_db09_writer', password: first, max: 4 },
    target: { ...common, user: 'zc_db09_recovery', password: second, max: 1 },
    marker: 'DB09-' + marker,
  };
}

async function preflight(db: PostgresDatabase, config: PostgresConfig, schema: string, other: string, marker: string) {
  const state = await db.get<{ safe: boolean; tls: string | null }>(`
    SELECT s.version AS tls, current_user=session_user AND r.rolname=? AND current_schema()=?
      AND (CASE WHEN inet_server_addr() IS NULL THEN ?=1 ELSE ?=0 AND s.ssl
        AND s.version IN ('TLSv1.2','TLSv1.3') AND current_setting('server_version_num')::int / 10000=17 END)
      AND obj_description(n.oid,'pg_namespace')=? AND shobj_description(r.oid,'pg_authid')=?
      AND r.rolvaliduntil BETWEEN clock_timestamp() AND clock_timestamp()+interval '15 minutes'
      AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit)
      AND NOT has_schema_privilege('zakatchain','USAGE,CREATE')
      AND NOT has_schema_privilege(?,'USAGE,CREATE') AND NOT has_schema_privilege(current_schema(),'CREATE')
      AND NOT has_table_privilege('audit_logs','UPDATE,DELETE,TRUNCATE')
      AND (SELECT count(*) FROM pg_class WHERE relnamespace=n.oid AND relkind='r' AND relrowsecurity)=16
      AND (SELECT count(*) FROM pg_constraint WHERE connamespace=n.oid AND contype='f' AND convalidated)=12 AS safe
    FROM pg_roles r JOIN pg_namespace n ON n.nspname=current_schema()
    JOIN pg_stat_ssl s ON s.pid=pg_backend_pid() WHERE r.rolname=current_user`,
  config.user, schema, Number(isAbsolute(config.host)), Number(isAbsolute(config.host)), marker, marker, other);
  assert.ok(state?.safe && (await manifest(db)).rows === 0);
  console.log('DB-09 empty private schema', schema, state.tls ?? 'unix');
}

async function disconnect(source: PostgresConfig, pg: PostgresDatabase) {
  const session = new Client({
    ...source, connectionTimeoutMillis: 5000, statement_timeout: 5000,
    ssl: isAbsolute(source.host) ? false : { rejectUnauthorized: true, ca: source.ca! },
  });
  await session.connect();
  try {
    await session.query('BEGIN');
    const changed = await session.query('UPDATE campaigns SET current_amount=0 WHERE current_amount=250000');
    assert.equal(changed.rowCount, 1);
  } finally {
    // Disconnect before COMMIT. A lost acknowledgement after COMMIT is a different failure mode.
    await session.end();
  }
  await pg.transaction(async () => {
    assert.deepEqual(await pg.get('SELECT current_amount FROM campaigns FOR UPDATE'), { current_amount: 250000 });
  });
}

async function seed(base: string, pg: PostgresDatabase, source: PostgresConfig) {
  const request = client(base);
  const staff = await signIn(pg, request, true);
  const donor = await signIn(pg, request, false);
  const owner = new PostgresDatabase({ ...source, max: 1 });
  try {
    const context = { base, pg, owner };
    await webhookRace(context, true);
    console.log('DB-09 six signed deliveries, one credit, one event, one audit');
    await proofRace(context, staff.cookie, digest(png), true);
    console.log('DB-09 revocation won, approval 409, hash unchanged');
  } finally {
    await owner.close();
  }
  await disconnect(source, pg);
  console.log('DB-09 disconnect rolled back before commit');
  await request(draftPath, 201, staff.cookie, { fields });
  return { staff, donor };
}

async function verifyDraft(base: string, pg: PostgresDatabase, sessions: Awaited<ReturnType<typeof seed>>) {
  const { staff, donor } = sessions;
  const row = await pg.get<{ id: number; version: number; encrypted: string }>(
    'SELECT id, version, encrypted FROM distribution_drafts WHERE owner_id=?', staff.id);
  assert.ok(row && !row.encrypted.includes(fields.recipientName));
  const label = (id: number) => 'distribution-draft:' + id + ':' + row.id + ':' + row.version;
  assert.throws(() => unseal(row.encrypted, label(donor.id)));
  const key = process.env.AUTH_ENCRYPTION_KEY!;
  try {
    process.env.AUTH_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    assert.throws(() => unseal(row.encrypted, label(staff.id)));
  } finally {
    process.env.AUTH_ENCRYPTION_KEY = key;
  }
  const request = client(base);
  await request(draftPath, 401);
  await request(draftPath, 403, donor.cookie);
  const drafts = (await request(draftPath, 200, staff.cookie)).body;
  assert.ok(Array.isArray(drafts) && drafts.length === 1);
  assert.deepEqual(drafts[0].fields, fields);
}

async function verifyReport(pg: PostgresDatabase, root: string, proof: Buffer) {
  const row = await pg.get<AuditRecord & { blockchain_status: string }>('SELECT * FROM transactions');
  assert.ok(row && row.blockchain_status === 'REVOKED' && row.proof_status === 'REJECTED');
  assert.equal(await checkRecord(pg, row), 'UNAVAILABLE');
  assert.ok(row.file_hash === digest(proof));
  writeFileSync(join(root, 'fixture.png'), proof, { flag: 'wx', mode: 0o600 });
  assert.equal(await checkRecord(pg, row), 'MATCH');
  assert.equal(await canRegisterReport(pg, row), false);
  await assert.rejects(pg.run("UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=?", row.id),
    { code: '23514' });
  await assert.rejects(pg.run('UPDATE transactions SET amount=1 WHERE id=?', row.id), { code: '23514' });
  assert.deepEqual(await pg.get('SELECT current_amount FROM campaigns'), { current_amount: 250000 });
  assert.deepEqual(await pg.get("SELECT count(*) AS n FROM payment_events"), { n: 1 });
}

async function run(root: string, config: ReturnType<typeof connections>, writer: PostgresDatabase, recovery: PostgresDatabase) {
  const { app, setDatabaseForTests } = await import('../index.js');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    const proof = join(root, 'fixture.png');
    writeFileSync(proof, png, { mode: 0o600 });
    setDatabaseForTests(writer);
    const sessions = await seed(base, writer, config.source);
    const before = await manifest(writer);
    const image = readFileSync(proof);
    const archive = backup(config.source, before.rows);
    assert.deepEqual(await manifest(writer), before);
    const started = performance.now();
    const restoredRoot = mkdtempSync(join(root, 'restored-'));
    process.env.UPLOAD_DIR = restoredRoot;
    restore(config.target, archive);
    setDatabaseForTests(recovery);
    assert.deepEqual(await manifest(recovery), before);
    await verifyDraft(base, recovery, sessions);
    await verifyReport(recovery, restoredRoot, image);
    assert.deepEqual(await manifest(writer), before);
    const ms = Math.round(performance.now() - started);
    assert.ok(ms <= 15 * 60_000);
    console.log('DB-09 recovery passed', before.rows, 'rows, 16 tables,', before.sequences.length, 'sequences,', ms, 'ms');
  } finally {
    setDatabaseForTests(undefined);
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function main() {
  if (process.argv[2] === '--plan') return plan(process.argv[3] ?? '');
  const config = connections();
  const root = mkdtempSync(join(tmpdir(), 'zc-db09-http-'));
  const writer = new PostgresDatabase(config.source);
  const recovery = new PostgresDatabase(config.target);
  try {
    configure(root);
    await preflight(writer, config.source, 'zc_db09_source', 'zc_db09_restore', config.marker);
    await preflight(recovery, config.target, 'zc_db09_restore', 'zc_db09_source', config.marker);
    if (config.auth) {
      const { integratedRecovery } = await import('./supabaseRecoveryCases.js');
      await integratedRecovery({ ...config, auth: config.auth, writer, recovery, png, fields, verifyDraft });
    } else {
      await run(root, config, writer, recovery);
    }
  } finally {
    await Promise.all([writer.close(), recovery.close()]);
    rmSync(root, { force: true, recursive: true });
  }
}

main().catch((error: unknown) => {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'FAILED';
  const frame = error instanceof Error ? error.stack?.match(/(?:postgres|supabase)\w+\.ts:\d+:\d+/g)?.slice(0, 3).join(' ') : '';
  const command = error instanceof Error ? error.message.match(/^(pg_dump|psql) failed( at line \d+)?$/)?.[0] : '';
  console.error(process.argv[2] === '--integrated' ? 'DB-11' : 'DB-09',
    /^[A-Z0-9_]+$/.test(code) ? code : 'FAILED', frame ?? '', command ?? '');
  process.exitCode = 1;
});
