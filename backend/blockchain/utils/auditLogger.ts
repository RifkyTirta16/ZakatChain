import type { Request } from 'express';
import type { Database } from '../models/db.js';

export async function requireAuditLog(
  req: Request, action: string, entityType: string, entityId: number | null,
  oldVal: unknown = null, newVal: unknown = null
) {
  const db: Database = req.db;
  const result = await db.run(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_value, new_value, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [req.user?.id ?? null, action, entityType, entityId, JSON.stringify(oldVal), JSON.stringify(newVal), req.ip ?? null]
  );
  if (result.changes !== 1) throw new Error('Audit log was not recorded');
}

// Legacy telemetry must not mask authentication or validation errors.
export async function logActivity(...args: Parameters<typeof requireAuditLog>) {
  try {
    await requireAuditLog(...args);
  } catch {
    console.error('[AUDIT LOG ERROR]', args[1]);
  }
}
