import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import test from 'node:test';
import { totpAtStep, verifyTotp } from '../utils/totp.js';
import { seal, unseal, PENDING_COOKIE, SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { getCookie, otpStep, readSetup, setup } from './mfaFixture.js';

test('RFC 6238 SHA-1 vector, clock window and replay guard', () => {
  const key = Buffer.from('1234567890'.repeat(2)).toString('hex');
  assert.equal(totpAtStep(key, 1), '287082');
  assert.equal(verifyTotp(key, '287082', -1, 59_000), 1);
  assert.equal(verifyTotp(key, '287082', 1, 59_000), null);
  assert.equal(verifyTotp(key, '287082', -1, 90_000), null);
});

for (const role of ['ADMIN', 'AUDITOR']) {
  for (const remote of [false, true]) {
    test(role + (remote ? ' Supabase' : ' local') + ' requires MFA on enrollment and subsequent logins', async t => {
      const { login, verify, access, db } = await setup(t, role, remote);
      const { code, pending, secret, recovery } = await readSetup(await login());
      assert.ok(pending);
      assert.equal((await access(pending)).status, 401);
      assert.equal((await access(pending.replace(PENDING_COOKIE, SESSION_COOKIE_NAME))).status, 401);
      assert.equal((await verify('', code)).status, 401);
      assert.equal((await verify(pending, 'bad')).status, 400);
      const results = await Promise.all([verify(pending, code), verify(pending, code)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
      const session = getCookie(results.find(result => result.ok)!, SESSION_COOKIE_NAME);
      assert.equal((await access(session)).status, 200);
      const factor = await db.get('SELECT * FROM mfa_factors');
      assert.ok(!JSON.stringify(factor).includes(secret) && !JSON.stringify(factor).includes(recovery));
      const repeat = await login();
      assert.equal(repeat.status, 202);
      assert.ok(!('setup' in (await repeat.json() as object)));
      const ticket = getCookie(repeat, PENDING_COOKIE);
      assert.equal((await verify(ticket, code)).status, 401);
      const next = totpAtStep(secret, otpStep() + 1);
      assert.equal((await verify(ticket, next)).status, 200);
      await db.run('UPDATE auth_sessions SET mfa_verified = 0 WHERE state = ?', ['active']);
      assert.equal((await access(session)).status, 401);
      await db.run('UPDATE auth_sessions SET mfa_verified = 1 WHERE state = ?', ['active']);
      await db.run('UPDATE users SET role = ? WHERE username = ?', ['USER', 'test-operator']);
      assert.equal((await access(session)).status, 401);
    });
  }
}

test('expired tickets, fifth failure and revoked credentials cannot complete enrollment', async t => {
  const { login, verify, db } = await setup(t, 'ADMIN');
  const first = await readSetup(await login());
  await db.run('UPDATE auth_sessions SET expires_at = ? WHERE state = ?', [Date.now() - 1, 'pending']);
  assert.equal((await verify(first.pending, first.code)).status, 401);
  const second = await readSetup(await login());
  for (let i = 0; i < 5; i++) assert.equal((await verify(second.pending, randomBytes(16).toString('hex'))).status, 401);
  assert.equal((await verify(second.pending, second.code)).status, 401);
  const third = await readSetup(await login());
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE username = ?', ['test-operator']);
  assert.equal((await verify(third.pending, third.code)).status, 401);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM mfa_factors')).n, 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM audit_logs WHERE action = ?', ['MFA_FAILED'])).n, 5);
  assert.throws(() => unseal(seal(randomUUID(), 'source'), 'different'));
});

test('backup code requires new pairing and becomes invalid after replacement', async t => {
  const { login, verify, access } = await setup(t, 'AUDITOR');
  const first = await readSetup(await login());
  const session = getCookie(await verify(first.pending, first.code), SESSION_COOKIE_NAME);
  const ticket = getCookie(await login(), PENDING_COOKIE);
  const next = await readSetup(await verify(ticket, first.recovery));
  assert.equal((await access(ticket)).status, 401);
  assert.ok(first.secret !== next.secret && first.recovery !== next.recovery);
  assert.equal((await verify(ticket, next.code)).status, 200);
  assert.equal((await access(session)).status, 401);
  assert.equal((await verify(getCookie(await login(), PENDING_COOKIE), first.recovery)).status, 401);
});

test('AMIL still logs in with a password and cannot enter privileged routes', async t => {
  const { login, access } = await setup(t, 'AMIL');
  const response = await login();
  assert.equal(response.status, 200);
  assert.equal((await access(getCookie(response, SESSION_COOKIE_NAME))).status, 403);
});
