import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { Request, Response } from 'express';
import { initDb } from '../models/db.js';
import {
  handlePaymentWebhook,
  handleDokuNotification,
  createPaymentSession,
  getPaymentStatus,
} from '../controllers/paymentController.js';
import { buildDokuDigest, buildDokuSignature } from '../utils/doku.js';

function mockResponse() {
  const result: { statusCode: number; body: unknown } = { statusCode: 200, body: undefined };
  const response = {
    status(code: number) { result.statusCode = code; return response; },
    json(body: unknown) { result.body = body; return response; }
  };
  return { response: response as unknown as Response, result };
}

function signedRequest(payload: object, secret: string, db: Awaited<ReturnType<typeof initDb>>, signatureOverride?: string) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = signatureOverride ?? crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return {
    body: payload,
    db,
    rawBody,
    get(name: string) { return name.toLowerCase() === 'x-payment-signature' ? signature : undefined; }
  } as unknown as Request;
}

const withSecret = async (secret: string, run: () => Promise<void>) => {
  const oldSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = secret;
  try {
    await run();
  } finally {
    if (oldSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = oldSecret;
  }
};

test('payment webhook verifies signature and processes each provider event once', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('Test', 1000)");
      const inserted = await db.run("INSERT INTO donations (campaign_id, amount, status) VALUES (1, 100, 'PENDING')");
      const payload = { donation_id: inserted.lastID, status: 'SUCCESS', amount: 100, provider_tx_id: 'provider-1' };

      // Mismatched amount is rejected before modifying ledger or audit trail
      const wrongAmountRes = mockResponse();
      await handlePaymentWebhook(
        signedRequest({ ...payload, amount: 250, provider_tx_id: 'provider-wrong-amt' }, secret, db),
        wrongAmountRes.response
      );
      assert.equal(wrongAmountRes.result.statusCode, 409);
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 0);

      // Valid signed event settles donation, campaign total, payment_events and audit_logs once
      const firstResponse = mockResponse();
      await handlePaymentWebhook(signedRequest(payload, secret, db), firstResponse.response);
      assert.equal(firstResponse.result.statusCode, 200, JSON.stringify(firstResponse.result.body));
      assert.deepEqual(firstResponse.result.body, { status: 'EVENT_PROCESSED' });
      assert.equal((await db.get('SELECT status FROM donations WHERE id = ?', [inserted.lastID])).status, 'CONFIRMED');
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 100);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);

      // Duplicate delivery is acknowledged idempotently without double credit or duplicate audit
      const repeatedResponse = mockResponse();
      await handlePaymentWebhook(signedRequest(payload, secret, db), repeatedResponse.response);
      assert.equal(repeatedResponse.result.statusCode, 200);
      assert.deepEqual(repeatedResponse.result.body, { status: 'ALREADY_PROCESSED' });
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 100);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);

      // Invalid signature is rejected with 401
      const invalidResponse = mockResponse();
      await handlePaymentWebhook(signedRequest({ ...payload, provider_tx_id: 'provider-2' }, secret, db, '0'.repeat(64)), invalidResponse.response);
      assert.equal(invalidResponse.result.statusCode, 401);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);
    } finally {
      await db.close();
    }
  });
});

test('payment webhook rejects a missing signature and an unsigned body', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      const nosig = { body: {}, db, rawBody: Buffer.from('{}'), get: () => undefined } as unknown as Request;
      const response = mockResponse();
      await handlePaymentWebhook(nosig, response.response);
      assert.equal(response.result.statusCode, 401);

      const noRawBody = { body: {}, db, get: () => 'a'.repeat(64) } as unknown as Request;
      const response2 = mockResponse();
      await handlePaymentWebhook(noRawBody, response2.response);
      assert.equal(response2.result.statusCode, 401);
    } finally {
      await db.close();
    }
  });
});

test('payment webhook rejects an invalid payload shape after signature verification', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      for (const payload of [
        { donation_id: 1, status: 'MAYBE', amount: 100, provider_tx_id: 'x' },
        { donation_id: 1, status: 'SUCCESS', amount: 100, provider_tx_id: '' },
        { donation_id: -1, status: 'SUCCESS', amount: 100, provider_tx_id: 'x' },
        { donation_id: 1, status: 'SUCCESS', provider_tx_id: 'missing-amount' },
      ]) {
        const response = mockResponse();
        await handlePaymentWebhook(signedRequest(payload, secret, db), response.response);
        assert.equal(response.result.statusCode, 400, JSON.stringify(payload));
      }
    } finally {
      await db.close();
    }
  });
});

