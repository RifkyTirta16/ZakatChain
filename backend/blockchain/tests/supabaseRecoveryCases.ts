import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { Request } from 'express';
import type { PostgresConfig, PostgresDatabase } from '../models/postgresAdapter.js';
import { recordChainChange } from '../services/chainWriteService.js';
import { findSession, PENDING_COOKIE, readData, SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { proofName, readProof } from '../utils/proofStorage.js';
import { canRegisterReport, checkRecord, type AuditRecord } from '../utils/recordIntegrity.js';
import { totpAtStep } from '../utils/totp.js';
import { client } from './postgresHttpCases.js';
import { backup, manifest, restore } from './postgresStagingBackup.js';
import { enrollAdmin, firstLogin, verifyProof } from './supabaseStagingCases.js';
import { stagingFixtures, type Fixtures, type Identity } from './supabaseStagingFixtures.js';

type Session = Awaited<ReturnType<typeof firstLogin>>;
type Context = {
  source: PostgresConfig;
  target: PostgresConfig;
  auth: { url: string; publishable: string; key: string };
  writer: PostgresDatabase;
  recovery: PostgresDatabase;
  png: Buffer;
  fields: object;
  verifyDraft: (base: string, db: PostgresDatabase, sessions: { staff: Session; donor: Session }) => Promise<void>;
};
type Http = ReturnType<typeof client>;
type Snapshot = Awaited<ReturnType<typeof seed>>;
const me = '/api/auth/me';

async function withServer<T>(db: PostgresDatabase, run: (base: string) => Promise<T>) {
  const { app, setDatabaseForTests } = await import('../index.js');
  setDatabaseForTests(db);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    await client(base)('/health', 200);
    return await run(base);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    setDatabaseForTests(undefined);
  }
}

async function logout(request: Http, ...sessions: Session[]) {
  for (const { cookie } of sessions) {
    await request('/api/auth/logout?all=true', 200, cookie, {});
    await request(me, 401, cookie);
  }
}

