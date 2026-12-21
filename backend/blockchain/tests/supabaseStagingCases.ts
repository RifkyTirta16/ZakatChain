import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Database } from '../models/db.js';
import { findSession, PENDING_COOKIE, readData, SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { isRemoteProof, proofName } from '../utils/proofStorage.js';
import { totpAtStep } from '../utils/totp.js';
import { client, exercise } from './postgresHttpCases.js';
import type { Fixtures, Identity } from './supabaseStagingFixtures.js';

type Request = ReturnType<typeof client>;
const loginPath = '/api/auth/login';
const mePath = '/api/auth/me';

export async function firstLogin(db: Database, request: Request, { email, password, id }: Identity) {
  const login = await request(loginPath, 200, '', { email, password });
  const cookie = login.cookie(SESSION_COOKIE_NAME);
  const account = await db.get<{ id: number; role: string }>('SELECT id, role FROM users WHERE supabase_id=?', id);
  assert.ok(account && account.role === 'USER', 'Metadata must not grant ADMIN');
  const { body } = await request('/api/auth/profile', 200, cookie);
  assert.ok(body.id === account.id && body.email === email && body.full_name === 'Contoh Sintetis'
    && body.phone === '+12025550123', 'Unexpected profile mapping');
  return { id: account.id, cookie };
}

export async function enrollAdmin(db: Database, request: Request, staff: Identity) {
  const initial = await firstLogin(db, request, staff);
  // Only the synthetic staff account in the rollback transaction or disposable schema.
  const changed = await db.run(`UPDATE users SET role='ADMIN', token_version=token_version+1
    WHERE id=? AND supabase_id=? AND role='USER'`, initial.id, staff.id);
  assert.equal(changed.changes, 1);
  await request(mePath, 401, initial.cookie);
  const login = await request(loginPath, 202, '', { email: staff.email, password: staff.password });
  const ticket = login.cookie(PENDING_COOKIE);
  await request(mePath, 401, ticket);
  const row = await findSession(db, ticket.slice(PENDING_COOKIE.length + 1), true);
  const setup = readData(row).setup;
  assert.ok(setup && login.body.mfaRequired === true, 'Expected MFA enrollment');
  const step = Math.floor(Date.now() / 30_000);
  const code = totpAtStep(setup.secret, step);
  const verified = await request('/api/auth/mfa/verify', 200, ticket, { code });
  const cookie = verified.cookie(SESSION_COOKIE_NAME);
  const me = await request(mePath, 200, cookie);
  assert.equal((me.body.user as { role: string }).role, 'ADMIN');
  return { id: initial.id, cookie, step, secret: setup.secret };
}

async function denyDirectReads(fixtures: Fixtures, name: string, token: string) {
  const path = '/' + fixtures.bucket + '/' + name;
  const root = fixtures.url + '/storage/v1/object';
  for (const mode of ['public', 'anonymous', 'donor']) {
    const headers = new Headers();
    if (mode !== 'public') headers.set('apikey', fixtures.publishable);
    if (mode === 'donor') headers.set('Authorization', 'Bearer ' + token);
    const endpoint = mode === 'public' ? '/public' : '/authenticated';
    const response = await fetch(root + endpoint + path, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    await response.body?.cancel();
    assert.ok([400, 401, 403, 404].includes(response.status), 'Unexpected direct Storage response');
    console.log('DB-08 direct Storage', mode, response.status);
  }
}

export async function verifyProof(base: string, db: Database, png: Buffer, admin: string, fixtures: Fixtures, token: string) {
  const proof = await db.get<{ proof_url: string; file_hash: string }>(
    'SELECT proof_url, file_hash FROM transactions WHERE proof_url IS NOT NULL');
  assert.ok(proof && isRemoteProof(proof.proof_url), 'Expected Storage proof');
  const name = proofName(proof.proof_url);
  assert.ok(name && proof.file_hash === createHash('sha256').update(png).digest('hex'), 'Unexpected stored digest');
  const request = client(base);
  await request(proof.proof_url, 401);
  const file = await fetch(base + proof.proof_url, { headers: { cookie: admin }, redirect: 'error' });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('cache-control') ?? '', /no-store/);
  assert.ok(png.equals(Buffer.from(await file.arrayBuffer())), 'Unexpected proof bytes');
  const { body } = await request('/api/proofs/orphans', 200, admin);
  assert.equal(body.driver, 'supabase');
  assert.deepEqual(body.remote, { checked: true, totalStored: 1, referencedCount: 1, orphans: [], missing: [] });
  await denyDirectReads(fixtures, name, token);
}

export async function exerciseSupabase(base: string, db: Database, png: Buffer, fixtures: Fixtures) {
  const request = client(base);
  const donor = await firstLogin(db, request, fixtures.donor);
  const admin = await enrollAdmin(db, request, fixtures.staff);
  assert.notEqual(donor.id, admin.id);
  console.log('DB-08 UUID mapping, profile, role isolation and ADMIN MFA passed');
  await exercise(base, db, png, { donor, admin });
  const session = await findSession(db, donor.cookie.slice(SESSION_COOKIE_NAME.length + 1));
  const provider = readData(session).provider;
  assert.ok(provider && provider.uuid === fixtures.donor.id, 'Missing donor session');
  await verifyProof(base, db, png, admin.cookie, fixtures, provider.access);
  for (const { cookie } of [donor, admin]) {
    await request('/api/auth/logout?all=true', 200, cookie, {});
    await request(mePath, 401, cookie);
  }
  console.log('DB-08 proof bytes, private access, inventory and session invalidation passed');
}
