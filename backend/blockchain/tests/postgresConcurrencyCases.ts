import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Request } from 'express';
import { runWithSerializationRetry, type PostgresDatabase } from '../models/postgresAdapter.js';
import { recordChainChange } from '../services/chainWriteService.js';
import { hashNewRecord } from '../utils/recordIntegrity.js';
import { emailMapping, recoverReceipt } from './postgresRecoveryCases.js';
import { getCookie, readSetup, setup } from './mfaFixture.js';
import { SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { client, signIn, type HttpContext } from './postgresHttpCases.js';

// Observe blocked writes on separate clients. Sleeping alone can accidentally test serial delivery.
async function waitForLock(pg: PostgresDatabase, statement: string, expected: number) {
  const deadline = Date.now() + 5000;
  do {
    const row = await pg.get<{ n: number }>(`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname=current_database() AND usename=current_user AND state='active'
        AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid)) > 0
        AND ltrim(query) LIKE ?`, statement + '%');
    if (row?.n === expected) return;
    await delay(10);
  } while (Date.now() < deadline);
  assert.fail('Expected ' + expected + ' blocked writers for ' + statement);
}

export async function webhookRace({ base, pg, owner }: HttpContext, staging = false) {
  const campaign = await pg.run("INSERT INTO campaigns(title,target_amount) VALUES('DB05',500000)");
  const donation = await pg.run(`INSERT INTO donations(campaign_id,amount,payment_reference)
    VALUES(?,250000,'parallel')`, campaign.lastID);
  await pg.run("INSERT INTO payments(payment_session_id,amount) VALUES('parallel',250000)");
  const payload = { donation_id: donation.lastID, status: 'SUCCESS', provider_tx_id: randomUUID(), amount: 250000 };
  const send = async (amount = payload.amount, valid = true) => {
    const body = JSON.stringify({ ...payload, amount });
    const key = valid ? process.env.PAYMENT_WEBHOOK_SECRET! : randomUUID();
    const signature = createHmac('sha256', key).update(body).digest('hex');
    const result = await fetch(base + '/api/payments/webhook', {
      method: 'POST', body, headers: { 'Content-Type': 'application/json', 'x-payment-signature': signature },
    });
    return { code: result.status, status: (await result.json() as { status?: string }).status };
  };
  assert.equal((await send(250000, false)).code, 401);
  assert.equal((await send(1)).code, 409);
  const calls: ReturnType<typeof send>[] = [];
  await owner.transaction(async () => {
    const lock = staging ? 'SELECT id FROM donations WHERE id=? FOR UPDATE'
      : 'SELECT id FROM zakatchain.donations WHERE id=? FOR UPDATE';
    await owner.get(lock, donation.lastID);
    calls.push(send(), send());
    await waitForLock(pg, 'UPDATE donations', 2);
    // Match the six deliveries in OP3, including requests queued behind the pool limit.
    calls.push(send(), send(), send(), send());
  });
  const responses = await Promise.all(calls);
  await checkCredit(pg, donation.lastID!, campaign.lastID!);
  assert.deepEqual(responses.map(r => r.code), Array(6).fill(200));
  assert.equal(responses.filter(r => r.status === 'EVENT_PROCESSED').length, 1);
  assert.equal(responses.filter(r => r.status === 'ALREADY_PROCESSED').length, 5);
}

async function checkCredit(pg: PostgresDatabase, id: number, campaign: number) {
  assert.deepEqual(await pg.get(`SELECT current_amount, d.status AS donation, p.status AS payment,
      (SELECT count(*) FROM payment_events WHERE donation_id=d.id) AS events,
      (SELECT count(*) FROM audit_logs WHERE entity_id=d.id AND action='PAYMENT_CONFIRMED') AS audits
    FROM campaigns c JOIN donations d ON c.id=d.campaign_id
    JOIN payments p ON p.payment_session_id=d.payment_reference WHERE d.id=? AND c.id=?`, id, campaign),
  { current_amount: 250000, donation: 'CONFIRMED', payment: 'CONFIRMED', events: 1, audits: 1 });
}

async function retryLimits(pg: PostgresDatabase) {
  let attempts = 0;
  const conflict = async () => {
    attempts++;
    await pg.run("INSERT INTO audit_logs(action,entity_type) VALUES ('DB05_ABORT','TEST')");
    await pg.exec("DO $$ BEGIN RAISE EXCEPTION 'test abort' USING ERRCODE='40001'; END $$");
  };
  await assert.rejects(runWithSerializationRetry(pg, conflict), { code: '40001' });
  assert.equal(attempts, 3);
  attempts = 0;
  await assert.rejects(pg.transaction(conflict), { code: '40001' });
  assert.equal(attempts, 1);
  attempts = 0;
  await assert.rejects(runWithSerializationRetry(pg, async () => {
    attempts++;
    await pg.get('SELECT 1/0');
  }), { code: '22012' });
  assert.equal(attempts, 1);
  assert.deepEqual(await pg.all("SELECT id FROM audit_logs WHERE action='DB05_ABORT'"), []);
}

async function sealedReport(pg: PostgresDatabase, digest: string) {
  return pg.transaction(async () => {
    const { lastID: id } = await pg.run(`INSERT INTO transactions
        (amount,region,category,recipient_name,proof_url,file_hash,audit_salt,blockchain_status)
        VALUES(45000,'Bali','Konsumsi','Uji DB05','/uploads/fixture.png',?,?,'PENDING_BLOCKCHAIN')`,
    digest, 'v2:' + randomUUID());
    assert.ok(id);
    const hash = await hashNewRecord(pg, id);
    await pg.run('UPDATE transactions SET audit_hash=? WHERE id=?', hash, id);
    return { id, hash };
  });
}

export async function proofRace({ pg, base, owner }: HttpContext, cookie: string, digest: string, staging = false) {
  const ref = await sealedReport(pg, digest);
  const req = { db: pg } as Request;
  await recordChainChange(req, { ...ref, status: 'CONFIRMED', action: 'REGISTER_CONFIRMED' });
  const approve = async () => {
    const response = await fetch(base + '/api/proofs/verify/' + ref.id, {
      method: 'PATCH', headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'APPROVED' }),
    });
    await response.arrayBuffer();
    return response.status;
  };
  // Staging cannot lock the entire audit table. Queue revocation first on the report row.
  const pending = await owner.transaction(async () => {
    if (staging) await owner.get('SELECT id FROM transactions WHERE id=? FOR UPDATE', ref.id);
    else await owner.exec('LOCK TABLE zakatchain.audit_logs IN SHARE MODE');
    const revoke = recordChainChange(req, {
      ...ref, status: 'REVOKED', action: 'REVOKE_ON_CHAIN', reason: 'DB05 simulation',
    });
    await waitForLock(pg, staging ? 'UPDATE transactions SET blockchain_status' : 'INSERT INTO audit_logs', 1);
    const approval = approve();
    await waitForLock(pg, 'UPDATE transactions SET proof_status', 1);
    return { revoke, approval };
  });
  await pending.revoke;
  const code = await pending.approval;
  assert.deepEqual(await pg.get(`SELECT blockchain_status,proof_status,audit_hash
    FROM transactions WHERE id=?`, ref.id),
  { blockchain_status: 'REVOKED', proof_status: 'REJECTED', audit_hash: ref.hash });
  assert.deepEqual(await pg.all(`SELECT action FROM audit_logs WHERE entity_id=?
    AND entity_type='TRANSACTION' ORDER BY id`, ref.id),
  [{ action: 'REGISTER_CONFIRMED' }, { action: 'REVOKE_ON_CHAIN' }]);
  assert.equal(code, 409);
}

