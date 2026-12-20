import { timeBucket } from '../models/sqlDialect.js';
import { Request, Response } from 'express';
import { PovertyImportSchema, formatIssues, type NormalizedPovertyRow } from '../utils/validation.js';
import { runInTransaction, type Database } from '../models/db.js';
import { logActivity } from '../utils/auditLogger.js';
import type { AuthRequest } from '../middleware/auth.js';

interface EffectiveDistributionRow {
  tx_id: number;
  approved_2026: number;
  region: string | null;
  amount: number;
}

interface PovertyRow {
  region_code: string;
  region_name: string;
  province_name: string;
  level?: string | null;
  poverty_rate: number;
  poor_population: number | null;
  poverty_line?: number | null;
  reference_year?: number | null;
  source_name?: string | null;
  source_url?: string | null;
  indicators_json?: string | null;
}

const REGION_ALIASES: Record<string, string> = {
  jakarta: 'dki jakarta',
  'dki jakarta': 'dki jakarta',
  ntt: 'nusa tenggara timur',
  ntb: 'nusa tenggara barat',
  jabar: 'jawa barat',
  jateng: 'jawa tengah',
  jatim: 'jawa timur',
  diy: 'di yogyakarta',
  yogyakarta: 'di yogyakarta',
  sumut: 'sumatera utara',
  sumbar: 'sumatera barat',
  sumsel: 'sumatera selatan',
  kaltim: 'kalimantan timur',
  kalbar: 'kalimantan barat',
  kalteng: 'kalimantan tengah',
  kalsel: 'kalimantan selatan',
  kalut: 'kalimantan utara',
  sulut: 'sulawesi utara',
  sulteng: 'sulawesi tengah',
  sulsel: 'sulawesi selatan',
  sultra: 'sulawesi tenggara',
  sulbar: 'sulawesi barat',
  babel: 'bangka belitung',
  kepri: 'kepulauan riau',
};

const REGION_SPLIT_REGEX = /[,–—|]|\s+-\s+/;

// Older forms stored unqualified city names and several administrative seats.
const legacyCities = new Map<string, string>([
  ['meulaboh', 'kabupatenacehbarat'], ['solo', 'kotasurakarta'],
  ['purwokerto', 'kabupatenbanyumas'], ['singaraja', 'kabupatenbuleleng'],
  ['praya', 'kabupatenlomboktengah'], ['maumere', 'kabupatensikka'],
  ['sampit', 'kabupatenkotawaringintimur'], ['pangkalanbun', 'kabupatenkotawaringinbarat'],
  ['martapura', 'kabupatenbanjar'], ['tanjungselor', 'kabupatenbulungan'],
  ['luwuk', 'kabupatenbanggai'], ['limboto', 'kabupatengorontalo'],
  ['polewali', 'kabupatenpolewalimandar'], ['masohi', 'kabupatenmalukutengah'],
  ['sofifi', 'kotatidorekepulauan'], ['tidore', 'kotatidorekepulauan'],
  ['biak', 'kabupatenbiaknumfor'], ['jayawijaya(wamena)', 'kabupatenjayawijaya'],
]);
for (const name of ['solok', 'bogor', 'sukabumi', 'bandung', 'tasikmalaya', 'cirebon',
  'bekasi', 'magelang', 'semarang', 'pekalongan', 'tegal', 'blitar', 'kediri', 'malang',
  'probolinggo', 'pasuruan', 'mojokerto', 'madiun', 'tangerang', 'serang', 'bima',
  'kupang', 'gorontalo', 'jayapura', 'sorong']) {
  legacyCities.set(name, 'kota' + name);
}

const cityKey = (value: string): string => {
  const normalized = value.trim().toLowerCase().replace(/^kab\.?\s+/, 'kabupaten ')
    .replace(/administrasi\s+/, '').replace(/[\s-]/g, '');
  return legacyCities.get(normalized) ?? normalized;
};

const sameCity = (left: string, right: string): boolean => {
  const a = cityKey(left);
  const b = cityKey(right);
  if (a === b) return true;
  const prefix = /^(kota|kabupaten)/;
  if (prefix.test(a) && prefix.test(b)) return false;
  return a.replace(prefix, '') === b.replace(prefix, '');
};

const normalizeRegionName = (value: string | null | undefined): string => {
  if (!value) return '';
  const head = value.split(REGION_SPLIT_REGEX)[0]?.trim().toLowerCase() ?? '';
  return REGION_ALIASES[head] ?? head;
};

