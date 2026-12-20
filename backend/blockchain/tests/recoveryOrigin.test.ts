import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { forgotPassword } from '../controllers/recoveryController.js';

const cases = [
  ['staging', 'http://localhost:5173', false],
  ['production', 'http://127.0.0.1:5173', false],
  ['development', 'http://example.invalid', false],
  ['production', 'https://example.invalid/path', false],
  ['production', 'https://example.invalid?query', false],
  ['production', 'https://example.invalid#fragment', false],
  ['production', 'https://user@example.invalid', false],
  ['production', '', false],
  ['staging', 'https://example.invalid:8443/', true],
  ['production', 'https://example.invalid', true],
  ['development', 'http://localhost:5173', true],
  ['test', 'http://127.0.0.1:5173', true],
] as const;

test('recovery validates the configured origin before contacting the provider', async t => {
  const env = process.env;
  process.env = { ...env, SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + randomUUID(),
    AUTH_ENCRYPTION_KEY: randomBytes(32).toString('hex') };
  t.after(() => { process.env = env; });
  const http = globalThis.fetch;
  const redirects: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    redirects.push(new URL(url).searchParams.get('redirect_to'));
    return Response.json({});
  });
  const server = express().use(express.json()).post('/api/auth/forgot-password', forgotPassword)
    .listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  for (const [mode, origin, allowed] of cases) {
    process.env.NODE_ENV = mode;
    process.env.AUTH_REDIRECT_ORIGIN = origin;
    redirects.length = 0;
    const result: Response = await http(`http://127.0.0.1:${address.port}/api/auth/forgot-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@example.invalid' }),
    });
    assert.equal(result.status, allowed ? 202 : 503);
    assert.equal(result.headers.has('set-cookie'), allowed);
    assert.deepEqual(redirects, allowed ? [new URL('/reset-password', origin).href] : []);
    if (allowed && mode === 'production') assert.ok(result.headers.get('set-cookie')?.includes('Secure'));
    await result.body?.cancel();
  }
});
