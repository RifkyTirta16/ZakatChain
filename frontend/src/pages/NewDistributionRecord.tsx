import { AlertCircle, FileText, Send } from 'lucide-react';
import DistributionDrafts from '../components/DistributionDrafts';
import { Button, Card, JourneyTracker, SectionHeader } from '../components/ui';
import { useDistributionForm } from '../hooks/useDistributionForm';
import { DistributionBasicFields } from '../components/distribution/DistributionBasicFields';
import { DistributionRegionSection } from '../components/distribution/DistributionRegionSection';
import { DistributionProofUploader } from '../components/distribution/DistributionProofUploader';
import {
  DistributionResultCard,
  DistributionSummaryBox,
} from '../components/distribution/DistributionResultBanner';

const NewDistributionRecord = () => {
  const form = useDistributionForm();

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <SectionHeader
        title="Catat Distribusi Zakat"
        subtitle="Simpan isian sebagai draf atau lengkapi bukti untuk finalisasi dan pencatatan hash."
      />

      <Card>
        <div className="[&_ol]:grid [&_ol]:grid-cols-2 sm:[&_ol]:flex">
          <JourneyTracker
            currentStep={form.stageStep}
            steps={['Isian', 'Draf & bukti', 'Finalisasi', 'Tercatat']}
          />
        </div>
      </Card>

      <DistributionDrafts
        activeId={form.current?.id}
        busy={form.loading}
        onSelect={form.selectDraft}
      />

      {form.result && <DistributionResultCard result={form.result} />}

      {form.errorMessage && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-800 text-xs sm:text-sm flex items-start gap-2.5 font-medium"
        >
          <AlertCircle size={18} className="shrink-0 mt-0.5 text-danger" />
          <span>{form.errorMessage}</span>
        </div>
      )}

      <Card>
        <form
          onChange={() => form.setNotice('')}
          onSubmit={(e) => {
            e.preventDefault();
            void form.submit(false);
          }}
          noValidate
        >
          <fieldset disabled={form.loading} className="min-w-0 space-y-5">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <FileText size={18} className="text-primary" />
              <h2 className="text-base font-bold text-forest-dark">
                {form.current ? `Ubah draf #${form.current.id}` : 'Formulir Penyaluran'}
              </h2>
            </div>

            <DistributionBasicFields
              amountDigits={form.amountDigits}
              mustahikId={form.mustahikId}
              campaignId={form.campaignId}
              recipientName={form.recipientName}
              donorName={form.donorName}
              category={form.category}
              mustahikOptions={form.mustahikOptions}
              campaignOptions={form.campaignOptions}
              fieldErrors={form.fieldErrors}
              onAmountChange={form.handleAmountChange}
              onSelectMustahik={form.handleSelectMustahik}
              onCampaignChange={form.setCampaignId}
              onRecipientChange={form.handleRecipientChange}
              onDonorChange={form.setDonorName}
              onCategoryChange={form.setCategory}
            />

            <DistributionRegionSection
              province={form.province}
              city={form.city}
              multiRegion={form.multiRegion}
              allocations={form.allocations}
              amountDigits={form.amountDigits}
              regionError={form.fieldErrors.region}
              allocationsError={form.fieldErrors.allocations}
              onProvinceChange={form.handleProvinceChange}
              onCityChange={form.handleCityChange}
              onToggleMultiRegion={form.toggleMultiRegion}
              onAllocationsChange={form.setAllocations}
            />

            <DistributionProofUploader
              file={form.file}
              previewUrl={form.previewUrl}
              error={form.fieldErrors.proof_file}
              onSelectFile={form.handleFileChange}
              onClearFile={form.clearFile}
            />

            <DistributionSummaryBox
              amountDigits={form.amountDigits}
              recipientName={form.recipientName}
              category={form.category}
              province={form.province}
              city={form.city}
              multiRegion={form.multiRegion}
              allocations={form.allocations}
            />

            <p className="text-xs text-slate-600">
              Bukti hanya diunggah saat finalisasi. Data dan bukti langsung dikunci, termasuk selama
              menunggu blockchain.
            </p>
            {form.notice && (
              <p role="status" className="rounded-xl bg-mint p-3 text-sm text-forest-dark">
                {form.notice}
              </p>
            )}
            {form.errorMessage && <p className="text-sm text-danger">{form.errorMessage}</p>}
            <div className="flex flex-col gap-2 sm:flex-row">
              {form.file && (
                <Button type="button" variant="secondary" onClick={() => void form.submit(true)}>
                  Simpan draf
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={form.loading}
                className="flex-1"
              >
                <Send size={16} /> {form.file ? 'Finalisasi laporan' : 'Simpan draf'}
              </Button>
            </div>
          </fieldset>
        </form>
      </Card>
    </div>
  );
};

export default NewDistributionRecord;
