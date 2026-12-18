import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import type { Request, Response } from 'express';
import { initDb, type Database } from '../models/db.js';
import { persistUpload, removeUpload, resolveUploadDirectory } from '../middleware/upload.js';
import {
  reconcileTransaction,
  revokeTransactionOnChain,
} from '../controllers/transactionController.js';
import { createAuditSalt, hashNewRecord } from '../utils/recordIntegrity.js';
import { CONTRACT_ABI, getBlockchainTelemetry } from '../utils/web3.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTRACT_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const REGISTRAR_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const STRANGER_KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';

const OWNER_ADDRESS = new ethers.Wallet(OWNER_KEY).address;
const REGISTRAR_ADDRESS = new ethers.Wallet(REGISTRAR_KEY).address;

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

interface MockRpcState {
  chainIdHex?: string;
  blockNumberHex?: string;
  code?: string;
  ownerAddress?: string;
  registrarAddress?: string;
  verifyResult?: [boolean, bigint, boolean];
  receiptByHash?: Record<string, Record<string, unknown> | null>;
  txByHash?: Record<string, Record<string, unknown> | null>;
  registeredLogs?: Array<{ reportHash: string; reportId: bigint; txHash: string; blockNumber: number }>;
  failCalls?: boolean;
  failOwner?: boolean;
  delayCallsMs?: number;
}

const iface = new ethers.Interface(CONTRACT_ABI);

async function startSimulatedRpc(state: MockRpcState) {
  const seenMethods: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      try {
        const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const items = Array.isArray(raw) ? raw : [raw];
        const replies = [];

        if (state.delayCallsMs) {
          await new Promise((r) => setTimeout(r, state.delayCallsMs));
        }

        for (const call of items) {
          const method = String(call.method ?? '');
          seenMethods.push(method);

          if (state.failCalls) {
            replies.push({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'Simulated RPC outage' } });
            continue;
          }

          let result: unknown = null;
          if (method === 'eth_chainId') {
            result = state.chainIdHex ?? '0x7a69';
          } else if (method === 'eth_blockNumber') {
            result = state.blockNumberHex ?? '0x10';
          } else if (method === 'eth_getCode') {
            result = state.code ?? '0x60806040';
          } else if (method === 'eth_getBalance') {
            result = '0xde0b6b3a7640000';
          } else if (method === 'eth_getBlockByNumber') {
            result = { number: state.blockNumberHex ?? '0x10', timestamp: '0x6942a000', transactions: [] };
          } else if (method === 'eth_getTransactionReceipt') {
            const hash = String(call.params?.[0] ?? '');
            result = state.receiptByHash?.[hash] ?? null;
          } else if (method === 'eth_getTransactionByHash') {
            const hash = String(call.params?.[0] ?? '');
            result = state.txByHash?.[hash] ?? null;
          } else if (method === 'eth_getLogs') {
            const logs = (state.registeredLogs ?? []).map((entry, idx) => {
              const encoded = iface.encodeEventLog('ReportRegistered', [
                entry.reportHash,
                entry.reportId,
                1766000000n,
              ]);
              return {
                address: CONTRACT_ADDRESS,
                topics: encoded.topics,
                data: encoded.data,
                blockNumber: ethers.toQuantity(entry.blockNumber),
                transactionHash: entry.txHash,
                transactionIndex: '0x0',
                blockHash: '0x' + 'ab'.repeat(32),
                logIndex: ethers.toQuantity(idx),
                removed: false,
              };
            });
            result = logs;
          } else if (method === 'eth_call') {
            const data = String(call.params?.[0]?.data ?? '0x');
            const parsed = iface.parseTransaction({ data });
            if (parsed?.name === 'verifyReport') {
              const [exists, ts, revoked] = state.verifyResult ?? [false, 0n, false];
              result = iface.encodeFunctionResult('verifyReport', [exists, ts, revoked]);
            } else if (parsed?.name === 'owner') {
              if (state.failOwner) {
                replies.push({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'Owner unavailable' } });
                continue;
              }
              result = iface.encodeFunctionResult('owner', [state.ownerAddress ?? OWNER_ADDRESS]);
            } else if (parsed?.name === 'registrar') {
              result = iface.encodeFunctionResult('registrar', [state.registrarAddress ?? REGISTRAR_ADDRESS]);
            } else if (parsed?.name === 'pendingOwner') {
              result = iface.encodeFunctionResult('pendingOwner', [ethers.ZeroAddress]);
            }
          }

          replies.push({ jsonrpc: '2.0', id: call.id, result });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(Array.isArray(raw) ? replies : replies[0]));
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seenMethods,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function mockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
  };
}

