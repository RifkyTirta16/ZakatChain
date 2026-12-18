import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Database } from '../models/db.js';
import {
  detectFileType, MAX_UPLOAD_BYTES, persistUpload, prepareUpload, removeUpload, resolveUploadDirectory,
} from '../middleware/upload.js';

const fileName = z.string().max(255).regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(jpg|jpeg|png|pdf)$/i);
const remoteName = /^sb-[0-9a-f]{32}\.(jpg|png|pdf)$/;
const storageConfig = z.object({
  SUPABASE_URL: z.string().trim().regex(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/),
  SUPABASE_STORAGE_SECRET_KEY: z.string().trim().regex(/^sb_secret_[\w.-]+$/),
  SUPABASE_PROOF_BUCKET: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
});
const bucketResponse = z.object({ id: z.string(), public: z.literal(false) });
const listObjectItem = z.object({ name: z.string() });
const STORAGE_TIMEOUT_MS = 10_000;
const LIST_PAGE_LIMIT = 1000;

export interface ProofOrphanSummary {
  totalStored: number;
  referencedCount: number;
  orphans: string[];
  missing: string[];
}

export interface ProofOrphanReport {
  readOnly: true;
  driver: string;
  local: ProofOrphanSummary;
  remote: (ProofOrphanSummary & { checked: true }) | null;
}

export class ProofStorageError extends Error {}

export function proofName(url: string | null) {
  if (!url?.startsWith('/uploads/')) return null;
  const result = fileName.safeParse(url.slice('/uploads/'.length));
  return result.success ? result.data : null;
}

export function isRemoteProof(url: string | null) {
  return remoteName.test(proofName(url) ?? '');
}

// A server key can bypass Storage policies. Never use a bucket, host or object path supplied by the client.
async function privateBucket() {
  const config = storageConfig.safeParse(process.env);
  if (!config.success) throw new ProofStorageError();
  const { SUPABASE_URL, SUPABASE_STORAGE_SECRET_KEY, SUPABASE_PROOF_BUCKET: bucket } = config.data;
  const base = SUPABASE_URL.replace(/\/$/, '') + '/storage/v1';
  const request = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(base + path, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      headers: { ...init.headers, apikey: SUPABASE_STORAGE_SECRET_KEY },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProofStorageError();
    }
    return response;
  };
  const info = await request('/bucket/' + bucket);
  const checked = bucketResponse.safeParse(await info.json());
  if (!checked.success || checked.data.id !== bucket) throw new ProofStorageError();
  return { request, bucket };
}

async function saveRemote(file: Express.Multer.File) {
  const prepared = prepareUpload(file);
  if (!prepared) return null;
  const filename = 'sb-' + prepared.filename;
  const { request, bucket } = await privateBucket();
  const path = '/object/' + bucket + '/' + filename;
  const response = await request(path, {
    method: 'POST', body: new Uint8Array(file.buffer),
    headers: { 'Content-Type': prepared.mime, 'x-upsert': 'false', 'Cache-Control': 'no-store' },
  });
  const discard = async () => {
    try {
      const removed = await request(path, { method: 'DELETE' });
      await removed.body?.cancel();
    } catch {
      console.error('[UPLOAD CLEANUP ERROR] Storage proof cleanup failed');
    }
  };
  const receipt = z.object({ Key: z.literal(bucket + '/' + filename) });
  if (!receipt.safeParse(await response.json().catch(() => null)).success) {
    await discard();
    throw new ProofStorageError();
  }
  return { filename, sha256: prepared.sha256, discard };
}

export async function saveProof(file: Express.Multer.File) {
  try {
    const provider = process.env.PROOF_STORAGE_DRIVER?.trim() || 'local';
    if (provider === 'supabase') return await saveRemote(file);
    if (provider !== 'local') throw new ProofStorageError();
    const stored = persistUpload(file);
    if (!stored) return null;
    return { filename: stored.filename, sha256: stored.sha256, discard: () => removeUpload(stored.path) };
  } catch {
    throw new ProofStorageError();
  }
}