test('payment webhook does not revive a donation that already reached a terminal status', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('Test', 1000)");
      await db.run("INSERT INTO donations (campaign_id, amount, status) VALUES (1, 100, 'FAILED')");
      const response = mockResponse();
      await handlePaymentWebhook(
        signedRequest({ donation_id: 1, status: 'SUCCESS', amount: 100, provider_tx_id: 'later-1' }, secret, db),
        response.response
      );
      assert.equal(response.result.statusCode, 409);
      assert.equal((await db.get('SELECT status FROM donations WHERE id = 1')).status, 'FAILED');
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 0);
    } finally {
      await db.close();
    }
  });
});

type AuthUser = { id: number; username: string; role: 'USER' | 'AMIL' | 'AUDITOR' | 'ADMIN' };

function jsonRequest(
  body: unknown,
  db: Awaited<ReturnType<typeof initDb>>,
  params: Record<string, string> = {},
  user?: AuthUser
) {
  return { body, db, params, ...(user ? { user } : {}) } as unknown as Request;
}

test('payment session creation returns the fields both frontend clients read', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO campaigns (title, target_amount, status) VALUES ('Banjir', 1000, 'ACTIVE')");
    const response = mockResponse();
    await createPaymentSession(jsonRequest({ campaign_id: 1, amount: 250000, donor_name: 'Ani' }, db), response.response);

    assert.equal(response.result.statusCode, 201, JSON.stringify(response.result.body));
    const body = response.result.body as any;
    // DonationPayment.tsx reads session_id/qris_url/expires_at; PaymentModal.tsx reads qrCodeUrl/paymentId.
    for (const key of ['session_id', 'paymentId', 'qris_url', 'qrCodeUrl', 'amount', 'expires_at']) {
      assert.ok(body[key] !== undefined, `response must include ${key}`);
    }
    assert.equal(body.amount, 250000);
    assert.equal((await db.get('SELECT status FROM donations WHERE campaign_id = 1')).status, 'PENDING');
    assert.equal((await db.get('SELECT status FROM payments')).status, 'PENDING');
  } finally {
    await db.close();
  }
});

test('payment session creation rejects an inactive or unknown campaign', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO campaigns (title, target_amount, status) VALUES ('Closed', 1000, 'CLOSED')");
    for (const campaignId of [1, 999]) {
      const response = mockResponse();
      await createPaymentSession(jsonRequest({ campaign_id: campaignId, amount: 1000 }, db), response.response);
      assert.equal(response.result.statusCode, 404, `campaign ${campaignId}`);
    }
    const badAmount = mockResponse();
    await createPaymentSession(jsonRequest({ campaign_id: 1, amount: -5 }, db), badAmount.response);
    assert.equal(badAmount.result.statusCode, 400);
  } finally {
    await db.close();
  }
});

test('payment status enforces session ownership and maps internal states to the client vocabulary', async () => {
  const db = await initDb(':memory:');
  try {
    await db.run("INSERT INTO users (id, username, password, role) VALUES (10, 'donor_one', 'x', 'USER')");
    await db.run("INSERT INTO users (id, username, password, role) VALUES (11, 'donor_two', 'x', 'USER')");
    await db.run(
      "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-1', 1000, 'CONFIRMED', '2099-01-01T00:00:00.000Z')"
    );
    await db.run(
      "INSERT INTO donations (donor_id, amount, payment_reference, status) VALUES (10, 1000, 'ZCK-1', 'CONFIRMED')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-2', 1000, 'PENDING', '2099-01-01T00:00:00.000Z')"
    );
    await db.run(
      "INSERT INTO donations (donor_id, amount, payment_reference, status) VALUES (10, 1000, 'ZCK-2', 'PENDING')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-3', 1000, 'PENDING', '2000-01-01T00:00:00.000Z')"
    );
    await db.run(
      "INSERT INTO donations (donor_id, amount, payment_reference, status) VALUES (10, 1000, 'ZCK-3', 'PENDING')"
    );

    const owner: AuthUser = { id: 10, username: 'donor_one', role: 'USER' };
    const otherUser: AuthUser = { id: 11, username: 'donor_two', role: 'USER' };
    const auditor: AuthUser = { id: 12, username: 'auditor_one', role: 'AUDITOR' };

    // Another USER cannot inspect donor_one's session
    const forbidden = mockResponse();
    await getPaymentStatus(jsonRequest({}, db, { sessionId: 'ZCK-1' }, otherUser), forbidden.response);
    assert.equal(forbidden.result.statusCode, 403);

    // Owner and AUDITOR can inspect statuses
    const confirmed = mockResponse();
    await getPaymentStatus(jsonRequest({}, db, { sessionId: 'ZCK-1' }, owner), confirmed.response);
    assert.equal(confirmed.result.statusCode, 200);
    assert.equal((confirmed.result.body as any).status, 'PAID');

    const pending = mockResponse();
    await getPaymentStatus(jsonRequest({}, db, { sessionId: 'ZCK-2' }, auditor), pending.response);
    assert.equal(pending.result.statusCode, 200);
    assert.equal((pending.result.body as any).status, 'PENDING');

    // Reading an expired PENDING session atomically expires both payments and donations
    const expired = mockResponse();
    await getPaymentStatus(jsonRequest({}, db, { sessionId: 'ZCK-3' }, owner), expired.response);
    assert.equal(expired.result.statusCode, 200);
    assert.equal((expired.result.body as any).status, 'EXPIRED');
    assert.equal((await db.get("SELECT status FROM payments WHERE payment_session_id = 'ZCK-3'")).status, 'EXPIRED');
    assert.equal((await db.get("SELECT status FROM donations WHERE payment_reference = 'ZCK-3'")).status, 'EXPIRED');

    const missing = mockResponse();
    await getPaymentStatus(jsonRequest({}, db, { sessionId: 'NOPE' }, owner), missing.response);
    assert.equal(missing.result.statusCode, 404);
  } finally {
    await db.close();
  }
});

