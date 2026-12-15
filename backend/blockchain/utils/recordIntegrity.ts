import { randomBytes } from 'node:crypto';
import type { Database } from '../models/db.js';
import { isRemoteProof, proofName, readProof } from './proofStorage.js';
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

// Fetch remote bytes before BEGIN. Under the lock we still re-read all report fields,
// allocations and the expected digest. A changed URL cannot reuse the earlier check.
export async function prepareProofCheck(db: Database, id: number) {
  const current = await db.get<{ proof_url: string | null }>('SELECT proof_url FROM transactions WHERE id = ?', [id]);
  const url = current?.proof_url;
  const digest = url && isRemoteProof(url)
    ? await readProof(url).then(proof => proof.sha256, () => null)
    : undefined;
  return (row: AuditRecord): Promise<Integrity> => {
    if (row.id !== id || row.proof_url !== url) return Promise.resolve('MISMATCH');
    return verifyRecord(db, row, undefined, digest);
  };
}

export type Integrity = 'MATCH' | 'LEGACY_MATCH' | 'MISMATCH' | 'UNAVAILABLE';
export const matchesRecord = (value: Integrity) => value === 'MATCH' || value === 'LEGACY_MATCH';

// Legacy hashes can still be inspected, but may never authorize a fresh registration without proof.
export async function canRegisterReport(db: Database, row: AuditRecord) {
  return Boolean(row.proof_url && row.file_hash && row.proof_status !== 'REJECTED'
    && matchesRecord(await checkRecord(db, row)));
}

export async function checkRecord(
  db: Database, row: AuditRecord, allocations?: Allocation[]
): Promise<Integrity> {
  return verifyRecord(db, row, allocations);
}

async function verifyRecord(
  db: Database, row: AuditRecord, allocations?: Allocation[], remoteDigest?: string | null
): Promise<Integrity> {
  const stored = row.audit_hash?.replace(/^0x/i, '').toLowerCase();
  if (!stored || !/^[a-f0-9]{64}$/.test(stored)) return 'UNAVAILABLE';
  const modern = row.audit_salt?.startsWith('v2:');
  const calculated = recordHash(row, allocations ?? (modern ? await loadAllocations(db, row.id) : []));
  if (stored !== calculated && (row.audit_salt || stored !== generateAuditHash(originalFields(row)))) {
    return 'MISMATCH';
  }
  if (row.proof_status === 'APPROVED' && (!row.proof_url || !row.file_hash)) return 'UNAVAILABLE';
  if (row.proof_url || row.file_hash) {
    if (!row.proof_url || !proofName(row.proof_url) || !row.file_hash) return 'MISMATCH';
    if (remoteDigest === null) return 'UNAVAILABLE';
    try {
      const actual = remoteDigest ?? (await readProof(row.proof_url)).sha256;
      if (actual !== row.file_hash) return 'MISMATCH';
    } catch {
      return 'UNAVAILABLE';
    }
  }
  return modern ? 'MATCH' : 'LEGACY_MATCH';
}
