import { AlertTriangle, Database, Globe, TrendingUp, Users } from 'lucide-react';
import { Card, StatCard } from '../ui';
import { formatIDR, formatNumber, formatPercent } from '../../utils/format';
import type { PovertySummary } from '../../hooks/usePovertyMapping';
import type { RegionStatDetail } from './ProvinceDetailCard';

interface PovertySummarySectionProps {
  source: string | null;
  sourceCount: number;
  isDemoData: boolean;
  coverage: RegionStatDetail['comparison2026'];
  summary: PovertySummary;
  regionCount: number;
  unitLabel: string;
  activeProvinceParam?: string;
}

/** Displays provenance/demo notices, 2026 national distribution coverage, and 4 active-level KPI cards. */
export const PovertySummarySection = ({
  source,
  sourceCount,
  isDemoData,
  coverage,
  summary,
  regionCount,
  unitLabel,
  activeProvinceParam,
}: PovertySummarySectionProps) => (
  <>
    {source && (
      <p className="rounded-xl bg-mint px-4 py-3 text-sm text-forest-dark">
        {source}. Titik menandai lokasi administratif wilayah.
      </p>
    )}
    {sourceCount > 1 && <p>Sumber data beragam. Lihat rincian tiap wilayah.</p>}
    {isDemoData && !source && sourceCount === 1 && (
      <div className="flex items-start gap-3 p-4 rounded-2xl border border-gold/40 bg-gold/10 text-forest-dark text-xs leading-relaxed">
        <Database size={16} className="text-forest-dark shrink-0 mt-0.5" />
        <p>
          <span className="font-bold">Data Demonstrasi:</span> Tabel{' '}
          <span className="font-mono">poverty_stats</span> di basis data masih kosong sehingga
          angka tingkat kemiskinan dan populasi miskin berasal dari nilai bawaan server.
        </p>
      </div>
    )}

    {coverage && (
      <Card className="space-y-2 p-4 text-sm text-forest-dark">
        <h2 className="font-bold">Porsi penyaluran dan penduduk miskin · 2026 WIB</h2>
        <p>
          {formatNumber(coverage.reports)} laporan dengan bukti disetujui dan tidak dicabut
          mencatat {formatIDR(coverage.total)} yang dapat dipetakan secara nasional pada tingkat{' '}
          {unitLabel}.
        </p>
        {coverage.excluded > 0 && (
          <p>
            Lokasi belum dapat dipastikan untuk {formatIDR(coverage.excluded)} sehingga dikeluarkan
            dari perhitungan.
          </p>
        )}
        {coverage.total === 0 ? (
          <p>Belum ada penyaluran yang dapat dibandingkan pada tingkat ini.</p>
        ) : (
          <p>
            Selisih negatif berarti porsi dana tercatat lebih kecil dari porsi penduduk miskin.
            Filter hanya mengubah daftar. Angka ini tidak menentukan hak zakat atau kebutuhan aktual.
          </p>
        )}
      </Card>
    )}

    {/* Ringkasan Wilayah Aktif */}
    <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      <StatCard
        label="Cakupan Wilayah"
        value={`${regionCount} ${unitLabel}`}
        sublabel={
          activeProvinceParam ? `Filter ${activeProvinceParam}` : `Seluruh ${unitLabel} terdaftar`
        }
        icon={<Globe size={18} />}
        tone="emerald"
      />
      <StatCard
        label="Populasi Miskin"
        value={`${formatNumber(summary.totalPoor)} jiwa`}
        sublabel={`Akumulasi pada ${unitLabel} aktif`}
        icon={<Users size={18} />}
        tone="forest"
      />
      <StatCard
        label="Prioritas Kritis"
        value={`${summary.criticalCount} ${unitLabel}`}
        sublabel="Skor prioritas >= 55"
        icon={<AlertTriangle size={18} />}
        tone="danger"
      />
      <StatCard
        label="Kemiskinan Tertinggi"
        value={summary.highest ? formatPercent(summary.highest.poverty_rate, 2) : '-'}
        sublabel={
          summary.highest
            ? `${summary.highest.region} (${formatIDR(summary.totalDistributed)} salur)`
            : 'Belum ada data'
        }
        icon={<TrendingUp size={18} />}
        tone="gold"
      />
    </section>
  </>
);
