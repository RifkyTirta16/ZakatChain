import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, LockKeyhole, UserPlus } from 'lucide-react';
import apiClient from '../../utils/api';
import { Button, Card, Input } from '../ui';

const RegisterPage = () => {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!fullName.trim() || !phone.trim()) {
      setError('Nama lengkap dan nomor HP wajib diisi.');
      return;
    }
    if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      setError('Kata sandi minimal 10 karakter dengan huruf besar, huruf kecil, dan angka.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      await apiClient.post('/auth/register', {
        full_name: fullName.trim(), phone: phone.trim(), email: email.trim(), password,
      });
      setFullName('');
      setPhone('');
      setEmail('');
      setSuccessMsg('Periksa kotak masuk dan folder spam. Klik tautan konfirmasi, lalu kembali ke sini untuk masuk dengan email Anda.');
      setPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { error?: string; details?: { message?: string }[] } } };
      const detail = e2.response?.data?.details?.map((d) => d.message).filter(Boolean).join(' ');
      setError(detail || e2.response?.data?.error || 'Pendaftaran gagal. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12">
      <Card className="p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2.5">
          <div className="w-12 h-12 rounded-xl bg-mint text-primary flex items-center justify-center mx-auto">
            <UserPlus size={24} />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-forest-dark">Daftar akun Muzakki</h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Simpan bukti setor dan pantau riwayat zakat Anda dalam satu akun.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs sm:text-sm flex items-start gap-2 font-medium"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-danger" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div role="status" className="p-3.5 rounded-xl border border-emerald-200 bg-mint text-forest text-xs sm:text-sm flex items-center gap-2 font-medium">
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {successMsg ? (
          <Link to="/login" className="block text-center text-primary font-semibold underline underline-offset-4">
            Masuk setelah konfirmasi
          </Link>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="reg-name" name="full_name" label="Nama lengkap" autoComplete="name"
                placeholder="Masukkan nama lengkap" required
                value={fullName} onChange={event => setFullName(event.target.value)}
              />
              <Input
                id="reg-phone" name="phone" label="Nomor HP" type="tel" autoComplete="tel"
                placeholder="08… atau +62…" hint="Untuk kontak, tanpa verifikasi SMS." required
                value={phone} onChange={event => setPhone(event.target.value)}
              />
            </div>
            <Input
              id="reg-email" name="email" type="email" label="Alamat email" autoComplete="email"
              placeholder="Masukkan alamat email" hint="Tautan konfirmasi akan dikirim ke email ini." required
              value={email} onChange={event => setEmail(event.target.value)}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                id="reg-password" type="password" label="Kata sandi" autoComplete="new-password"
                placeholder="Minimal 10 karakter" hint="Gunakan huruf besar, huruf kecil, dan angka." required
                value={password} onChange={event => setPassword(event.target.value)}
              />
              <Input
                id="reg-confirm" type="password" label="Ulangi kata sandi" autoComplete="new-password"
                placeholder="Masukkan ulang kata sandi" required
                value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}
              />
            </div>
            <p className="flex items-start gap-2 rounded-lg bg-mint p-3 text-xs leading-5 text-forest">
              <LockKeyhole size={16} className="mt-0.5 shrink-0" aria-hidden />
              Nama dan nomor HP disimpan di profil Anda dan tidak ditampilkan dalam laporan publik.
            </p>
            <Button type="submit" variant="primary" size="lg" loading={loading} className="w-full">
              Daftar dengan Email
            </Button>
          </form>
        )}

        {!successMsg && (
          <div className="pt-4 border-t border-slate-100 text-center text-xs text-slate-600">
            Sudah memiliki akun?{' '}
            <Link to="/login" className="font-semibold text-primary hover:text-forest underline underline-offset-4">
              Masuk di sini
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
};

export default RegisterPage;
