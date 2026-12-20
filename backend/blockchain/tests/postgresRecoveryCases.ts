import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { ethers } from 'ethers';
import type { Request } from 'express';
import { recordChainChange } from '../services/chainWriteService.js';
import { SESSION_COOKIE_NAME } from '../utils/authSession.js';
import { checkRecord, type AuditRecord } from '../utils/recordIntegrity.js';
import { CONTRACT_ABI, getContractAddress } from '../utils/web3.js';
import { client, type HttpContext } from './postgresHttpCases.js';

export async function emailMapping({ pg, base }: HttpContext) {
  const original = globalThis.fetch;
  const user = {
    id: randomUUID(), email: 'fixture@example.invalid', email_confirmed_at: new Date().toISOString(),
    user_metadata: { role: 'ADMIN', username: 'localstaff' },
  };
  const url = 'https://db05-fixture.supabase.co';
  process.env.SUPABASE_URL = url;
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_' + randomUUID();
  globalThis.fetch = async (input, options) => {
    const target = String(input);
    if (target.startsWith(base + '/')) return original(input, options);
    if (target === url + '/auth/v1/token?grant_type=password' && options?.method === 'POST') {
      return Response.json({ access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600, user });
    }
    if (target === url + '/auth/v1/user' && options?.method === 'GET') return Response.json(user);
    throw new Error('Unexpected outbound request in simulated Auth');
  };
  try {
    const request = client(base);
    const credentials = { email: user.email, password: randomBytes(14).toString('hex') + 'Aa1!' };
    const login = () => request('/api/auth/login', 200, '', credentials);
    const [first, second] = await Promise.all([login(), login()]);
    assert.deepEqual(first.body.user, second.body.user);
    const rows = await pg.all<{ id: number; role: string }[]>(
      'SELECT id, role FROM users WHERE supabase_id=?', user.id);
    assert.deepEqual(rows, [{ id: (first.body.user as { id: number }).id, role: 'USER' }]);
    await verifyEmailAccess(base, pg, first.cookie(SESSION_COOKIE_NAME), second.cookie(SESSION_COOKIE_NAME), user.id);
  } finally {
    globalThis.fetch = original;
    process.env.SUPABASE_URL = '';
    process.env.SUPABASE_PUBLISHABLE_KEY = '';
  }
}

async function verifyEmailAccess(base: string, pg: HttpContext['pg'], first: string, second: string, uuid: string) {
  const request = client(base);
  const me = await request('/api/auth/me', 200, first);
  assert.equal((me.body.user as { role: string }).role, 'USER');
  await request('/api/transactions', 403, second);
  await pg.run('UPDATE users SET token_version=token_version+1 WHERE supabase_id=?', uuid);
  await request('/api/transactions', 401, first);
  await request('/api/transactions', 401, second);
}

type RpcCall = { id: number; method: string; params: unknown[] };
const abi = new ethers.Interface(CONTRACT_ABI);

function receipt(txHash: string) {
  return {
    transactionHash: txHash, transactionIndex: '0x0', blockHash: ethers.id('DB05 block'), blockNumber: '0x10',
    from: ethers.ZeroAddress, to: getContractAddress(), cumulativeGasUsed: '0x5208', gasUsed: '0x5208',
    effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '00'.repeat(256),
    status: '0x1', type: '0x0',
  };
}