async function seedAuthenticPendingTx(db: Database, opts: { txHash?: string | null; status?: string } = {}) {
  const userRes = await db.run(
    "INSERT OR IGNORE INTO users (id, username, password, role) VALUES (1, 'admin_ch2', 'hash', 'ADMIN')"
  );
  void userRes;
  const proof = persistUpload({
    fieldname: 'proof',
    originalname: 'ch2-proof.png',
    encoding: '7bit',
    mimetype: 'image/png',
    size: PNG_BYTES.length,
    buffer: Buffer.from(PNG_BYTES),
    stream: null as unknown as Express.Multer.File['stream'],
    destination: '',
    filename: '',
    path: '',
  });
  assert.ok(proof);

  const salt = createAuditSalt();
  const inserted = await db.run(
    `INSERT INTO transactions (
       amount, donor_name, recipient_name, category, region,
       proof_url, file_hash, audit_salt, proof_status, blockchain_status, tx_hash
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?)`,
    [
      500_000, 'Donatur CH2', 'Penerima CH2', 'Konsumsi', 'Jawa Barat, Bandung',
      `/uploads/${proof.filename}`, proof.sha256, salt,
      opts.status ?? 'PENDING_BLOCKCHAIN', opts.txHash ?? null,
    ]
  );
  const id = Number(inserted.lastID);
  await db.run(
    'INSERT INTO transaction_allocations (transaction_id, region, amount, notes) VALUES (?, ?, ?, ?)',
    [id, 'Jawa Barat, Bandung', 500_000, 'Alokasi CH2']
  );
  const auditHash = await hashNewRecord(db, id);
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [auditHash, id]);
  return { id, auditHash, proofFilename: proof.filename };
}

