import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import type { Database } from '../models/db.js';

const TRACKED_TABLES = [
  'campaigns',
  'donations',
  'payments',
  'payment_events',
  'transactions',
  'transaction_allocations',
  'audit_logs',
] as const;

interface ProofEntry {
  filename: string;
  sha256: string;
  size: number;
}

interface ReleaseSnapshot {
  version: string;
  dbBackupPath: string;
  dbDigest: string;
  proofsDir: string;
  keyFingerprint: string;
  tableCounts: Record<string, number>;
  campaignBalance: number;
  confirmedTxHashes: string[];
  proofs: ProofEntry[];
  backupDurationMs: number;
}

export function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function keyFingerprint(secret: string): string {
  return crypto.createHash('sha256').update(`zakatchain-op3-fp:${secret}`).digest('hex').slice(0, 16);
}

export async function readInventory(db: Database) {
  const tableCounts: Record<string, number> = {};
  for (const table of TRACKED_TABLES) {
    const row = (await db.get(`SELECT COUNT(*) AS count FROM ${table}`)) as { count: number };
    tableCounts[table] = row.count;
  }
  const campaign = (await db.get('SELECT current_amount FROM campaigns WHERE id = 1')) as { current_amount: number };
  const confirmed = (await db.all(
    "SELECT tx_hash FROM transactions WHERE blockchain_status = 'CONFIRMED' ORDER BY id ASC"
  )) as Array<{ tx_hash: string }>;
  return {
    tableCounts,
    campaignBalance: campaign.current_amount,
    confirmedTxHashes: confirmed.map((r) => r.tx_hash),
  };
}

export async function createCoordinatedSnapshot(
  version: string,
  dbPath: string,
  uploadDir: string,
  snapshotRoot: string,
  authKey: string
): Promise<ReleaseSnapshot> {
  const start = performance.now();
  await mkdir(snapshotRoot, { recursive: true });
  const dbBackupPath = path.join(snapshotRoot, `${version}.sqlite`);
  const proofsDir = path.join(snapshotRoot, `${version}-uploads`);
  await mkdir(proofsDir, { recursive: true });

  execFileSync('sqlite3', [dbPath, `.backup '${dbBackupPath.replace(/'/g, "''")}'`]);
  const files = (await readdir(uploadDir)).filter((f) => !f.startsWith('.')).sort();
  const proofs: ProofEntry[] = [];
  for (const filename of files) {
    const src = path.join(uploadDir, filename);
    const dst = path.join(proofsDir, filename);
    await copyFile(src, dst);
    proofs.push({ filename, sha256: sha256File(dst), size: fs.statSync(dst).size });
  }

  const inventory = await inspectDatabase(dbBackupPath, proofs);
  return {
    version, dbBackupPath, dbDigest: sha256File(dbBackupPath), proofsDir,
    keyFingerprint: keyFingerprint(authKey), ...inventory, proofs,
    backupDurationMs: performance.now() - start,
  };
}

// Keep the backup read-only. Running initDb here could migrate a damaged or older snapshot.
async function inspectDatabase(filename: string, proofs: ProofEntry[]) {
  const db = await open({ filename, driver: sqlite3.Database, mode: sqlite3.OPEN_READONLY });
  try {
    assert.deepEqual(await db.all('PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
    assert.deepEqual(await db.all('PRAGMA foreign_key_check'), [], 'snapshot foreign key violation');
    const expected = await db.all<{ proof_url: string; file_hash: string }[]>(
      'SELECT proof_url, file_hash FROM transactions WHERE proof_url IS NOT NULL'
    );
    const byUrl = new Map(proofs.map(entry => ['/uploads/' + entry.filename, entry.sha256]));
    for (const row of expected) {
      if (!row.file_hash || byUrl.get(row.proof_url) !== row.file_hash) {
        throw new Error('snapshot proof does not match database');
      }
    }
    return await readInventory(db);
  } finally {
    await db.close();
  }
}

async function verifySnapshot(snapshot: ReleaseSnapshot) {
  if (sha256File(snapshot.dbBackupPath) !== snapshot.dbDigest) throw new Error('snapshot database checksum');
  for (const entry of snapshot.proofs) {
    const proof = path.join(snapshot.proofsDir, entry.filename);
    if (!fs.existsSync(proof)) throw new Error('missing snapshot proof');
    if (sha256File(proof) !== entry.sha256) throw new Error('snapshot proof checksum');
  }
  const inventory = await inspectDatabase(snapshot.dbBackupPath, snapshot.proofs);
  assert.deepEqual(inventory.tableCounts, snapshot.tableCounts);
  assert.equal(inventory.campaignBalance, snapshot.campaignBalance);
  assert.deepEqual(inventory.confirmedTxHashes, snapshot.confirmedTxHashes);
}

// Only the caller switches the test server, after both the source and the copy pass.
export async function restoreCoordinatedSnapshot(snapshot: ReleaseSnapshot, root: string, authKey: string) {
  if (keyFingerprint(authKey) !== snapshot.keyFingerprint) throw new Error('snapshot key mismatch');
  await verifySnapshot(snapshot);
  const target = await mkdtemp(path.join(root, 'restored-'));
  const dbPath = path.join(target, 'restored.sqlite');
  const uploadDir = path.join(target, 'uploads');
  try {
    await mkdir(uploadDir);
    await copyFile(snapshot.dbBackupPath, dbPath);
    for (const { filename } of snapshot.proofs) {
      await copyFile(path.join(snapshot.proofsDir, filename), path.join(uploadDir, filename));
    }
    await verifySnapshot({ ...snapshot, dbBackupPath: dbPath, proofsDir: uploadDir });
    return { dbPath, uploadDir };
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}