const matchCityDistribution = (
  rowRegion: string | null | undefined,
  cityName: string,
  provinceName: string,
  regionCode: string
): boolean => {
  const raw = (rowRegion ?? '').trim().toLowerCase();
  if (!raw) return false;
  const codeTarget = regionCode.trim().toLowerCase();
  if (raw === codeTarget) return true;


  const provTarget = normalizeRegionName(provinceName);
  const parts = (rowRegion ?? '').split(REGION_SPLIT_REGEX).map((s) => s.trim()).filter(Boolean);
  const firstPart = parts[0];
  if (!firstPart) return false;

  if (parts.length === 1) {
    if (!sameCity(firstPart, cityName)) return false;
    // Avoid attributing ambiguous province-only strings (e.g., "Jambi", "Gorontalo") to capital cities unless explicit prefix
    return normalizeRegionName(firstPart) !== provTarget || /^kota\s+/i.test(firstPart);
  }

  const headProv = normalizeRegionName(firstPart);
  const tailMatchesCity = parts.slice(1).some((seg) => sameCity(seg, cityName));
  if (headProv === provTarget && tailMatchesCity) return true;

  const secondPart = parts[1];
  return (
    normalizeRegionName(firstPart) !== provTarget &&
    sameCity(firstPart, cityName) &&
    normalizeRegionName(secondPart) === provTarget
  );
};

const aggregateRegionDistribution = (
  rows: EffectiveDistributionRow[],
  regionName: string,
  provinceName: string,
  regionCode: string,
  level?: string | null
): { total_distributed: number; total_reports: number } => {
  const isCityLevel = (level ?? 'Provinsi') === 'Kota/Kabupaten';
  const targets = new Set(
    [normalizeRegionName(regionName), normalizeRegionName(provinceName), regionCode.trim().toLowerCase()].filter(Boolean)
  );
  let total_distributed = 0;
  const matchedTxIds = new Set<number>();
  for (const row of rows) {
    const raw = (row.region ?? '').trim().toLowerCase();
    const norm = normalizeRegionName(row.region);
    const isMatch = isCityLevel
      ? matchCityDistribution(row.region, regionName, provinceName, regionCode)
      : targets.has(raw) || targets.has(norm);
    if (isMatch) {
      total_distributed += Number(row.amount) || 0;
      matchedTxIds.add(row.tx_id);
    }
  }
  return { total_distributed, total_reports: matchedTxIds.size };
};

const fetchEffectiveDistributions = async (db: Database): Promise<EffectiveDistributionRow[]> => {
  // Attribute multi-region allocations to their target regions and ignore rejected/revoked records.
  return (await (db as any).all(`
    SELECT
      t.id AS tx_id,
      CASE WHEN t.proof_status = 'APPROVED' AND ${timeBucket(db, 't.timestamp', 'year', true)} = '2026'
        THEN 1 ELSE 0 END AS approved_2026,
      COALESCE(ta.region, t.region) AS region,
      COALESCE(ta.amount, t.amount) AS amount
    FROM transactions t
    LEFT JOIN transaction_allocations ta ON ta.transaction_id = t.id
    WHERE COALESCE(t.proof_status, 'PENDING') != 'REJECTED'
      AND COALESCE(t.blockchain_status, '') != 'REVOKED'
  `)) as EffectiveDistributionRow[];
};

const parseIndicators = (raw: string | null | undefined): Record<string, unknown> | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const computeRegionMetrics = (p: PovertyRow, distributionRows: EffectiveDistributionRow[]) => {
  const dist = aggregateRegionDistribution(distributionRows, p.region_name, p.province_name, p.region_code, p.level);
  const indicators = parseIndicators(p.indicators_json);
  const rawP1 = indicators?.poverty_depth_index_p1;
  const p1 = typeof rawP1 === 'number' && Number.isFinite(rawP1) ? rawP1 : null;

  const targetAmount = (p.poor_population || 100000) * 50000;
  const actualDist = dist.total_distributed || 0;
  const reachFraction = targetAmount > 0 ? Math.min(actualDist / targetAmount, 1) : 0;

  const normPoverty = Math.min(p.poverty_rate / 30, 1);
  const normDepth = Math.min((p1 ?? p.poverty_rate * 0.16) / 6, 1);
  const unreached = 1 - reachFraction;
  const priorityScore = (normPoverty * 0.55 + normDepth * 0.2 + unreached * 0.25) * 100;
  const status: 'CRITICAL' | 'WARNING' | 'STABLE' =
    priorityScore >= 55 ? 'CRITICAL' : priorityScore >= 40 ? 'WARNING' : 'STABLE';

  return {
    region: p.region_name,
    province: p.province_name,
    region_code: p.region_code,
    level: p.level ?? 'Provinsi',
    reference_year: p.reference_year ?? null,
    source_name: p.source_name ?? 'Sumber belum terverifikasi',
    source_url: p.source_url && /^https:\/\/[a-z0-9-]+\.bps\.go\.id\//.test(p.source_url) ? p.source_url : null,
    score_is_simulation: true,
    poverty_rate: p.poverty_rate,
    poor_population: p.poor_population,
    poverty_line: p.poverty_line ?? null,
    indicators,
    total_distributed: actualDist,
    total_reports: dist.total_reports,
    target_amount: targetAmount,
    gap: Math.max(targetAmount - actualDist, 0),
    reach_percentage: (targetAmount > 0 ? actualDist / targetAmount : 0) * 100,
    priority_score: priorityScore.toFixed(2),
    status,
    _p1: p1,
    _scoreNum: priorityScore,
  };
};

