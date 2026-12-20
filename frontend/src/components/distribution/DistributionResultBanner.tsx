import { CheckCircle2 } from 'lucide-react';
import { formatIDR, shortHash } from '../../utils/format';
import { Badge, Card, ON_CHAIN_NOTE } from '../ui';
import type { AllocationDraft, SubmitResult } from '../../hooks/useDistributionForm';

/** Displays finalized report receipt, audit hash, on-chain status, and blockchain truth note. */
export const DistributionResultCard = ({ result }: { result: SubmitResult }) => (
  <Card className="border-emerald-200 bg-mint/50 space-y-2.5">
    <div className="flex items-center gap-2 text-forest font-bold text-sm">
      <CheckCircle2 size={18} className="text-primary" />
      <span>Laporan penyaluran berhasil disimpan (ID #{result.id}).</span>
    </div>
    <p className="pl-6 text-sm font-semibold">
      {result.proof_attached ? 'Bukti terlampir.' : 'Laporan tersimpan tanpa bukti.'}
    </p>
    <div className="text-xs text-slate-700 font-mono space-y-1 pl-6">
      <p>Audit hash: {shortHash(result.audit_hash, 12, 8)}</p>
      <div className="flex items-center gap-2 font-sans pt-1">
        <span>Status on-chain:</span>
        <Badge tone={result.blockchain_status === 'CONFIRMED' ? 'primary' : 'warning'}>
          {result.blockchain_status === 'CONFIRMED'
            ? `Terkonfirmasi (tx: ${shortHash(result.tx_hash)})`
            : 'Menunggu Node Blockchain'}
        </Badge>
      </div>
    </div>
    <p className="text-[11px] text-slate-600 pl-6">{ON_CHAIN_NOTE}</p>
  </Card>
);

interface DistributionSummaryBoxProps {
  amountDigits: string;
  recipientName: string;
  category: string;
  province: string;
  city: string;
  multiRegion: boolean;
  allocations: AllocationDraft[];
}

/** Inline pre-submit summary card shown once required amount, recipient, and region are filled. */
export const DistributionSummaryBox = ({
  amountDigits,
  recipientName,
  category,
  province,
  city,
  multiRegion,
  allocations,
}: DistributionSummaryBoxProps) => {
  const hasRegion = multiRegion
    ? allocations.some((a) => a.province && a.city)
    : Boolean(province && city);
  if (!amountDigits || !recipientName || !hasRegion) return null;

  const validMultiCount = allocations.filter(
    (a) => a.province && a.city && Number(a.amountDigits) > 0,
  ).length;

  return (
    <div className="p-4 rounded-xl bg-mint/60 border border-primary/20 space-y-2 text-xs">
      <p className="font-bold uppercase tracking-wider text-forest text-[11px]">
        Ringkasan Sebelum Simpan
      </p>
      <div className="grid grid-cols-2 gap-2 text-forest-dark">
        <div>
          <span className="text-slate-500 block">Nominal</span>
          <span className="font-bold tabular-nums">{formatIDR(Number(amountDigits))}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Mustahik (Privat)</span>
          <span className="font-bold">{recipientName}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Kategori</span>
          <span className="font-bold">{category}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Wilayah</span>
          <span className="font-bold">
            {multiRegion ? `${validMultiCount} wilayah alokasi` : `${city}, ${province}`}
          </span>
        </div>
      </div>
    </div>
  );
};
