import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { initDb, type Database } from '../models/db.js';
import { persistUpload, refreshUploadDirectory } from '../middleware/upload.js';
import { seal, unseal } from '../utils/authSession.js';
import { generateRecordAuditHash } from '../utils/crypto.js';
import {
  canRegisterReport,
  checkRecord,
  createAuditSalt,
  hashNewRecord,
  matchesRecord,
  type AuditRecord,
} from '../utils/recordIntegrity.js';
import { DraftFieldsSchema, ProfileContactSchema } from '../utils/validation.js';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

const DOMAIN_TABLES = [
  'users',
  'local_profiles',
  'distribution_drafts',
  'campaigns',
  'mustahik',
  'donations',
  'payments',
  'payment_events',
  'transactions',
  'transaction_allocations',
  'audit_logs',
] as const;

interface ProofManifestEntry {
  filename: string;
  size: number;
  sha256: string;
  txIds: number[];
}

interface SnapshotManifest {
  createdAt: string;
  keyFingerprint: string;
  tableCounts: Record<string, number>;
  proofs: ProofManifestEntry[];
  orphanProofs: string[];
  backupDurationMs: number;
}

function keyFingerprint(hexKey: string): string {
  return crypto.createHash('sha256').update(`zakatchain-key-fp:${hexKey}`).digest('hex').slice(0, 16);
}

function fakeMulterPng(name: string): Express.Multer.File {
  return {
    fieldname: 'proof',
    originalname: name,
    encoding: '7bit',
    mimetype: 'image/png',
    size: PNG_BYTES.length,
    buffer: Buffer.from(PNG_BYTES),
    stream: null as unknown as Express.Multer.File['stream'],
    destination: '',
    filename: '',
    path: '',
  };
}

