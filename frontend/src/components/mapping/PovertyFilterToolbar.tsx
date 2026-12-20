import { RotateCcw, Search } from 'lucide-react';
import { Card } from '../ui';
import { INDONESIA_REGIONS } from '../../utils/regions';
import type { IndicatorMode, ViewLevel } from '../../hooks/usePovertyMapping';

const PROVINCE_NAMES = Object.keys(INDONESIA_REGIONS);
const TOTAL_DISTRICTS = Object.values(INDONESIA_REGIONS).flat().length;

interface PovertyFilterToolbarProps {
  viewLevel: ViewLevel;
  provinceFilter: string;
  searchTerm: string;
  statusFilter: string;
  indicatorMode: IndicatorMode;
  totalCount: number;
  onSwitchLevel: (level: ViewLevel) => void;
  onProvinceChange: (province: string) => void;
  onSearchChange: (term: string) => void;
  onStatusChange: (status: string) => void;
  onIndicatorChange: (mode: IndicatorMode) => void;
  onResetMap: () => void;
}

/** Filter bar for switching province/district levels, status, search query, and map color mode. */
export const PovertyFilterToolbar = ({
  viewLevel,
  provinceFilter,
  searchTerm,
  statusFilter,
  indicatorMode,
  totalCount,
  onSwitchLevel,
  onProvinceChange,
  onSearchChange,
  onStatusChange,
  onIndicatorChange,
  onResetMap,
}: PovertyFilterToolbarProps) => (
  <Card className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
    <div className="flex flex-wrap items-center gap-2.5 flex-1">
      <div
        className="inline-flex rounded-xl border border-slate-200 bg-cream/60 p-0.5 shrink-0"
        role="group"
        aria-label="Level Peta"
      >
        <button
          type="button"
          onClick={() => onSwitchLevel('Provinsi')}
          className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors ${
            viewLevel === 'Provinsi'
              ? 'bg-primary text-white shadow-sm'
              : 'text-forest-dark hover:bg-mint/50'
          }`}
        >
          Provinsi ({PROVINCE_NAMES.length})
        </button>
        <button
          type="button"
          onClick={() => onSwitchLevel('Kota/Kabupaten')}
          className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors ${
            viewLevel === 'Kota/Kabupaten'
              ? 'bg-primary text-white shadow-sm'
              : 'text-forest-dark hover:bg-mint/50'
          }`}
        >
          Kota/Kabupaten
        </button>
      </div>

      {viewLevel === 'Kota/Kabupaten' && (
        <select
          aria-label="Filter Provinsi"
          className="bg-white border border-slate-200 px-3 py-2 rounded-xl text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer font-medium"
          value={provinceFilter}
          onChange={(e) => onProvinceChange(e.target.value)}
        >
          <option value="">Semua Provinsi ({TOTAL_DISTRICTS} Kota/Kab.)</option>
          {PROVINCE_NAMES.map((prov) => (
            <option key={prov} value={prov}>
              {prov}
            </option>
          ))}
        </select>
      )}

      <div className="relative flex-1 min-w-[200px] max-w-xs">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
        <input
          type="text"
          placeholder={
            viewLevel === 'Provinsi'
              ? 'Cari provinsi atau kode wilayah…'
              : 'Cari kota/kabupaten atau kode…'
          }
          className="w-full bg-cream/60 border border-slate-200 pl-9 pr-3 py-2 rounded-xl text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/20"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>

      <select
        aria-label="Filter Status Prioritas"
        className="bg-white border border-slate-200 px-3 py-2 rounded-xl text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer font-medium"
        value={statusFilter}
        onChange={(e) => onStatusChange(e.target.value)}
      >
        <option value="">Semua Status ({totalCount})</option>
        <option value="CRITICAL">Kritis (Skor &ge; 55)</option>
        <option value="WARNING">Perhatian (Skor 40–54)</option>
        <option value="STABLE">Tercukupi (Skor &lt; 40)</option>
      </select>

      <select
        aria-label="Mode Pewarnaan Peta"
        className="bg-white border border-slate-200 px-3 py-2 rounded-xl text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer font-medium"
        value={indicatorMode}
        onChange={(e) => onIndicatorChange(e.target.value as IndicatorMode)}
      >
        <option value="poverty">Warna: Tingkat Kemiskinan (%)</option>
        <option value="priority">Warna: Skor Prioritas Zakat</option>
        <option value="depth">Warna: Indeks Kedalaman (P1)</option>
      </select>
    </div>

    <button
      type="button"
      onClick={onResetMap}
      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-forest-dark hover:bg-mint/50 transition-colors self-start lg:self-auto"
    >
      <RotateCcw size={13} /> Reset Peta Indonesia
    </button>
  </Card>
);
