import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import apiClient from '../utils/api';
import { shortHash } from '../utils/format';

export interface RegionAllocation {
  region: string;
  amount: number;
  notes?: string | null;
}

export interface ExplorerTransaction {
  id: number;
  amount: number;
  category: string | null;
  region: string | null;
  timestamp: string;
  tx_hash: string | null;
  audit_hash: string | null;
  proof_status?: string | null;
  blockchain_status: string | null;
  block_number: number | null;
  revoke_tx_hash?: string | null;
  revoke_reason?: string | null;
  allocations?: RegionAllocation[];
}

export interface PaginatedExplorerResponse {
  items: ExplorerTransaction[];
  total: number;
  limit: number;
  offset: number;
}

export interface VerificationDetail {
  status: string;
  network?: {
    chainId: number | null;
    networkName: string;
    contractAddress: string;
  };
  data: {
    id: number;
    amount: number;
    category: string | null;
    region: string | null;
    timestamp: string;
    audit_hash?: string | null;
    auditHash?: string | null;
    tx_hash: string | null;
    blockchain_status?: string | null;
    status?: string | null;
    block_number?: number | null;
    revoke_tx_hash?: string | null;
    revoke_reason?: string | null;
    allocations?: RegionAllocation[];
  } | null;
}

export interface ReconcileNotice {
  type: 'ok' | 'err';
  text: string;
}

const extractApiError = (err: unknown, fallback: string): string => {
  const e = err as { response?: { data?: { error?: string } } };
  return e.response?.data?.error || fallback;
};

/** Manages paginated explorer queries, on-chain verification, reconciliation, and revoke flows. */
export function useExplorerActions() {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [limit, setLimit] = useState(20);
  const [offset, setOffset] = useState(0);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<VerificationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [reconcilingId, setReconcilingId] = useState<number | null>(null);
  const [reconcileMsg, setReconcileMsg] = useState<ReconcileNotice | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ExplorerTransaction | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [drawerTxId, setDrawerTxId] = useState<number | null>(null);

  const transactionsQuery = useQuery<PaginatedExplorerResponse>({
    queryKey: ['explorer-transactions', searchTerm, statusFilter, limit, offset],
    queryFn: async () => {
      const { data: resp } = await apiClient.get<PaginatedExplorerResponse>('/transactions', {
        params: {
          meta: '1',
          limit,
          offset,
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
        },
      });
      return resp;
    },
  });

  const batchReconcileMutation = useMutation({
    mutationFn: async () => {
      const { data: resp } = await apiClient.post<{
        attempted: number;
        confirmed: number;
        failed: number;
      }>('/transactions/reconcile-batch', { limit: 10 });
      return resp;
    },
    onSuccess: (res) => {
      setReconcileMsg({
        type: res.failed > 0 ? 'err' : 'ok',
        text: `Rekonsiliasi massal: ${res.confirmed} dari ${res.attempted} transaksi berhasil dicatat ke Ethereum${res.failed > 0 ? `, ${res.failed} gagal` : ''}.`,
      });
      void transactionsQuery.refetch();
    },
    onError: (err: unknown) => {
      setReconcileMsg({ type: 'err', text: extractApiError(err, 'Rekonsiliasi massal gagal.') });
    },
  });

  const handleCopy = (hash: string) => {
    void navigator.clipboard.writeText(hash);
    setCopiedHash(hash);
    window.setTimeout(() => setCopiedHash(null), 2000);
  };

  const verifyItem = async (tx: ExplorerTransaction) => {
    setDetailLoading(true);
    setDetailError('');
    setSelectedDetail(null);
    try {
      const endpoint = tx.audit_hash
        ? `/explorer/verify/hash/${encodeURIComponent(tx.audit_hash)}`
        : `/explorer/verify/${encodeURIComponent(String(tx.id))}`;
      const { data: resp } = await apiClient.get<VerificationDetail>(endpoint);
      setSelectedDetail(resp);
    } catch (err: unknown) {
      setDetailError(extractApiError(err, 'Gagal memverifikasi catatan on-chain.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const retryOnChain = async (id: number) => {
    setReconcilingId(id);
    setReconcileMsg(null);
    try {
      const { data: resp } = await apiClient.patch<{ message?: string; tx_hash?: string }>(
        `/transactions/${id}/reconcile`,
      );
      setReconcileMsg({
        type: 'ok',
        text: `Transaksi #${id} berhasil direkonsiliasi ke Ethereum (${shortHash(resp.tx_hash, 8, 6)}).`,
      });
      void transactionsQuery.refetch();
    } catch (err: unknown) {
      setReconcileMsg({
        type: 'err',
        text: extractApiError(err, `Gagal mengirim transaksi #${id} ke Ethereum.`),
      });
    } finally {
      setReconcilingId(null);
    }
  };

  const submitRevoke = async (e: FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    if (revokeReason.trim().length < 5) {
      setReconcileMsg({ type: 'err', text: 'Alasan pencabutan minimal 5 karakter.' });
      return;
    }
    setRevokingId(revokeTarget.id);
    setReconcileMsg(null);
    try {
      const { data: resp } = await apiClient.patch<{ message?: string; revoke_tx_hash?: string }>(
        `/transactions/${revokeTarget.id}/revoke`,
        { reason: revokeReason.trim() },
      );
      setReconcileMsg({
        type: 'ok',
        text: `Laporan #${revokeTarget.id} berhasil dicabut on-chain${resp.revoke_tx_hash ? ` (${shortHash(resp.revoke_tx_hash, 8, 6)})` : ''}.`,
      });
      setRevokeTarget(null);
      setRevokeReason('');
      void transactionsQuery.refetch();
    } catch (err: unknown) {
      setReconcileMsg({
        type: 'err',
        text: extractApiError(err, `Gagal mencabut laporan #${revokeTarget.id} di smart contract.`),
      });
    } finally {
      setRevokingId(null);
    }
  };

  const handleSearchChange = (value: string) => {
    setSearchTerm(value);
    setOffset(0);
  };

  const handleStatusChange = (value: string) => {
    setStatusFilter(value);
    setOffset(0);
  };

  const openRevoke = (tx: ExplorerTransaction) => {
    setRevokeTarget(tx);
    setRevokeReason('');
  };

  const closeRevoke = () => {
    setRevokeTarget(null);
    setRevokeReason('');
  };

  return {
    searchTerm,
    statusFilter,
    limit,
    offset,
    copiedHash,
    selectedDetail,
    detailLoading,
    detailError,
    reconcilingId,
    reconcileMsg,
    revokeTarget,
    revokeReason,
    revokingId,
    drawerTxId,
    list: transactionsQuery.data?.items ?? [],
    totalCount: transactionsQuery.data?.total ?? 0,
    isLoading: transactionsQuery.isLoading,
    isError: transactionsQuery.isError,
    batchPending: batchReconcileMutation.isPending,
    refetch: () => void transactionsQuery.refetch(),
    triggerBatchReconcile: () => batchReconcileMutation.mutate(),
    setLimit,
    setOffset,
    setSelectedDetail,
    setRevokeReason,
    setDrawerTxId,
    handleSearchChange,
    handleStatusChange,
    handleCopy,
    verifyItem,
    retryOnChain,
    openRevoke,
    closeRevoke,
    submitRevoke,
  };
}
