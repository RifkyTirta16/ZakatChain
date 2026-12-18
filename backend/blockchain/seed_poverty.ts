import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from './models/db.js';
import { upsertPovertyRows } from './controllers/mappingController.js';
import {
  loadBackendEnv,
  parseCliOption,
  resolveDatabasePath,
  validatePovertyTarget,
} from './utils/runtimeEnv.js';
import { PovertyImportSchema } from './utils/validation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROVINCES_FILE = path.join(__dirname, 'data', 'poverty_provinces_38.json');
const CITIES_FILE = path.join(__dirname, 'data', 'poverty_cities.json');

function loadAndValidate(filePath: string) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const parsed = PovertyImportSchema.safeParse({ data: raw });
  if (!parsed.success) {
    console.error(`Validation failed for ${path.basename(filePath)}:`, parsed.error.issues);
    process.exit(1);
  }
  return parsed.data.data;
}

function validateSnapshot(rows: ReturnType<typeof loadAndValidate>) {
  const provinces = new Map(rows.filter(row => row.level === 'Provinsi')
    .map(row => [row.region_code, row.region_name]));
  for (const row of rows) {
    const code = row.region_code;
    const format = row.level === 'Provinsi' ? /^\d{2}$/ : /^\d{4}$/;
    const [origin, period, status] = row.source_name?.split(' · ') ?? [];
    const documented = status?.startsWith('BPS cocok sebagian (') &&
      /^https:\/\/[a-z0-9-]+\.bps\.go\.id\/id\/pressrelease\//.test(row.source_url ?? '');
    const pending = status === 'Belum terverifikasi per wilayah' && row.source_url === undefined;
    if (!format.test(code) || provinces.get(code.slice(0, 2)) !== row.province_name ||
        !origin || period !== 'Maret 2026' || row.reference_year !== 2026 ||
        row.poor_population == null || !(documented || pending)) {
      throw new Error(`Metadata wilayah tidak konsisten untuk kode ${code}`);
    }
  }
}

async function seedPovertyData() {
  const argv = process.argv.slice(2);
  const env = loadBackendEnv({ argv });

  const cliDb = parseCliOption(argv, '--db');
  const explicitDb = Boolean(cliDb || process.env.DATABASE_PATH?.trim());
  if (cliDb) process.env.DATABASE_PATH = resolveDatabasePath(cliDb);
  const dbPath = resolveDatabasePath(cliDb);

  const confirmProduction = argv.includes('--confirm-production');
  const dryRun = argv.includes('--dry-run');

  const check = validatePovertyTarget({
    dbPath,
    explicitDb,
    envFileNodeEnv: env.envFileNodeEnv,
    confirmProduction,
  });
  if (!check.ok) {
    for (const reason of check.reasons) {
      console.error(`[SEED POVERTY] Ditolak: ${reason}`);
    }
    process.exit(1);
  }

  const provinceRows = loadAndValidate(PROVINCES_FILE);
  const cityRows = loadAndValidate(CITIES_FILE);

  const rows = [...provinceRows, ...cityRows];
  validateSnapshot(rows);
  const provinces = new Set(provinceRows.map(row => row.region_name));
  if (provinces.size !== 38 || provinceRows.length !== 38 || cityRows.length !== 514 ||
      new Set(rows.map(row => row.region_code)).size !== rows.length ||
      provinceRows.some(row => row.level !== 'Provinsi') ||
      cityRows.some(row => row.level !== 'Kota/Kabupaten' || !provinces.has(row.province_name))) {
    throw new Error('Incomplete or inconsistent poverty dataset');
  }

  if (dryRun) {
    console.log(
      `[SEED POVERTY DRY-RUN] Target valid | env=${env.loaded ? env.envPath : 'process/default'} | db=${dbPath} | rows=${provinceRows.length} provinces + ${cityRows.length} districts`
    );
    return;
  }

  const db = await initDb(dbPath);
  try {
    await upsertPovertyRows(db, rows, { replaceLegacySnapshot: true });
    console.log(`Imported ${provinceRows.length} provinces and ${cityRows.length} districts into ${dbPath}.`);
  } finally {
    await db.close();
  }
}

seedPovertyData().catch((err) => {
  console.error('Poverty seed error:', err);
  process.exit(1);
});
