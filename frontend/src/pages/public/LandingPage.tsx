import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, ArrowUpRight, Calculator, ChevronDown, CircleCheck, FileCheck2,
  HandCoins, HeartHandshake, Layers3, Search, ShieldCheck, Wallet,
} from 'lucide-react';
import apiClient from '../../utils/api';
import { formatIDR, formatNumber, formatPercent } from '../../utils/format';
import { Card, ON_CHAIN_NOTE, Skeleton } from '../../components/ui';
import { usePublicTransparency } from '../../components/ethereum';

interface Campaign {
  id: number;
  title: string;
  description: string | null;
  target_amount: number;
  current_amount: number;
  status: string;
}

const container = 'mx-auto max-w-7xl px-5 sm:px-6 lg:px-8';
const textLink = 'inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:text-forest hover:underline';
const sectionTitle = 'text-2xl font-extrabold tracking-tight text-forest-dark sm:text-3xl';


function MosqueLandscape() {
  const arch = 'M90 456V245Q90 135 218 78Q278 52 310 14Q342 52 402 78Q530 135 530 245V456Z';
  return (
    <svg viewBox="0 0 620 470" aria-hidden="true" className="mx-auto w-full max-w-[540px] overflow-visible text-gold-light lg:max-w-none">
      <defs>
        <clipPath id="scene-arch"><path d={arch} /></clipPath>
        <linearGradient id="scene-sky" x2="0" y2="1">
          <stop className="text-forest" stopColor="currentColor" />
          <stop offset=".32" className="text-primary" stopColor="currentColor" />
          <stop offset=".61" stopColor="currentColor" />
          <stop offset=".75" className="text-cream" stopColor="currentColor" />
        </linearGradient>
        <linearGradient id="scene-dome">
          <stop className="text-forest" stopColor="currentColor" />
          <stop offset=".52" className="text-primary" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
        <path id="scene-star" d="M0 -9Q1 -1 7 0Q1 1 0 9Q-1 1 -7 0Q-1 -1 0 -9" fill="currentColor" />
        <g id="scene-tower">
          <path d="M-12 0L-9 -111L-16 -122H-8V-168L-12 -174H-7V-192L0 -211L7 -192V-174H12L8 -168V-122H16L9 -111L12 0Z" />
          <path d="M0 -219V-202M-13 -122H13M-10 -174H10" stroke="currentColor" strokeWidth="2" />
          <path d="M-3 -141V-159L0 -164L3 -159V-141Z" fill="currentColor" />
        </g>
        <g id="scene-dome-roof">
          <path d="M-60 0C-79 -49 -27 -58 0 -86C27 -58 79 -49 60 0Z" fill="url(#scene-dome)" />
          {[-1, 1].map(side => <path key={side} transform={`scale(${side} 1)`} d="M0 -86Q-56 -34 -38 0M0 -86Q-23 -35 -13 0" fill="none" stroke="currentColor" opacity=".55" />)}
          <path d="M0 -101V-86M-62 0H62" stroke="currentColor" strokeWidth="3" />
        </g>
        <path id="scene-window" d="M-8 0V-24Q-8 -33 0 -38Q8 -33 8 -24V0Z" fill="currentColor" />
        <path id="scene-tree" d="M0 0Q-24 -8 -13 -44L0 -93L13 -44Q24 -8 0 0" />
      </defs>
      {[1.12, 1.055, 1].map(scale => (
        <path key={scale} d={arch} fill="none" stroke="currentColor" opacity={scale === 1 ? .95 : .35}
          transform={`translate(310 229) scale(${scale}) translate(-310 -229)`} />
      ))}
      <g clipPath="url(#scene-arch)">
        <rect width="620" height="460" fill="url(#scene-sky)" />
        <circle cx="396" cy="175" r="69" className="fill-cream" />
        {[82, 94, 106].map(r => <circle key={r} cx="396" cy="175" r={r} className="stroke-cream/30" fill="none" />)}
        <path d="M60 206L137 226L198 207L292 254L369 240L481 192L546 178V392H60Z" className="fill-forest/30" />
        <path d="M54 237Q139 218 237 278T546 226V444H54Z" className="fill-forest/60" />
        <path d="M58 290Q124 251 283 303T557 260V464H58Z" className="fill-primary" />
        <g className="fill-forest">
          <use href="#scene-tower" transform="translate(170 341) scale(.73)" />
          <use href="#scene-tower" transform="translate(456 341) scale(.85)" />
          <use href="#scene-dome-roof" transform="translate(400 301) scale(.67)" />
          <path d="M109 350V317H245V277H448V351Z" />
        </g>
        <g className="fill-forest-dark">
          <use href="#scene-tower" transform="translate(212 336)" />
          <use href="#scene-tower" transform="translate(389 336) scale(.81)" />
          <use href="#scene-dome-roof" transform="translate(301 246)" />
          <path d="M301 150a10 10 0 1 1 7 -18a9 9 0 1 0 4 13q-3 5 -11 5" fill="currentColor" />
          <path d="M125 351V296H232V249H370V296H477V351Z" />
          {Array.from({ length: 7 }, (_, i) => <use key={i} href="#scene-window" transform={`translate(${247 + i * 18} 284) scale(.55)`} />)}
          {Array.from({ length: 13 }, (_, i) => <use key={i} href="#scene-window" transform={`translate(${145 + i * 26} 342) scale(${i === 6 ? 1.32 : .82})`} />)}
          {[103, 121, 482, 504, 518].map((x, i) => <use key={x} href="#scene-tree" transform={`translate(${x} 339) scale(${.7 + (i % 3) * .28})`} />)}
          <path d="M0 329Q110 321 268 337T620 310V470H0Z" />
        </g>
        <path d="M20 353Q194 308 420 371L620 399V472H20Z" className="fill-primary" />
        <path d="M72 374Q314 402 554 303V469H72Z" className="fill-forest" />
        <path d="M74 373Q314 401 554 302M74 390Q360 413 554 320M74 414Q339 431 569 337" fill="none" stroke="currentColor" opacity=".65" />
        <path d="M64 353Q308 369 568 447V490H64Z" className="fill-forest-dark" />
      </g>
      {[[40, 209], [116, 93], [183, 137], [486, 64], [571, 139], [602, 279], [270, 100], [33, 301]].map(([x, y]) =>
        <use key={x} href="#scene-star" x={x} y={y} />)}
      <path d="M230 168q10 -4 16 3q4 -10 15 -10M353 159q9 -1 13 5q4 -8 14 -8M389 138q6 -1 10 4q3 -6 10 -6" fill="none" className="stroke-forest-dark" strokeWidth="2" />
    </svg>
  );
}

