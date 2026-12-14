import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { CheckCircle2, Pencil, User } from 'lucide-react';
import { Badge, Button, Input } from '../../components/ui';
import { ROLE_LABELS, toRole, type SessionUser } from '../../components/layout/navConfig';
import apiClient from '../../utils/api';

interface PersonalProfile {
  id: number;
  full_name: string | null;
  email: string | null;
  phone: string | null;
}

type Contact = { full_name: string; phone: string };
const profileKey = (id: number) => ['personal-profile', id] as const;
const profilePath = '/auth/profile';

function checkOwner(data: PersonalProfile, id: number) {
  if (data.id !== id) throw new Error('Akun aktif telah berubah.');
  return data;
}

function useSaveContact(id: number, onSaved: () => void) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async (contact: Contact) => {
      const { data } = await apiClient.patch<PersonalProfile>(profilePath, contact, {
        headers: { 'X-Profile-Owner': String(id) },
      });
      return checkOwner(data, id);
    },
    onSuccess: async data => {
      const queryKey = profileKey(id);
      await client.cancelQueries({ queryKey });
      client.setQueryData<PersonalProfile>(queryKey, old => old ? data : undefined);
      onSaved();
    },
  });
}

interface EditorProps {
  profile: PersonalProfile;
  onSaved: () => void;
  onCancel: () => void;
}

function ContactEditor({ profile, onSaved, onCancel }: EditorProps) {
  const [name, setName] = useState(profile.full_name ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const save = useSaveContact(profile.id, onSaved);
  const failure = isAxiosError<{ error?: string; details?: { message: string }[] }>(save.error)
    ? save.error.response?.data : undefined;
  return (
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!save.isPending) save.mutate({ full_name: name.trim(), phone: phone.trim() });
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Nama lengkap" name="full_name" autoComplete="name" required
          value={name} disabled={save.isPending} placeholder="Masukkan nama lengkap"
          onChange={event => setName(event.target.value)} />
        <Input label="Nomor HP" name="phone" type="tel" autoComplete="tel" required
          value={phone} disabled={save.isPending} placeholder="08… atau +62…"
          onChange={event => setPhone(event.target.value)} />
      </div>
      <p className="text-xs leading-relaxed text-slate-600">
        Nomor HP hanya untuk kontak dan belum diverifikasi melalui SMS. Data ini tidak tampil di laporan publik.
      </p>
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {failure?.details?.[0]?.message || failure?.error || 'Profil belum dapat disimpan. Coba lagi nanti.'}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={save.isPending}>Batal</Button>
        <Button type="submit" size="sm" loading={save.isPending} disabled={!name.trim() || !phone.trim()}>
          {save.isPending ? 'Menyimpan…' : 'Simpan perubahan'}
        </Button>
      </div>
    </form>
  );
}

function ContactDetails({ profile }: { profile: PersonalProfile }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'saved'>('view');
  const incomplete = !profile.full_name || !profile.phone;
  if (mode === 'edit') {
    return <ContactEditor profile={profile} onCancel={() => setMode('view')} onSaved={() => setMode('saved')} />;
  }
  return (
    <div className="space-y-4">
      <dl className="grid gap-3 text-sm text-forest-dark sm:grid-cols-2">
        <div><dt className="mb-1 text-xs text-slate-600">Nama lengkap</dt><dd>{profile.full_name || 'Belum diisi'}</dd></div>
        <div><dt className="mb-1 text-xs text-slate-600">Nomor HP</dt><dd>{profile.phone || 'Belum diisi'}</dd></div>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {mode === 'saved' && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-primary">
            <CheckCircle2 size={16} /> Profil berhasil disimpan.
          </p>
        )}
        <Button variant={incomplete ? 'primary' : 'secondary'} size="sm" onClick={() => setMode('edit')}>
          <Pencil size={15} /> {incomplete ? 'Lengkapi profil' : 'Edit profil'}
        </Button>
      </div>
    </div>
  );
}

export function ProfileIdentity({ user }: { user: SessionUser }) {
  const role = toRole(user.role);
  const profile = useQuery({
    queryKey: profileKey(user.id),
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<PersonalProfile>(profilePath, { signal });
      return checkOwner(data, user.id);
    },
  });
  return (
    <div className="min-w-0 space-y-5 border-b border-slate-100 pb-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-mint text-primary">
            <User size={22} />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-forest-dark">Data diri</h2>
            <p className="text-sm text-slate-600">{profile.data?.email || user.username} · ID #{user.id}</p>
          </div>
        </div>
        <Badge tone="primary">{role ? ROLE_LABELS[role] + ' (' + role + ')' : user.role}</Badge>
      </div>
      {profile.isPending ? (
        <p role="status" className="text-sm text-slate-600">Memuat data diri…</p>
      ) : profile.isError ? (
        <p role="alert" className="text-sm text-danger">
          Data diri belum dapat dimuat.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void profile.refetch()}>Coba lagi</button>
        </p>
      ) : (
        <ContactDetails profile={profile.data} />
      )}
    </div>
  );
}
