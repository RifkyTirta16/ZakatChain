import { useState } from 'react';
import { Globe, RefreshCw } from 'lucide-react';
import { getStoredSessionUser } from '../components/layout/navConfig';
import { Button, Card, ErrorState, Skeleton } from '../components/ui';
import { usePovertyMapping } from '../hooks/usePovertyMapping';
import { PovertySummarySection } from '../components/mapping/PovertySummarySection';
import { PovertyFilterToolbar } from '../components/mapping/PovertyFilterToolbar';
import { PovertyMapCanvas } from '../components/mapping/PovertyMapCanvas';
import {
  PovertyPriorityList,
  PovertyRegionPrompt,
} from '../components/mapping/PovertyPriorityList';
import { ProvinceDetailCard } from '../components/mapping/ProvinceDetailCard';
import { PovertyImportModal } from '../components/mapping/PovertyImportModal';

const PovertyMapping = () => {
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const mapping = usePovertyMapping();

  const currentRole = getStoredSessionUser()?.role;
  const canImport = currentRole === 'ADMIN' || currentRole === 'AMIL';

  if (mapping.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton lines={2} className="w-64 rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8">
            <Card className="rounded-3xl p-6 h-[560px]">
              <Skeleton lines={12} className="w-full h-full rounded-2xl" />
            </Card>
          </div>
          <div className="lg:col-span-4 space-y-4">
            <Card className="rounded-3xl p-6">
              <Skeleton lines={8} className="w-full rounded-xl" />
            </Card>
          </div>
        </div>
      </div>
    );
  }

  if (mapping.error) {
    return (
      <div className="py-4">
        <ErrorState
          message={
            (mapping.error as { response?: { data?: { error?: string } } })?.response?.data
              ?.error || 'Gagal memuat data pemetaan kemiskinan.'
          }
          retry={mapping.retry}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Judul & Aksi */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-mint border border-primary/20 flex items-center justify-center text-primary shrink-0">
            <Globe size={22} />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-forest-dark tracking-tight">
              Pemetaan Kemiskinan &amp; Wilayah
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Analisis spasial kebutuhan zakat berbasis tingkat kemiskinan, indeks kedalaman (P1),
              dan capaian distribusi multi-wilayah.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={mapping.retry}
            disabled={mapping.isFetching}
          >
            <RefreshCw size={14} className={mapping.isFetching ? 'animate-spin' : ''} />
            <span>Segarkan</span>
          </Button>
          {canImport && (
            <Button size="sm" onClick={() => setIsImportModalOpen(true)}>
              Impor Data Kemiskinan
            </Button>
          )}
        </div>
      </header>

      <PovertySummarySection
        source={mapping.source}
        sourceCount={mapping.sourceCount}
        isDemoData={mapping.isDemoData}
        coverage={mapping.coverage}
        summary={mapping.summary}
        regionCount={mapping.allStats.length}
        unitLabel={mapping.unitLabel}
        activeProvinceParam={mapping.activeProvinceParam}
      />

      <PovertyFilterToolbar
        viewLevel={mapping.viewLevel}
        provinceFilter={mapping.provinceFilter}
        searchTerm={mapping.searchTerm}
        statusFilter={mapping.statusFilter}
        indicatorMode={mapping.indicatorMode}
        totalCount={mapping.allStats.length}
        onSwitchLevel={mapping.switchLevel}
        onProvinceChange={mapping.handleProvinceChange}
        onSearchChange={mapping.setSearchTerm}
        onStatusChange={mapping.setStatusFilter}
        onIndicatorChange={mapping.setIndicatorMode}
        onResetMap={mapping.resetMap}
      />

      {/* Layout Peta & Panel Statistik */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <PovertyMapCanvas
            regions={mapping.mapOrderedStats}
            selectedCode={mapping.selectedCode}
            indicatorMode={mapping.indicatorMode}
            bounds={mapping.activeMapBounds}
            resetKey={mapping.mapResetTick}
            onSelectRegion={mapping.setSelectedCode}
          />
        </div>

        <div className="lg:col-span-4 space-y-5">
          {mapping.selectedRegion ? (
            <ProvinceDetailCard
              region={mapping.selectedRegion}
              canDistribute={canImport}
              onClose={() => mapping.setSelectedCode(null)}
              cities={mapping.provinceCities}
              loadingCities={mapping.loadingProvinceCities}
              onSelectCity={mapping.selectCityFromProvince}
            />
          ) : (
            <PovertyRegionPrompt
              unitLabel={mapping.unitLabel}
              topRegions={mapping.topThreeRegions}
              onSelectRegion={mapping.setSelectedCode}
            />
          )}

          <PovertyPriorityList
            regions={mapping.filteredStats}
            selectedCode={mapping.selectedCode}
            onSelectRegion={mapping.setSelectedCode}
          />
        </div>
      </div>

      <PovertyImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImported={mapping.retry}
      />
    </div>
  );
};

export default PovertyMapping;
