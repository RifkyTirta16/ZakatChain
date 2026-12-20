import { formatIDR } from '../../utils/format';
import {
  CATEGORIES,
  groupThousands,
  type CampaignOption,
  type FieldErrors,
  type MustahikOption,
} from '../../hooks/useDistributionForm';

interface DistributionBasicFieldsProps {
  amountDigits: string;
  mustahikId: string;
  campaignId: string;
  recipientName: string;
  donorName: string;
  category: string;
  mustahikOptions: MustahikOption[];
  campaignOptions: CampaignOption[];
  fieldErrors: FieldErrors;
  onAmountChange: (val: string) => void;
  onSelectMustahik: (id: string) => void;
  onCampaignChange: (id: string) => void;
  onRecipientChange: (val: string) => void;
  onDonorChange: (val: string) => void;
  onCategoryChange: (val: string) => void;
}

/** Core distribution inputs: IDR amount, optional mustahik/campaign links, recipient, donor, and category. */
export const DistributionBasicFields = (props: DistributionBasicFieldsProps) => {
  const { amountDigits, mustahikId, campaignId, recipientName, donorName, category } = props;
  const { mustahikOptions, campaignOptions, fieldErrors } = props;

  return (
    <>
      <div>
        <label htmlFor="amount" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
          Nominal Distribusi (IDR) <span className="text-danger">*</span>
        </label>
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-sm">
            Rp
          </span>
          <input
            id="amount"
            type="text"
            inputMode="numeric"
            className={`w-full min-h-[44px] rounded-[10px] bg-white border py-2.5 pl-11 pr-4 text-sm text-forest-dark font-mono font-bold outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary ${
              fieldErrors.amount ? 'border-danger' : 'border-slate-300'
            }`}
            placeholder="0"
            value={groupThousands(amountDigits)}
            onChange={(e) => props.onAmountChange(e.target.value)}
            aria-invalid={Boolean(fieldErrors.amount)}
          />
        </div>
        <div className="flex justify-between items-center mt-1">
          {fieldErrors.amount ? (
            <p className="text-xs text-danger font-medium">{fieldErrors.amount}</p>
          ) : (
            <span />
          )}
          {amountDigits && (
            <p className="text-xs text-primary font-bold tabular-nums">
              {formatIDR(Number(amountDigits))}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="mustahik-select" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
            Pilih Mustahik Terverifikasi (Opsional)
          </label>
          <select
            id="mustahik-select"
            value={mustahikId}
            onChange={(e) => props.onSelectMustahik(e.target.value)}
            className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25"
          >
            <option value="">Ketik manual / pilih mustahik…</option>
            {mustahikOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name} ({m.category_asnaf} · {m.region})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="campaign-select" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
            Tautkan ke Program Zakat (Opsional)
          </label>
          <select
            id="campaign-select"
            value={campaignId}
            onChange={(e) => props.onCampaignChange(e.target.value)}
            className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25"
          >
            <option value="">Pool Zakat Umum</option>
            {campaignOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="recipient" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
          Nama Penerima Manfaat (Mustahik — Privat) <span className="text-danger">*</span>
        </label>
        <input
          id="recipient"
          type="text"
          className={`w-full min-h-[44px] rounded-[10px] bg-white border px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary ${
            fieldErrors.recipient_name ? 'border-danger' : 'border-slate-300'
          }`}
          placeholder="Nama lengkap mustahik (tidak dibuka ke publik)"
          value={recipientName}
          onChange={(e) => props.onRecipientChange(e.target.value)}
          aria-invalid={Boolean(fieldErrors.recipient_name)}
        />
        {fieldErrors.recipient_name && (
          <p className="text-xs text-danger font-medium mt-1">{fieldErrors.recipient_name}</p>
        )}
      </div>

      <div>
        <label htmlFor="donor" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
          Nama Muzakki / Sumber Dana (Opsional)
        </label>
        <input
          id="donor"
          type="text"
          className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary"
          placeholder="Contoh: Hamba Allah / Program Pangan"
          value={donorName}
          onChange={(e) => props.onDonorChange(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="category" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
          Kategori Penyaluran <span className="text-danger">*</span>
        </label>
        <select
          id="category"
          className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary cursor-pointer"
          value={category}
          onChange={(e) => props.onCategoryChange(e.target.value)}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
    </>
  );
};
