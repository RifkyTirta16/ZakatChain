import { Map as MapIcon, TrendingUp } from 'lucide-react';
import { Badge, Card, EmptyState, statusBadge } from '../ui';
import { formatIDR, formatNumber } from '../../utils/format';
import type { RegionStatDetail } from './ProvinceDetailCard';

interface PovertyRegionPromptProps {
  unitLabel: string;
  topRegions: RegionStatDetail[];
  onSelectRegion: (code: string) => void;
}

/** Empty-selection prompt card with quick-pick pills for the top simulated priority regions. */
export const PovertyRegionPrompt = ({
  unitLabel,
  topRegions,
  onSelectRegion,
}: PovertyRegionPromptProps) => (
  <Card className="rounded-3xl p-6 bg-white border border-slate-200/80 shadow-card text-center space-y-3">
    <div className="w-11 h-11 bg-mint rounded-2xl flex items-center justify-center text-primary mx-auto">
      <MapIcon size={22} />
    </div>
    <h3 className="text-sm font-extrabold text-forest-dark">Pilih Wilayah pada Peta</h3>
    <p className="text-xs text-slate-600 leading-relaxed">
      Klik titik {unitLabel} di peta atau pilih dari daftar prioritas untuk memeriksa garis kemiskinan,
      kedalaman (P1/P2), serta penyaluran zakat.
    </p>
    {topRegions.length > 0 && (
      <div className="pt-2 flex flex-wrap justify-center gap-1.5">
        {topRegions.map((top) => (
          <button
            key={top.region_code}
            type="button"
            onClick={() => onSelectRegion(top.region_code)}
            className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-mint text-forest-dark border border-primary/20 hover:bg-primary hover:text-white transition-colors"
          >
            {top.region} ({top.poverty_rate}%)
          </button>
        ))}
      </div>
    )}
  </Card>
);

interface PovertyPriorityListProps {
  regions: RegionStatDetail[];
  selectedCode: string | null;
  onSelectRegion: (code: string) => void;
}

/** Scrollable ranked list of simulated regional priority scores and 2026 distribution share gaps. */
export const PovertyPriorityList = ({
  regions,
  selectedCode,
  onSelectRegion,
}: PovertyPriorityListProps) => (
  <Card className="rounded-3xl p-5 bg-white border border-slate-200/80 shadow-card space-y-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-xs uppercase tracking-wider text-forest-dark font-extrabold flex items-center gap-1.5">
        <TrendingUp size={15} className="text-primary" /> Prioritas simulasi dan selisih 2026
      </h3>
      <span className="text-[11px] font-mono font-semibold text-slate-500">
        {regions.length} wilayah
      </span>
    </div>

    {regions.length === 0 ? (
      <EmptyState
        title="Tidak ada wilayah yang cocok"
        description="Coba sesuaikan kata kunci pencarian atau filter status Anda."
      />
    ) : (
      <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
        {regions.map((reg) => (
          <button
            key={reg.region_code}
            type="button"
            onClick={() => onSelectRegion(reg.region_code)}
            className={`w-full flex justify-between items-center p-2.5 rounded-xl border text-left transition-colors text-xs ${
              selectedCode === reg.region_code
                ? 'bg-mint border-primary'
                : 'bg-slate-50/70 border-slate-200/70 hover:bg-mint/50'
            }`}
          >
            <div className="flex flex-col min-w-0 pr-2">
              <span className="font-bold text-forest-dark truncate">{reg.region}</span>
              <span className="text-[10px] text-slate-500">
                {reg.poverty_rate}% miskin · {reg.total_reports} laporan lintas tahun (
                {formatIDR(reg.total_distributed)})
              </span>
              {reg.comparison2026?.difference != null && (
                <span className="mt-1 font-semibold text-forest-dark">
                  Selisih 2026 {formatNumber(reg.comparison2026.difference)} poin persentase
                </span>
              )}
            </div>
            <Badge tone={statusBadge(reg.status).tone}>
              {statusBadge(reg.status).label} · {reg.priority_score}
            </Badge>
          </button>
        ))}
      </div>
    )}
  </Card>
);
