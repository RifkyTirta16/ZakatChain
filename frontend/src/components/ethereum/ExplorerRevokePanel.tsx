import type { FormEvent } from 'react';
import { Ban } from 'lucide-react';
import { Button, Card } from '../ui';
import type { ExplorerTransaction } from '../../hooks/useExplorerActions';

interface ExplorerRevokePanelProps {
  target: ExplorerTransaction;
  reason: string;
  loading: boolean;
  onReasonChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: (e: FormEvent) => void;
}

/** Confirmation panel for irreversible sticky on-chain revocation via ZakatVerify.revokeReport(). */
export const ExplorerRevokePanel = ({
  target,
  reason,
  loading,
  onReasonChange,
  onCancel,
  onSubmit,
}: ExplorerRevokePanelProps) => (
  <Card className="border-red-200 bg-red-50/40 space-y-3">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-bold text-red-900 flex items-center gap-2">
        <Ban size={16} className="text-danger" /> Cabut (Revoke) Laporan #{target.id} di Smart
        Contract
      </h2>
      <button
        type="button"
        onClick={onCancel}
        className="text-xs font-semibold text-slate-600 hover:text-forest-dark"
      >
        Batal
      </button>
    </div>
    <p className="text-xs text-slate-700">
      Pemanggilan <code className="font-mono">ZakatVerify.revokeReport()</code> bersifat permanen
      (sticky) di blockchain dan tidak dapat dibatalkan.
    </p>
    <form onSubmit={onSubmit} className="flex flex-col sm:flex-row gap-2.5">
      <input
        type="text"
        value={reason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder="Alasan pencabutan (min. 5 karakter), mis. Dokumen ganda / tidak valid"
        className="flex-1 min-h-[40px] rounded-[10px] border border-slate-300 bg-white px-3 text-xs sm:text-sm text-forest-dark outline-none focus:ring-2 focus:ring-danger/25"
      />
      <Button type="submit" variant="danger" size="sm" loading={loading}>
        <Ban size={13} /> Konfirmasi Cabut On-Chain
      </Button>
    </form>
  </Card>
);