function makeReq(db: Database, params: Record<string, string>, body: Record<string, unknown> = {}): Request {
  return {
    db,
    params,
    body,
    user: { id: 1, username: 'admin_ch2', role: 'ADMIN' },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as Request;
}

test('ch2: backend CONTRACT_ABI matches canonical ZakatVerify.sol functions and events', () => {
  const solSource = fs.readFileSync(
    path.join(REPO_ROOT, 'blockchain/contracts/ZakatVerify.sol'),
    'utf8'
  );
  const expectedFunctions = [
    'registerReport(bytes32,uint256)',
    'verifyReport(bytes32)',
    'revokeReport(bytes32,string)',
    'owner()',
    'pendingOwner()',
    'registrar()',
    'setRegistrar(address)',
    'transferOwnership(address)',
    'acceptOwnership()',
    'cancelOwnershipTransfer()',
  ];
  const expectedEvents = [
    'ReportRegistered(bytes32,uint256,uint256)',
    'ReportRevoked(bytes32,string)',
    'OwnershipTransferStarted(address,address)',
    'OwnershipTransferCancelled(address)',
    'OwnershipTransferred(address,address)',
    'RegistrarUpdated(address,address)',
  ];

  for (const sig of expectedFunctions) {
    const fn = iface.getFunction(sig);
    assert.ok(fn, `Missing function in web3.ts CONTRACT_ABI: ${sig}`);
    const name = sig.slice(0, sig.indexOf('('));
    assert.match(solSource, new RegExp(`(function\\s+${name}\\b|address\\s+public\\s+${name}\\b)`));
  }
  for (const sig of expectedEvents) {
    const ev = iface.getEvent(sig);
    assert.ok(ev, `Missing event in web3.ts CONTRACT_ABI: ${sig}`);
    const name = sig.slice(0, sig.indexOf('('));
    assert.match(solSource, new RegExp(`event\\s+${name}\\b`));
  }
});

test('ch2: reconcile stops safely on RPC outage, duplicate on-chain report, mempool delay, receipt mismatch, and sticky revocation', async () => {
  const prevEnv = {
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    BLOCKCHAIN_PRIVATE_KEY: process.env.BLOCKCHAIN_PRIVATE_KEY,
    ZAKAT_CONTRACT_ADDRESS: process.env.ZAKAT_CONTRACT_ADDRESS,
  };
  const db = await initDb(':memory:');
  const createdFiles: string[] = [];

  try {
    process.env.BLOCKCHAIN_PRIVATE_KEY = REGISTRAR_KEY;
    process.env.ZAKAT_CONTRACT_ADDRESS = CONTRACT_ADDRESS;

    // 1. RPC outage -> 502 retryable, no write attempted.
    const txOutage = await seedAuthenticPendingTx(db);
    createdFiles.push(txOutage.proofFilename);
    const rpcDown = await startSimulatedRpc({ failCalls: true });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcDown.url;
      const out = mockRes();
      await reconcileTransaction(makeReq(db, { id: String(txOutage.id) }), out.res);
      assert.equal(out.getStatus(), 502);
      assert.equal(rpcDown.seenMethods.includes('eth_sendRawTransaction'), false);
    } finally {
      await rpcDown.close();
    }

    // 2. Duplicate / already confirmed on-chain -> recovers tx_hash from ReportRegistered log without resending.
    const txDup = await seedAuthenticPendingTx(db);
    createdFiles.push(txDup.proofFilename);
    const recoveredHash = '0x' + '11'.repeat(32);
    const rpcDup = await startSimulatedRpc({
      verifyResult: [true, 1766000000n, false],
      registeredLogs: [
        { reportHash: ethers.id(txDup.auditHash), reportId: BigInt(txDup.id), txHash: recoveredHash, blockNumber: 12 },
      ],
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcDup.url;
      const out = mockRes();
      await reconcileTransaction(makeReq(db, { id: String(txDup.id) }), out.res);
      assert.equal(out.getStatus(), 200);
      assert.equal(out.getBody().tx_hash, recoveredHash);
      assert.equal(rpcDup.seenMethods.includes('eth_sendRawTransaction'), false);
    } finally {
      await rpcDup.close();
    }

    // 3. Delayed receipt in mempool (stop condition before retry) -> 409, no duplicate nonce+1 write.
    const inFlightHash = '0x' + '22'.repeat(32);
    const txMempool = await seedAuthenticPendingTx(db, { txHash: inFlightHash });
    createdFiles.push(txMempool.proofFilename);
    const rpcMempool = await startSimulatedRpc({
      verifyResult: [false, 0n, false],
      receiptByHash: { [inFlightHash]: null },
      txByHash: { [inFlightHash]: { hash: inFlightHash, blockNumber: null, from: REGISTRAR_ADDRESS, to: CONTRACT_ADDRESS, nonce: '0x0', gas: '0x5208', gasPrice: '0x1', input: '0x', value: '0x0', type: '0x0', v: '0x1b', r: '0x' + '01'.repeat(32), s: '0x' + '02'.repeat(32) } },
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcMempool.url;
      const out = mockRes();
      await reconcileTransaction(makeReq(db, { id: String(txMempool.id) }), out.res);
      assert.equal(out.getStatus(), 409);
      assert.match(String(out.getBody().error), /mempool/i);
      assert.equal(rpcMempool.seenMethods.includes('eth_sendRawTransaction'), false);
    } finally {
      await rpcMempool.close();
    }

    // 4. Receipt status=1 but hash absent on-chain (stop condition before retry) -> 409.
    const badReceiptHash = '0x' + '33'.repeat(32);
    const txBadReceipt = await seedAuthenticPendingTx(db, { txHash: badReceiptHash });
    createdFiles.push(txBadReceipt.proofFilename);
    const rpcBadReceipt = await startSimulatedRpc({
      verifyResult: [false, 0n, false],
      receiptByHash: {
        [badReceiptHash]: {
          transactionHash: badReceiptHash,
          transactionIndex: '0x0',
          blockHash: '0x' + 'cc'.repeat(32),
          blockNumber: '0x10',
          from: REGISTRAR_ADDRESS,
          to: CONTRACT_ADDRESS,
          cumulativeGasUsed: '0x5208',
          gasUsed: '0x5208',
          effectiveGasPrice: '0x1',
          contractAddress: null,
          logs: [],
          logsBloom: '0x' + '00'.repeat(256),
          status: '0x1',
          type: '0x0',
        },
      },
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcBadReceipt.url;
      const out = mockRes();
      await reconcileTransaction(makeReq(db, { id: String(txBadReceipt.id) }), out.res);
      assert.equal(out.getStatus(), 409);
      assert.match(String(out.getBody().error), /Receipt tersedia tetapi hash belum ditemukan/i);
      assert.equal(rpcBadReceipt.seenMethods.includes('eth_sendRawTransaction'), false);
    } finally {
      await rpcBadReceipt.close();
    }

    // 5. Sticky revocation on-chain -> reconcile NEVER re-activates to CONFIRMED; syncs REVOKED + audit log.
    const txSticky = await seedAuthenticPendingTx(db);
    createdFiles.push(txSticky.proofFilename);
    const rpcRevoked = await startSimulatedRpc({
      verifyResult: [true, 1766000000n, true],
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcRevoked.url;
      const out = mockRes();
      await reconcileTransaction(makeReq(db, { id: String(txSticky.id) }), out.res);
      assert.equal(out.getStatus(), 409);
      assert.equal(out.getBody().blockchain_status, 'REVOKED');

      const row = await db.get<{ blockchain_status: string }>('SELECT blockchain_status FROM transactions WHERE id = ?', [txSticky.id]);
      assert.equal(row?.blockchain_status, 'REVOKED');
      const audit = await db.get<{ action: string }>(
        "SELECT action FROM audit_logs WHERE entity_id = ? AND action = 'RECONCILE_SYNC_REVOKED'",
        [txSticky.id]
      );
      assert.equal(audit?.action, 'RECONCILE_SYNC_REVOKED');
    } finally {
      await rpcRevoked.close();
    }
  } finally {
    await db.close();
    const dir = resolveUploadDirectory();
    for (const file of createdFiles) removeUpload(path.join(dir, file));
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('ch2: registrar cannot call revokeReport directly (403 fast-fail), but ADMIN syncs owner cold/multisig revocation without sharing owner key', async () => {
  const prevEnv = {
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    BLOCKCHAIN_PRIVATE_KEY: process.env.BLOCKCHAIN_PRIVATE_KEY,
    ZAKAT_CONTRACT_ADDRESS: process.env.ZAKAT_CONTRACT_ADDRESS,
  };
  const db = await initDb(':memory:');
  const createdFiles: string[] = [];

  try {
    process.env.BLOCKCHAIN_PRIVATE_KEY = REGISTRAR_KEY;
    process.env.ZAKAT_CONTRACT_ADDRESS = CONTRACT_ADDRESS;

    // 1. Report exists on-chain, NOT yet revoked, backend uses delegated registrar -> 403 fast-fail, 0 tx sent.
    const tx1 = await seedAuthenticPendingTx(db, { status: 'CONFIRMED', txHash: '0x' + '44'.repeat(32) });
    createdFiles.push(tx1.proofFilename);
    const rpcActive = await startSimulatedRpc({
      ownerAddress: OWNER_ADDRESS,
      registrarAddress: REGISTRAR_ADDRESS,
      verifyResult: [true, 1766000000n, false],
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcActive.url;
      const out = mockRes();
      await revokeTransactionOnChain(
        makeReq(db, { id: String(tx1.id) }, { reason: 'Audit menemukan duplikasi kwitansi' }),
        out.res
      );
      assert.equal(out.getStatus(), 403);
      assert.equal(out.getBody().code, 'OWNER_AUTHORITY_REQUIRED');
      assert.equal(rpcActive.seenMethods.includes('eth_sendRawTransaction'), false);

      const row = await db.get<{ blockchain_status: string }>('SELECT blockchain_status FROM transactions WHERE id = ?', [tx1.id]);
      assert.equal(row?.blockchain_status, 'CONFIRMED');
    } finally {
      await rpcActive.close();
    }

    const unavailable = await startSimulatedRpc({ failOwner: true, verifyResult: [true, 1766000000n, false] });
    try {
      process.env.BLOCKCHAIN_RPC_URL = unavailable.url;
      const out = mockRes();
      await revokeTransactionOnChain(
        makeReq(db, { id: String(tx1.id) }, { reason: 'Pemeriksaan otoritas gagal' }),
        out.res
      );
      assert.equal(out.getStatus(), 503);
      assert.equal(out.getBody().code, 'CHAIN_OWNER_UNAVAILABLE');
      assert.ok(!unavailable.seenMethods.includes('eth_getTransactionCount'));
      assert.ok(!unavailable.seenMethods.includes('eth_sendRawTransaction'));
      const row = await db.get<{ blockchain_status: string }>('SELECT blockchain_status FROM transactions WHERE id = ?', [tx1.id]);
      assert.equal(row?.blockchain_status, 'CONFIRMED');
    } finally {
      await unavailable.close();
    }

    // 2. Owner cold/multisig revokes on-chain -> ADMIN re-runs revoke endpoint with registrar key -> syncs REVOKED (200).
    const rpcOwnerRevoked = await startSimulatedRpc({
      ownerAddress: OWNER_ADDRESS,
      registrarAddress: REGISTRAR_ADDRESS,
      verifyResult: [true, 1766000000n, true],
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcOwnerRevoked.url;
      const out = mockRes();
      await revokeTransactionOnChain(
        makeReq(db, { id: String(tx1.id) }, { reason: 'Owner multisig sudah mencabut di kontrak' }),
        out.res
      );
      assert.equal(out.getStatus(), 200);
      assert.equal(out.getBody().blockchain_status, 'REVOKED');
      assert.equal(rpcOwnerRevoked.seenMethods.includes('eth_sendRawTransaction'), false);

      const row = await db.get<{ blockchain_status: string }>('SELECT blockchain_status FROM transactions WHERE id = ?', [tx1.id]);
      assert.equal(row?.blockchain_status, 'REVOKED');
    } finally {
      await rpcOwnerRevoked.close();
    }

    // 3. Re-revoking an already-REVOKED report returns 409 locally without touching RPC.
    const outAgain = mockRes();
    await revokeTransactionOnChain(
      makeReq(db, { id: String(tx1.id) }, { reason: 'Coba cabut ulang' }),
      outAgain.res
    );
    assert.equal(outAgain.getStatus(), 409);

    // 4. Signer authority telemetry matrix: owner vs delegated registrar vs unauthorized stranger.
    const rpcTelemetry = await startSimulatedRpc({
      ownerAddress: OWNER_ADDRESS,
      registrarAddress: REGISTRAR_ADDRESS,
    });
    try {
      process.env.BLOCKCHAIN_RPC_URL = rpcTelemetry.url;

      process.env.BLOCKCHAIN_PRIVATE_KEY = OWNER_KEY;
      const asOwner = await getBlockchainTelemetry(db);
      assert.equal(asOwner.signerMatchesOwner, true);
      assert.equal(asOwner.signerAuthorized, true);
      assert.equal(asOwner.status, 'Healthy');

      process.env.BLOCKCHAIN_PRIVATE_KEY = REGISTRAR_KEY;
      const asRegistrar = await getBlockchainTelemetry(db);
      assert.equal(asRegistrar.signerMatchesOwner, false);
      assert.equal(asRegistrar.signerAuthorized, true);
      assert.equal(asRegistrar.status, 'Healthy');

      process.env.BLOCKCHAIN_PRIVATE_KEY = STRANGER_KEY;
      const asStranger = await getBlockchainTelemetry(db);
      assert.equal(asStranger.signerMatchesOwner, false);
      assert.equal(asStranger.signerAuthorized, false);
      assert.equal(asStranger.status, 'Degraded');
    } finally {
      await rpcTelemetry.close();
    }
  } finally {
    await db.close();
    const dir = resolveUploadDirectory();
    for (const file of createdFiles) removeUpload(path.join(dir, file));
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('ch2: local replay never registers a missing revoked hash and reports partial recovery', async (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'ch2-replay-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = await initDb(dbPath);
  const rpc = await startSimulatedRpc({ verifyResult: [false, 0n, false] });
  t.after(async () => {
    await rpc.close();
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const uploads = resolveUploadDirectory();
  for (let i = 0; i < 2; i++) {
    const row = await seedAuthenticPendingTx(db, { status: 'REVOKED' });
    t.after(() => { removeUpload(path.join(uploads, row.proofFilename)); });
  }
  const envFile = path.join(dir, 'test.env');
  fs.writeFileSync(envFile, 'NODE_ENV=test\n');
  const args = ['--import', 'tsx', 'blockchain/sync_local_chain.ts', '--env-file', envFile, '--confirm-local-replay'];
  await assert.rejects(promisify(execFile)(process.execPath, args, {
    cwd: path.join(REPO_ROOT, 'backend'),
    env: {
      NODE_ENV: 'test', DATABASE_PATH: dbPath, UPLOAD_DIR: uploads, PROOF_STORAGE_DRIVER: 'local',
      BLOCKCHAIN_RPC_URL: rpc.url, BLOCKCHAIN_PRIVATE_KEY: OWNER_KEY, ZAKAT_CONTRACT_ADDRESS: CONTRACT_ADDRESS,
    },
  }), (error: { code: number; stderr: string }) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Replay tidak lengkap: 2 laporan REVOKED/);
    assert.equal(error.stderr.match(/tidak didaftarkan ulang/g)?.length, 2);
    return true;
  });
  assert.ok(!rpc.seenMethods.includes('eth_getTransactionCount'));
  assert.ok(!rpc.seenMethods.includes('eth_sendRawTransaction'));
  const rows = await db.all("SELECT blockchain_status, tx_hash FROM transactions");
  assert.deepEqual(rows, Array(2).fill({ blockchain_status: 'REVOKED', tx_hash: null }));
});