async function report(request: Http, admin: string, { writer, png }: Context) {
  const form = new FormData();
  const input = { recipient_name: 'Contoh Baru', category: 'Konsumsi', amount: '25000', region: 'Bali' };
  for (const [name, value] of Object.entries(input)) form.set(name, value);
  form.set('proof_file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'proof.png');
  const { body } = await request('/api/transactions', 201, admin, form);
  assert.ok(body.proof_attached && body.blockchain_status === 'PENDING_BLOCKCHAIN');
  const row = await writer.get<AuditRecord>('SELECT * FROM transactions WHERE id=?', body.id);
  assert.ok(row?.audit_hash && row.audit_hash === body.audit_hash && row.proof_url);
  assert.equal(await checkRecord(writer, row), 'MATCH');
  // Simulate only the local status and audit writes. There is no signer or public transaction.
  const req = { db: writer } as Request;
  const ref = { id: row.id, hash: row.audit_hash };
  await recordChainChange(req, { ...ref, status: 'CONFIRMED', action: 'REGISTER_CONFIRMED' });
  await recordChainChange(req, { ...ref, status: 'REVOKED', action: 'REVOKE_ON_CHAIN', reason: 'DB11 simulation' });
  return { ...ref, url: row.proof_url, digest: row.file_hash };
}

async function seed(base: string, context: Context, fixtures: Fixtures) {
  const request = client(base);
  const donor = await firstLogin(context.writer, request, fixtures.donor);
  const staff = await enrollAdmin(context.writer, request, fixtures.staff);
  assert.notEqual(staff.id, donor.id);
  console.log('DB-11 synthetic donor and staff enrolled');
  const { body } = await request('/api/payments/session', 201, donor.cookie, {
    amount: 150000, program_id: 'zakat-penghasilan',
  });
  assert.ok(typeof body.session_id === 'string');
  const payment = '/api/payments/sandbox/confirm/' + body.session_id;
  assert.equal((await request(payment, 200, donor.cookie, {})).body.status, 'PAID');
  await request('/api/transactions/drafts', 201, staff.cookie, { fields: context.fields });
  const ref = await report(request, staff.cookie, context);
  await logout(request, donor, staff);
  return { donor, staff, payment, ref };
}

async function restoreAdmin(request: Http, account: Identity, original: Snapshot['staff']) {
  const login = await request('/api/auth/login', 202, '', { email: account.email, password: account.password });
  assert.ok(login.body.mfaRequired === true && !login.body.setup);
  const ticket = login.cookie(PENDING_COOKIE);
  await request(me, 401, ticket);
  // Never reuse the enrollment step, even on a fast restore.
  const next = (original.step + 1) * 30_000;
  if (Date.now() < next) await delay(next - Date.now() + 100);
  const code = totpAtStep(original.secret, Math.floor(Date.now() / 30_000));
  const verified = await request('/api/auth/mfa/verify', 200, ticket, { code });
  const cookie = verified.cookie(SESSION_COOKIE_NAME);
  const { body } = await request(me, 200, cookie);
  const user = body.user as { id: number; role: string };
  assert.ok(user.id === original.id && user.role === 'ADMIN');
  return { id: user.id, cookie };
}

async function verifyPayment(request: Http, db: PostgresDatabase, cookie: string, payment: string) {
  assert.equal((await request(payment, 200, cookie, {})).body.status, 'ALREADY_PROCESSED');
  assert.deepEqual(await db.get("SELECT count(*) AS n FROM payments WHERE status='CONFIRMED' AND amount=150000"), { n: 1 });
  const mine = await request('/api/donations/me/overview', 200, cookie);
  assert.equal(mine.body.confirmedTotalAmount, 150000);
  assert.deepEqual(await db.get("SELECT count(*) AS n FROM payment_events WHERE event_type='SANDBOX_CONFIRMED'"), { n: 1 });
}

async function verifyRecovery(base: string, context: Context, saved: Snapshot, fixtures: Fixtures) {
  const request = client(base);
  const { recovery } = context;
  for (const session of [saved.staff, saved.donor]) await request(me, 401, session.cookie);
  const donor = await firstLogin(recovery, request, fixtures.donor);
  assert.equal(donor.id, saved.donor.id);
  const staff = await restoreAdmin(request, fixtures.staff, saved.staff);
  await context.verifyDraft(base, recovery, { staff, donor });
  console.log('DB-11 session rejection, UUIDs, existing MFA and encrypted draft passed');
  const session = await findSession(recovery, donor.cookie.slice(SESSION_COOKIE_NAME.length + 1));
  const provider = readData(session).provider;
  assert.ok(provider && provider.uuid === fixtures.donor.id);
  await request(saved.ref.url, 403, donor.cookie);
  await verifyProof(base, recovery, context.png, staff.cookie, fixtures, provider.access);
  await verifyPayment(request, recovery, donor.cookie, saved.payment);
  const result = await fetch(base + '/api/transactions/' + saved.ref.id + '/reconcile', {
    method: 'PATCH', headers: { cookie: staff.cookie }, redirect: 'error',
  });
  await result.body?.cancel();
  assert.equal(result.status, 409);
  await logout(request, donor, staff);
  console.log('DB-11 private access, one sandbox credit and revoked reconciliation 409 passed');
}

async function restoreProof(db: PostgresDatabase, ref: Snapshot['ref'], bytes: Buffer,
  upload: (name: string, bytes: Buffer) => Promise<void>) {
  const row = await db.get<AuditRecord & { blockchain_status: string }>('SELECT * FROM transactions WHERE id=?', ref.id);
  assert.ok(row && row.audit_hash === ref.hash && row.proof_url === ref.url && row.file_hash === ref.digest);
  assert.ok(row.blockchain_status === 'REVOKED' && row.proof_status === 'REJECTED');
  const name = proofName(row.proof_url);
  assert.ok(name);
  assert.equal(await checkRecord(db, row), 'UNAVAILABLE');
  await upload(name, bytes);
  assert.equal(await checkRecord(db, row), 'MATCH');
  assert.equal(await canRegisterReport(db, row), false);
  console.log('DB-11 missing proof unavailable, restored PNG and audit hash match');
}

export async function integratedRecovery(context: Context) {
  const { writer, recovery, source, target, auth } = context;
  const run = stagingFixtures(auth.url, auth.publishable, auth.key, true);
  await run(async (fixtures, recreate) => {
    const saved = await withServer(writer, base => seed(base, context, fixtures));
    // Both writers are idle. Back up the private bytes separately from the application tables.
    const before = await manifest(writer);
    const image = await readProof(saved.ref.url);
    assert.ok(image.sha256 === saved.ref.digest && image.bytes.equals(context.png));
    const archive = backup(source, before.rows);
    assert.deepEqual(await manifest(writer), before);
    console.log('DB-11 coordinated snapshot ready');
    const started = performance.now();
    restore(target, archive);
    assert.deepEqual(await manifest(recovery), before);
    const restored = await recreate();
    assert.notEqual(restored.bucket, fixtures.bucket);
    console.log('DB-11 restored tables, sequences and recreated Auth UUIDs');
    await restoreProof(recovery, saved.ref, image.bytes, restored.upload);
    await withServer(recovery, base => verifyRecovery(base, context, saved, restored));
    assert.deepEqual(await manifest(writer), before);
    const ms = Math.round(performance.now() - started);
    assert.ok(ms <= 15 * 60_000);
    console.log('DB-11 recovery passed', before.rows, 'rows, 16 tables,', before.sequences.length, 'sequences,', ms, 'ms');
  });
}
