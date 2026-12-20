import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { INDONESIA_REGIONS } from '../utils/regions';
import {
  draftsPath,
  type DistributionDraft,
  type DraftKey,
} from '../components/DistributionDrafts';
import apiClient from '../utils/api';
import {
  ALLOWED_FILE_TYPES,
  CATEGORIES,
  MAX_FILE_MB,
  buildDistributionFormData,
  editedMustahikId,
  nameLengthError,
  emptyAllocations,
  extractDistributionError,
  validateDistributionInput,
  type AllocationDraft,
  type CampaignOption,
  type FieldErrors,
  type MustahikOption,
  type SubmitResult,
} from '../components/distribution/distributionFormUtils';

export {
  CATEGORIES,
  MAX_FILE_MB,
  ALLOWED_FILE_TYPES,
  groupThousands,
} from '../components/distribution/distributionFormUtils';
export type {
  AllocationDraft,
  CampaignOption,
  FieldErrors,
  MustahikOption,
  SubmitResult,
} from '../components/distribution/distributionFormUtils';

/** Manages private distribution drafts, validation, multipart proof upload, and finalization. */
export function useDistributionForm() {
  const [amountDigits, setAmountDigits] = useState('');
  const [donorName, setDonorName] = useState('');
  const [mustahikId, setMustahikId] = useState<string>('');
  const [campaignId, setCampaignId] = useState<string>('');
  const [recipientName, setRecipientName] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [multiRegion, setMultiRegion] = useState(false);
  const [allocations, setAllocations] = useState<AllocationDraft[]>(emptyAllocations);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [current, setCurrent] = useState<DraftKey>();
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const queryClient = useQueryClient();

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const mustahikQuery = useQuery<MustahikOption[]>({
    queryKey: ['verified-mustahik-options'],
    queryFn: async () => {
      const { data } = await apiClient.get<MustahikOption[]>('/mustahik', {
        params: { status: 'VERIFIED' },
      });
      return Array.isArray(data) ? data : [];
    },
  });

  const campaignsQuery = useQuery<CampaignOption[]>({
    queryKey: ['campaign-options'],
    queryFn: async () => {
      const { data } = await apiClient.get<CampaignOption[]>('/campaigns');
      return Array.isArray(data) ? data : [];
    },
  });

  const clearFieldError = (key: keyof FieldErrors) => {
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const handleSelectMustahik = (selectedId: string) => {
    setMustahikId(selectedId);
    if (!selectedId) return;
    const found = (mustahikQuery.data ?? []).find((m) => String(m.id) === selectedId);
    if (!found) return;
    setRecipientName(found.full_name);
    clearFieldError('recipient_name');
    const parts = found.region.split(',').map((s) => s.trim());
    if (parts.length >= 2 && parts[0] in INDONESIA_REGIONS) {
      setProvince(parts[0]);
      setCity(parts[1]);
      clearFieldError('region');
    }
  };

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    clearFieldError('proof_file');
    setFile(null);
    setPreviewUrl(null);
  };

  const handleAmountChange = (val: string) => {
    setAmountDigits(val.replace(/\D/g, '').slice(0, 15));
    clearFieldError('amount');
  };

  const handleRecipientChange = (val: string) => {
    setMustahikId(editedMustahikId(mustahikId, recipientName, val));
    setRecipientName(val);
    clearFieldError('recipient_name');
  };

  const handleProvinceChange = (val: string) => {
    setProvince(val);
    setCity('');
    clearFieldError('region');
  };

  const handleCityChange = (val: string) => {
    setCity(val);
    clearFieldError('region');
  };

  const toggleMultiRegion = () => {
    setMultiRegion((prev) => !prev);
    setFieldErrors((prev) => ({ ...prev, region: undefined, allocations: undefined }));
  };

  const handleFileChange = (selected: File | null) => {
    clearFieldError('proof_file');
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (!selected) {
      setFile(null);
      return;
    }
    if (!ALLOWED_FILE_TYPES.includes(selected.type)) {
      setFile(null);
      setFieldErrors((prev) => ({ ...prev, proof_file: 'Bukti harus berupa JPG, PNG, atau PDF.' }));
      return;
    }
    if (selected.size === 0 || selected.size > MAX_FILE_MB * 1024 * 1024) {
      setFile(null);
      const message =
        selected.size === 0 ? 'Berkas kosong.' : `Ukuran berkas maksimal ${MAX_FILE_MB} MB.`;
      setFieldErrors((prev) => ({ ...prev, proof_file: message }));
      return;
    }
    setFile(selected);
    if (selected.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(selected));
    }
  };

  const loadDraft = (draft?: DistributionDraft) => {
    const values = draft?.fields;
    setCurrent(draft ? { id: draft.id, version: draft.version } : undefined);
    setAmountDigits(values?.amountDigits ?? '');
    setDonorName(values?.donorName ?? '');
    setMustahikId(values?.mustahikId ?? '');
    setCampaignId(values?.campaignId ?? '');
    setRecipientName(values?.recipientName ?? '');
    setCategory(values?.category ?? CATEGORIES[0]);
    setProvince(values?.province ?? '');
    setCity(values?.city ?? '');
    setMultiRegion(values?.multiRegion ?? false);
    setAllocations(values?.allocations ?? emptyAllocations());
    clearFile();
    setFieldErrors({});
    setResult(null);
    setNotice('');
    setErrorMessage('');
  };

  const selectDraft = (draft?: DistributionDraft) => {
    const hasInput =
      current || amountDigits || recipientName || donorName || province || campaignId || multiRegion || file;
    if (
      hasInput &&
      !window.confirm('Ganti isian formulir? Perubahan yang belum disimpan dan pilihan berkas akan hilang.')
    ) {
      return;
    }
    loadDraft(draft);
  };

  const submit = async (draftOnly: boolean) => {
    if (loading) return;
    const fields = {
      amountDigits, donorName, recipientName, mustahikId, campaignId,
      category, province, city, multiRegion, allocations,
    };
    const nameError = nameLengthError(fields);
    if (nameError) {
      setNotice('');
      setErrorMessage(nameError);
      return;
    }
    let isValid = false;
    if (!draftOnly && file) {
      const errors = validateDistributionInput(fields, fieldErrors.proof_file);
      setFieldErrors(errors);
      isValid = Object.keys(errors).length === 0;
    }
    const finalize = !draftOnly && Boolean(file) && isValid;
    if (
      finalize &&
      !window.confirm(
        'Finalisasi laporan? Data, alokasi, dan bukti akan dikunci. Setelah tercatat, hanya Admin yang dapat mencabut laporan.',
      )
    ) {
      return;
    }
    setErrorMessage('');
    setNotice('');
    setResult(null);
    setLoading(true);
    try {
      const { data: draft } = await apiClient.post<DraftKey>(draftsPath, { current, fields });
      setCurrent(draft);
      if (!finalize || !file) {
        setNotice(`Draf #${draft.id} tersimpan tanpa lampiran. Lengkapi isian dan pilih bukti saat finalisasi.`);
        return;
      }
      const response = await apiClient.postForm<SubmitResult>(
        '/transactions',
        buildDistributionFormData(fields, draft, file),
      );
      loadDraft();
      setResult(response.data);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      setErrorMessage(extractDistributionError(err));
    } finally {
      void queryClient.invalidateQueries({ queryKey: [draftsPath] });
      setLoading(false);
    }
  };

  const stageStep = result
    ? result.blockchain_status === 'CONFIRMED' ? 4 : 2
    : current || loading ? 1 : 0;

  return {
    amountDigits, donorName, mustahikId, campaignId, recipientName, category,
    province, city, multiRegion, allocations, file, previewUrl, current,
    notice, loading, fieldErrors, result, errorMessage, stageStep,
    mustahikOptions: mustahikQuery.data ?? [],
    campaignOptions: campaignsQuery.data ?? [],
    setDonorName, setCampaignId, setCategory, setAllocations, setNotice,
    handleAmountChange, handleSelectMustahik, handleRecipientChange,
    handleProvinceChange, handleCityChange, toggleMultiRegion,
    handleFileChange, clearFile, selectDraft, submit,
  };
}
