import { Ban, Check, Copy, ExternalLink, Eye, RefreshCw } from 'lucide-react';
import { shortHash } from '../../utils/format';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ON_CHAIN_NOTE,
  PaginationBar,
  Skeleton,
  statusBadge,
} from '../ui';
import type { ExplorerTransaction } from '../../hooks/useExplorerActions';

interface ExplorerTransactionsTableProps {
  items: ExplorerTransaction[];
  totalCount: number;
  limit: number;
  offset: number;
  isLoading: boolean;
  hasFilter: boolean;
  isAdmin: boolean;
  copiedHash: string | null;
  reconcilingId: number | null;
  revokingId: number | null;
  onCopy: (hash: string) => void;
  onOpenDetail: (id: number) => void;
  onRetryOnChain: (id: number) => void;
  onOpenRevoke: (tx: ExplorerTransaction) => void;
  onVerify: (tx: ExplorerTransaction) => void;
  onOffsetChange: (offset: number) => void;
  onLimitChange: (limit: number) => void;
}

const HashCell = ({
  hash,
  copied,
  ariaLabel,
  muted,
  onCopy,
}: {
  hash: string | null;
  copied: boolean;
  ariaLabel: string;
  muted?: boolean;
  onCopy: (value: string) => void;
}) =>
  !hash ? (
    <span className="text-slate-400">-</span>
  ) : (
    <div className="flex items-center gap-1.5">
      <span className={muted ? 'text-slate-600' : 'font-semibold text-forest-dark'}>
        {shortHash(hash, 6, 4)}
      </span>
      <button
        type="button"
        onClick={() => onCopy(hash)}
        aria-label={ariaLabel}
        className="p-1 rounded text-slate-400 hover:text-primary hover:bg-slate-100"
      >
        {copied ? <Check size={12} className="text-primary" /> : <Copy size={12} />}
      </button>
    </div>
  );

/** Paginated table of distribution hashes with role-aware reconcile/revoke and verification actions. */
export const ExplorerTransactionsTable = (props: ExplorerTransactionsTableProps) => {
  const { items, totalCount, limit, offset, isLoading, hasFilter, isAdmin, copiedHash } = props;
  const { reconcilingId, revokingId, onCopy, onOpenDetail, onRetryOnChain, onOpenRevoke } = props;
  const actionBusy = reconcilingId !== null || revokingId !== null;

  return (
    <Card className="p-0 sm:p-0 overflow-hidden">
      {isLoading ? (
        <div className="p-6">
          <Skeleton lines={8} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="Tidak ada catatan transaksi"
          description={
            hasFilter
              ? 'Tidak ada catatan transaksi yang cocok dengan filter.'
              : 'Belum ada transaksi distribusi yang tercatat.'
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                <tr>
                  <th className="py-3.5 px-4">ID</th>
                  <th className="py-3.5 px-4">Tx Hash Ethereum</th>
                  <th className="py-3.5 px-4">Audit Hash</th>
                  <th className="py-3.5 px-4">Kategori &amp; Wilayah</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Blok</th>
                  <th className="py-3.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((t) => {
                  const isRevoked = t.blockchain_status === 'REVOKED';
                  const isRejected = t.proof_status === 'REJECTED';
                  const isConfirmed = t.blockchain_status === 'CONFIRMED';
                  const isPendingChain = !isRevoked && !isRejected && (!t.tx_hash || !isConfirmed);
                  const st = statusBadge(t.blockchain_status ?? 'PENDING_BLOCKCHAIN');
                  return (
                    <tr key={t.id} className="hover:bg-cream/60">
                      <td className="py-3.5 px-4 font-mono font-bold text-forest-dark">#{t.id}</td>
                      <td className="py-3.5 px-4 font-mono text-xs">
                        <HashCell hash={t.tx_hash} copied={copiedHash === t.tx_hash} ariaLabel="Salin tx hash" onCopy={onCopy} />
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs">
                        <HashCell hash={t.audit_hash} copied={copiedHash === t.audit_hash} ariaLabel="Salin audit hash" muted onCopy={onCopy} />
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-forest-dark block text-xs">{t.category || 'Umum'}</span>
                        <span className="text-[11px] text-slate-500 block truncate max-w-[160px]">{t.region || 'Nasional'}</span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {isRejected && !isRevoked && <Badge tone="danger">Ditolak</Badge>}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                        {t.block_number ? `#${t.block_number}` : '-'}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-1.5">
                        <Button type="button" size="sm" variant="secondary" onClick={() => onOpenDetail(t.id)}>
                          <Eye size={11} /> Detail
                        </Button>
                        {isAdmin && isPendingChain && (
                          <Button
                            size="sm"
                            variant="gold"
                            loading={reconcilingId === t.id}
                            disabled={actionBusy}
                            onClick={() => onRetryOnChain(t.id)}
                          >
                            <RefreshCw size={11} /> Catat ke Ethereum
                          </Button>
                        )}
                        {isAdmin && isConfirmed && (
                          <Button size="sm" variant="danger" disabled={actionBusy} onClick={() => onOpenRevoke(t)}>
                            <Ban size={11} /> Cabut On-Chain
                          </Button>
                        )}
                        <button
                          type="button"
                          onClick={() => props.onVerify(t)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[10px] border border-slate-300 text-xs font-semibold text-forest-dark hover:bg-mint hover:border-primary/40 transition-colors"
                        >
                          Periksa <ExternalLink size={11} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            total={totalCount}
            limit={limit}
            offset={offset}
            onOffsetChange={props.onOffsetChange}
            onLimitChange={props.onLimitChange}
          />
        </>
      )}

      <div className="p-4 bg-cream border-t border-slate-100 text-xs text-slate-600">
        {ON_CHAIN_NOTE}
      </div>
    </Card>
  );
};
