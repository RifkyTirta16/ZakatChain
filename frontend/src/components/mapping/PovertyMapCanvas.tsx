import { useEffect } from 'react';
import { CircleMarker, MapContainer, TileLayer, Tooltip, ZoomControl, useMap } from 'react-leaflet';
import type { LatLngBoundsExpression } from 'leaflet';
import { Card, statusBadge } from '../ui';
import { getRegionCoords } from '../../utils/regions';
import type { IndicatorMode } from '../../hooks/usePovertyMapping';
import type { RegionStatDetail } from './ProvinceDetailCard';
import 'leaflet/dist/leaflet.css';

const LEGEND_BY_MODE: Record<
  IndicatorMode,
  { title: string; items: { colorClass: string; label: string }[] }
> = {
  poverty: {
    title: 'Tingkat Kemiskinan',
    items: [
      { colorClass: 'bg-danger', label: 'Kritis (> 20%)' },
      { colorClass: 'bg-amber-600', label: 'Tinggi (15–20%)' },
      { colorClass: 'bg-gold', label: 'Menengah (10–15%)' },
      { colorClass: 'bg-primary', label: 'Rendah (< 10%)' },
    ],
  },
  priority: {
    title: 'Skor Prioritas Zakat',
    items: [
      { colorClass: 'bg-danger', label: 'Kritis (Skor ≥ 55)' },
      { colorClass: 'bg-amber-600', label: 'Perhatian (Skor 40–54)' },
      { colorClass: 'bg-primary', label: 'Tercukupi (Skor < 40)' },
    ],
  },
  depth: {
    title: 'Kedalaman Kemiskinan (P1)',
    items: [
      { colorClass: 'bg-danger', label: 'Ekstrem (P1 ≥ 4.0)' },
      { colorClass: 'bg-amber-600', label: 'Tinggi (2.0–3.9)' },
      { colorClass: 'bg-gold', label: 'Sedang (1.2–1.9)' },
      { colorClass: 'bg-primary', label: 'Rendah (< 1.2)' },
    ],
  },
};

const povertyColor = (rate: number) =>
  rate > 20 ? '#DC2626' : rate > 15 ? '#D97706' : rate > 10 ? '#C9A45C' : rate > 5 ? '#047857' : '#059669';

const priorityColor = (score: number) =>
  score >= 55 ? '#DC2626' : score >= 40 ? '#D97706' : '#047857';

const depthColor = (p1: number) =>
  p1 >= 4.0 ? '#DC2626' : p1 >= 2.0 ? '#D97706' : p1 >= 1.2 ? '#C9A45C' : '#047857';

const resolveFillColor = (reg: RegionStatDetail, mode: IndicatorMode): string => {
  if (mode === 'poverty') return povertyColor(reg.poverty_rate);
  if (mode === 'priority') return priorityColor(parseFloat(reg.priority_score));
  return depthColor(Number(reg.indicators?.poverty_depth_index_p1 ?? 0));
};

const markerRadius = (poorPopulation: number | null | undefined, selected: boolean): number => {
  const base =
    !poorPopulation || poorPopulation <= 0
      ? 7
      : Math.min(15, Math.max(7, Math.round(Math.sqrt(poorPopulation / 18000)) + 4));
  return selected ? base + 3 : base;
};

const MapBoundsHandler = ({
  bounds,
  resetKey,
}: {
  bounds: LatLngBoundsExpression;
  resetKey: number;
}) => {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, { padding: [24, 24], maxZoom: 10 });
  }, [map, bounds, resetKey]);
  return null;
};

interface PovertyMapCanvasProps {
  regions: RegionStatDetail[];
  selectedCode: string | null;
  indicatorMode: IndicatorMode;
  bounds: LatLngBoundsExpression;
  resetKey: number;
  onSelectRegion: (code: string) => void;
}

/** Interactive Leaflet map displaying poverty markers and a synchronized indicator legend. */
export const PovertyMapCanvas = ({
  regions,
  selectedCode,
  indicatorMode,
  bounds,
  resetKey,
  onSelectRegion,
}: PovertyMapCanvasProps) => {
  const legend = LEGEND_BY_MODE[indicatorMode];

  return (
    <Card className="rounded-3xl p-0 overflow-hidden relative h-[560px] bg-white border border-slate-200/80 shadow-card z-0">
      <MapContainer
        center={[-2.5, 118]}
        zoom={5}
        style={{ height: '100%', width: '100%', background: '#E8EFF5' }}
        zoomControl={false}
      >
        <ZoomControl position="topright" />
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="&copy; OpenStreetMap"
        />
        {regions.map((reg) => {
          const coords = getRegionCoords(reg.region_code, reg.region, reg.province, reg.level);
          if (!coords) return null;
          const isSelected = selectedCode === reg.region_code;
          return (
            <CircleMarker
              key={reg.region_code}
              center={coords}
              radius={markerRadius(reg.poor_population, isSelected)}
              pathOptions={{
                color: isSelected ? '#C9A45C' : '#FFFFFF',
                weight: isSelected ? 3.5 : 1.75,
                fillColor: resolveFillColor(reg, indicatorMode),
                fillOpacity: isSelected ? 0.96 : 0.84,
              }}
              eventHandlers={{
                click: () => onSelectRegion(reg.region_code),
              }}
            >
              <Tooltip sticky>
                <div className="text-xs font-sans space-y-0.5">
                  <p className="font-bold text-forest-dark">
                    {reg.region} ({reg.region_code})
                  </p>
                  <p>
                    Kemiskinan: <strong>{reg.poverty_rate}%</strong> · Skor {reg.priority_score} (
                    {statusBadge(reg.status).label})
                  </p>
                  {reg.indicators?.poverty_depth_index_p1 != null && (
                    <p className="text-slate-600">
                      Kedalaman P1: <strong>{reg.indicators.poverty_depth_index_p1}</strong>
                    </p>
                  )}
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
        <MapBoundsHandler bounds={bounds} resetKey={resetKey} />
      </MapContainer>

      {/* Legenda Peta Tersinkronisasi */}
      <div className="absolute bottom-4 left-4 z-[1000] bg-white/95 backdrop-blur-md border border-slate-200/90 p-3.5 rounded-2xl shadow-card text-xs">
        <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-2">
          {legend.title}
        </p>
        <div className="space-y-1.5 font-medium text-[11px] text-forest-dark">
          {legend.items.map((item) => (
            <div key={item.label} className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full ${item.colorClass}`} />
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
};