const FALLBACK_POVERTY_STATS: PovertyRow[] = [
  { region_code: '31', region_name: 'DKI Jakarta', province_name: 'DKI Jakarta', poverty_rate: 4.28, poor_population: 464870 },
  { region_code: '32', region_name: 'Jawa Barat', province_name: 'Jawa Barat', poverty_rate: 7.02, poor_population: 3654740 },
  { region_code: '33', region_name: 'Jawa Tengah', province_name: 'Jawa Tengah', poverty_rate: 9.48, poor_population: 3366690 },
  { region_code: '35', region_name: 'Jawa Timur', province_name: 'Jawa Timur', poverty_rate: 9.5, poor_population: 3875880 },
  { region_code: '12', region_name: 'Sumatera Utara', province_name: 'Sumatera Utara', poverty_rate: 7.36, poor_population: 1140250 },
  { region_code: '73', region_name: 'Sulawesi Selatan', province_name: 'Sulawesi Selatan', poverty_rate: 7.6, poor_population: 698130 },
  { region_code: '91', region_name: 'Papua', province_name: 'Papua', poverty_rate: 19.16, poor_population: 171380 },
  { region_code: '53', region_name: 'Nusa Tenggara Timur', province_name: 'Nusa Tenggara Timur', poverty_rate: 18.6, poor_population: 1088780 },
];

type LevelFilter = 'Provinsi' | 'Kota/Kabupaten' | 'all';

const parseLevelFilter = (raw: unknown): LevelFilter => {
  if (typeof raw !== 'string') return 'Provinsi';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'all' || normalized === 'semua') return 'all';
  if (normalized === 'kota/kabupaten' || normalized === 'kota' || normalized === 'city') return 'Kota/Kabupaten';
  return 'Provinsi';
};

const queryPovertyRows = async (
  db: Database,
  req: Request,
  allowFallback = true
): Promise<PovertyRow[]> => {
  const level = parseLevelFilter(req.query.level);
  const rawProvince = typeof req.query.province === 'string' ? req.query.province.trim() : '';

  const allDbRows = (await (db as any).all(
    level === 'all'
      ? 'SELECT * FROM poverty_stats ORDER BY region_code ASC'
      : "SELECT * FROM poverty_stats WHERE COALESCE(level, 'Provinsi') = ? ORDER BY region_code ASC",
    level === 'all' ? [] : [level]
  )) as PovertyRow[];

  const rows =
    allDbRows.length === 0 && allowFallback && level === 'Provinsi' && !rawProvince
      ? FALLBACK_POVERTY_STATS
      : allDbRows;

  if (!rawProvince) return rows;
  const provTarget = normalizeRegionName(rawProvince);
  const codePrefix = /^\d{2}$/.test(rawProvince) ? rawProvince : null;
  return rows.filter((row) => {
    if (codePrefix && row.region_code.startsWith(codePrefix)) return true;
    return normalizeRegionName(row.province_name) === provTarget;
  });
};

// Match against the full national level before applying any display filters.
function findUniqueRegion(rows: PovertyRow[], location: string) {
  const raw = location.trim().toLowerCase();
  const province = normalizeRegionName(raw);
  const matches = rows.filter(row => row.level === 'Kota/Kabupaten'
    ? matchCityDistribution(raw, row.region_name, row.province_name, row.region_code)
    : raw === row.region_code || province === normalizeRegionName(row.province_name));
  return matches.length === 1 ? matches[0] : undefined;
}