function Hero() {
  return (
    <section aria-labelledby="welcome" className="relative isolate overflow-hidden bg-forest-dark text-white">
      <div aria-hidden className="absolute -right-20 top-1/4 h-2/3 w-1/2 rounded-full bg-primary/30 blur-3xl" />
      <div className={container + ' relative grid items-center gap-9 pt-11 sm:pt-14 lg:grid-cols-2 lg:gap-0 lg:pt-12'}>
        <div className="relative text-center lg:pb-28 lg:pt-5 lg:text-left">
          <div className="mb-5 flex items-center justify-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] text-gold-light lg:justify-start">
            <span className="h-px w-8 bg-gold" /> Zakat dalam Rupiah <span className="h-px w-8 bg-gold lg:hidden" />
          </div>
          <h1 id="welcome" className="text-[clamp(1.75rem,8.5vw,3.75rem)] font-extrabold leading-[1.12] tracking-[-0.045em] lg:text-[clamp(2.65rem,4.5vw,3.75rem)]">
            Zakat lebih mudah.<span className="block text-gold-light">Penyaluran terbuka.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-lg text-pretty text-base leading-7 text-white/80 sm:text-lg sm:leading-8 lg:mx-0">
            Hitung zakat dan bayar lewat QRIS. Simpan Bukti Setor Zakat Anda dan pantau laporan penyaluran kapan saja.
          </p>
          <div className="mt-7 flex flex-col justify-center gap-3 min-[440px]:flex-row lg:justify-start">
            <Link to="/donate" className="inline-flex min-h-[52px] items-center justify-center gap-3 rounded-lg bg-gold-light px-6 font-bold text-forest-dark transition-colors hover:bg-cream">
              Tunaikan Zakat <ArrowRight size={19} aria-hidden />
            </Link>
            <Link to="/calculator" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-lg border border-white/40 px-6 font-semibold transition-colors hover:bg-white/10">
              <Calculator size={18} aria-hidden /> Hitung Zakat
            </Link>
          </div>
        </div>
        <div className="mx-auto -mt-1 w-full max-w-[440px] self-end lg:mt-0 lg:max-w-none"><MosqueLandscape /></div>
      </div>
    </section>
  );
}