async function collectTableCounts(db: Database): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of DOMAIN_TABLES) {
    const row = await db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`);
    counts[table] = Number(row?.total ?? 0);
  }
  return counts;
}

async function seedRealisticWalSource(sourceDir: string, encKey: string) {
  const dbPath = path.join(sourceDir, 'source.sqlite');
  const uploadDir = path.join(sourceDir, 'uploads');
  await mkdir(uploadDir, { recursive: true });

  process.env.AUTH_ENCRYPTION_KEY = encKey;
  process.env.UPLOAD_DIR = uploadDir;
  process.env.PROOF_STORAGE_DRIVER = 'local';
  refreshUploadDirectory();

  const db = await initDb(dbPath);
  const journal = await db.get<{ journal_mode: string }>('PRAGMA journal_mode');
  assert.equal(journal?.journal_mode.toLowerCase(), 'wal', 'source DB must run in WAL mode');

  const passwordHash = await bcrypt.hash('RecoveryPass123', 10);
  const amilRes = await db.run(
    'INSERT INTO users (username, password, role) VALUES (?, ?, ?)',
    ['drill_amil', passwordHash, 'AMIL']
  );
  const amilId = Number(amilRes.lastID);

  const userRes = await db.run(
    'INSERT INTO users (username, password, role) VALUES (?, ?, ?)',
    ['drill_muzakki', passwordHash, 'USER']
  );
  const userId = Number(userRes.lastID);

  // Encrypted local profile bound to AUTH_ENCRYPTION_KEY + userId AAD.
  const contact = ProfileContactSchema.parse({ full_name: 'Amil Simulasi', phone: '081234567890' });
  await db.run(
    'INSERT INTO local_profiles (user_id, encrypted_contact) VALUES (?, ?)',
    [amilId, seal(JSON.stringify(contact), `local-profile:${amilId}`)]
  );

  const campaignRes = await db.run(
    `INSERT INTO campaigns (title, description, target_amount, current_amount, status)
     VALUES (?, ?, ?, ?, 'ACTIVE')`,
    ['Program Latihan DB1', 'Deskripsi simulasi pemulihan', 5_000_000, 2_000_000]
  );
  const campaignId = Number(campaignRes.lastID);

  const mustahikRes = await db.run(
    `INSERT INTO mustahik (full_name, category_asnaf, region, verification_status, created_by)
     VALUES (?, ?, ?, 'VERIFIED', ?)`,
    ['Penerima Simulasi DB1', 'Fakir', 'Jawa Barat, Bandung', amilId]
  );
  const mustahikId = Number(mustahikRes.lastID);

  const donationRes = await db.run(
    `INSERT INTO donations (donor_id, campaign_id, amount, payment_reference, status)
     VALUES (?, ?, ?, 'db1-sess-001', 'CONFIRMED')`,
    [userId, campaignId, 2_000_000]
  );
  const donationId = Number(donationRes.lastID);

  await db.run(
    `INSERT INTO payments (payment_session_id, donor_name, amount, program_id, status)
     VALUES (?, ?, ?, ?, 'PAID')`,
    ['db1-sess-001', 'drill_muzakki', 2_000_000, String(campaignId)]
  );
  await db.run(
    `INSERT INTO payment_events (donation_id, provider_tx_id, event_type, payload)
     VALUES (?, 'prov-db1-001', 'SETTLED', '{"drill":true}')`,
    [donationId]
  );

  // Encrypted distribution draft bound to AUTH_ENCRYPTION_KEY + owner/id/version AAD.
  const draftFields = DraftFieldsSchema.parse({
    province: 'Jawa Barat',
    city: 'Kota Bandung',
    amountDigits: '750000',
    donorName: 'Donatur Simulasi',
    recipientName: 'Mustahik Draf DB1',
    category: 'Konsumsi',
    campaignId: String(campaignId),
    mustahikId: String(mustahikId),
    multiRegion: false,
    allocations: [
      { province: 'Jawa Barat', city: 'Kota Bandung', amountDigits: '500000' },
      { province: 'Jawa Timur', city: 'Kota Surabaya', amountDigits: '250000' },
    ],
  });
  const draftRes = await db.run(
    'INSERT INTO distribution_drafts (owner_id, version, encrypted) VALUES (?, 1, ?)',
    [amilId, 'placeholder']
  );
  const draftId = Number(draftRes.lastID);
  await db.run(
    'UPDATE distribution_drafts SET encrypted = ? WHERE id = ?',
    [seal(JSON.stringify(draftFields), `distribution-draft:${amilId}:${draftId}:1`), draftId]
  );

  // 1. Sealed v2 transaction with authentic PNG proof + allocations.
  const v2Proof = persistUpload(fakeMulterPng('v2-proof.png'));
  assert.ok(v2Proof, 'v2 proof upload must persist');
  const v2Salt = createAuditSalt();
  const v2Insert = await db.run(
    `INSERT INTO transactions (
       amount, donor_name, recipient_name, category, region,
       proof_url, file_hash, audit_salt, proof_status, blockchain_status,
       campaign_id, mustahik_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 'PENDING_BLOCKCHAIN', ?, ?)`,
    [
      1_200_000, 'Donatur Simulasi', 'Penerima V2 DB1', 'Konsumsi', 'Jawa Barat, Bandung',
      `/uploads/${v2Proof.filename}`, v2Proof.sha256, v2Salt, campaignId, mustahikId,
    ]
  );
  const v2TxId = Number(v2Insert.lastID);
  await db.run(
    'INSERT INTO transaction_allocations (transaction_id, region, amount, notes) VALUES (?, ?, ?, ?)',
    [v2TxId, 'Jawa Barat, Bandung', 1_200_000, 'Alokasi latihan DB1']
  );
  const v2Hash = await hashNewRecord(db, v2TxId);
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [v2Hash, v2TxId]);

  // 2. Legacy v1 transaction with authentic PNG proof (compatibility check).
  const legacyProof = persistUpload(fakeMulterPng('legacy-proof.png'));
  assert.ok(legacyProof, 'legacy proof upload must persist');
  const legacyInsert = await db.run(
    `INSERT INTO transactions (
       amount, donor_name, recipient_name, category, region,
       proof_url, file_hash, proof_status, blockchain_status, campaign_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'APPROVED', 'PENDING_BLOCKCHAIN', ?)`,
    [
      300_000, 'Donatur Arsip', 'Penerima Arsip DB1', 'Pendidikan', 'Jawa Timur, Surabaya',
      `/uploads/${legacyProof.filename}`, legacyProof.sha256, campaignId,
    ]
  );
  const legacyTxId = Number(legacyInsert.lastID);
  const legacyHash = generateRecordAuditHash(
    {
      amount: 300_000,
      donor_name: 'Donatur Arsip',
      recipient_name: 'Penerima Arsip DB1',
      category: 'Pendidikan',
      region: 'Jawa Timur, Surabaya',
      proof_url: `/uploads/${legacyProof.filename}`,
      file_hash: legacyProof.sha256,
    },
    legacyTxId
  );
  await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [legacyHash, legacyTxId]);

  // 3. Audit log + an unreferenced orphan proof file (must be reported read-only, never deleted).
  await db.run(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, new_value)
     VALUES (?, 'DB1_DRILL_SEED', 'TRANSACTION', ?, 'ok')`,
    [amilId, v2TxId]
  );
  const orphanName = 'orphan-archive-note.png';
  fs.writeFileSync(path.join(uploadDir, orphanName), PNG_BYTES, { mode: 0o640 });

  return {
    db,
    dbPath,
    uploadDir,
    amilId,
    userId,
    draftId,
    draftFields,
    contact,
    v2TxId,
    legacyTxId,
    v2Filename: v2Proof.filename,
    legacyFilename: legacyProof.filename,
    orphanName,
  };
}

