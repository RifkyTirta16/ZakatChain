import { AsyncLocalStorage } from 'node:async_hooks';
import { isAbsolute } from 'node:path';
import { DatabaseError, Pool, types, type PoolClient, type PoolConfig } from 'pg';
import { z } from 'zod';
import { runInTransaction, type Database } from './db.js';

const configSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65535),
  database: z.string().trim().min(1),
  user: z.string().trim().min(1),
  password: z.string().min(1).optional(),
  ca: z.string().min(1).optional(),
  max: z.number().int().min(1).max(20).default(4),
}).strict();

export type PostgresConfig = z.input<typeof configSchema>;
type Scope = { client: PoolClient; active: boolean };
type WriteResult = { changes: number; lastID?: number };

const MAX_SERIALIZABLE_ATTEMPTS = 3;

// Opt in only for operations safe to replay in full. Never wrap RPC, uploads or
// provider calls. A connection failure can have an unknown commit outcome.
export async function runWithSerializationRetry<T>(db: Database, operation: () => Promise<T>): Promise<T> {
  if (!(db instanceof PostgresDatabase)) return runInTransaction(db, operation);
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(operation);
    } catch (error) {
      if (!(error instanceof DatabaseError) || error.code !== '40001' ||
          attempt >= MAX_SERIALIZABLE_ATTEMPTS) throw error;
      // The previous transaction has rolled back and released its client.
      // Re-read all inputs on a fresh snapshot, including terminal states.
    }
  }
}

function integer(text: string): number {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RangeError('Integer exceeds safe application range');
  return value;
}

// Scope parsers to this pool. A Date object or a string ID changes the hashed payload.
const parsers: PoolConfig['types'] = {
  getTypeParser(oid, format) {
    if (format !== 'binary') {
      const { INT8, NUMERIC, TIMESTAMP, TIMESTAMPTZ, DATE } = types.builtins;
      if (oid === INT8) return integer;
      // SUM(bigint) is NUMERIC. Keep decimals exact for domain-specific conversion.
      if (oid === NUMERIC) return (s: string) => /^-?\d+$/.test(s) ? integer(s) : s;
      if (oid === DATE || oid === TIMESTAMP || oid === TIMESTAMPTZ) return (s: string) => s;
    }
    return types.getTypeParser(oid, format);
  },
};

function poolOptions(input: PostgresConfig): PoolConfig {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) throw new Error('Invalid PostgreSQL configuration');
  const { ca, ...config } = parsed.data;
  const socket = isAbsolute(config.host);
  if (socket && process.env.NODE_ENV !== 'test') throw new Error('Unix socket is restricted to tests');
  if (!socket && (!config.password || !/^[a-zA-Z0-9.-]+$/.test(config.host))) {
    throw new Error('Expected a PostgreSQL hostname and password');
  }
  return {
    ...config, ssl: socket ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    options: '-c timezone=UTC -c DateStyle=ISO,YMD',
    types: parsers, application_name: 'zakatchain-api',
    connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 30000,
  };
}

// Adapt static application SQL, skipping comments and quoted text. Values stay bound.
// Native PostgreSQL queries can use $1... directly. Use jsonb_exists for JSON keys.
const token = /\b[Ee]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|\$(\w*)\$[\s\S]*?\$\1\$|\$\d+|\bRETURNING\b|\bLIKE(?=\s+['?])|\bAS\s+[a-z_]\w*|\?/gi;
const generatedId = /^\s*INSERT\s+INTO\s+(users|transactions|campaigns|donations|payments|distribution_drafts|mustahik|reconciliation_logs)\b/i;

export function postgresStatement(sql: string, args: unknown[], write = false) {
  const values = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  if (values.some(value => typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value))) {
    throw new RangeError('Integer exceeds safe application range');
  }
  let count = 0;
  let native = false;
  let returning = false;
  let text = sql.replace(token, part => {
    if (/^\$\d+$/.test(part)) native = true;
    // Keep API keys such as confirmedCount intact, including telemetry aliases.
    const alias = /^[Aa][Ss]\s+([a-z]\w*[A-Z]\w*)$/.exec(part);
    if (alias) return 'AS "' + alias[1] + '"';
    if (part.toUpperCase() === 'LIKE') return 'ILIKE';
    if (part.toUpperCase() === 'RETURNING') returning = true;
    return part === '?' ? '$' + (++count) : part;
  });
  if (count && native) throw new Error('Do not mix SQL placeholder styles');
  if (!native && count !== values.length) throw new Error('SQL parameter count mismatch');
  if (write && generatedId.test(sql) && !returning) {
    text = text.trimEnd().replace(/;$/, '') + '\nRETURNING id';
  }
  return { text, values };
}

export class PostgresDatabase {
  private readonly scope = new AsyncLocalStorage<Scope>();
  private readonly pool: Pool;

  constructor(config: PostgresConfig) {
    this.pool = new Pool(poolOptions(config));
    this.pool.on('error', () => console.error('[POSTGRES] Idle connection failed'));
  }

  private query(sql: string, args: unknown[], write = false) {
    const tx = this.scope.getStore();
    if (tx && !tx.active) throw new Error('Transaction scope expired');
    const target = tx?.client ?? this.pool;
    return target.query<Record<string, unknown>>(postgresStatement(sql, args, write));
  }

  async get<T = Record<string, unknown>>(sql: string, ...args: unknown[]): Promise<T | undefined> {
    return (await this.query(sql, args)).rows[0] as T | undefined;
  }

  async all<T = Record<string, unknown>[]>(sql: string, ...args: unknown[]): Promise<T> {
    return (await this.query(sql, args)).rows as T;
  }

  async run(sql: string, ...args: unknown[]): Promise<WriteResult> {
    const result = await this.query(sql, args, true);
    const id = result.rows[0]?.id;
    const changes = result.rowCount ?? 0;
    return result.command === 'INSERT' && typeof id === 'number' ? { changes, lastID: id } : { changes };
  }

  async exec(sql: string) {
    await this.query(sql, []);
  }

  async prepare(sql: string) {
    let finalized = false;
    return {
      run: (...args: unknown[]) => {
        if (finalized) throw new Error('Statement already finalized');
        return this.run(sql, ...args);
      },
      finalize: async () => { finalized = true; },
    };
  }

  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    if (this.scope.getStore()) throw new Error('Nested transactions are not supported');
    const client = await this.pool.connect();
    const tx = { client, active: true };
    let discard = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      const result = await this.scope.run(tx, operation);
      tx.active = false;
      // PostgreSQL can return ROLLBACK if the callback caught an earlier query error.
      const commit = await client.query('COMMIT');
      if (commit.command !== 'COMMIT') throw new Error('Transaction was aborted');
      return result;
    } catch (err) {
      tx.active = false;
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw err;
    } finally {
      client.release(discard);
    }
  }

  async close() {
    if (this.scope.getStore()) throw new Error('Cannot close pool inside transaction');
    await this.pool.end();
  }
}