function FundSummary() {
  const query = usePublicTransparency();
  const kpis = query.data?.kpis;
  const metrics = kpis ? [
    { label: 'Donasi terkonfirmasi', value: formatIDR(kpis.totalDonations), Icon: Wallet },
    { label: 'Dana tersalurkan', value: formatIDR(kpis.totalDistributed), Icon: HandCoins },
    { label: 'Laporan terverifikasi', value: formatNumber(kpis.verifiedReports), Icon: FileCheck2 },
    { label: 'Program aktif', value: formatNumber(kpis.activeCampaigns), Icon: Layers3 },
  ] : [];
  const wideAmounts = metrics.slice(0, 2).some(metric => metric.value.length > 14);
  return (
    <section aria-label="Ringkasan dana" className="relative -mt-10 rounded-2xl border border-forest/10 bg-white px-4 pb-3 pt-5 shadow-elevated sm:px-7 sm:pb-4 sm:pt-7 lg:-mt-16">
      {query.isPending ? <div role="status" aria-label="Memuat ringkasan dana"><Skeleton lines={3} /></div> : query.isError ? (
        <Retry message="Ringkasan dana belum dapat dimuat." retry={() => void query.refetch()} />
      ) : !kpis ? <p>Belum ada ringkasan dana.</p> : (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-6 lg:grid-cols-[1.25fr_1.25fr_1.1fr_.8fr] lg:gap-0 lg:divide-x lg:divide-forest/10">
          {metrics.map(({ label, value, Icon }, index) => (
            <div key={label} className={`grid min-w-0 grid-rows-[auto_1fr] lg:px-4 lg:first:pl-0 lg:last:pr-0 xl:px-7 ${wideAmounts && index < 2 ? 'col-span-2 sm:col-span-1' : ''}`}>
              <dt className="flex items-center gap-2 text-xs font-medium text-slate-600 max-[359px]:min-h-8 sm:text-sm lg:text-xs xl:text-sm">
                <Icon className="hidden shrink-0 text-primary sm:block" size={18} aria-hidden /> {label}
              </dt>
              <dd className={`mt-2 font-display font-extrabold tabular-nums tracking-tight text-forest-dark [overflow-wrap:anywhere] ${value.length > 15 ? 'text-base sm:text-lg' : 'text-base sm:text-2xl'}`}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 border-t border-slate-100 pt-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {kpis && kpis.totalDonations > 0 && (
            <span>Rasio penyaluran <strong className="text-forest">{formatPercent(kpis.totalDistributed / kpis.totalDonations * 100)}</strong></span>
          )}
          <span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-primary" aria-hidden /> Identitas penerima tetap privat</span>
        </div>
        <Link to="/transparency" className={textLink}>Lihat laporan transparansi <ArrowUpRight size={16} aria-hidden /></Link>
      </div>
    </section>
  );
}

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-x-4 text-sm">{message}<button type="button" className={textLink} onClick={retry}>Coba lagi</button></div>;
}

function CheckReport() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  return (
    <section className="grid items-center gap-5 border-b border-forest/10 py-8 sm:py-10 lg:grid-cols-[2fr_3fr]">
      <div>
        <h2 className="text-xl font-bold text-forest-dark">Sudah menunaikan zakat?</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">Cek Bukti Setor Zakat (BSZ) atau laporan penyaluran.</p>
      </div>
      <form role="search" className="flex flex-wrap gap-2 sm:flex-nowrap" onSubmit={event => {
        event.preventDefault();
        if (query.trim()) navigate('/verify?query=' + encodeURIComponent(query.trim()));
      }}>
        <label className="flex min-h-12 min-w-0 flex-auto items-center gap-3 rounded-lg border border-slate-300 bg-white px-4 focus-within:ring-2 focus-within:ring-primary">
          <Search size={18} className="shrink-0 text-slate-500" aria-hidden />
          <input type="search" aria-label="Nomor BSZ, ID laporan, atau hash" placeholder="Nomor BSZ, ID laporan, atau hash" value={query}
            onChange={event => setQuery(event.target.value)} className="w-full min-w-0 text-sm outline-none" required />
        </label>
        <button disabled={!query.trim()} className="min-h-12 w-full shrink-0 rounded-lg bg-forest px-5 text-sm font-semibold text-white hover:bg-primary disabled:cursor-not-allowed disabled:opacity-80 sm:w-auto">Cek laporan</button>
      </form>
    </section>
  );
}

function Programs() {
  const query = useQuery<Campaign[]>({
    queryKey: ['public-campaigns'],
    queryFn: async () => {
      const { data } = await apiClient.get<Campaign[]>('/campaigns');
      if (!Array.isArray(data)) throw new Error('Daftar program tidak tersedia');
      return data;
    },
  });
  const programs = query.data?.filter(item => item.status === 'ACTIVE').slice(0, 3) ?? [];
  return (
    <section className="py-12">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4">
        <h2 className={sectionTitle}>Program penyaluran zakat</h2>
        <Link to="/campaigns" className={textLink}>Semua program <ArrowRight size={17} aria-hidden /></Link>
      </div>
      {query.isPending ? <div role="status" aria-label="Memuat program"><Skeleton lines={7} /></div> : query.isError ? (
        <Retry message="Daftar program belum dapat dimuat." retry={() => void query.refetch()} />
      ) : !programs.length ? (
        <Card>Belum ada program aktif. <Link to="/donate" className={textLink}>Tunaikan zakat umum <ArrowRight size={16} aria-hidden /></Link></Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-3">
          {programs.map(item => {
            const progress = item.target_amount > 0 ? Math.max(0, item.current_amount / item.target_amount * 100) : null;
            return (
              <Link key={item.id} to={`/campaigns/${item.id}`} className="group flex min-w-0 flex-col rounded-2xl border border-forest/10 bg-white p-6 transition-shadow hover:shadow-elevated">
                <div className="flex items-center justify-between text-sm font-semibold text-primary">
                  <span className="flex items-center gap-2"><HeartHandshake size={20} aria-hidden /> Aktif</span>
                  <ArrowUpRight size={20} aria-hidden />
                </div>
                <h3 className="mt-5 line-clamp-2 break-words text-lg font-bold text-forest-dark group-hover:text-primary">{item.title}</h3>
                <p className="mb-6 mt-2 line-clamp-3 break-words text-sm leading-6 text-slate-600">{item.description}</p>
                <div className="mt-auto space-y-2 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap justify-between gap-1 font-bold text-forest-dark">
                    <span>{formatIDR(item.current_amount)}</span>
                    {progress !== null && <span className="text-sm text-primary">{formatPercent(progress, 0)}</span>}
                  </div>
                  {progress !== null && <div className="h-1.5 overflow-hidden rounded-full bg-mint"><div className="h-full rounded-full bg-primary" style={{ width: formatPercent(Math.min(100, progress)) }} /></div>}
                  <p className="text-xs text-slate-600">{progress === null ? 'Target belum tersedia' : 'Target ' + formatIDR(item.target_amount)}</p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

const questions = [
  ['Bagaimana cara menunaikan zakat?', 'Hitung zakat dengan kalkulator atau pilih program, lalu masuk dan bayar lewat QRIS dalam Rupiah. Simpan Bukti Setor Zakat setelah pembayaran terkonfirmasi. Anda tidak memerlukan dompet kripto.'],
  ['Siapa yang memeriksa penyaluran?', 'Amil mengunggah bukti penyaluran dan auditor memeriksanya. Anda dapat melihat status pemeriksaan laporan di portal transparansi.'],
  ['Apakah identitas mustahik ditampilkan?', 'Tidak. Laporan publik menampilkan nominal, kategori bantuan, wilayah umum, dan status pemeriksaan tanpa membuka identitas penerima.'],
  ['Apa yang dicatat di blockchain?', 'Sistem mencatat hash atau sidik jari digital laporan pada kontrak ZakatVerify di Ethereum. ' + ON_CHAIN_NOTE],
];

function Questions() {
  return (
    <section className="grid items-start gap-6 border-t border-forest/10 py-10 lg:grid-cols-[2fr_3fr]">
      <div>
        <h2 className={sectionTitle}>Pertanyaan umum</h2>
        <Link to="/verify" className={textLink}><CircleCheck size={16} aria-hidden /> Verifikasi bukti dan laporan</Link>
      </div>
      <div className="divide-y divide-forest/10">
        {questions.map(([question, answer]) => (
          <details key={question} name="faq" className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-5 py-5 font-semibold text-forest-dark hover:text-primary [&::-webkit-details-marker]:hidden">
              {question}<ChevronDown size={18} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="pb-5 text-sm leading-6 text-slate-600">{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <>
      <Hero />
      <div className={container}>
        <FundSummary />
        <CheckReport />
        <Programs />
        <Questions />
      </div>
    </>
  );
}
