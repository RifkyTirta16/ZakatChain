import { useLayoutEffect, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import apiClient from '../../utils/api';
import { Button, Card, Input } from '../ui';

type Props = { mode: 'request' } | { mode: 'reset'; onReset: () => void };

export default function PasswordRecovery(props: Props) {
  const reset = props.mode === 'reset';
  const [code] = useState(() => new URLSearchParams(window.location.search).get('code'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    if (reset) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [reset]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (reset && !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,128}$/.test(password)) {
      return setError('Periksa panjang kata sandi, huruf besar, huruf kecil, dan angka.');
    }
    if (reset && password !== confirmation) return setError('Konfirmasi kata sandi belum cocok.');
    setBusy(true);
    try {
      if (props.mode === 'reset') {
        await apiClient.post('/auth/reset-password', { code, password });
        setPassword('');
        setConfirmation('');
        props.onReset();
      } else {
        await apiClient.post('/auth/forgot-password', { email: email.trim() });
      }
      setDone(true);
    } catch (cause) {
      const message = isAxiosError<{ error: string }>(cause) && cause.response?.data.error;
      setError(message || 'Pemulihan gagal. Periksa koneksi Anda dan coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  const title = reset ? 'Buat kata sandi baru' : 'Lupa kata sandi?';
  const message = reset
    ? 'Kata sandi diperbarui. Silakan masuk kembali. Verifikasi dua langkah tetap berlaku untuk Admin dan Auditor.'
    : 'Jika email terdaftar, tautan pemulihan akan dikirim. Buka tautan terbaru di peramban ini dalam satu jam.';

  return (
    <div className="max-w-md mx-auto px-4 py-12 sm:py-16">
      <Card className="p-6 sm:p-8 space-y-5">
        <KeyRound size={30} className="text-primary" />
        <h1 className="text-2xl font-extrabold text-forest-dark">{done ? (reset ? 'Kata sandi diperbarui' : 'Periksa email Anda') : title}</h1>
        {done ? <p role="status" className="text-sm text-forest-dark">{message}</p> : reset && !code ? (
          <p role="alert" className="text-sm text-danger">Tautan tidak lengkap atau sudah kedaluwarsa.</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            {reset ? (
              <>
                <Input id="new-password" label="Kata sandi baru" type="password" autoComplete="new-password"
                  hint="10–128 karakter, termasuk huruf besar, huruf kecil, dan angka."
                  value={password} onChange={event => setPassword(event.target.value)} required />
                <Input id="confirm-password" label="Ulangi kata sandi" type="password" autoComplete="new-password"
                  value={confirmation} onChange={event => setConfirmation(event.target.value)} required />
              </>
            ) : (
              <>
                <p className="text-sm text-slate-600">Masukkan email yang dipakai untuk login. Untuk akun lama yang memakai username, hubungi administrator.</p>
                <Input id="email" label="Email" type="email" autoComplete="email"
                  value={email} onChange={event => setEmail(event.target.value)} required />
              </>
            )}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <Button type="submit" className="w-full" loading={busy}>{reset ? 'Simpan kata sandi' : 'Kirim tautan pemulihan'}</Button>
          </form>
        )}
        {reset && !done && <Link className="block text-sm font-semibold text-primary" to="/forgot-password">Minta tautan baru</Link>}
        <Link className="block text-center text-sm font-semibold text-primary hover:underline" to="/login">Kembali ke login</Link>
      </Card>
    </div>
  );
}
