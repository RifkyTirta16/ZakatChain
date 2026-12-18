import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_ENV_PATH = path.join(BACKEND_ROOT, '.env');

const ALLOWED_NON_PROD_ENVS = new Set(['', 'development', 'dev', 'local', 'test']);
const ALLOWED_POVERTY_ENVS = new Set(['', 'development', 'dev', 'local', 'test', 'production']);
const CONTRACT_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const PROD_PATH_TOKEN_RE = /(^|[\\/._-])(prod|production|live)([\\/._-]|$)/i;

export type ConfigSource = 'cli' | 'process' | 'dotenv' | 'default';

export interface EnvLoadResult {
  envPath: string;
  loaded: boolean;
  explicit: boolean;
  envFileNodeEnv: string | null;
  sources: Record<string, ConfigSource>;
}

export interface NonProdTargetOptions {
  tool: string;
  dbPath: string;
  envFileNodeEnv?: string | null | undefined;
  forbidRemoteProofDriver?: boolean | undefined;
  requireExplicitReplayOptIn?: boolean | undefined;
  replayOptIn?: boolean | undefined;
  rpcRequested?: boolean | undefined;
  rpcUrl?: string | undefined;
  contractAddress?: string | undefined;
}

export interface TargetValidationResult {
  ok: boolean;
  reasons: string[];
}

