import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileText,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { INDONESIA_REGIONS } from '../utils/regions';
import DistributionDrafts, {
  draftsPath, type DistributionDraft, type DraftKey,
} from '../components/DistributionDrafts';
import apiClient from '../utils/api';
import { formatIDR, shortHash } from '../utils/format';
import { Badge, Button, Card, JourneyTracker, ON_CHAIN_NOTE, SectionHeader } from '../components/ui';

const CATEGORIES = ['Konsumsi', 'Kesehatan', 'Pendidikan', 'Modal Usaha'] as const;
const MAX_FILE_MB = 5;
const ALLOWED_FILE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

interface FieldErrors {
  amount?: string;
  recipient_name?: string;
  region?: string;
  allocations?: string;
  proof_file?: string;
}

interface AllocationDraft {
  province: string;
  city: string;
  amountDigits: string;
}

interface MustahikOption {
  id: number;
  full_name: string;
  category_asnaf: string;
  region: string;
}

interface CampaignOption {
  id: number;
  title: string;
  status: string;
}

interface SubmitResult {
  id: number;
  proof_attached: boolean;
  audit_hash: string;
  tx_hash: string | null;
  blockchain_status: string;
}

const groupThousands = (digits: string): string => {
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
};

const NewDistributionRecord = () => {
  const [amountDigits, setAmountDigits] = useState('');
  const [donorName, setDonorName] = useState('');
  const [mustahikId, setMustahikId] = useState<string>('');
  const [campaignId, setCampaignId] = useState<string>('');
  const [recipientName, setRecipientName] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [multiRegion, setMultiRegion] = useState(false);
  const [allocations, setAllocations] = useState<AllocationDraft[]>([
    { province: '', city: '', amountDigits: '' },
    { province: '', city: '', amountDigits: '' },
  ]);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState<DraftKey>();
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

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

  const handleSelectMustahik = (selectedId: string) => {
    setMustahikId(selectedId);
    if (!selectedId) return;
    const found = (mustahikQuery.data ?? []).find((m) => String(m.id) === selectedId);
    if (found) {
      setRecipientName(found.full_name);
      setFieldErrors((prev) => ({ ...prev, recipient_name: undefined }));
      const parts = found.region.split(',').map((s) => s.trim());
      if (parts.length >= 2 && parts[0] in INDONESIA_REGIONS) {
        setProvince(parts[0]);
        setCity(parts[1]);
        setFieldErrors((prev) => ({ ...prev, region: undefined }));
      }
    }
  };

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFieldErrors((prev) => ({ ...prev, proof_file: undefined }));
    setFile(null);
    setPreviewUrl(null);
  };

  const handleAmountChange = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 15);
    setAmountDigits(digits);
    setFieldErrors((prev) => ({ ...prev, amount: undefined }));
  };

  const handleFileChange = (selected: File | null) => {
    setFieldErrors((prev) => ({ ...prev, proof_file: undefined }));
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
      const message = selected.size === 0 ? 'Berkas kosong.' : `Ukuran berkas maksimal ${MAX_FILE_MB} MB.`;
      setFieldErrors((prev) => ({ ...prev, proof_file: message }));
      return;
    }
    setFile(selected);
    if (selected.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(selected));
    }
  };

  const validate = (): boolean => {
    const errors: FieldErrors = {};
    if (fieldErrors.proof_file) errors.proof_file = fieldErrors.proof_file;
    const amount = Number(amountDigits);
    if (!amountDigits || Number.isNaN(amount) || amount <= 0) {
      errors.amount = 'Nominal harus lebih besar dari 0.';
    }
    if (recipientName.trim().length < 3) {
      errors.recipient_name = 'Nama penerima minimal 3 karakter.';
    }
    if (multiRegion) {
      const validRows = allocations.filter(
        (a) => a.province && a.city && Number(a.amountDigits) > 0,
      );
      if (validRows.length < 2 || validRows.length !== allocations.length) {
        errors.allocations = 'Lengkapi semua wilayah dan nominalnya. Minimal dua wilayah.';
      } else {
        const sum = validRows.reduce((s, a) => s + Number(a.amountDigits), 0);
        if (Math.abs(sum - amount) > 0.01) {
          errors.allocations = `Total alokasi wilayah (${formatIDR(sum)}) harus sama dengan nominal distribusi (${formatIDR(amount)}).`;
        }
      }
    } else if (!province || !city) {
      errors.region = 'Provinsi dan kota/kabupaten wajib dipilih.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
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
    setAllocations(values?.allocations ?? Array.from({ length: 2 }, () => ({ province: '', city: '', amountDigits: '' })));
    clearFile();
    setFieldErrors({});
    setResult(null);
    setNotice('');
    setErrorMessage('');
  };

  const selectDraft = (draft?: DistributionDraft) => {
    const hasInput = current || amountDigits || recipientName || donorName || province || campaignId || multiRegion || file;
    if (hasInput && !window.confirm('Ganti isian formulir? Perubahan yang belum disimpan dan pilihan berkas akan hilang.')) return;
    loadDraft(draft);
  };

  const buildReport = (draft: DraftKey, attachment: File) => {
    const data = new FormData();
    data.append('amount', amountDigits);
    data.append('donor_name', donorName.trim());
    data.append('recipient_name', recipientName.trim());
    data.append('category', category);
    if (campaignId) data.append('campaign_id', campaignId);
    if (mustahikId) data.append('mustahik_id', mustahikId);

    if (multiRegion) {
      const validRows = allocations.filter((a) => a.province && a.city && Number(a.amountDigits) > 0);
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
      data.append('region', `${province}, ${city}`);
    }
    data.append('draft_id', String(draft.id));
    data.append('draft_version', String(draft.version));
    data.append('proof_expected', '1');
    data.append('proof_file', attachment);
    return data;
  };

  const submit = async (draftOnly: boolean) => {
    if (loading) return;
    const finalize = !draftOnly && file && validate();
    if (finalize && !window.confirm('Finalisasi laporan? Data, alokasi, dan bukti akan dikunci. Setelah tercatat, hanya Admin yang dapat mencabut laporan.')) return;
    setErrorMessage('');
    setNotice('');
    setResult(null);
    setLoading(true);
    try {
      const fields = { amountDigits, donorName, recipientName, mustahikId, campaignId,
        category, province, city, multiRegion, allocations };
      const { data: draft } = await apiClient.post<DraftKey>(draftsPath, { current, fields });
      setCurrent(draft);
      if (!finalize || !file) {
        setNotice(`Draf #${draft.id} tersimpan tanpa lampiran. Lengkapi isian dan pilih bukti saat finalisasi.`);
        return;
      }
      const response = await apiClient.postForm<SubmitResult>('/transactions', buildReport(draft, file));
      loadDraft();
      setResult(response.data);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { error?: string; details?: unknown } } };
      const details = e2.response?.data?.details;
      if (Array.isArray(details)) {
        const msgs = details
          .map((d: { path?: string[]; message?: string }) => `${(d.path || []).join('.')}: ${d.message}`)
          .join('; ');
        setErrorMessage(msgs || 'Validasi backend menolak data.');
      } else {
        setErrorMessage(e2.response?.data?.error || 'Koneksi terputus. Periksa draf dan riwayat sebelum mencoba lagi.');
      }
    } finally {
      void queryClient.invalidateQueries({ queryKey: [draftsPath] });
      setLoading(false);
    }
  };

  const stageStep = result
    ? result.blockchain_status === 'CONFIRMED'
      ? 4
      : 2
    : current || loading ? 1 : 0;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <SectionHeader
        title="Catat Distribusi Zakat"
        subtitle="Simpan isian sebagai draf atau lengkapi bukti untuk finalisasi dan pencatatan hash."
      />

      <Card>
        <div className="[&_ol]:grid [&_ol]:grid-cols-2 sm:[&_ol]:flex">
          <JourneyTracker
            currentStep={stageStep}
            steps={['Isian', 'Draf & bukti', 'Finalisasi', 'Tercatat']}
          />
        </div>
      </Card>

      <DistributionDrafts activeId={current?.id} busy={loading} onSelect={selectDraft} />

      {result && (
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
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-800 text-xs sm:text-sm flex items-start gap-2.5 font-medium"
        >
          <AlertCircle size={18} className="shrink-0 mt-0.5 text-danger" />
          <span>{errorMessage}</span>
        </div>
      )}

      <Card>
        <form onChange={() => setNotice('')} onSubmit={e => { e.preventDefault(); void submit(false); }} noValidate>
          <fieldset disabled={loading} className="min-w-0 space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <FileText size={18} className="text-primary" />
            <h2 className="text-base font-bold text-forest-dark">{current ? `Ubah draf #${current.id}` : 'Formulir Penyaluran'}</h2>
          </div>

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
                onChange={(e) => handleAmountChange(e.target.value)}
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
                <p className="text-xs text-primary font-bold tabular-nums">{formatIDR(Number(amountDigits))}</p>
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
                onChange={(e) => handleSelectMustahik(e.target.value)}
                className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25"
              >
                <option value="">Ketik manual / pilih mustahik…</option>
                {(mustahikQuery.data ?? []).map((m) => (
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
                onChange={(e) => setCampaignId(e.target.value)}
                className="w-full min-h-[44px] rounded-[10px] bg-white border border-slate-300 px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25"
              >
                <option value="">Pool Zakat Umum</option>
                {(campaignsQuery.data ?? []).map((c) => (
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
              onChange={(e) => {
                setRecipientName(e.target.value);
                setFieldErrors((prev) => ({ ...prev, recipient_name: undefined }));
              }}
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
              onChange={(e) => setDonorName(e.target.value)}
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
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-cream/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs uppercase tracking-wider text-slateText font-semibold">
                Wilayah Distribusi <span className="text-danger">*</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setMultiRegion((prev) => !prev);
                  setFieldErrors((prev) => ({ ...prev, region: undefined, allocations: undefined }));
                }}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {multiRegion ? 'Gunakan 1 Wilayah Saja' : '+ Bagi ke Beberapa Wilayah (Multi-Daerah)'}
              </button>
            </div>

            {!multiRegion ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="province" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
                    Provinsi <span className="text-danger">*</span>
                  </label>
                  <select
                    id="province"
                    className={`w-full min-h-[44px] rounded-[10px] bg-white border px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 cursor-pointer ${
                      fieldErrors.region ? 'border-danger' : 'border-slate-300'
                    }`}
                    value={province}
                    onChange={(e) => {
                      setProvince(e.target.value);
                      setCity('');
                      setFieldErrors((prev) => ({ ...prev, region: undefined }));
                    }}
                  >
                    <option value="">Pilih Provinsi</option>
                    {Object.keys(INDONESIA_REGIONS).map((reg) => (
                      <option key={reg} value={reg}>{reg}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="city" className="block text-xs uppercase tracking-wider text-slateText font-semibold mb-1.5">
                    Kota / Kabupaten <span className="text-danger">*</span>
                  </label>
                  <select
                    id="city"
                    className={`w-full min-h-[44px] rounded-[10px] bg-white border px-3.5 py-2.5 text-sm text-forest-dark outline-none focus:ring-2 focus:ring-primary/25 cursor-pointer disabled:bg-slate-100 ${
                      fieldErrors.region ? 'border-danger' : 'border-slate-300'
                    }`}
                    value={city}
                    onChange={(e) => {
                      setCity(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, region: undefined }));
                    }}
                    disabled={!province}
                  >
                    <option value="">Pilih Kota / Kabupaten</option>
                    {province &&
                      INDONESIA_REGIONS[province as keyof typeof INDONESIA_REGIONS]?.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {allocations.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-white p-3 rounded-xl border border-slate-200">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Provinsi #{idx + 1}</label>
                      <select
                        value={item.province}
                        onChange={(e) => {
                          const next = [...allocations];
                          next[idx] = { ...item, province: e.target.value, city: '' };
                          setAllocations(next);
                        }}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-forest-dark"
                      >
                        <option value="">Pilih Provinsi</option>
                        {Object.keys(INDONESIA_REGIONS).map((reg) => (
                          <option key={reg} value={reg}>{reg}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Kota / Kab</label>
                      <select
                        disabled={!item.province}
                        value={item.city}
                        onChange={(e) => {
                          const next = [...allocations];
                          next[idx] = { ...item, city: e.target.value };
                          setAllocations(next);
                        }}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-forest-dark disabled:bg-slate-100"
                      >
                        <option value="">Pilih Kota</option>
                        {item.province &&
                          INDONESIA_REGIONS[item.province as keyof typeof INDONESIA_REGIONS]?.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Nominal (Rp)</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="0"
                        value={groupThousands(item.amountDigits)}
                        onChange={(e) => {
                          const next = [...allocations];
                          next[idx] = { ...item, amountDigits: e.target.value.replace(/\D/g, '').slice(0, 15) };
                          setAllocations(next);
                        }}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold text-forest-dark"
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {allocations.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setAllocations(allocations.filter((_, i) => i !== idx))}
                          className="p-2 text-slate-400 hover:text-danger rounded-lg"
                          aria-label="Hapus baris wilayah"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    disabled={allocations.length >= 20}
                    onClick={() => setAllocations([...allocations, { province: '', city: '', amountDigits: '' }])}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    <Plus size={13} /> Tambah Wilayah
                  </button>
                  <span className="font-mono text-slate-600 tabular-nums">
                    Teralokasi:{' '}
                    <strong className="text-forest-dark">
                      {formatIDR(allocations.reduce((s, a) => s + Number(a.amountDigits || 0), 0))}
                    </strong>
                    {amountDigits ? ` / ${formatIDR(Number(amountDigits))}` : ''}
                  </span>
                </div>
              </div>
            )}

            {fieldErrors.region && <p className="text-xs text-danger font-medium">{fieldErrors.region}</p>}
            {fieldErrors.allocations && <p className="text-xs text-danger font-medium">{fieldErrors.allocations}</p>}
          </div>

          <div className="space-y-2">
            <label className="block text-xs uppercase tracking-wider text-slateText font-semibold">
              Bukti wajib saat finalisasi (JPG, PNG, PDF — maks. {MAX_FILE_MB} MB)
            </label>

            {!file ? (
              <div
                className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors cursor-pointer bg-cream hover:bg-mint/40 ${
                  fieldErrors.proof_file ? 'border-danger' : 'border-slate-300 hover:border-primary'
                }`}
                onClick={() => document.getElementById('file-upload')?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') document.getElementById('file-upload')?.click();
                }}
              >
                <input
                  id="file-upload"
                  type="file"
                  className="hidden"
                  accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    if (selected) handleFileChange(selected);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-col items-center gap-2 text-slate-600">
                  <Upload className="text-primary" size={26} />
                  <span className="text-xs sm:text-sm font-semibold text-forest-dark">
                    Klik untuk mengunggah foto atau dokumen bukti
                  </span>
                  <span className="text-xs text-slate-500">JPG, PNG, atau PDF (maks. {MAX_FILE_MB} MB)</span>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-cream border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 size={18} className="text-primary shrink-0" />
                    <span className="text-xs font-bold text-forest-dark truncate">{file.name}</span>
                    <span className="text-xs text-slate-500 font-mono shrink-0">
                      ({(file.size / 1024).toFixed(0)} KB)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={clearFile}
                    className="text-slate-500 hover:text-danger p-1 rounded-lg"
                    title="Hapus file"
                  >
                    <X size={16} />
                  </button>
                </div>

                {previewUrl && (
                  <div className="rounded-xl overflow-hidden border border-slate-200 bg-white max-h-48 flex justify-center">
                    <img src={previewUrl} alt="Pratinjau bukti penyaluran" className="object-contain max-h-48" />
                  </div>
                )}

                {!previewUrl && file.type === 'application/pdf' && (
                  <div className="p-3 bg-white rounded-xl border border-slate-200 flex items-center gap-2 text-xs text-forest-dark font-medium">
                    <Eye size={16} className="text-primary" />
                    <span>Dokumen PDF terlampir siap diverifikasi oleh auditor.</span>
                  </div>
                )}
              </div>
            )}
            {fieldErrors.proof_file && (
              <div role="alert" className="text-xs text-danger font-medium">
                {fieldErrors.proof_file} Pilih berkas lain atau{' '}
                <button type="button" className="underline" onClick={clearFile}>batalkan pilihan</button>.
              </div>
            )}
          </div>

          {amountDigits && recipientName && (multiRegion ? allocations.some((a) => a.province && a.city) : Boolean(province && city)) && (
            <div className="p-4 rounded-xl bg-mint/60 border border-primary/20 space-y-2 text-xs">
              <p className="font-bold uppercase tracking-wider text-forest text-[11px]">Ringkasan Sebelum Simpan</p>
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
                    {multiRegion
                      ? `${allocations.filter((a) => a.province && a.city && Number(a.amountDigits) > 0).length} wilayah alokasi`
                      : `${city}, ${province}`}
                  </span>
                </div>
              </div>
            </div>
          )}

          <p className="text-xs text-slate-600">
            Bukti hanya diunggah saat finalisasi. Data dan bukti langsung dikunci, termasuk selama menunggu blockchain.
          </p>
          {notice && <p role="status" className="rounded-xl bg-mint p-3 text-sm text-forest-dark">{notice}</p>}
          {errorMessage && <p className="text-sm text-danger">{errorMessage}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            {file && (
              <Button type="button" variant="secondary" onClick={() => void submit(true)}>Simpan draf</Button>
            )}
            <Button type="submit" variant="primary" size="lg" loading={loading} className="flex-1">
              <Send size={16} /> {file ? 'Finalisasi laporan' : 'Simpan draf'}
            </Button>
          </div>
          </fieldset>
        </form>
      </Card>
    </div>
  );
};

export default NewDistributionRecord;