test('webhook marks the matching payment session and its donation in one commit', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      await db.run(
        "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-PAY', 1000, 'PENDING', '2099-01-01T00:00:00.000Z')"
      );
      await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('X', 1000)");
      await db.run("INSERT INTO donations (campaign_id, amount, payment_reference, status) VALUES (1, 1000, 'ZCK-PAY', 'PENDING')");

      const payload = { session_id: 'ZCK-PAY', donation_id: 1, status: 'SUCCESS', amount: 1000, provider_tx_id: 'prov-9' };
      const response = mockResponse();
      await handlePaymentWebhook(signedRequest(payload, secret, db), response.response);
      assert.equal(response.result.statusCode, 200);
      assert.deepEqual(response.result.body, { status: 'EVENT_PROCESSED' });
      assert.equal((await db.get("SELECT status FROM payments WHERE payment_session_id = 'ZCK-PAY'")).status, 'CONFIRMED');
      assert.equal((await db.get('SELECT status FROM donations WHERE id = 1')).status, 'CONFIRMED');
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 1000);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);

      // Replaying the same event keeps balance, events, and audit logs identical
      const replay = mockResponse();
      await handlePaymentWebhook(signedRequest(payload, secret, db), replay.response);
      assert.equal(replay.result.statusCode, 200);
      assert.deepEqual(replay.result.body, { status: 'ALREADY_PROCESSED' });
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 1000);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);
    } finally {
      await db.close();
    }
  });
});

test('webhook refuses to resolve an expired payment session and records expiry without crediting balance', async () => {
  const secret = 'test-only-webhook-secret';
  await withSecret(secret, async () => {
    const db = await initDb(':memory:');
    try {
      await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('Late', 5000)");
      await db.run(
        "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-OLD', 1000, 'PENDING', '2000-01-01T00:00:00.000Z')"
      );
      await db.run(
        "INSERT INTO donations (campaign_id, amount, payment_reference, status) VALUES (1, 1000, 'ZCK-OLD', 'PENDING')"
      );
      const response = mockResponse();
      await handlePaymentWebhook(
        signedRequest({ session_id: 'ZCK-OLD', status: 'SUCCESS', amount: 1000, provider_tx_id: 'late-1' }, secret, db),
        response.response
      );
      assert.equal(response.result.statusCode, 409);
      assert.equal((await db.get("SELECT status FROM payments WHERE payment_session_id = 'ZCK-OLD'")).status, 'EXPIRED');
      assert.equal((await db.get("SELECT status FROM donations WHERE payment_reference = 'ZCK-OLD'")).status, 'EXPIRED');
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 0);
      const events = await db.all('SELECT event_type, provider_tx_id FROM payment_events');
      assert.deepEqual(events, [{ event_type: 'SESSION_EXPIRED', provider_tx_id: null }]);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);

      // A second late callback stays rejected without duplicating expiry events or audit rows
      const retry = mockResponse();
      await handlePaymentWebhook(
        signedRequest({ session_id: 'ZCK-OLD', status: 'SUCCESS', amount: 1000, provider_tx_id: 'late-2' }, secret, db),
        retry.response
      );
      assert.equal(retry.result.statusCode, 409);
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);
    } finally {
      await db.close();
    }
  });
});

