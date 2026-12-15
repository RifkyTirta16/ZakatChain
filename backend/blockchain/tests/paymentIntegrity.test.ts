import { strict as assert } from 'node:assert';
import { createHmac, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import type { Request, Response } from 'express';
import { initDb, type Database } from '../models/db.js';
import { buildDokuDigest, buildDokuSignature, parseDokuStatus } from '../utils/doku.js';
import { applyProviderSettlement } from '../utils/paymentSettlement.js';
import { PaymentIntentSchema, WebhookSchema } from '../utils/validation.js';
import { handleDokuNotification, handlePaymentWebhook } from '../controllers/paymentController.js';

const event = { sessionId: 'test-1', expectedAmount: 100, providerTxId: 'event-1', status: 'SUCCESS' } as const;

async function setup(t: TestContext) {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('test', 1000)");
  for (const id of ['test-1', 'test-2']) {
    await db.run("INSERT INTO payments(payment_session_id, amount, status) VALUES (?, 100, 'PENDING')", [id]);
    await db.run("INSERT INTO donations(campaign_id, amount, payment_reference, status) VALUES (1, 100, ?, 'PENDING')", [id]);
  }
  const req = { db } as Request;
  return { db, req };
}

async function snapshot(db: Database) {
  return db.get(`SELECT (SELECT status FROM payments WHERE id=1) payment,
    (SELECT status FROM donations WHERE id=1) donation,
    (SELECT current_amount FROM campaigns WHERE id=1) total,
    (SELECT COUNT(*) FROM payment_events) events, (SELECT COUNT(*) FROM audit_logs) logs`);
}

function setEnv(t: TestContext, name: string) {
  const old = process.env[name];
  const value = randomUUID();
  process.env[name] = value;
  t.after(() => {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  });
  return value;
}

async function deliver(db: Database, handler: typeof handlePaymentWebhook, body: object, headers: Record<string, string>) {
  const req = {
    db, body, rawBody: Buffer.from(JSON.stringify(body)),
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
  let code = 200;
  const res = { status(value: number) { code = value; return this; }, json() {} };
  await handler(req, res as unknown as Response);
  return code;
}

test('DOKU polling rejects missing, fractional and mismatched order data', () => {
  const transaction = { status: 'PAID' };
  assert.throws(() => parseDokuStatus('test-1', { transaction }), /amount/);
  assert.throws(() => parseDokuStatus('test-1', { transaction, order: { amount: 1.5 } }), /amount/);
  assert.throws(() => parseDokuStatus('test-1', { transaction, order: { amount: 100, invoice_number: 'test-2' } }), /invoice/);
  assert.equal(parseDokuStatus('test-1', { transaction, order: { amount: '100.00' } }).amount, 100);
  for (const amount of [true, -10, 1.1, '0x64', '1e2', Infinity]) {
    assert.equal(PaymentIntentSchema.safeParse({ amount }).success, false);
  }
});

test('no amount, conflicting IDs and ambiguous donations leave the ledger untouched', async t => {
  const { db, req } = await setup(t);
  const original = await snapshot(db);
  assert.equal((await applyProviderSettlement(req, { ...event, expectedAmount: undefined })).code, 400);
  assert.equal((await applyProviderSettlement(req, { ...event, donationId: 2 })).code, 409);
  assert.equal((await applyProviderSettlement(req, { ...event, expectedAmount: 101 })).code, 409);
  assert.equal(WebhookSchema.safeParse({
    status: 'SUCCESS', amount: 100, provider_tx_id: 'id', session_id: 'test-1', payment_session_id: 'test-2',
  }).success, false);
  await db.run("UPDATE donations SET payment_reference = 'test-1' WHERE id = 2");
  assert.equal((await applyProviderSettlement(req, event)).code, 409);
  assert.deepEqual(await snapshot(db), original);
});

test('sandbox and provider reject inconsistent amounts and terminal state', async t => {
  const { db, req } = await setup(t);
  await db.run('UPDATE donations SET amount = 99 WHERE id = 1');
  assert.equal((await applyProviderSettlement(req, { ...event, sandbox: 'scan' })).code, 409);
  assert.equal((await applyProviderSettlement(req, event)).code, 409);
  await db.run("UPDATE donations SET amount = 100, status = 'FAILED' WHERE id = 1");
  assert.equal((await applyProviderSettlement(req, { ...event, sandbox: 'scan' })).code, 409);
  assert.equal((await snapshot(db)).total, 0);
});

test('parallel deliveries credit exactly once and bind the event to the original donation', async t => {
  const { db, req } = await setup(t);
  const deliveries = await Promise.all(Array.from({ length: 12 }, () => applyProviderSettlement(req, event)));
  assert.equal(deliveries.filter(r => r.body.status === 'EVENT_PROCESSED').length, 1);
  assert.equal(deliveries.filter(r => r.body.status === 'ALREADY_PROCESSED').length, 11);
  assert.equal((await applyProviderSettlement(req, { ...event, sessionId: 'test-2' })).code, 409);
  assert.deepEqual(await snapshot(db), { payment: 'CONFIRMED', donation: 'CONFIRMED', total: 100, events: 1, logs: 1 });
});

test('audit failure rolls back payment, donation, event and campaign balance', async t => {
  const { db, req } = await setup(t);
  const original = await snapshot(db);
  await db.exec("CREATE TEMP TRIGGER ignore_log BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(IGNORE); END");
  await assert.rejects(applyProviderSettlement(req, event), /Audit log/);
  assert.deepEqual(await snapshot(db), original);
});

test('an expired payment cannot be settled using only its donation ID', async t => {
  const { db, req } = await setup(t);
  await db.run("UPDATE payments SET expires_at = '2000-01-01' WHERE id = 1");
  const outcome = await applyProviderSettlement(req, { ...event, donationId: 1, sessionId: undefined });
  assert.equal(outcome.code, 409);
  assert.deepEqual(await snapshot(db), { payment: 'EXPIRED', donation: 'EXPIRED', total: 0, events: 1, logs: 1 });
});

test('signed provider delivery by donation ID updates the linked payment as well', async t => {
  const { db } = await setup(t);
  const secret = setEnv(t, 'PAYMENT_WEBHOOK_SECRET');
  const body = { donation_id: 1, status: 'SUCCESS', provider_tx_id: 'p1', amount: 100, timestamp: Date.now() };
  const signature = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
  assert.equal(await deliver(db, handlePaymentWebhook, body, {}), 401);
  assert.equal(await deliver(db, handlePaymentWebhook, body, { 'x-payment-signature': signature }), 200);
  assert.equal((await snapshot(db)).payment, 'CONFIRMED');
});

test('DOKU notifications require a current signature and exact amount before credit', async t => {
  const { db } = await setup(t);
  const secretKey = setEnv(t, 'DOKU_SECRET_KEY');
  const clientId = setEnv(t, 'DOKU_CLIENT_ID');
  const notify = (amount: number | undefined, timestamp = new Date().toISOString()) => {
    const body = { order: { invoice_number: 'test-1', amount }, transaction: { status: 'SUCCESS', original_request_id: 'id' } };
    const requestId = randomUUID();
    const signature = buildDokuSignature({
      clientId, secretKey, timestamp, requestId, requestTarget: '/api/payments/doku/notify',
      digest: buildDokuDigest(Buffer.from(JSON.stringify(body))),
    });
    return deliver(db, handleDokuNotification, body, {
      'client-id': clientId, 'request-id': requestId, 'request-timestamp': timestamp, signature,
    });
  };
  assert.equal(await notify(100, '2000-01-01T00:00:00Z'), 401);
  assert.equal(await notify(undefined), 400);
  assert.equal(await notify(101), 409);
  assert.equal((await snapshot(db)).total, 0);
  assert.equal(await notify(100), 200);
  assert.equal(await notify(100), 200);
  assert.equal((await snapshot(db)).total, 100);
});
