import { CheckCircle2, Eye, Upload, X } from 'lucide-react';
import { MAX_FILE_MB } from '../../hooks/useDistributionForm';

interface DistributionProofUploaderProps {
  file: File | null;
  previewUrl: string | null;
  error?: string;
  onSelectFile: (file: File | null) => void;
  onClearFile: () => void;
}

/** Proof attachment dropzone (JPG/PNG/PDF up to 5 MB) with image/PDF preview and clear control. */
export const DistributionProofUploader = ({
  file,
  previewUrl,
  error,
  onSelectFile,
  onClearFile,
}: DistributionProofUploaderProps) => (
  <div className="space-y-2">
    <label className="block text-xs uppercase tracking-wider text-slateText font-semibold">
      Bukti wajib saat finalisasi (JPG, PNG, PDF — maks. {MAX_FILE_MB} MB)
    </label>

    {!file ? (
      <div
        className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors cursor-pointer bg-cream hover:bg-mint/40 ${
          error ? 'border-danger' : 'border-slate-300 hover:border-primary'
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
            if (selected) onSelectFile(selected);
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center gap-2 text-slate-600">
          <Upload className="text-primary" size={26} />
          <span className="text-xs sm:text-sm font-semibold text-forest-dark">
            Klik untuk mengunggah foto atau dokumen bukti
          </span>
          <span className="text-xs text-slate-500">
            JPG, PNG, atau PDF (maks. {MAX_FILE_MB} MB)
          </span>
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
            onClick={onClearFile}
            className="text-slate-500 hover:text-danger p-1 rounded-lg"
            title="Hapus file"
          >
            <X size={16} />
          </button>
        </div>

        {previewUrl && (
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-white max-h-48 flex justify-center">
            <img
              src={previewUrl}
              alt="Pratinjau bukti penyaluran"
              className="object-contain max-h-48"
            />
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

    {error && (
      <div role="alert" className="text-xs text-danger font-medium">
        {error} Pilih berkas lain atau{' '}
        <button type="button" className="underline" onClick={onClearFile}>
          batalkan pilihan
        </button>
        .
      </div>
    )}
  </div>
);
