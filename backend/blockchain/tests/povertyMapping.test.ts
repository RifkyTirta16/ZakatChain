import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Request, Response } from 'express';
import { getRecommendations, getRegionStats, upsertPovertyRows } from '../controllers/mappingController.js';
import { initDb } from '../models/db.js';
import { PovertyImportSchema } from '../utils/validation.js';

const data = ['provinces_38', 'cities'].flatMap(name =>
  JSON.parse(readFileSync(new URL(`../data/poverty_${name}.json`, import.meta.url), 'utf8')) as unknown[]);
const rows = PovertyImportSchema.parse({ data }).data;

test('reject duplicate codes and negative population', () => {
  assert.equal(PovertyImportSchema.safeParse({ data: [data[0], data[0]] }).success, false);
  const invalid = { region_code: '11', region_name: 'Aceh', poverty_rate: 1,
    poverty: { poor_population_thousand: -1 } };
  assert.equal(PovertyImportSchema.safeParse({ data: [invalid] }).success, false);
});

test('March 2026 snapshot preserves units and separates similarly named districts', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  await upsertPovertyRows(db, rows);
  await upsertPovertyRows(db, rows);
  assert.deepEqual(await db.all('SELECT level, COUNT(*) n, SUM(poor_population) total FROM poverty_stats GROUP BY level ORDER BY level'), [
    { level: 'Kota/Kabupaten', n: 514, total: 22930120 },
    { level: 'Provinsi', n: 38, total: 22929690 },
  ]);
  for (const [region, amount] of [['Jawa Barat, Kota Bandung', 10], ['Jawa Barat, Kabupaten Bandung', 20],
    ['Jawa Barat, Bandung', 30], ['Aceh, Meulaboh', 50]]) {
    await db.run('INSERT INTO transactions (region, amount) VALUES (?, ?)', region, amount);
  }
  const totals = new Map<string, number>();
  const req = { db, query: { level: 'city' } } as unknown as Request;
  const res = { json(stats: { region: string; total_distributed: number }[]) {
    for (const stat of stats) totals.set(stat.region, stat.total_distributed);
  } } as unknown as Response;
  await getRegionStats(req, res);
  assert.equal(totals.get('Kota Bandung'), 40);
  assert.equal(totals.get('Kabupaten Bandung'), 20);
  assert.equal(totals.get('Kabupaten Aceh Barat'), 50);
});

test('national shares exclude ambiguous, pending, revoked and out-of-year records', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  await upsertPovertyRows(db, rows);
  const read = async () => {
    const req = { db, query: { level: 'city', province: '32' } } as unknown as Request;
    type Comparison = { total: number; excluded: number; reports: number; fundingShare: number;
      poorShare: number; difference: number | null };
    const results = new Map<string, Comparison>();
    const res = { json(stats: { region: string; comparison2026: Comparison }[]) {
      for (const stat of stats) results.set(stat.region, stat.comparison2026);
    } } as unknown as Response;
    await getRegionStats(req, res);
    return results.get('Kota Bandung')!;
  };
  assert.equal((await read()).difference, null);
  const add = (region: string, amount: number, date = '2026-03-01', proof = 'APPROVED', chain = 'CONFIRMED') =>
    db.run('INSERT INTO transactions(region,amount,timestamp,proof_status,blockchain_status) VALUES(?,?,?,?,?)',
      region, amount, date, proof, chain);
  await add('Jawa Barat, Kota Bandung', 6, '2025-12-31 17:00:00');
  await add('Aceh, Meulaboh', 94);
  await add('Banjar', 10);
  await add('Unknown', 1);
  await add('Bandung', 100, '2026-12-31 17:00:00');
  await add('Bandung', 100, '2026-03-01', 'PENDING');
  await add('Bandung', 100, '2026-03-01', 'APPROVED', 'REVOKED');
  const result = await read();
  assert.equal(result.total, 100);
  assert.equal(result.reports, 2);
  assert.equal(result.excluded, 11);
  assert.equal(result.fundingShare, 6);
  assert.equal(result.difference, 6 - result.poorShare);
  await db.run('UPDATE poverty_stats SET poor_population=NULL WHERE region_code=?', '1101');
  assert.equal((await read()).difference, null);
});

type MapStat = {
  region_code: string;
  level: string;
  source_name: string;
  source_url: string | null;
  score_is_simulation: boolean;
  poor_population: number;
  comparison2026: { poorShare: number } | null;
};

async function mapStats(db: Awaited<ReturnType<typeof initDb>>, level: string) {
  const req = { db, query: { level } } as unknown as Request;
  let results: MapStat[] = [];
  const res = { json(stats: MapStat[]) { results = stats; } } as unknown as Response;
  await getRegionStats(req, res);
  return results;
}

test('empty map does not attach a national comparison or publication to fallback values', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  assert.deepEqual(await mapStats(db, 'all'), []);
  const fallback = await mapStats(db, 'province');
  assert.ok(fallback.length > 0);
  for (const row of fallback) {
    assert.equal(row.comparison2026, null);
    assert.equal(row.source_url, null);
    assert.equal(row.score_is_simulation, true);
  }
});

test('all 552 regions retain March provenance and use only their own national denominator', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  await upsertPovertyRows(db, rows);
  const stats = await mapStats(db, 'all');
  assert.equal(stats.length, 552);
  assert.equal(new Set(stats.map(row => row.region_code)).size, 552);
  const linked = new Set([
    '12', '13', '15', '16', '18', '19',
    '31', '32', '33', '34', '35',
    '51', '52', '53',
    '61', '62', '63',
    '73', '74', '75',
  ]);
  for (const row of stats) {
    assert.match(row.source_name, /Maret 2026/);
    if (linked.has(row.region_code)) {
      assert.match(row.source_name, /BPS cocok sebagian/);
      assert.match(row.source_url ?? '', /^https:\/\/[a-z]+\.bps\.go\.id\/id\/pressrelease\//);
    } else {
      assert.match(row.source_name, /Belum terverifikasi per wilayah/);
      assert.equal(row.source_url, null);
    }
    const denominator = row.level === 'Provinsi' ? 22929690 : 22930120;
    assert.equal(row.comparison2026?.poorShare, row.poor_population / denominator * 100);
    assert.equal(row.score_is_simulation, true);
  }
});

test('province reconciliation retains the signed district differences without redistribution', () => {
  const provinces = rows.filter(row => row.level === 'Provinsi');
  const districts = rows.filter(row => row.level === 'Kota/Kabupaten');
  const differences = provinces.map(province => {
    const children = districts.filter(row => row.province_name === province.region_name);
    assert.ok(children.length && children.every(row => row.region_code.startsWith(province.region_code)));
    return children.reduce((sum, row) => sum + Number(row.poor_population), 0) - Number(province.poor_population);
  });
  assert.equal(differences.filter(value => value !== 0).length, 28);
  assert.equal(differences.reduce((sum, difference) => sum + difference, 0), 430);
});

test('legacy recommendations explicitly mark simulated scores', async t => {
  const db = await initDb(':memory:');
  t.after(() => db.close());
  await upsertPovertyRows(db, rows);
  const req = { db, query: { level: 'province' } } as unknown as Request;
  let results: Pick<MapStat, 'score_is_simulation' | 'level'>[] = [];
  const res = { json(items: typeof results) { results = items; } } as unknown as Response;
  await getRecommendations(req, res);
  assert.equal(results.length, 38);
  assert.ok(results.every(row => row.score_is_simulation && row.level === 'Provinsi'));
});
