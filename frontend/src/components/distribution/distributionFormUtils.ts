import { formatIDR } from '../../utils/format';

export const CATEGORIES = ['Konsumsi', 'Kesehatan', 'Pendidikan', 'Modal Usaha'] as const;
const MAX_RUPIAH = 1_000_000_000_000;
const MAX_NAME = 200;

export const nameLengthError = (input: Pick<DistributionPayloadInput, 'recipientName' | 'donorName'>) => {
  if (input.recipientName.length > MAX_NAME) return 'Nama penerima maksimal 200 karakter.';
  if (input.donorName.length > MAX_NAME) return 'Nama donatur maksimal 200 karakter.';
};

export const editedMustahikId = (id: string, previous: string, next: string) =>
  previous.trim() === next.trim() ? id : '';

export const MAX_FILE_MB = 5;
export const ALLOWED_FILE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

export interface FieldErrors {
  amount?: string;
  recipient_name?: string;
  region?: string;
  allocations?: string;
  proof_file?: string;
}

export interface AllocationDraft {
  province: string;
  city: string;
  amountDigits: string;
}

export interface MustahikOption {
  id: number;
  full_name: string;
  category_asnaf: string;
  region: string;
}

export interface CampaignOption {
  id: number;
  title: string;
  status: string;
}

export interface SubmitResult {
  id: number;
  proof_attached: boolean;
  audit_hash: string;
  tx_hash: string | null;
  blockchain_status: string;
}

export interface DistributionPayloadInput {
  amountDigits: string;
  donorName: string;
  recipientName: string;
  mustahikId: string;
  campaignId: string;
  category: string;
  province: string;
  city: string;
  multiRegion: boolean;
  allocations: AllocationDraft[];
}

export const groupThousands = (digits: string): string =>
  digits ? Number(digits).toLocaleString('id-ID') : '';

export const emptyAllocations = (): AllocationDraft[] => [
  { province: '', city: '', amountDigits: '' },
  { province: '', city: '', amountDigits: '' },
];

export const validateDistributionInput = (
  input: DistributionPayloadInput,
  existingProofError?: string,
): FieldErrors => {
  const errors: FieldErrors = {};
  if (existingProofError) errors.proof_file = existingProofError;
  const amount = Number(input.amountDigits);
  if (!input.amountDigits || !Number.isSafeInteger(amount) || amount <= 0) {
    errors.amount = 'Nominal harus lebih besar dari 0.';
  } else if (amount > MAX_RUPIAH) {
    errors.amount = `Nominal maksimal ${formatIDR(MAX_RUPIAH)}.`;
  }
  if (input.recipientName.trim().length < 3) {
    errors.recipient_name = 'Nama penerima minimal 3 karakter.';
  }
  if (input.multiRegion) {
    const validRows = input.allocations.filter(
      (a) => a.province && a.city && Number(a.amountDigits) > 0,
    );
    if (validRows.length < 2 || validRows.length !== input.allocations.length) {
      errors.allocations = 'Lengkapi semua wilayah dan nominalnya. Minimal dua wilayah.';
    } else {
      const sum = validRows.reduce((s, a) => s + Number(a.amountDigits), 0);
      if (Math.abs(sum - amount) > 0.01) {
        errors.allocations = `Total alokasi wilayah (${formatIDR(sum)}) harus sama dengan nominal distribusi (${formatIDR(amount)}).`;
      }
    }
  } else if (!input.province || !input.city) {
    errors.region = 'Provinsi dan kota/kabupaten wajib dipilih.';
  }
  return errors;
};

export const buildDistributionFormData = (
  input: DistributionPayloadInput,
  draft: { id: number; version: number },
  attachment: File,
): FormData => {
  const data = new FormData();
  data.append('amount', input.amountDigits);
  data.append('donor_name', input.donorName.trim());
  data.append('recipient_name', input.recipientName.trim());
  data.append('category', input.category);
  if (input.campaignId) data.append('campaign_id', input.campaignId);
  if (input.mustahikId) data.append('mustahik_id', input.mustahikId);

  if (input.multiRegion) {
    const validRows = input.allocations.filter(
      (a) => a.province && a.city && Number(a.amountDigits) > 0,
    );
    data.append('region', `Multi-Wilayah (${validRows.length} daerah)`);
    data.append(
      'allocations',
      JSON.stringify(
        validRows.map((a) => ({
          region: `${a.province}, ${a.city}`,
          amount: Number(a.amountDigits),
        })),
      ),
    );
  } else {
    data.append('region', `${input.province}, ${input.city}`);
  }
  data.append('draft_id', String(draft.id));
  data.append('draft_version', String(draft.version));
  data.append('proof_expected', '1');
  data.append('proof_file', attachment);
  return data;
};

export const extractDistributionError = (err: unknown): string => {
  const e2 = err as { response?: { data?: { error?: string; details?: unknown } } };
  const details = e2.response?.data?.details;
  if (Array.isArray(details)) {
    const msgs = details
      .map((d: { path?: string[]; message?: string }) => `${(d.path || []).join('.')}: ${d.message}`)
      .join('; ');
    return msgs || 'Validasi backend menolak data.';
  }
  return (
    e2.response?.data?.error || 'Koneksi terputus. Periksa draf dan riwayat sebelum mencoba lagi.'
  );
};