function compareShares(rows: PovertyRow[], distributions: EffectiveDistributionRow[]) {
  const population = rows.reduce((sum, row) => sum + (row.poor_population ?? 0), 0);
  const complete = rows.length === (rows[0]?.level === 'Provinsi' ? 38 : 514)
    && rows.every(row => row.reference_year === 2026 && row.poor_population != null);
  const amounts = new Map<string, number>();
  const reports = new Set<number>();
  let total = 0;
  let excluded = 0;
  for (const item of distributions) {
    if (item.amount <= 0) continue;
    const match = findUniqueRegion(rows, item.region ?? '');
    if (!match) {
      excluded += item.amount;
      continue;
    }
    reports.add(item.tx_id);
    total += item.amount;
    amounts.set(match.region_code, (amounts.get(match.region_code) ?? 0) + item.amount);
  }
  return (row: PovertyRow) => {
    const amount = amounts.get(row.region_code) ?? 0;
    const poorShare = complete && population > 0 ? (row.poor_population ?? 0) / population * 100 : null;
    const fundingShare = total > 0 ? amount / total * 100 : null;
    return {
      amount, total, excluded, reports: reports.size, poorShare, fundingShare,
      difference: poorShare == null || fundingShare == null ? null : fundingShare - poorShare,
    };
  };
}

export const getRegionStats = async (req: Request, res: Response) => {
  const { db } = req;
  try {
    const distributionStats = await fetchEffectiveDistributions(db);
    const dataToProcess = await queryPovertyRows(db, req);

    const national: PovertyRow[] = await db.all('SELECT * FROM poverty_stats');
    const approved = distributionStats.filter(item => item.approved_2026);
    const province = compareShares(national.filter(row => row.level === 'Provinsi'), approved);
    const district = compareShares(national.filter(row => row.level === 'Kota/Kabupaten'), approved);
    const finalStats = dataToProcess.map((p) => {
      const { _p1: _, _scoreNum: __, ...publicFields } = computeRegionMetrics(p, distributionStats);
      const compare = p.level === 'Provinsi' ? province : district;
      return { ...publicFields, comparison2026: p.reference_year === 2026 ? compare(p) : null };
    });

    res.json(finalStats);
  } catch (error: any) {
    console.error('[REGION STATS ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to fetch region stats' });
  }
};

export const upsertPovertyRows = async (db: Database, rows: NormalizedPovertyRow[],
  options: { replaceLegacySnapshot?: boolean } = {}
): Promise<number> => {
  return runInTransaction(db, async () => {
    // Sofifi was an extra demonstration point within Tidore, never a separate district.
    if (options.replaceLegacySnapshot) {
      await db.run(`DELETE FROM poverty_stats WHERE region_code = ? AND region_name = ?
        AND reference_year = ? AND source_name = ?`, '8279', 'Sofifi', 2024,
        'BPS Provinsi / Referensi Kalibrasi Kota-Kabupaten (2024)');
    }
    const statement = await db.prepare(`
      INSERT INTO poverty_stats
      (region_code, region_name, province_name, level, poverty_rate, poor_population, poverty_line, reference_year, source_name, source_url, indicators_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(region_code) DO UPDATE SET
        region_name=excluded.region_name, province_name=excluded.province_name, level=excluded.level,
        poverty_rate=excluded.poverty_rate, poor_population=excluded.poor_population,
        poverty_line=excluded.poverty_line, reference_year=excluded.reference_year,
        source_name=excluded.source_name, source_url=excluded.source_url,
        indicators_json=excluded.indicators_json, imported_at=CURRENT_TIMESTAMP
    `);
    try {
      for (const item of rows) {
        await statement.run(
          item.region_code,
          item.region_name,
          item.province_name,
          item.level ?? 'Provinsi',
          item.poverty_rate,
          item.poor_population ?? null,
          item.poverty_line ?? null,
          item.reference_year ?? null,
          item.source_name ?? null,
          item.source_url ?? null,
          item.indicators_json ?? null
        );
      }
    } finally {
      await statement.finalize();
    }
    return rows.length;
  });
};

export const importPovertyData = async (req: Request, res: Response) => {
  const { db } = req;

  const candidateBody = Array.isArray(req.body) ? { data: req.body } : (req.body ?? {});
  const parsed = PovertyImportSchema.safeParse(candidateBody);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed', details: formatIssues(parsed.error) });
  }

  try {
    // All-or-nothing: a bad row no longer leaves a partially imported dataset.
    const imported = await upsertPovertyRows(db, parsed.data.data);
    await logActivity(req, 'IMPORT_POVERTY_DATA', 'POVERTY_STATS', null, null, `records:${imported}`);
    res.json({ message: `Successfully imported ${imported} records.` });
  } catch (error: any) {
    console.error('[POVERTY IMPORT ERROR]', error?.message);
    res.status(500).json({ error: 'Import failed' });
  }
};

