import { useQuery } from '@tanstack/react-query';
import { FilePenLine } from 'lucide-react';
import apiClient from '../utils/api';
import { formatDateTime, formatIDR } from '../utils/format';
import { Button, Card } from './ui';

export interface DraftKey {
  id: number;
  version: number;
}

export interface DraftFields {
  amountDigits: string;
  recipientName: string;
  donorName: string;
  province: string;
  city: string;
  campaignId: string;
  mustahikId: string;
  category: string;
  multiRegion: boolean;
  allocations: { province: string; city: string; amountDigits: string }[];
}

export interface DistributionDraft extends DraftKey {
  updated_at: string;
  fields: DraftFields;
}

export const draftsPath = '/transactions/drafts';

interface Props {
  activeId?: number;
  busy: boolean;
  onSelect: (draft?: DistributionDraft) => void;
}

export default function DistributionDrafts({ activeId, busy, onSelect }: Props) {
  const query = useQuery({
    queryKey: [draftsPath],
    queryFn: async ({ signal }) => (await apiClient.get<DistributionDraft[]>(draftsPath, { signal })).data,
    staleTime: 0,
    gcTime: 0,
  });
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold text-forest-dark">
          <FilePenLine size={18} /> Draf saya {query.data && `(${query.data.length})`}
        </h2>
        {activeId && (
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onSelect()}>
            Laporan baru
          </Button>
        )}
      </div>
      <p className="text-xs text-slate-600">
        Hanya kamu yang bisa membuka draf ini. Isian disimpan tanpa lampiran dan belum dihitung sebagai penyaluran.
      </p>
      {query.isPending && <p role="status">Memuat draf…</p>}
      {query.isError && (
        <button type="button" className="text-sm text-danger underline" onClick={() => void query.refetch()}>
          Gagal memuat draf. Coba lagi
        </button>
      )}
      {query.data?.length === 0 && <p className="text-sm text-slate-500">Belum ada draf.</p>}
      <div className="max-h-52 space-y-2 overflow-y-auto">
        {query.data?.map(draft => (
          <button
            type="button" key={draft.id} onClick={() => onSelect(draft)} disabled={busy}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-left text-sm hover:bg-mint disabled:bg-cream"
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold">#{draft.id} · {draft.fields.recipientName || 'Penerima belum diisi'}</span>
              <span className="block text-xs text-slate-600">
                {draft.fields.amountDigits && formatIDR(Number(draft.fields.amountDigits))} · {formatDateTime(draft.updated_at)}
              </span>
            </span>
            <span className="shrink-0 font-semibold text-primary">{activeId === draft.id ? 'Muat ulang' : 'Lanjutkan'}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}
