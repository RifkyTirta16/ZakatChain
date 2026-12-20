import { ExternalLink } from 'lucide-react';
import { formatDateTime, formatIDR } from '../../utils/format';
import { Badge, Card, statusBadge } from '../ui';
import { explorerBaseForChain } from './useNetworkInfo';
import type { VerificationDetail } from '../../hooks/useExplorerActions';

interface ExplorerVerificationCardProps {
  detail: VerificationDetail;
  fallbackNetworkName: string;
  fallbackChainId: number | null;
  onClose: () => void;
}

/** Displays smart-contract verification status, transaction hash, revocation info, and allocations. */
export const ExplorerVerificationCard = ({
  detail,
  fallbackNetworkName,
  fallbackChainId,
  onClose,
}: ExplorerVerificationCardProps) => {
  const detailData = detail.data;
  if (!detailData) return null;

  const detailNetName = detail.network?.networkName || fallbackNetworkName;
  const detailChainId = detail.network?.chainId ?? fallbackChainId;
  const detailExplorer = explorerBaseForChain(detailChainId);
  const dbStatus = statusBadge(detailData.blockchain_status ?? detailData.status ?? '');
  const chainStatus = statusBadge(detail.status);

  return (
    <Card variant="highlight" className="space-y-4">
      <div className="flex justify-between items-center pb-3 border-b border-slate-100">
        <div>
          <h2 className="text-base font-bold text-forest-dark">
            Detail Verifikasi Transaksi #{detailData.id}
          </h2>
          <p className="text-xs text-slate-500">Jaringan: {detailNetName}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-semibold text-slate-600 hover:text-forest-dark"
        >
          Tutup
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
        <div>
          <span className="text-slate-500 block">Nominal</span>
          <span className="font-bold text-sm text-forest-dark tabular-nums">
            {formatIDR(detailData.amount)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Status Database</span>
          <Badge tone={dbStatus.tone}>{dbStatus.label}</Badge>
        </div>
        <div>
          <span className="text-slate-500 block">Status Smart Contract</span>
          <Badge tone={chainStatus.tone}>{chainStatus.label}</Badge>
        </div>
        <div>
          <span className="text-slate-500 block">Waktu Pencatatan</span>
          <span className="font-mono">{formatDateTime(detailData.timestamp)}</span>
        </div>
      </div>

      <div className="p-3 bg-cream rounded-xl border border-slate-200 text-xs space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-slate-500 text-[10px] uppercase tracking-wider font-semibold">
            Transaction Hash {detailData.block_number ? `· Blok #${detailData.block_number}` : ''}
          </span>
          {detailData.tx_hash && detailExplorer && (
            <a
              href={`${detailExplorer}/tx/${detailData.tx_hash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            >
              Etherscan <ExternalLink size={12} />
            </a>
          )}
        </div>
        <p className="font-mono font-bold text-forest-dark break-all">
          {detailData.tx_hash || 'Belum ada tx_hash on-chain'}
        </p>

        {detailData.revoke_reason && (
          <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800 space-y-1">
            <p className="font-bold">Dicabut (Revoked): {detailData.revoke_reason}</p>
            {detailData.revoke_tx_hash && (
              <p className="font-mono text-[11px] break-all">
                Tx pencabutan: {detailData.revoke_tx_hash}
              </p>
            )}
          </div>
        )}

        {detailData.allocations && detailData.allocations.length > 0 && (
          <div className="mt-2 pt-2 border-t border-slate-200/80 space-y-1">
            <p className="text-[11px] font-semibold text-slate-600">Sebaran Wilayah:</p>
            <div className="flex flex-wrap gap-1.5">
              {detailData.allocations.map((a, idx) => (
                <span
                  key={`${a.region}-${idx}`}
                  className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] text-forest-dark font-medium tabular-nums"
                >
                  {a.region}: {formatIDR(a.amount)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
};
