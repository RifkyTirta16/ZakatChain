import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { initDb } from '../models/db.js';
import { refreshUploadDirectory } from '../middleware/upload.js';
import { createAuditSalt, hashNewRecord } from '../utils/recordIntegrity.js';
import { sha256File } from './op3Snapshot.js';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

const MANAGED_ENV_KEYS = [
  'NODE_ENV',
  'DATABASE_PATH',
  'UPLOAD_DIR',
  'JWT_SECRET',
  'AUTH_ENCRYPTION_KEY',
  'PAYMENT_WEBHOOK_SECRET',
  'PROOF_STORAGE_DRIVER',
  'SUPABASE_URL',
  'SUPABASE_STORAGE_SECRET_KEY',
  'SUPABASE_PROOF_BUCKET',
  'BLOCKCHAIN_RPC_URL',
  'ZAKAT_CONTRACT_ADDRESS',
  'BLOCKCHAIN_PRIVATE_KEY',
] as const;

export function snapshotEnv(): Record<string, string | undefined> {
  const saved: Record<string, string | undefined> = {};
  for (const key of MANAGED_ENV_KEYS) saved[key] = process.env[key];
  return saved;
}

export function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  refreshUploadDirectory();
}

export async function startHealthyRpcStub() {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const calls = Array.isArray(raw) ? raw : [raw];
      const replies = calls.map((call: { id: number; method: string }) => {
        if (call.method === 'eth_chainId') return { jsonrpc: '2.0', id: call.id, result: '0x7a69' };
        if (call.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: call.id, result: '0x10' };
        if (call.method === 'eth_getCode') return { jsonrpc: '2.0', id: call.id, result: '0x60806040' };
        return { jsonrpc: '2.0', id: call.id, result: null };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(raw) ? replies : replies[0]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// Optional second archive, installed independently alongside the candidate in T0.
const previous = process.env.OP3_COMPARE_PREVIOUS === '1'
  ? new URL('../../../prior/backend/blockchain/', import.meta.url)
  : undefined;

export async function startLoopbackHttpApp(rollback = false) {
  const { app, resetDbForTests }: typeof import('../index.js') = rollback && previous
    ? await import(new URL('index.ts', previous).href)
    : await import('../index.js');
  await resetDbForTests();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await resetDbForTests();
    },
  };
}

export async function seedReleaseBaseline(dbPath: string, uploadDir: string): Promise<void> {
  const initialize: typeof initDb = previous
    ? (await import(new URL('models/db.ts', previous).href)).initDb
    : initDb;
  const db = await initialize(dbPath);
  try {
    const passwordHash = await bcrypt.hash(crypto.randomUUID(), 4);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_admin', ?, 'ADMIN')", [passwordHash]);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_amil', ?, 'AMIL')", [passwordHash]);
    await db.run("INSERT INTO users (username, password, role) VALUES ('op3_donor', ?, 'USER')", [passwordHash]);

    await db.run(
      "INSERT INTO campaigns (title, description, target_amount, current_amount, status) VALUES ('Program Zakat OP3', 'Simulasi rilis terisolasi', 10000000, 500000, 'ACTIVE')"
    );
    await db.run(
      "INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (1, 3, 500000, 'OP3-SESS-V1', 'CONFIRMED')"
    );
    await db.run(
      "INSERT INTO donations (campaign_id, donor_id, amount, payment_reference, status) VALUES (1, 3, 250000, 'OP3-SESS-V2', 'PENDING')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status, provider_tx_id) VALUES ('OP3-SESS-V1', 'op3_donor', 500000, '1', 'CONFIRMED', 'prov-op3-v1')"
    );
    await db.run(
      "INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status) VALUES ('OP3-SESS-V2', 'op3_donor', 250000, '1', 'PENDING')"
    );
    await db.run(
      "INSERT INTO payment_events (donation_id, provider_tx_id, event_type, payload) VALUES (1, 'prov-op3-v1', 'PAYMENT_CONFIRMED', '{\"v\":1}')"
    );

    const proofName = 'op3-baseline-proof.png';
    const proofPath = path.join(uploadDir, proofName);
    fs.writeFileSync(proofPath, PNG_BYTES);
    const fileHash = sha256File(proofPath);
    const auditSalt = createAuditSalt();
    const createdAt = '2026-12-19 01:00:00';
    const txInsert = await db.run(
      `INSERT INTO transactions
        (amount, donor_name, recipient_name, category, region, timestamp, proof_url, file_hash, audit_salt,
         is_reconciled, tx_hash, blockchain_status, block_number, campaign_id, proof_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'CONFIRMED', 16, 1, 'APPROVED')`,
      [
        200000,
        'Program Zakat OP3',
        'Penerima Simulasi OP3',
        'Fakir',
        'Jawa Barat',
        createdAt,
        `/uploads/${proofName}`,
        fileHash,
        auditSalt,
        '0x' + 'ab'.repeat(32),
      ]
    );
    const txId = Number(txInsert.lastID);
    await db.run(
      "INSERT INTO transaction_allocations (transaction_id, region, amount) VALUES (?, 'Jawa Barat', 200000)",
      [txId]
    );
    const auditHash = await hashNewRecord(db, txId);
    await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [auditHash, txId]);
    await db.run(
      "INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, new_value) VALUES (1, 'RELEASE_BASELINE_SEED', 'transaction', ?, '{\"baseline\":\"v1\"}')",
      [txId]
    );
  } finally {
    await db.close();
  }
}