export async function runConcurrencyCases(t: TestContext, context: HttpContext, digest: string) {
  const { pg, base } = context;
  const { cookie } = await signIn(pg, client(base), true);
  await t.test('DB-05: only opted-in serialization failures retry twice and leave no audit on abort',
    () => retryLimits(pg));
  await t.test('DB-05: six signed webhooks credit once and all return 200',
    () => webhookRace(context));
  await t.test('DB-05: approval racing a committed revocation returns 409 and cannot override it',
    () => proofRace(context, cookie, digest));
  await t.test("DB-05: simulated email logins converge on one USER and stale sessions fail closed",
    () => emailMapping(context));
  await t.test("DB-05: recover after audit failure using a visible hash without resubmission",
    async () => recoverReceipt(context, cookie, await sealedReport(pg, digest)));
}

export async function runMfaRaces(t: TestContext, pg: PostgresDatabase, owner: PostgresDatabase) {
  for (const role of ['ADMIN', 'AUDITOR']) {
    for (const remote of [false, true]) {
      await t.test(role + (remote ? ' simulated Supabase' : ' local'), async sub => {
        const { username, login, verify, access } = await setup(sub, role, remote, pg);
        const { pending, code } = await readSetup(await login());
        const calls: Promise<Response>[] = [];
        // Both transactions must read the same pending ticket before either can enroll.
        await owner.transaction(async () => {
          await owner.exec('LOCK TABLE zakatchain.mfa_factors IN SHARE MODE');
          calls.push(verify(pending, code), verify(pending, code));
          await waitForLock(pg, 'INSERT INTO mfa_factors', 2);
        });
        const results = await Promise.all(calls);
        assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
        assert.ok(!getCookie(results.find(r => !r.ok)!, SESSION_COOKIE_NAME));
        const session = getCookie(results.find(r => r.ok)!, SESSION_COOKIE_NAME);
        assert.equal((await access(session)).status, 200);
        assert.equal((await verify(pending, code)).status, 401);
        assert.deepEqual(await pg.get(`SELECT
          (SELECT count(*) FROM auth_sessions WHERE user_id=u.id AND state='active' AND expires_at>?) AS sessions,
          (SELECT count(*) FROM audit_logs WHERE entity_id=u.id AND action='MFA_ENROLLED') AS enrollments
          FROM users u WHERE username=?`, Date.now(), username), { sessions: 1, enrollments: 1 });
      });
    }
  }
}