async function readRemote(name: string) {
  const { request, bucket } = await privateBucket();
  const response = await request('/object/authenticated/' + bucket + '/' + name);
  if (!response.body || Number(response.headers.get('content-length')) > MAX_UPLOAD_BYTES) {
    await response.body?.cancel();
    throw new ProofStorageError();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return Buffer.concat(chunks, size);
      size += part.value.length;
      if (size > MAX_UPLOAD_BYTES) throw new ProofStorageError();
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
}

async function readLocal(name: string) {
  const file = await open(join(resolveUploadDirectory(), name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_UPLOAD_BYTES) throw new ProofStorageError();
    const chunks: Buffer[] = [];
    for await (const chunk of file.createReadStream({ autoClose: false, end: MAX_UPLOAD_BYTES })) {
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.length !== stat.size) throw new ProofStorageError();
    return bytes;
  } finally {
    await file.close();
  }
}

// The URL is part of the immutable report hash. Changing the write driver never moves old files.
export async function readProof(url: string) {
  const name = proofName(url);
  if (!name) throw new ProofStorageError();
  const bytes = remoteName.test(name) ? await readRemote(name) : await readLocal(name);
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function downloadProof(req: Request, res: Response) {
  res.set('Cache-Control', 'private, no-store');
  const parsed = fileName.safeParse(req.params.filename);
  if (!parsed.success) return res.sendStatus(404);
  const url = '/uploads/' + parsed.data;
  try {
    const db: Database = req.db;
    const row = await db.get<{ file_hash: string | null }>(
      'SELECT file_hash FROM transactions WHERE proof_url = ? LIMIT 1', [url]
    );
    if (!row) return res.sendStatus(404);
    const { bytes, sha256 } = await readProof(url);
    const type = detectFileType(bytes);
    if (!type || !row.file_hash || sha256 !== row.file_hash) {
      return res.status(409).json({ error: 'Integritas berkas bukti tidak dapat dikonfirmasi.' });
    }
    res.set({
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    });
    return res.type(type.mime).send(bytes);
  } catch {
    return res.status(503).json({ error: 'Berkas bukti belum dapat diakses.' });
  }
}

async function listLocalProofNames(): Promise<string[]> {
  try {
    const entries = await readdir(resolveUploadDirectory(), { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && fileName.safeParse(entry.name).success && !remoteName.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw new ProofStorageError();
  }
}

async function listRemoteProofNames(): Promise<string[]> {
  try {
    const { request, bucket } = await privateBucket();
    const names: string[] = [];
    for (let offset = 0; offset < 50_000; offset += LIST_PAGE_LIMIT) {
      const response = await request('/object/list/' + bucket, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix: '', limit: LIST_PAGE_LIMIT, offset }),
      });
      const parsed = z.array(listObjectItem).safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new ProofStorageError();
      for (const item of parsed.data) {
        if (remoteName.test(item.name)) names.push(item.name);
      }
      if (parsed.data.length < LIST_PAGE_LIMIT) break;
    }
    return Array.from(new Set(names)).sort();
  } catch {
    throw new ProofStorageError();
  }
}

function diffProofInventory(storedNames: string[], referencedSet: Set<string>): ProofOrphanSummary {
  const storedSet = new Set(storedNames);
  const orphans = storedNames.filter((name) => !referencedSet.has(name));
  const missing = Array.from(referencedSet).filter((name) => !storedSet.has(name)).sort();
  return {
    totalStored: storedNames.length,
    referencedCount: referencedSet.size,
    orphans,
    missing,
  };
}

/**
 * Strictly read-only audit comparing stored local/remote proof objects against
 * `transactions.proof_url`. Never deletes files or bucket objects and never
 * alters historical URLs.
 */
export async function inspectOrphanProofs(
  db: Database,
  options: { includeRemote?: boolean } = {}
): Promise<ProofOrphanReport> {
  const driver = process.env.PROOF_STORAGE_DRIVER?.trim() || 'local';
  const rows = await db.all<Array<{ proof_url: string | null }>>(
    "SELECT proof_url FROM transactions WHERE proof_url LIKE '/uploads/%'"
  );
  const referencedLocal = new Set<string>();
  const referencedRemote = new Set<string>();
  for (const row of rows) {
    const name = proofName(row.proof_url);
    if (!name) continue;
    if (remoteName.test(name)) referencedRemote.add(name);
    else referencedLocal.add(name);
  }

  const localNames = await listLocalProofNames();
  const local = diffProofInventory(localNames, referencedLocal);

  const shouldCheckRemote = options.includeRemote ?? (driver === 'supabase');
  const remote = shouldCheckRemote
    ? { checked: true as const, ...diffProofInventory(await listRemoteProofNames(), referencedRemote) }
    : null;

  return { readOnly: true, driver, local, remote };
}
