import { AlertCircle, CheckCircle2, Filter, Search, ShieldCheck } from 'lucide-react';
import { getStoredSessionUser, type SessionUser } from '../components/layout/navConfig';
import { Button, Card, ErrorState, SectionHeader, Skeleton, statusBadge } from '../components/ui';
import { EthereumLogo, NetworkBadge, useNetworkInfo } from '../components/ethereum';
import { ExplorerVerificationCard } from '../components/ethereum/ExplorerVerificationCard';
import { ExplorerRevokePanel } from '../components/ethereum/ExplorerRevokePanel';
import { ExplorerTransactionsTable } from '../components/ethereum/ExplorerTransactionsTable';
import { TransactionDetailDrawer } from '../components/admin/TransactionDetailDrawer';
import { useExplorerActions } from '../hooks/useExplorerActions';

const OnChainExplorer = ({ user }: { user?: SessionUser | null }) => {
  const network = useNetworkInfo();
  const explorer = useExplorerActions();

  const effectiveRole = user?.role ?? getStoredSessionUser()?.role;
  const isAdmin = effectiveRole === 'ADMIN';

  if (explorer.isError) {
    return (
      <ErrorState
        message="Gagal memuat catatan transaksi on-chain. Periksa koneksi ke backend."
        retry={explorer.refetch}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <SectionHeader
          badge={
            <span className="inline-flex items-center gap-1.5 rounded-full bg-mint border border-primary/25 px-3 py-1 text-xs font-semibold text-forest">
              <EthereumLogo size={11} /> Ethereum Explorer
            </span>
          }
          title="On-Chain Proof Explorer"
          subtitle="Penjelajah hash audit penyaluran terpaginasi penuh dengan rekonsiliasi massal dan inspeksi lintas modul."
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <NetworkBadge compact />
          {isAdmin && (
            <Button
              type="button"
              size="sm"
              variant="gold"
              loading={explorer.batchPending}
              onClick={explorer.triggerBatchReconcile}
            >
              <ShieldCheck size={13} /> Rekonsiliasi Massal
            </Button>
          )}
          <div className="inline-flex items-center gap-2 bg-white px-3 py-2 rounded-[10px] border border-slate-300">
            <Filter size={14} className="text-slate-500" />
            <select
              aria-label="Filter status on-chain"
              value={explorer.statusFilter}
              onChange={(e) => explorer.handleStatusChange(e.target.value)}
              className="bg-transparent text-xs sm:text-sm text-forest-dark font-medium outline-none cursor-pointer"
            >
              <option value="">Semua Status</option>
              <option value="CONFIRMED">{statusBadge('CONFIRMED').label}</option>
              <option value="PENDING_BLOCKCHAIN">{statusBadge('PENDING_BLOCKCHAIN').label}</option>
              <option value="REVOKED">{statusBadge('REVOKED').label}</option>
            </select>
          </div>

          <div className="relative min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              placeholder="Cari nama atau hash audit…"
              value={explorer.searchTerm}
              onChange={(e) => explorer.handleSearchChange(e.target.value)}
              className="w-full min-h-[40px] bg-white rounded-[10px] border border-slate-300 pl-8 pr-3 text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25"
            />
          </div>
        </div>
      </div>

      {explorer.reconcileMsg && (
        <div
          role={explorer.reconcileMsg.type === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-center gap-2 font-medium ${
            explorer.reconcileMsg.type === 'ok'
              ? 'bg-mint border-primary/25 text-forest'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {explorer.reconcileMsg.type === 'ok' ? (
            <CheckCircle2 size={16} className="text-primary shrink-0" />
          ) : (
            <AlertCircle size={16} className="text-danger shrink-0" />
          )}
          <span>{explorer.reconcileMsg.text}</span>
        </div>
      )}

      {explorer.detailLoading && (
        <Card>
          <Skeleton lines={4} />
        </Card>
      )}

      {explorer.detailError && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-800 text-xs sm:text-sm flex items-center gap-2 font-medium"
        >
          <AlertCircle size={16} className="text-danger shrink-0" />
          <span>{explorer.detailError}</span>
        </div>
      )}

      {explorer.selectedDetail && (
        <ExplorerVerificationCard
          detail={explorer.selectedDetail}
          fallbackNetworkName={network.label}
          fallbackChainId={network.chainId}
          onClose={() => explorer.setSelectedDetail(null)}
        />
      )}

      {explorer.revokeTarget && (
        <ExplorerRevokePanel
          target={explorer.revokeTarget}
          reason={explorer.revokeReason}
          loading={explorer.revokingId === explorer.revokeTarget.id}
          onReasonChange={explorer.setRevokeReason}
          onCancel={explorer.closeRevoke}
          onSubmit={(e) => void explorer.submitRevoke(e)}
        />
      )}

      <ExplorerTransactionsTable
        items={explorer.list}
        totalCount={explorer.totalCount}
        limit={explorer.limit}
        offset={explorer.offset}
        isLoading={explorer.isLoading}
        hasFilter={Boolean(explorer.searchTerm || explorer.statusFilter)}
        isAdmin={isAdmin}
        copiedHash={explorer.copiedHash}
        reconcilingId={explorer.reconcilingId}
        revokingId={explorer.revokingId}
        onCopy={explorer.handleCopy}
        onOpenDetail={explorer.setDrawerTxId}
        onRetryOnChain={(id) => void explorer.retryOnChain(id)}
        onOpenRevoke={explorer.openRevoke}
        onVerify={(tx) => void explorer.verifyItem(tx)}
        onOffsetChange={explorer.setOffset}
        onLimitChange={explorer.setLimit}
      />

      <TransactionDetailDrawer
        transactionId={explorer.drawerTxId}
        onClose={() => explorer.setDrawerTxId(null)}
        onUpdated={explorer.refetch}
      />
    </div>
  );
};

export default OnChainExplorer;
