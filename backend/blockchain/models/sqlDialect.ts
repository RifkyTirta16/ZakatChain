import type { Database } from './db.js';

export const isPostgres = (db: Database) => 'transaction' in db;

const formats = {
  year: ['%Y', 'YYYY'],
  month: ['%Y-%m', 'YYYY-MM'],
  day: ['%Y-%m-%d', 'YYYY-MM-DD'],
} as const;
type TimeColumn = 'timestamp' | 't.timestamp' | 'd.timestamp' | 'created_at' | 'p.created_at';

// Only fixed SQL identifiers enter this expression. Filter values remain bind parameters.
// PostgreSQL sessions use UTC for the sealed timestamp text, which has no offset.
export function timeBucket(db: Database, column: TimeColumn, unit: keyof typeof formats, wib = false) {
  const [sqlite, pg] = formats[unit];
  if (!isPostgres(db)) return `strftime('${sqlite}', ${column}${wib ? ", '+7 hours'" : ''})`;
  const zone = wib ? 'Asia/Jakarta' : 'UTC';
  return `to_char(CAST(${column} AS timestamptz) AT TIME ZONE '${zone}', '${pg}')`;
}

export function donationMatch(db: Database) {
  if (!isPostgres(db)) return 'campaign_id IS ? AND datetime(timestamp) >= datetime(?)';
  return `campaign_id IS NOT DISTINCT FROM ?
    AND date_trunc('second', CAST(timestamp AS timestamptz)) >= date_trunc('second', CAST(? AS timestamptz))`;
}