test('DOKU HTTP notification verifies Client-Id, timestamp window, amount, and HMACSHA256 signature and settles session idempotently', async () => {
  const prevClientId = process.env.DOKU_CLIENT_ID;
  const prevSecret = process.env.DOKU_SECRET_KEY;
  process.env.DOKU_CLIENT_ID = 'BRN-TEST-001';
  process.env.DOKU_SECRET_KEY = 'SK-test-only-secret';

  try {
    const db = await initDb(':memory:');
    try {
      await db.run("INSERT INTO campaigns (title, target_amount) VALUES ('Program DOKU', 500000)");
      await db.run(
        "INSERT INTO payments (payment_session_id, amount, status, expires_at) VALUES ('ZCK-DOKU-1', 100000, 'PENDING', '2099-01-01T00:00:00.000Z')"
      );
      await db.run(
        "INSERT INTO donations (campaign_id, amount, payment_reference, status) VALUES (1, 100000, 'ZCK-DOKU-1', 'PENDING')"
      );

      const target = '/api/payments/doku/notify';
      const buildSignedDokuReq = (
        payload: object,
        opts: { timestamp?: string; clientId?: string; signature?: string; requestId?: string } = {}
      ) => {
        const rawBody = Buffer.from(JSON.stringify(payload));
        const requestId = opts.requestId ?? 'req-notify-1';
        const timestamp = opts.timestamp ?? new Date().toISOString();
        const sig = opts.signature ?? buildDokuSignature({
          clientId: 'BRN-TEST-001',
          secretKey: 'SK-test-only-secret',
          requestId,
          timestamp,
          requestTarget: target,
          digest: buildDokuDigest(rawBody),
        });
        const hdrs: Record<string, string> = {
          'client-id': opts.clientId ?? 'BRN-TEST-001',
          'request-id': requestId,
          'request-timestamp': timestamp,
          signature: sig,
        };
        return {
          body: payload,
          db,
          rawBody,
          originalUrl: target,
          get(name: string) {
            return hdrs[name.toLowerCase()];
          },
        } as unknown as Request;
      };

      const validPayload = {
        order: { invoice_number: 'ZCK-DOKU-1', amount: 100000 },
        transaction: { status: 'SUCCESS', original_request_id: 'doku-req-777' },
      };

      // Stale timestamp outside 15-minute replay window must fail with 401
      const staleRes = mockResponse();
      await handleDokuNotification(
        buildSignedDokuReq(validPayload, { timestamp: '2026-11-21T03:00:00Z' }),
        staleRes.response
      );
      assert.equal(staleRes.result.statusCode, 401);

      // Bad signature or wrong Client-Id must fail with 401
      const badSigRes = mockResponse();
      await handleDokuNotification(
        buildSignedDokuReq(validPayload, { signature: 'HMACSHA256=invalid' }),
        badSigRes.response
      );
      assert.equal(badSigRes.result.statusCode, 401);

      const wrongClientRes = mockResponse();
      await handleDokuNotification(
        buildSignedDokuReq(validPayload, { clientId: 'BRN-OTHER' }),
        wrongClientRes.response
      );
      assert.equal(wrongClientRes.result.statusCode, 401);

      // Mismatched amount must fail with 409 without crediting campaign or writing audit
      const badAmtRes = mockResponse();
      await handleDokuNotification(
        buildSignedDokuReq({
          order: { invoice_number: 'ZCK-DOKU-1', amount: 50000 },
          transaction: { status: 'SUCCESS', original_request_id: 'doku-req-wrong-amt' },
        }),
        badAmtRes.response
      );
      assert.equal(badAmtRes.result.statusCode, 409);
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 0);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 0);

      // Valid notification marks payment & donation CONFIRMED and updates campaign total once
      const okRes = mockResponse();
      await handleDokuNotification(buildSignedDokuReq(validPayload), okRes.response);
      assert.equal(okRes.result.statusCode, 200, JSON.stringify(okRes.result.body));
      assert.deepEqual(okRes.result.body, { status: 'EVENT_PROCESSED' });
      assert.equal((await db.get("SELECT status FROM payments WHERE payment_session_id = 'ZCK-DOKU-1'")).status, 'CONFIRMED');
      assert.equal((await db.get('SELECT status FROM donations WHERE id = 1')).status, 'CONFIRMED');
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 100000);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);

      // Duplicate DOKU notification is idempotent (balance, events, and audit logs stay single)
      const dupRes = mockResponse();
      await handleDokuNotification(buildSignedDokuReq(validPayload), dupRes.response);
      assert.equal(dupRes.result.statusCode, 200);
      assert.deepEqual(dupRes.result.body, { status: 'ALREADY_PROCESSED' });
      assert.equal((await db.get('SELECT current_amount FROM campaigns WHERE id = 1')).current_amount, 100000);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM payment_events')).count, 1);
      assert.equal((await db.get('SELECT COUNT(*) as count FROM audit_logs')).count, 1);
    } finally {
      await db.close();
    }
  } finally {
    if (prevClientId === undefined) delete process.env.DOKU_CLIENT_ID;
    else process.env.DOKU_CLIENT_ID = prevClientId;
    if (prevSecret === undefined) delete process.env.DOKU_SECRET_KEY;
    else process.env.DOKU_SECRET_KEY = prevSecret;
  }
});