export const getRegionalDistribution = async (req: Request, res: Response) => {
  const { region } = req.params;
  const { db } = req;

  if (!region || Array.isArray(region) || region.length > 200) {
    return res.status(400).json({ error: 'A valid region is required' });
  }

  const requesterRole = (req as AuthRequest).user?.role ?? 'USER';
  const canViewPii = ['AMIL', 'AUDITOR', 'ADMIN'].includes(requesterRole);

  const targetParts = region.split(REGION_SPLIT_REGEX).map((s) => s.trim()).filter(Boolean);
  const normalizedTarget = normalizeRegionName(region);
  const rawTarget = region.trim().toLowerCase();
  const targetCity = targetParts[1] ?? region;

  try {
    const rows = await (db as any).all(
      `SELECT t.id, t.amount, t.donor_name, t.recipient_name, t.category,
              COALESCE(ta.region, t.region) AS matched_region,
              COALESCE(ta.amount, t.amount) AS allocated_amount,
              t.region, t.timestamp, t.proof_url, t.audit_hash, t.tx_hash,
              t.blockchain_status, t.proof_status
       FROM transactions t
       LEFT JOIN transaction_allocations ta ON ta.transaction_id = t.id
       WHERE COALESCE(t.proof_status, 'PENDING') != 'REJECTED'
         AND COALESCE(t.blockchain_status, '') != 'REVOKED'
       ORDER BY t.timestamp DESC, t.id DESC`
    );

    const matched = rows
      .filter((row: any) => {
        const candidateStr = String(row.matched_region ?? '');
        const candidateRaw = candidateStr.trim().toLowerCase();
        if (candidateRaw === rawTarget) return true;

        const candidateParts = candidateStr.split(REGION_SPLIT_REGEX).map((s) => s.trim()).filter(Boolean);
        const candidateProv = normalizeRegionName(candidateStr);

        if (targetParts.length >= 2) {
          return (
            Boolean(normalizedTarget) &&
            candidateProv === normalizedTarget &&
            candidateParts.slice(1).some((seg) => sameCity(seg, targetCity))
          );
        }

        if (normalizedTarget && candidateProv === normalizedTarget) return true;
        return Boolean(targetCity) && candidateParts.slice(1).some((seg) => sameCity(seg, targetCity));
      })
      .map((row: any) => {
        const base = {
          id: row.id,
          amount: row.allocated_amount ?? row.amount,
          total_amount: row.amount,
          category: row.category,
          region: row.matched_region ?? row.region,
          timestamp: row.timestamp,
          audit_hash: row.audit_hash,
          tx_hash: row.tx_hash,
          blockchain_status: row.blockchain_status,
          proof_status: row.proof_status,
        };
        if (!canViewPii) return base;
        return {
          ...base,
          donor_name: row.donor_name,
          recipient_name: row.recipient_name,
          proof_url: row.proof_url,
        };
      });

    res.json(matched);
  } catch (error: any) {
    console.error('[REGIONAL DISTRIBUTION ERROR]', error?.message);
    res.status(500).json({ error: 'Failed to fetch regional data' });
  }
};

export const getRecommendations = async (req: Request, res: Response) => {
  const { db } = req;
  try {
    const povertyStats = await queryPovertyRows(db, req, false);
    const distributionStats = await fetchEffectiveDistributions(db);

    const recommendations = povertyStats
      .map((p) => {
        const metrics = computeRegionMetrics(p, distributionStats);
        const reason =
          p.poverty_rate >= 15
            ? 'Tingkat Kemiskinan Kritis (>15%)'
            : (metrics._p1 ?? 0) >= 2.5
              ? 'Kedalaman Kemiskinan Tinggi (P1)'
              : 'Cakupan Distribusi Rendah';

        return {
          region_code: metrics.region_code,
          region_name: metrics.region,
          score: metrics.priority_score,
          score_is_simulation: metrics.score_is_simulation,
          source_name: metrics.source_name,
          source_url: metrics.source_url,
          level: metrics.level,
          status: metrics.status,
          reason,
          suggested_allocation: metrics.gap,
        };
      })
      .sort((a, b) => parseFloat(b.score) - parseFloat(a.score));

    res.json(recommendations);
  } catch (error: any) {
    console.error('[RECOMMENDATIONS ERROR]', error?.message);
    res.status(500).json({ error: 'Recommendation engine failed' });
  }
};
