import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.js';
import { runInTransaction, type Database } from '../models/db.js';
import { logActivity, requireAuditLog } from '../utils/auditLogger.js';
import { seal, unseal } from '../utils/authSession.js';
import { AuthFailure, sendAuthFailure, updateEmailContact } from '../utils/supabaseAuth.js';
import { formatIssues, ProfileContactSchema, type ProfileContact } from '../utils/validation.js';

const profileContext = (id: number) => 'local-profile:' + id;

async function readLocalContact(db: Database, id: number) {
  const row = await db.get<{ encrypted_contact: string }>(
    'SELECT encrypted_contact FROM local_profiles WHERE user_id = ?', [id]
  );
  if (!row) return { full_name: null, phone: null };
  return ProfileContactSchema.parse(JSON.parse(unseal(row.encrypted_contact, profileContext(id))));
}

async function saveContact(req: AuthRequest, id: number, contact: ProfileContact) {
  if (req.emailPrincipal) {
    // Record intent before the external write. Never hold a SQLite transaction across the network.
    await requireAuditLog(req, 'PROFILE_UPDATE_REQUESTED', 'USER', id);
    await updateEmailContact(req.emailPrincipal, contact);
    await logActivity(req, 'PROFILE_UPDATED', 'USER', id);
    return;
  }
  const encrypted = seal(JSON.stringify(contact), profileContext(id));
  await runInTransaction(req.db, async () => {
    await req.db.run(
      `INSERT INTO local_profiles (user_id, encrypted_contact) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET encrypted_contact = excluded.encrypted_contact`,
      [id, encrypted]
    );
    await requireAuditLog(req, 'PROFILE_UPDATED', 'USER', id);
  });
}

// Keep contact details out of /me and login responses cached in browser storage.
export async function getCurrentProfile(req: AuthRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
  const { id } = req.user;
  const principal = req.emailPrincipal;
  try {
    const contact = principal
      ? { full_name: principal.contact.full_name, phone: principal.contact.contact_phone }
      : await readLocalContact(req.db, id);
    return res.json({ id, email: principal?.email ?? null, ...contact });
  } catch {
    return res.status(500).json({ error: 'Data diri tidak dapat dimuat.' });
  }
}

export async function updateCurrentProfile(req: AuthRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
  const { id } = req.user;
  // The cookie may have switched accounts in another tab since this form was opened.
  const owner = req.get('X-Profile-Owner');
  if (owner !== undefined && owner !== String(id)) {
    return res.status(409).json({ error: 'Akun aktif telah berubah. Muat ulang halaman.' });
  }
  const parsed = ProfileContactSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Periksa data diri Anda.', details: formatIssues(parsed.error) });
  }
  try {
    await saveContact(req, id, parsed.data);
    return res.json({ id, email: req.emailPrincipal?.email ?? null, ...parsed.data });
  } catch (error) {
    if (error instanceof AuthFailure) return sendAuthFailure(res, error);
    return res.status(503).json({ error: 'Profil belum dapat disimpan. Coba lagi nanti.' });
  }
}
