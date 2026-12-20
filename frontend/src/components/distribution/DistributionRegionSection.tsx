import { Plus, Trash2 } from 'lucide-react';
import { INDONESIA_REGIONS } from '../../utils/regions';
import { formatIDR } from '../../utils/format';
import { groupThousands, type AllocationDraft } from '../../hooks/useDistributionForm';

const PROVINCE_KEYS = Object.keys(INDONESIA_REGIONS);

interface DistributionRegionSectionProps {
  province: string;
  city: string;
  multiRegion: boolean;
  allocations: AllocationDraft[];
  amountDigits: string;
  regionError?: string;
  allocationsError?: string;
  onProvinceChange: (value: string) => void;
  onCityChange: (value: string) => void;
  onToggleMultiRegion: () => void;
  onAllocationsChange: (next: AllocationDraft[]) => void;
}

/** Single-region or multi-region allocation selector with live sum validation feedback. */
export const DistributionRegionSection = ({
  province,
  city,
  multiRegion,
  allocations,
  amountDigits,
  regionError,
  allocationsError,
  onProvinceChange,
  onCityChange,
  onToggleMultiRegion,
  onAllocationsChange,
}: DistributionRegionSectionProps) => {
  const updateRow = (idx: number, patch: Partial<AllocationDraft>) => {
    const next = [...allocations];
    next[idx] = { ...next[idx], ...patch };
    onAllocationsChange(next);
  };

  const allocatedTotal = allocations.reduce((s, a) => s + Number(a.amountDigits || 0), 0);

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-cream/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wider text-slateText font-semibold">
          Wilayah Distribusi <span className="text-danger">*</span>
        </span>
        <button
          type="button"
          onClick={onToggleMultiRegion}
          className="text-xs font-semibold text-primary hover:underline"
        >
          {multiRegion ? 'Gunakan 1 Wilayah Saja' : '+ Bagi ke Beberapa Wilayah (Multi-Daerah)'}
        </button>
      </div>

      {!multiRegion ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="province" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
              Provinsi <span className="text-danger">*</span>
            </label>
            <select
              id="province"
              className={`w-full min-h-[44px] rounded-[10px] bg-white border px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 cursor-pointer ${
                regionError ? 'border-danger' : 'border-slate-300'
              }`}
              value={province}
              onChange={(e) => onProvinceChange(e.target.value)}
            >
              <option value="">Pilih Provinsi</option>
              {PROVINCE_KEYS.map((reg) => (
                <option key={reg} value={reg}>{reg}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="city" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
              Kota / Kabupaten <span className="text-danger">*</span>
            </label>
            <select
              id="city"
              className={`w-full min-h-[44px] rounded-[10px] bg-white border px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 cursor-pointer disabled:bg-slate-100 ${
                regionError ? 'border-danger' : 'border-slate-300'
              }`}
              value={city}
              onChange={(e) => onCityChange(e.target.value)}
              disabled={!province}
            >
              <option value="">Pilih Kota / Kabupaten</option>
              {province &&
                INDONESIA_REGIONS[province as keyof typeof INDONESIA_REGIONS]?.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
            </select>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {allocations.map((item, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-white p-3 rounded-xl border border-slate-200">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Provinsi #{idx + 1}</label>
                <select
                  value={item.province}
                  onChange={(e) => updateRow(idx, { province: e.target.value, city: '' })}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-forest-dark"
                >
                  <option value="">Pilih Provinsi</option>
                  {PROVINCE_KEYS.map((reg) => (
                    <option key={reg} value={reg}>{reg}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Kota / Kab</label>
                <select
                  disabled={!item.province}
                  value={item.city}
                  onChange={(e) => updateRow(idx, { city: e.target.value })}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-forest-dark disabled:bg-slate-100"
                >
                  <option value="">Pilih Kota</option>
                  {item.province &&
                    INDONESIA_REGIONS[item.province as keyof typeof INDONESIA_REGIONS]?.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Nominal (Rp)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={groupThousands(item.amountDigits)}
                  onChange={(e) =>
                    updateRow(idx, { amountDigits: e.target.value.replace(/\D/g, '').slice(0, 15) })
                  }
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold text-forest-dark"
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                {allocations.length > 2 && (
                  <button
                    type="button"
                    onClick={() => onAllocationsChange(allocations.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-danger rounded-lg"
                    aria-label="Hapus baris wilayah"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              disabled={allocations.length >= 20}
              onClick={() => onAllocationsChange([...allocations, { province: '', city: '', amountDigits: '' }])}
              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            >
              <Plus size={13} /> Tambah Wilayah
            </button>
            <span className="font-mono text-slate-600 tabular-nums">
              Teralokasi: <strong className="text-forest-dark">{formatIDR(allocatedTotal)}</strong>
              {amountDigits ? ` / ${formatIDR(Number(amountDigits))}` : ''}
            </span>
          </div>
        </div>
      )}

      {regionError && <p className="text-xs text-danger font-medium">{regionError}</p>}
      {allocationsError && <p className="text-xs text-danger font-medium">{allocationsError}</p>}
    </div>
  );
};
