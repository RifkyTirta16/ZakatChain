import { useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { QRCodeSVG } from 'qrcode.react';
import { ShieldCheck } from 'lucide-react';
import apiClient from '../../utils/api';
import type { SessionUser } from '../layout/navConfig';
import { Button, Card } from '../ui';

type Setup = { uri: string; recovery: string };
export type Challenge = { mfaRequired: true; setup?: Setup };
export type LoginResult = Challenge | { user: SessionUser };

function PairAuthenticator({ setup }: { setup: Setup }) {
  return (
    <div className="space-y-3 text-sm text-slate-700">
      <p>Pindai kode QR ini dengan aplikasi autentikator di ponsel Anda.</p>
      <QRCodeSVG value={setup.uri} size={192} marginSize={4} className="mx-auto max-w-full h-auto" title="Kode QR autentikator" />
      <details>
        <summary className="cursor-pointer font-semibold text-primary">Masukkan kunci secara manual</summary>
        <code className="block break-all mt-2 select-all">{new URL(setup.uri).searchParams.get('secret')}</code>
      </details>
      <div className="rounded-xl bg-mint p-4 space-y-2 text-forest-dark">
        <strong>Kode pemulihan sekali pakai</strong>
        <code className="block break-all select-all">{setup.recovery}</code>
        <p>Simpan di tempat aman, terpisah dari ponsel. Kode ini diperlukan jika Anda kehilangan akses ke autentikator.</p>
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" required className="mt-1" />
        Saya sudah menyimpan kode pemulihan.
      </label>
    </div>
  );
}

interface Props {
  challenge: Challenge;
  onLoginSuccess: (user: SessionUser) => void;
  onCancel: () => void;
}

export default function MfaChallenge({ challenge, onLoginSuccess, onCancel }: Props) {
  const [setup, setSetup] = useState(challenge.setup);
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post<LoginResult>('/auth/mfa/verify', { code: code.trim() });
      if ('user' in data) return onLoginSuccess(data.user);
      setSetup(data.setup);
      setBackup(false);
    } catch (cause) {
      const message = isAxiosError<{ error: string }>(cause) && cause.response?.data.error;
      setError(message || 'Verifikasi gagal. Periksa koneksi Anda dan coba lagi.');
    } finally {
      setCode('');
      setBusy(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-8">
      <Card className="p-6 sm:p-8 space-y-5">
        <ShieldCheck className="text-primary" size={32} />
        <h1 className="text-2xl font-extrabold text-forest-dark">
          {setup ? 'Pasangkan autentikator' : backup ? 'Pulihkan akses' : 'Verifikasi dua langkah'}
        </h1>
        <p className="text-sm text-slate-600">
          {backup ? 'Gunakan kode pemulihan untuk memasangkan autentikator baru.' : 'Selesaikan verifikasi dalam 5 menit. Setelah itu, silakan masuk kembali.'}
        </p>
        <form onSubmit={submit} className="space-y-4">
          {setup && <PairAuthenticator setup={setup} />}
          <label htmlFor="mfa-code" className="block text-sm font-semibold text-forest-dark">{backup ? 'Kode pemulihan' : '6 angka dari aplikasi autentikator'}</label>
          <input id="mfa-code" className="w-full min-h-11 rounded-xl border border-slate-300 px-3 py-2 font-mono text-forest-dark focus-visible:ring-2 focus-visible:ring-primary"
            inputMode={backup ? 'text' : 'numeric'} autoComplete={backup ? 'off' : 'one-time-code'}
            pattern={backup ? '[a-fA-F0-9]{32}' : '[0-9]{6}'} maxLength={backup ? 32 : 6}
            value={code} onChange={event => setCode(event.target.value.trim())} required />
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button loading={busy} type="submit" className="w-full">{backup ? 'Pasangkan ulang' : 'Verifikasi dan masuk'}</Button>
        </form>
        <div className="flex flex-col items-center gap-3 text-sm">
          {!setup && <button disabled={busy} type="button" className="font-semibold text-primary"
            onClick={() => { setCode(''); setError(''); setBackup(!backup); }}>
            {backup ? 'Gunakan aplikasi autentikator' : 'Gunakan kode pemulihan'}
          </button>}
          <button type="button" disabled={busy} onClick={onCancel} className="text-slate-600">Kembali ke login</button>
        </div>
      </Card>
    </div>
  );
}
