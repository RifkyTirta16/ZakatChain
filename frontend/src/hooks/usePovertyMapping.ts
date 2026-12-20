import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LatLngBoundsExpression } from 'leaflet';
import apiClient from '../utils/api';
import { getRegionCoords } from '../utils/regions';
import type { RegionStatDetail } from '../components/mapping/ProvinceDetailCard';

export type IndicatorMode = 'poverty' | 'priority' | 'depth';
export type ViewLevel = 'Provinsi' | 'Kota/Kabupaten';

export interface PovertySummary {
  totalPoor: number;
  criticalCount: number;
  totalDistributed: number;
  highest: RegionStatDetail | null;
}

export const INDONESIA_BOUNDS: LatLngBoundsExpression = [
  [-11.0, 94.5],
  [6.2, 141.3],
];

/** Manages level-isolated poverty stats, filters, map bounds, and district drilldown queries. */
export function usePovertyMapping() {
  const [viewLevel, setViewLevel] = useState<ViewLevel>('Provinsi');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [indicatorMode, setIndicatorMode] = useState<IndicatorMode>('poverty');
  const [mapResetTick, setMapResetTick] = useState(0);

  const activeProvinceParam =
    viewLevel === 'Kota/Kabupaten' && provinceFilter ? provinceFilter : undefined;

  const statsQuery = useQuery({
    queryKey: ['mapping-stats', viewLevel, activeProvinceParam ?? ''],
    queryFn: async (): Promise<RegionStatDetail[]> => {
      const { data } = await apiClient.get('/mapping/stats', {
        params: { level: viewLevel, province: activeProvinceParam },
      });
      return data;
    },
  });

  const recoQuery = useQuery({
    queryKey: ['mapping-recommendations', viewLevel, activeProvinceParam ?? ''],
    queryFn: async (): Promise<{ region_code: string }[]> => {
      const { data } = await apiClient.get('/mapping/recommendations', {
        params: { level: viewLevel, province: activeProvinceParam },
      });
      return data;
    },
  });

  const allStats = useMemo(() => statsQuery.data ?? [], [statsQuery.data]);

  const isDemoData = useMemo(() => {
    const reco = recoQuery.data ?? [];
    return allStats.length > 0 && reco.length === 0;
  }, [allStats, recoQuery.data]);

  const summary = useMemo<PovertySummary>(() => {
    const totalPoor = allStats.reduce((sum, s) => sum + (Number(s.poor_population) || 0), 0);
    const criticalCount = allStats.filter((s) => s.status === 'CRITICAL').length;
    const totalDistributed = allStats.reduce((sum, s) => sum + (Number(s.total_distributed) || 0), 0);
    const highest = [...allStats].sort((a, b) => b.poverty_rate - a.poverty_rate)[0] ?? null;
    return { totalPoor, criticalCount, totalDistributed, highest };
  }, [allStats]);

  const filteredStats = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return allStats
      .filter((s) => {
        if (statusFilter && s.status !== statusFilter) return false;
        if (!term) return true;
        return (
          s.region.toLowerCase().includes(term) ||
          (s.province || '').toLowerCase().includes(term) ||
          s.region_code.toLowerCase().includes(term)
        );
      })
      .sort((a, b) => parseFloat(b.priority_score) - parseFloat(a.priority_score));
  }, [allStats, searchTerm, statusFilter]);

  // Paint larger markers underneath smaller ones and keep selected marker on top so crowded provinces stay clickable.
  const mapOrderedStats = useMemo(() => {
    return [...filteredStats].sort((a, b) => {
      if (a.region_code === selectedCode) return 1;
      if (b.region_code === selectedCode) return -1;
      return (b.poor_population ?? 0) - (a.poor_population ?? 0);
    });
  }, [filteredStats, selectedCode]);

  const coverage = useMemo(
    () => allStats.find((row) => row.comparison2026)?.comparison2026,
    [allStats]
  );

  const { source, sourceCount } = useMemo(() => {
    const unique = new Set(allStats.map((row) => row.source_name));
    return {
      source: unique.size === 1 ? (allStats[0]?.source_name ?? null) : null,
      sourceCount: unique.size,
    };
  }, [allStats]);

  const topThreeRegions = useMemo(
    () =>
      [...allStats]
        .sort((a, b) => parseFloat(b.priority_score) - parseFloat(a.priority_score))
        .slice(0, 3),
    [allStats]
  );

  const selectedRegion = useMemo(
    () => allStats.find((s) => s.region_code === selectedCode) ?? null,
    [allStats, selectedCode]
  );

  const provinceCitiesQuery = useQuery({
    queryKey: ['mapping-province-cities', selectedRegion?.province ?? ''],
    enabled: viewLevel === 'Provinsi' && Boolean(selectedRegion?.province),
    queryFn: async (): Promise<RegionStatDetail[]> => {
      const { data } = await apiClient.get('/mapping/stats', {
        params: { level: 'Kota/Kabupaten', province: selectedRegion?.province },
      });
      return data;
    },
  });

  const activeMapBounds = useMemo<LatLngBoundsExpression>(() => {
    if (viewLevel === 'Kota/Kabupaten' && activeProvinceParam && allStats.length > 0) {
      const pts = allStats
        .map((reg) => getRegionCoords(reg.region_code, reg.region, reg.province, reg.level))
        .filter((c): c is [number, number] => Boolean(c));
      if (pts.length > 0) return pts as unknown as LatLngBoundsExpression;
    }
    return INDONESIA_BOUNDS;
  }, [viewLevel, activeProvinceParam, allStats]);

  const switchLevel = (nextLevel: ViewLevel) => {
    setViewLevel(nextLevel);
    setSelectedCode(null);
    if (nextLevel === 'Provinsi') setProvinceFilter('');
  };

  const handleProvinceChange = (province: string) => {
    setProvinceFilter(province);
    setSelectedCode(null);
  };

  const selectCityFromProvince = (city: RegionStatDetail) => {
    setViewLevel('Kota/Kabupaten');
    setProvinceFilter(city.province);
    setSelectedCode(city.region_code);
  };

  const resetMap = () => {
    setProvinceFilter('');
    setSelectedCode(null);
    setMapResetTick((v) => v + 1);
  };

  const retry = () => {
    void statsQuery.refetch();
    void recoQuery.refetch();
  };

  return {
    viewLevel,
    provinceFilter,
    activeProvinceParam,
    selectedCode,
    searchTerm,
    statusFilter,
    indicatorMode,
    mapResetTick,
    unitLabel: viewLevel === 'Provinsi' ? 'provinsi' : 'kota/kab.',
    allStats,
    filteredStats,
    mapOrderedStats,
    topThreeRegions,
    selectedRegion,
    summary,
    coverage,
    source,
    sourceCount,
    isDemoData,
    activeMapBounds,
    provinceCities: viewLevel === 'Provinsi' ? provinceCitiesQuery.data : undefined,
    loadingProvinceCities: viewLevel === 'Provinsi' && provinceCitiesQuery.isLoading,
    isLoading: statsQuery.isLoading || recoQuery.isLoading,
    isFetching: statsQuery.isFetching,
    error: statsQuery.error || recoQuery.error,
    setSelectedCode,
    setSearchTerm,
    setStatusFilter,
    setIndicatorMode,
    switchLevel,
    handleProvinceChange,
    selectCityFromProvince,
    resetMap,
    retry,
  };
}
