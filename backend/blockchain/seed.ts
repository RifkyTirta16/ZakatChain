import crypto from 'node:crypto';
import { initDb, runInTransaction } from './models/db.js';
import { generateRecordAuditHash } from './utils/crypto.js';

async function seed() {
  if (process.env.NODE_ENV === 'production') {
    console.error('[SEED] Ditolak di NODE_ENV=production.');
    process.exit(1);
  }

  const db = await initDb();
  try {
    const count = await db.get('SELECT COUNT(*) as total FROM transactions');

    if (count.total > 0) {
      console.log('Database already seeded.');
      return;
    }

    const mockData = [
      { amount: 500000, donor: 'Hamba Allah', recipient: 'Penerima Contoh A', cat: 'Konsumsi', region: 'DKI Jakarta' },
      { amount: 1000000, donor: 'Donatur Contoh B', recipient: 'Penerima Contoh B', cat: 'Pendidikan', region: 'Jawa Barat' },
      { amount: 250000, donor: 'Hamba Allah', recipient: 'Penerima Contoh C', cat: 'Kesehatan', region: 'Banten' },
      { amount: 1500000, donor: 'Donatur Contoh D', recipient: 'Penerima Contoh D', cat: 'Modal Usaha', region: 'Jawa Barat' },
      { amount: 300000, donor: 'Hamba Allah', recipient: 'Penerima Contoh E', cat: 'Konsumsi', region: 'Jawa Tengah' },
    ];

    await runInTransaction(db, async () => {
      for (const item of mockData) {
        const auditSalt = crypto.randomBytes(16).toString('hex');
        const result = await db.run(
          `INSERT INTO transactions (amount, donor_name, recipient_name, category, region, proof_url, audit_salt, anomaly_flag, anomaly_reason, blockchain_status)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 1, 'Missing proof of delivery', 'PENDING_BLOCKCHAIN')`,
          [item.amount, item.donor, item.recipient, item.cat, item.region, auditSalt]
        );
        const rowId = Number(result.lastID);
        const data = {
          amount: item.amount,
          donor_name: item.donor,
          recipient_name: item.recipient,
          category: item.cat,
          region: item.region,
          proof_url: null,
          file_hash: null,
          audit_salt: auditSalt,
        };
        const hash = generateRecordAuditHash(data, rowId);
        await db.run('UPDATE transactions SET audit_hash = ? WHERE id = ?', [hash, rowId]);
      }
    });
    console.log('Successfully seeded 5 mock transactions.');
  } finally {
    await db.close();
  }
}

seed().catch((error) => {
  console.error('[SEED ERROR]', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
