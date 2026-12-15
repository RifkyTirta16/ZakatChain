import { useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowUpRight, LayoutDashboard, LogOut, Menu, X } from 'lucide-react';
import zakatChainLogo from '../../../assets/zakatchain-logo.png';
import { ON_CHAIN_NOTE } from '../../ui';
import { PoweredByEthereum } from '../../ethereum';
import { ROLE_LABELS, toRole, type SessionUser } from '../navConfig';

interface PublicShellProps {
  user: SessionUser | null;
  onLogout: () => void;
  children: ReactNode;
}

const CURRENT_YEAR = new Date().getFullYear();

const PUBLIC_NAV = [
  { label: 'Beranda', path: '/' },
  { label: 'Program Zakat', path: '/campaigns' },
  { label: 'Kalkulator', path: '/calculator' },
  { label: 'Transparansi', path: '/transparency' },
  { label: 'Verifikasi', path: '/verify' },
];

function Brand({ dark = false, onClick }: { dark?: boolean; onClick?: () => void }) {
  return (
    <Link to="/" onClick={onClick} className="inline-flex shrink-0 items-center gap-2 font-display text-lg sm:text-xl font-extrabold tracking-tight">
      <img src={zakatChainLogo} alt="" width={38} height={38} className={dark ? 'rounded-lg bg-white p-1' : ''} />
      <span className={dark ? 'text-white' : 'text-forest-dark'}>
        Zakat<span className={dark ? 'text-gold-light' : 'text-primary'}>Chain</span>
      </span>
    </Link>
  );
}

type AccountProps = Pick<PublicShellProps, 'user' | 'onLogout'>;

function AccountActions({ user, onLogout }: AccountProps) {
  const role = toRole(user?.role);
  const action = 'min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-forest';
  if (!user) return (
    <div className="flex items-center gap-3 xl:gap-5">
      <Link to="/login" className="hidden min-h-11 items-center px-2 text-sm font-semibold text-forest-dark hover:text-primary lg:inline-flex">Masuk</Link>
      <Link to="/donate" className={action + ' inline-flex w-full lg:w-auto'}>Tunaikan Zakat <ArrowUpRight size={16} aria-hidden /></Link>
    </div>
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {role && <span className="hidden text-sm text-primary xl:block">{ROLE_LABELS[role]}</span>}
      <Link to="/dashboard" className={action + ' hidden lg:inline-flex'}><LayoutDashboard size={16} aria-hidden /> Dashboard</Link>
      <button type="button" onClick={onLogout} className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-medium hover:text-primary">
        <LogOut size={16} aria-hidden /> Keluar
      </button>
    </div>
  );
}

function PublicHeader({ user, onLogout }: AccountProps) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const close = () => setOpen(false);

  return (
    <header
      className="sticky top-0 z-40 border-b border-forest/10 bg-white"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return;
        close();
        toggle.current?.focus();
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
    >
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-1 px-3 sm:gap-3 sm:px-6 lg:h-20 lg:px-8">
        <Brand onClick={close} />
        <div className="flex items-center gap-1 lg:hidden">
          <Link to={user ? '/dashboard' : '/login'} onClick={close} className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary">
            {user ? 'Dashboard' : 'Masuk'}
          </Link>
          <button ref={toggle} type="button" aria-controls="public-navigation" aria-expanded={open}
            aria-label={open ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
            onClick={() => setOpen(current => !current)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-mint text-forest-dark">
            {open ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
        <div id="public-navigation"
          className={`${open ? 'block' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-72px)] overflow-auto border-y border-forest/10 bg-white p-4 shadow-elevated lg:contents`}>
          <nav aria-label="Navigasi publik" className="grid gap-1 lg:flex lg:h-full lg:items-stretch lg:gap-4 xl:gap-8">
            {PUBLIC_NAV.map(({ label, path }) => (
              <NavLink key={path} to={path} end={path === '/'} onClick={close}
                className={({ isActive }) => `relative flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors lg:rounded-none lg:px-0 ${
                  isActive || (path === '/campaigns' && pathname === '/programs')
                    ? 'bg-mint font-semibold text-primary lg:bg-transparent lg:after:absolute lg:after:inset-x-0 lg:after:bottom-0 lg:after:h-[3px] lg:after:bg-primary'
                    : 'hover:bg-cream hover:text-primary lg:hover:bg-transparent'
                }`}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-4 border-t border-slate-100 pt-4 lg:mt-0 lg:border-0 lg:pt-0">
            <AccountActions user={user} onLogout={() => { close(); onLogout(); }} />
          </div>
        </div>
      </div>
    </header>
  );
}

function PublicFooter({ user }: Pick<PublicShellProps, 'user'>) {
  const groups = [
    { title: 'Layanan', links: [['Program Zakat', '/campaigns'], ['Hitung Zakat', '/calculator'], ['Tunaikan Zakat', '/donate']] },
    { title: 'Laporan', links: [['Transparansi', '/transparency'], ['Verifikasi bukti', '/verify']] },
    { title: 'Akun', links: user ? [['Dashboard', '/dashboard'], ['Profil', '/profile']] : [['Masuk', '/login'], ['Daftar Muzakki', '/register']] },
  ] as const;
  return (
    <footer className="mt-12 bg-forest-dark text-white/80">
      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:px-8 lg:py-14">
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="max-w-md space-y-4">
            <Brand dark />
            <p className="font-arabic text-xl leading-loose text-gold-light" dir="rtl" lang="ar">
              خُذْ مِنْ أَمْوَالِهِمْ صَدَقَةً تُطَهِّرُهُمْ وَتُزَكِّيهِم بِهَا
            </p>
            <p className="text-sm leading-relaxed">Pembayaran zakat dalam Rupiah dan laporan penyaluran yang dapat diakses publik.</p>
            <PoweredByEthereum variant="dark" />
          </div>
          <div className="grid grid-cols-2 gap-7 min-[420px]:grid-cols-3">
            {groups.map(group => (
              <div key={group.title}>
                <h2 className="mb-3 text-sm font-bold text-gold-light">{group.title}</h2>
                <ul className="space-y-1 text-sm">
                  {group.links.map(([label, path]) => (
                    <li key={path}><Link to={path} className="inline-flex py-2 hover:text-white hover:underline">{label}</Link></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-9 flex flex-col justify-between gap-3 border-t border-white/15 pt-6 text-xs leading-5 text-white/70 md:flex-row">
          <p>© {CURRENT_YEAR} ZakatChain</p>
          <p className="max-w-xl">{ON_CHAIN_NOTE}</p>
        </div>
      </div>
    </footer>
  );
}

export default function PublicShell({ user, onLogout, children }: PublicShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-cream font-sans text-slateText">
      <PublicHeader user={user} onLogout={onLogout} />
      <main className="flex-1">{children}</main>
      <PublicFooter user={user} />
    </div>
  );
}
