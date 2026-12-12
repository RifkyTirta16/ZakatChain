import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, UserPlus } from 'lucide-react';
import apiClient from '../../utils/api';
import { Button, Card, Input } from '../ui';
import { PoweredByEthereum } from '../ethereum';

const RegisterPage = () => {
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

    if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      setError('Password minimal 10 karakter dengan huruf besar, huruf kecil, dan angka.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      await apiClient.post('/auth/register', { email: email.trim(), password });
      setSuccessMsg('Periksa kotak masuk dan folder spam. Klik tautan konfirmasi, lalu kembali ke sini untuk masuk dengan email Anda.');
      setPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { error?: string; details?: { message?: string }[] } } };
      const detail = e2.response?.data?.details?.map((d) => d.message).filter(Boolean).join('; ');
      setError(detail || e2.response?.data?.error || 'Pendaftaran gagal. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12 sm:py-16">
      <Card className="p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2.5">
          <div className="w-12 h-12 rounded-xl bg-mint text-primary flex items-center justify-center mx-auto">
            <UserPlus size={24} />
          </div>
          <h1 className="text-2xl font-extrabold text-forest-dark">Daftar Akun Muzakki</h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Pantau riwayat pembayaran zakat dan bukti transaksi Anda secara transparan.
          </p>
          <div className="flex justify-center pt-1">
            <PoweredByEthereum />
          </div>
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
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              id="reg-email"
              type="email"
              label="Alamat email"
              autoComplete="email"
              placeholder="Masukkan alamat email Anda"
              hint="Kami akan mengirim tautan konfirmasi ke email ini."
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              id="reg-password"
              type="password"
              label="Password"
              autoComplete="new-password"
              placeholder="Minimal 10 karakter"
              hint="Minimal 10 karakter, wajib memuat huruf besar, huruf kecil, dan angka."
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              id="reg-confirm"
              type="password"
              label="Ulangi Password"
              autoComplete="new-password"
              placeholder="Masukkan ulang password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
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
