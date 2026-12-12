import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Database } from '../models/db.js';
import { MAX_UPLOAD_BYTES, uploadDirectory } from '../middleware/upload.js';
import { generateAuditHash, generateRecordAuditHash } from './crypto.js';

export const PUBLIC_REVOKE_REASON = 'Pencabutan administratif';
export const createAuditSalt = () => 'v2:' + randomBytes(16).toString('hex');

type Allocation = { region: string; amount: number; notes: string | null };
export type AuditRecord = {
  id: number;
  amount: number;
  donor_name: string | null;
  recipient_name: string | null;
  category: string | null;
  region: string | null;
  proof_url: string | null;
  proof_status?: string | null;
  file_hash: string | null;
  audit_salt: string | null;
  audit_hash: string | null;
  campaign_id: number | null;
  mustahik_id: number | null;
  timestamp: string;
};

export function loadAllocations(db: Database, id: number) {
  return db.all<Allocation[]>(
    'SELECT region, amount, notes FROM transaction_allocations WHERE transaction_id = ? ORDER BY id', [id]
  );
}

function originalFields(row: AuditRecord) {
  const { amount, donor_name, recipient_name, category, region, proof_url, file_hash } = row;
  return { amount, donor_name, recipient_name, category, region, proof_url, file_hash };
}

// Only immutable fields are committed. Audit decisions and chain receipts arrive later.
export function recordHash(row: AuditRecord, allocations: Allocation[]) {
  const fields = originalFields(row);
  const { audit_salt, campaign_id, mustahik_id, timestamp } = row;
  if (audit_salt?.startsWith('v2:')) {
    return generateRecordAuditHash({
      ...fields, audit_salt, campaign_id, mustahik_id, timestamp, allocations,
    }, row.id);
  }
  return generateRecordAuditHash(audit_salt ? { ...fields, audit_salt } : fields, row.id);
}

export async function hashNewRecord(db: Database, id: number) {
  const row = await db.get<AuditRecord>('SELECT * FROM transactions WHERE id = ?', [id]);
  if (!row?.audit_salt?.startsWith('v2:')) throw new Error('Invalid new audit record');
  return recordHash(row, await loadAllocations(db, id));
}

async function proofMatches(row: AuditRecord) {
  if (!row.proof_url && !row.file_hash) return true;
  const fileName = row.proof_url?.match(/^\/uploads\/([a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|pdf))$/i)?.[1];
  if (!fileName || !row.file_hash) return false;
  const file = await open(join(uploadDirectory, fileName), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_UPLOAD_BYTES) return false;
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({ autoClose: false, end: MAX_UPLOAD_BYTES })) hash.update(chunk);
    return hash.digest('hex') === row.file_hash;
  } finally {
    await file.close();
  }
}

export type Integrity = 'MATCH' | 'LEGACY_MATCH' | 'MISMATCH' | 'UNAVAILABLE';
export const matchesRecord = (value: Integrity) => value === 'MATCH' || value === 'LEGACY_MATCH';

export async function checkRecord(
  db: Database, row: AuditRecord, allocations?: Allocation[]
): Promise<Integrity> {
  const stored = row.audit_hash?.replace(/^0x/i, '').toLowerCase();
  if (!stored || !/^[a-f0-9]{64}$/.test(stored)) return 'UNAVAILABLE';
  const modern = row.audit_salt?.startsWith('v2:');
  const calculated = recordHash(row, allocations ?? (modern ? await loadAllocations(db, row.id) : []));
  if (stored !== calculated && (row.audit_salt || stored !== generateAuditHash(originalFields(row)))) {
    return 'MISMATCH';
  }
  if (row.proof_status === 'APPROVED' && (!row.proof_url || !row.file_hash)) return 'UNAVAILABLE';
  try {
    if (!await proofMatches(row)) return 'MISMATCH';
  } catch {
    return 'UNAVAILABLE';
  }
  return modern ? 'MATCH' : 'LEGACY_MATCH';
}