// Serve only reads for one specific contract key and receipt. Any other method fails the test.
async function simulatedChain(hash: string, txHash: string) {
  const expected = abi.encodeFunctionData('verifyReport', [ethers.id(hash)]);
  const state = { visible: false, reads: 0, receipts: 0, unexpected: [] as string[] };
  function answer({ id, method, params }: RpcCall) {
    const reply = { id, jsonrpc: '2.0' };
    if (method === 'eth_chainId') return { ...reply, result: '0x7a69' };
    if (method === 'eth_getTransactionReceipt' && params[0] === txHash) {
      state.receipts++;
      return { ...reply, result: receipt(txHash) };
    }
    const tx = params[0] as { data?: string; to?: string } | undefined;
    if (method === 'eth_call' && tx?.data === expected && tx.to?.toLowerCase() === getContractAddress().toLowerCase()) {
      state.reads++;
      return { ...reply, result: abi.encodeFunctionResult('verifyReport', [state.visible, 123n, false]) };
    }
    state.unexpected.push(method);
    return { ...reply, error: { code: -32601, message: 'Read-only fixture' } };
  }
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk);
    const calls = JSON.parse(Buffer.concat(parts).toString()) as RpcCall | RpcCall[];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(calls) ? calls.map(answer) : answer(calls)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, state, url: 'http://127.0.0.1:' + address.port };
}

async function simulateFailedCommit(pg: HttpContext['pg'], ref: { id: number; hash: string; txHash: string }) {
  await recordChainChange({ db: pg } as Request, {
    ...ref, status: 'PENDING_BLOCKCHAIN', action: 'REGISTER_SUBMITTED',
  });
  // A missing synthetic actor makes PostgreSQL reject the audit after the row update.
  const invalidActor = { db: pg, user: { id: -1 } } as Request;
  await assert.rejects(recordChainChange(invalidActor, {
    ...ref, status: 'CONFIRMED', block: 16, action: 'REGISTER_CONFIRMED',
  }), { code: '23503' });
  assert.deepEqual(await pg.get(`SELECT blockchain_status, tx_hash, block_number, audit_hash
    FROM transactions WHERE id=?`, ref.id), {
    blockchain_status: 'PENDING_BLOCKCHAIN', tx_hash: ref.txHash, block_number: null, audit_hash: ref.hash,
  });
}

export async function recoverReceipt({ pg, base }: HttpContext, cookie: string, report: { id: number; hash: string }) {
  const ref = { ...report, txHash: ethers.id('DB05 synthetic submission') };
  await simulateFailedCommit(pg, ref);
  const chain = await simulatedChain(ref.hash, ref.txHash);
  try {
    process.env.BLOCKCHAIN_RPC_URL = chain.url;
    process.env.BLOCKCHAIN_PRIVATE_KEY = ethers.Wallet.createRandom().privateKey;
    const reconcile = () => fetch(base + '/api/transactions/' + ref.id + '/reconcile', {
      method: 'PATCH', headers: { cookie },
    });
    const blocked = await reconcile();
    assert.equal(blocked.status, 409);
    assert.equal(chain.state.receipts, 1);
    assert.deepEqual(await pg.get('SELECT blockchain_status FROM transactions WHERE id=?', ref.id),
      { blockchain_status: 'PENDING_BLOCKCHAIN' });
    chain.state.visible = true;
    const synced = await reconcile();
    assert.equal(synced.status, 200);
    assert.deepEqual(chain.state.unexpected, []);
    assert.equal(chain.state.reads, 2);
    const row = await pg.get<AuditRecord & { tx_hash: string; is_reconciled: number; blockchain_status: string }>(
      'SELECT * FROM transactions WHERE id=?', ref.id);
    assert.ok(row && row.tx_hash === ref.txHash && row.audit_hash === ref.hash);
    assert.equal(row.blockchain_status, 'CONFIRMED');
    assert.equal(row.is_reconciled, 1);
    assert.equal(await checkRecord(pg, row), 'MATCH');
    assert.deepEqual(await pg.all(`SELECT action FROM audit_logs WHERE entity_id=?
      AND entity_type='TRANSACTION' ORDER BY id`, ref.id),
    [{ action: 'REGISTER_SUBMITTED' }, { action: 'RECONCILE_TRANSACTION' }]);
  } finally {
    process.env.BLOCKCHAIN_PRIVATE_KEY = '';
    process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
    await new Promise<void>(resolve => chain.server.close(() => resolve()));
  }
}