export function parseCliOption(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === flag) {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Opsi ${flag} membutuhkan nilai eksplisit.`);
      }
      return next.trim();
    }
    if (arg.startsWith(`${flag}=`)) {
      const val = arg.slice(flag.length + 1).trim();
      if (!val) {
        throw new Error(`Opsi ${flag} tidak boleh kosong.`);
      }
      return val;
    }
  }
  return undefined;
}

function normalizePathIfNeeded(raw: string, baseDir: string, allowMemory: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (allowMemory && trimmed === ':memory:') return ':memory:';
  return path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseDir, trimmed);
}

/**
 * Loads environment variables from an explicit env file (`--env-file` or `ENV_FILE`)
 * or the default `backend/.env` before path/guard evaluation. Process environment
 * variables always take precedence over file values, and relative `DATABASE_PATH` /
 * `UPLOAD_DIR` entries defined in a dotenv file resolve relative to that file's folder.
 */
export function loadBackendEnv(options: { envFile?: string; argv?: string[] } = {}): EnvLoadResult {
  const cliEnvFile = options.argv ? parseCliOption(options.argv, '--env-file') : undefined;
  const processEnvFile = process.env.ENV_FILE?.trim() || undefined;
  const rawEnvFile = options.envFile?.trim() || cliEnvFile || processEnvFile;
  const explicit = Boolean(rawEnvFile);
  const envPath = rawEnvFile ? path.resolve(rawEnvFile) : DEFAULT_ENV_PATH;

  const sources: Record<string, ConfigSource> = {};
  for (const key of ['NODE_ENV', 'DATABASE_PATH', 'UPLOAD_DIR', 'BLOCKCHAIN_RPC_URL', 'ZAKAT_CONTRACT_ADDRESS']) {
    if (process.env[key] !== undefined) {
      sources[key] = 'process';
    }
  }

  const preNodeEnv = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  if (!explicit && preNodeEnv === 'test') {
    return { envPath, loaded: false, explicit: false, envFileNodeEnv: null, sources };
  }

  if (!fs.existsSync(envPath)) {
    if (explicit) {
      throw new Error(`Berkas konfigurasi tidak ditemukan: ${envPath}`);
    }
    return { envPath, loaded: false, explicit: false, envFileNodeEnv: null, sources };
  }

  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const envDir = path.dirname(envPath);
  const envFileNodeEnv = parsed.NODE_ENV !== undefined ? parsed.NODE_ENV.trim().toLowerCase() : null;

  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] !== undefined) continue;
    if (key === 'DATABASE_PATH') {
      process.env[key] = normalizePathIfNeeded(value, envDir, true);
    } else if (key === 'UPLOAD_DIR') {
      process.env[key] = normalizePathIfNeeded(value, envDir, false);
    } else {
      process.env[key] = value;
    }
    sources[key] = 'dotenv';
  }

  return { envPath, loaded: true, explicit, envFileNodeEnv, sources };
}

export function resolveDatabasePath(explicitDb?: string): string {
  const raw = explicitDb?.trim() || process.env.DATABASE_PATH?.trim();
  if (!raw) {
    return path.join(BACKEND_ROOT, 'database.sqlite');
  }
  if (raw === ':memory:') return ':memory:';
  return path.resolve(raw);
}

export function isLoopbackRpcUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.hostname === '127.0.0.1'
      || parsed.hostname === 'localhost'
      || parsed.hostname === '::1'
      || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function isValidContractAddress(address: string): boolean {
  return CONTRACT_ADDRESS_RE.test(address.trim());
}

function isProductionDokuUrl(rawUrl: string | undefined): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host.includes('sandbox')) return false;
    return host.endsWith('doku.com') || host.includes('doku');
  } catch {
    return true;
  }
}

function looksLikeProductionDbPath(dbPath: string): boolean {
  if (!dbPath || dbPath === ':memory:') return false;
  return PROD_PATH_TOKEN_RE.test(dbPath);
}

export function validateNonProductionTarget(opts: NonProdTargetOptions): TargetValidationResult {
  const reasons: string[] = [];
  const effectiveNodeEnv = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  const fileNodeEnv = (opts.envFileNodeEnv ?? '').trim().toLowerCase();

  if (effectiveNodeEnv === 'production' || effectiveNodeEnv === 'prod') {
    reasons.push(`NODE_ENV='${effectiveNodeEnv}' ditolak untuk ${opts.tool}.`);
  }
  if (fileNodeEnv === 'production' || fileNodeEnv === 'prod') {
    reasons.push(`Berkas .env mendeklarasikan NODE_ENV='${fileNodeEnv}' (target produksi/konflik).`);
  }
  if (!ALLOWED_NON_PROD_ENVS.has(effectiveNodeEnv)) {
    reasons.push(`NODE_ENV='${effectiveNodeEnv}' bersifat ambigu; hanya development/dev/local/test atau kosong yang diizinkan.`);
  }
  if (looksLikeProductionDbPath(opts.dbPath)) {
    reasons.push(`DATABASE_PATH terlihat seperti target produksi (${opts.dbPath}).`);
  }
  if (isProductionDokuUrl(process.env.DOKU_BASE_URL)) {
    reasons.push('DOKU_BASE_URL menunjuk endpoint produksi non-sandbox.');
  }
  if (opts.forbidRemoteProofDriver && (process.env.PROOF_STORAGE_DRIVER ?? '').trim().toLowerCase() === 'supabase') {
    reasons.push('PROOF_STORAGE_DRIVER=supabase ditolak untuk seed demo lokal.');
  }
  if (opts.requireExplicitReplayOptIn && !opts.replayOptIn) {
    reasons.push('Replay chain lokal memerlukan konfirmasi eksplisit (--confirm-local-replay atau ALLOW_LOCAL_CHAIN_REPLAY=1).');
  }
  if (opts.rpcRequested) {
    const rpcUrl = opts.rpcUrl?.trim() ?? '';
    const contractAddress = opts.contractAddress?.trim() ?? '';
    if (!rpcUrl) {
      reasons.push('BLOCKCHAIN_RPC_URL (atau --rpc-url) wajib diisi secara eksplisit; tidak ada koneksi RPC implisit.');
    } else if (!isLoopbackRpcUrl(rpcUrl)) {
      reasons.push(`RPC bukan localhost/127.0.0.1 (${rpcUrl}).`);
    }
    if (!contractAddress || !isValidContractAddress(contractAddress)) {
      reasons.push('ZAKAT_CONTRACT_ADDRESS (atau --contract) wajib berupa alamat 0x valid secara eksplisit.');
    }
  }

  return { ok: reasons.length === 0, reasons };
}

export function validatePovertyTarget(opts: {
  dbPath: string;
  explicitDb: boolean;
  envFileNodeEnv?: string | null;
  confirmProduction: boolean;
}): TargetValidationResult {
  const reasons: string[] = [];
  const effectiveNodeEnv = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  const fileNodeEnv = (opts.envFileNodeEnv ?? '').trim().toLowerCase();

  if (!ALLOWED_POVERTY_ENVS.has(effectiveNodeEnv)) {
    reasons.push(`NODE_ENV='${effectiveNodeEnv}' bersifat ambigu untuk seed:poverty.`);
  }
  const isProd = effectiveNodeEnv === 'production' || fileNodeEnv === 'production';
  if (isProd && !opts.confirmProduction) {
    reasons.push('NODE_ENV=production terdeteksi; tambahkan --confirm-production dan target DB eksplisit setelah backup.');
  }
  if (isProd && !opts.explicitDb) {
    reasons.push('Di NODE_ENV=production, tentukan target DB eksplisit lewat --db atau DATABASE_PATH.');
  }
  if (!opts.dbPath) {
    reasons.push('Target DATABASE_PATH tidak valid.');
  }
  return { ok: reasons.length === 0, reasons };
}