async function takeCoordinatedSnapshot(
  sourceDb: Database,
  sourceDbPath: string,
  sourceUploadDir: string,
  snapshotDir: string,
  encKey: string
): Promise<SnapshotManifest> {
  const start = performance.now();
  const snapDbPath = path.join(snapshotDir, 'backup.sqlite');
  const snapUploadsDir = path.join(snapshotDir, 'uploads');
  await mkdir(snapUploadsDir, { recursive: true });

  // Use SQLite Online Backup API via sqlite3 CLI when available (matches TESTING.md T6),
  // falling back to SQLite's transactional VACUUM INTO if sqlite3 CLI is absent.
  try {
    execFileSync('sqlite3', ['-readonly', sourceDbPath, `.backup '${snapDbPath.replace(/'/g, "''")}'`], {
      stdio: 'pipe',
    });
  } catch {
    await sourceDb.run('VACUUM INTO ?', [snapDbPath]);
  }

  const txRows = await sourceDb.all<Array<{ id: number; proof_url: string | null }>>(
    "SELECT id, proof_url FROM transactions WHERE proof_url LIKE '/uploads/%'"
  );
  const refMap = new Map<string, number[]>();
  for (const row of txRows) {
    if (!row.proof_url) continue;
    const name = row.proof_url.slice('/uploads/'.length);
    refMap.set(name, [...(refMap.get(name) ?? []), row.id]);
  }

  const diskFiles = (await readdir(sourceUploadDir)).sort();
  const proofs: ProofManifestEntry[] = [];
  const orphanProofs: string[] = [];

  for (const filename of diskFiles) {
    const src = path.join(sourceUploadDir, filename);
    const stat = fs.statSync(src);
    if (!stat.isFile()) continue;
    await copyFile(src, path.join(snapUploadsDir, filename));
    const bytes = fs.readFileSync(src);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const txIds = refMap.get(filename) ?? [];
    proofs.push({ filename, size: bytes.length, sha256, txIds });
    if (txIds.length === 0) orphanProofs.push(filename);
  }

  const manifest: SnapshotManifest = {
    createdAt: new Date().toISOString(),
    keyFingerprint: keyFingerprint(encKey),
    tableCounts: await collectTableCounts(sourceDb),
    proofs,
    orphanProofs,
    backupDurationMs: Math.round((performance.now() - start) * 100) / 100,
  };
  fs.writeFileSync(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function restoreSnapshotToIsolatedTarget(snapshotDir: string, restoredDir: string) {
  const start = performance.now();
  const restoredDbPath = path.join(restoredDir, 'restored.sqlite');
  const restoredUploadDir = path.join(restoredDir, 'uploads');
  await mkdir(restoredUploadDir, { recursive: true });

  await copyFile(path.join(snapshotDir, 'backup.sqlite'), restoredDbPath);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8')
  ) as SnapshotManifest;

  for (const entry of manifest.proofs) {
    const src = path.join(snapshotDir, 'uploads', entry.filename);
    const dst = path.join(restoredUploadDir, entry.filename);
    await copyFile(src, dst);
    const actualHash = crypto.createHash('sha256').update(fs.readFileSync(dst)).digest('hex');
    assert.equal(actualHash, entry.sha256, `manifest hash mismatch during restore for ${entry.filename}`);
  }

  return {
    restoredDbPath,
    restoredUploadDir,
    manifest,
    restoreDurationMs: Math.round((performance.now() - start) * 100) / 100,
  };
}

test('db1: coordinated WAL backup, isolated restore, double initDb idempotency, hash & encrypted draft integrity', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zakat-db1-drill-'));
  const savedEnv = {
    AUTH_ENCRYPTION_KEY: process.env.AUTH_ENCRYPTION_KEY,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    DATABASE_PATH: process.env.DATABASE_PATH,
    PROOF_STORAGE_DRIVER: process.env.PROOF_STORAGE_DRIVER,
    JWT_SECRET: process.env.JWT_SECRET,
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    BLOCKCHAIN_PRIVATE_KEY: process.env.BLOCKCHAIN_PRIVATE_KEY,
  };
  const validKey = crypto.randomBytes(32).toString('hex');

  try {
    const sourceDir = path.join(root, 'source');
    const snapshotDir = path.join(root, 'snapshot');
    const restoredDir = path.join(root, 'restored');
    await mkdir(sourceDir, { recursive: true });
    await mkdir(snapshotDir, { recursive: true });
    await mkdir(restoredDir, { recursive: true });

    const seeded = await seedRealisticWalSource(sourceDir, validKey);
    // Keep source connection open while WAL frames exist, then take coordinated online snapshot.
    assert.equal(fs.existsSync(`${seeded.dbPath}-wal`), true, 'WAL sidecar should exist on active WAL DB');
    const manifest = await takeCoordinatedSnapshot(
      seeded.db,
      seeded.dbPath,
      seeded.uploadDir,
      snapshotDir,
      validKey
    );
    await seeded.db.close();

    // Verify manifest never leaks raw encryption key and reports orphan file read-only.
    const manifestRaw = fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8');
    assert.equal(manifestRaw.includes(validKey), false, 'manifest must never contain raw AUTH_ENCRYPTION_KEY');
    assert.deepEqual(manifest.orphanProofs, [seeded.orphanName]);

    // Delete source completely before restoring to prove zero reliance on source paths.
    await rm(sourceDir, { recursive: true, force: true });

    const restored = await restoreSnapshotToIsolatedTarget(snapshotDir, restoredDir);
    assert.equal(restored.manifest.keyFingerprint, keyFingerprint(validKey));
    assert.ok(restored.restoreDurationMs < 5_000, `restore exceeded drill budget: ${restored.restoreDurationMs}ms`);

    process.env.DATABASE_PATH = restored.restoredDbPath;
    process.env.UPLOAD_DIR = restored.restoredUploadDir;
    process.env.AUTH_ENCRYPTION_KEY = validKey;
    refreshUploadDirectory();

    // Run initDb() TWICE consecutively on restored DB to prove migration idempotency.
    const firstBoot = await initDb(restored.restoredDbPath);
    await firstBoot.close();
    const db = await initDb(restored.restoredDbPath);

    try {
      const integrity = await db.get<{ integrity_check: string }>('PRAGMA integrity_check');
      assert.equal(integrity?.integrity_check, 'ok');
      const fkViolations = await db.all('PRAGMA foreign_key_check');
      assert.equal(fkViolations.length, 0);

      // Exact row counts across all domain tables match snapshot manifest (RPO = 0).
      const restoredCounts = await collectTableCounts(db);
      assert.deepEqual(restoredCounts, manifest.tableCounts);

      // Both v2 and legacy v1 transactions verify against restored proof files.
      const v2Row = await db.get<AuditRecord>('SELECT * FROM transactions WHERE id = ?', [seeded.v2TxId]);
      const legacyRow = await db.get<AuditRecord>('SELECT * FROM transactions WHERE id = ?', [seeded.legacyTxId]);
      assert.ok(v2Row && legacyRow);
      assert.equal(await checkRecord(db, v2Row), 'MATCH');
      assert.equal(await checkRecord(db, legacyRow), 'LEGACY_MATCH');
      assert.equal(await canRegisterReport(db, v2Row), true);

      // Restored encrypted distribution draft & local profile decrypt cleanly with matching key + owner AAD.
      const draftRow = await db.get<{ owner_id: number; version: number; encrypted: string }>(
        'SELECT owner_id, version, encrypted FROM distribution_drafts WHERE id = ?',
        [seeded.draftId]
      );
      assert.ok(draftRow);
      assert.equal(draftRow.owner_id, seeded.amilId);
      const decryptedDraft = DraftFieldsSchema.parse(
        JSON.parse(unseal(draftRow.encrypted, `distribution-draft:${seeded.amilId}:${seeded.draftId}:${draftRow.version}`))
      );
      assert.deepEqual(decryptedDraft, seeded.draftFields);

      // Ownership isolation: another user ID in AAD cannot decrypt the draft.
      assert.throws(() =>
        unseal(draftRow.encrypted, `distribution-draft:${seeded.userId}:${seeded.draftId}:${draftRow.version}`)
      );

      const profileRow = await db.get<{ encrypted_contact: string }>(
        'SELECT encrypted_contact FROM local_profiles WHERE user_id = ?',
        [seeded.amilId]
      );
      assert.ok(profileRow);
      const decryptedProfile = ProfileContactSchema.parse(
        JSON.parse(unseal(profileRow.encrypted_contact, `local-profile:${seeded.amilId}`))
      );
      assert.deepEqual(decryptedProfile, seeded.contact);

      // Orphan file was preserved read-only (never deleted).
      assert.equal(fs.existsSync(path.join(restored.restoredUploadDir, seeded.orphanName)), true);

      // Failure drill 1: wrong AUTH_ENCRYPTION_KEY fails fingerprint check and rejects decryption deterministically.
      const wrongKey = crypto.randomBytes(32).toString('hex');
      assert.notEqual(keyFingerprint(wrongKey), manifest.keyFingerprint);
      process.env.AUTH_ENCRYPTION_KEY = wrongKey;
      assert.throws(() =>
        unseal(draftRow.encrypted, `distribution-draft:${seeded.amilId}:${seeded.draftId}:${draftRow.version}`)
      );
      assert.throws(() => unseal(profileRow.encrypted_contact, `local-profile:${seeded.amilId}`));
      process.env.AUTH_ENCRYPTION_KEY = validKey;

      // Failure drill 2: missing proof file -> UNAVAILABLE; tampered proof file -> MISMATCH.
      fs.unlinkSync(path.join(restored.restoredUploadDir, seeded.v2Filename));
      const missingVerdict = await checkRecord(db, v2Row);
      assert.equal(missingVerdict, 'UNAVAILABLE');
      assert.equal(matchesRecord(missingVerdict), false);
      assert.equal(await canRegisterReport(db, v2Row), false);

      const legacyPath = path.join(restored.restoredUploadDir, seeded.legacyFilename);
      fs.writeFileSync(legacyPath, Buffer.concat([PNG_BYTES, Buffer.from([0x00])]));
      const tamperedVerdict = await checkRecord(db, legacyRow);
      assert.equal(tamperedVerdict, 'MISMATCH');
      assert.equal(matchesRecord(tamperedVerdict), false);
      assert.equal(await canRegisterReport(db, legacyRow), false);
    } finally {
      await db.close();
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    refreshUploadDirectory();
    await rm(root, { recursive: true, force: true });
  }
});

test('db1: T7 HTTP draft, profile, proof download, RBAC, and wrong-key error handling on restored target', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zakat-db1-http-'));
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_ENCRYPTION_KEY: process.env.AUTH_ENCRYPTION_KEY,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    DATABASE_PATH: process.env.DATABASE_PATH,
    PROOF_STORAGE_DRIVER: process.env.PROOF_STORAGE_DRIVER,
    JWT_SECRET: process.env.JWT_SECRET,
    BLOCKCHAIN_RPC_URL: process.env.BLOCKCHAIN_RPC_URL,
    BLOCKCHAIN_PRIVATE_KEY: process.env.BLOCKCHAIN_PRIVATE_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
  };
  const validKey = crypto.randomBytes(32).toString('hex');

  try {
    const sourceDir = path.join(root, 'source');
    const snapshotDir = path.join(root, 'snapshot');
    const restoredDir = path.join(root, 'restored');
    await mkdir(sourceDir, { recursive: true });
    await mkdir(snapshotDir, { recursive: true });
    await mkdir(restoredDir, { recursive: true });

    const seeded = await seedRealisticWalSource(sourceDir, validKey);
    await takeCoordinatedSnapshot(seeded.db, seeded.dbPath, seeded.uploadDir, snapshotDir, validKey);
    await seeded.db.close();
    await rm(sourceDir, { recursive: true, force: true });

    const restored = await restoreSnapshotToIsolatedTarget(snapshotDir, restoredDir);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_PATH = restored.restoredDbPath;
    process.env.UPLOAD_DIR = restored.restoredUploadDir;
    process.env.AUTH_ENCRYPTION_KEY = validKey;
    process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');
    process.env.PROOF_STORAGE_DRIVER = 'local';
    process.env.BLOCKCHAIN_RPC_URL = 'http://127.0.0.1:1';
    process.env.SUPABASE_URL = '';
    process.env.SUPABASE_PUBLISHABLE_KEY = '';
    delete process.env.BLOCKCHAIN_PRIVATE_KEY;
    refreshUploadDirectory();

    const { app, resetDbForTests } = await import('../index.js');
    await resetDbForTests();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const login = async (username: string) => {
        const res = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password: 'RecoveryPass123' }),
        });
        assert.equal(res.status, 200);
        const cookie = res.headers.getSetCookie().find((c) => c.startsWith('zakat_session='))?.split(';')[0] ?? '';
        assert.ok(cookie.startsWith('zakat_session='));
        return cookie;
      };

      const amilCookie = await login('drill_amil');
      const userCookie = await login('drill_muzakki');

      // AMIL reads restored encrypted draft, local profile, and local proof file.
      const draftsRes = await fetch(`${base}/api/transactions/drafts`, { headers: { Cookie: amilCookie } });
      assert.equal(draftsRes.status, 200);
      const drafts = (await draftsRes.json()) as Array<{ id: number; fields: { recipientName: string } }>;
      assert.equal(drafts.length, 1);
      assert.equal(drafts[0]?.fields.recipientName, 'Mustahik Draf DB1');

      const profileRes = await fetch(`${base}/api/auth/profile`, { headers: { Cookie: amilCookie } });
      assert.equal(profileRes.status, 200);
      const profile = (await profileRes.json()) as { full_name: string; phone: string };
      assert.equal(profile.full_name, 'Amil Simulasi');
      assert.equal(profile.phone, seeded.contact.phone);

      const proofRes = await fetch(`${base}/uploads/${seeded.v2Filename}`, { headers: { Cookie: amilCookie } });
      assert.equal(proofRes.status, 200);
      assert.deepEqual(Buffer.from(await proofRes.arrayBuffer()), PNG_BYTES);

      // USER remains blocked from restored drafts and local proofs.
      const userDrafts = await fetch(`${base}/api/transactions/drafts`, { headers: { Cookie: userCookie } });
      assert.equal(userDrafts.status, 403);
      const userProof = await fetch(`${base}/uploads/${seeded.v2Filename}`, { headers: { Cookie: userCookie } });
      assert.equal(userProof.status, 403);

      // Wrong key simulation via HTTP returns generic 500 without leaking plaintext or key.
      process.env.AUTH_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
      const brokenDrafts = await fetch(`${base}/api/transactions/drafts`, { headers: { Cookie: amilCookie } });
      assert.equal(brokenDrafts.status, 500);
      const brokenBody = await brokenDrafts.text();
      assert.equal(brokenBody.includes('Mustahik Draf DB1'), false);
      assert.equal(brokenBody.includes(validKey), false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await resetDbForTests();
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    refreshUploadDirectory();
    await rm(root, { recursive: true, force: true });
  }
});
