import React, { useEffect, useState } from 'react';
import { Plus, Save, Shield, UserCog, Pencil, Trash2, Power, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Modal, Dropdown, useDialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ReportCategory, Role } from '@/types';

type U = { id: string; username: string; displayName?: string; role: Role; categoryScopes?: string[]; active?: boolean };

const emptyForm = { username: '', password: '', displayName: '', role: 'admin' as Role, categoryScopes: [] as string[] };

export default function Pengguna({ embedded = false }: { embedded?: boolean }) {
  const { token, user } = useAuth();
  const dialog = useDialog();
  const [users, setUsers] = useState<U[]>([]);
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');

  // create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);

  // edit modal
  const [edit, setEdit] = useState<U | null>(null);
  const [ef, setEf] = useState<any>({});

  const load = async () => {
    try {
      const [u, c] = await Promise.all([
        api<{ success: true; items: U[] }>(`/api/admin/users`, { headers: authHeaders(token) }),
        api<{ success: true; categories: ReportCategory[] }>(`/api/admin/categories`, { headers: authHeaders(token) }),
      ]);
      setUsers(u.items || []);
      setCats(c.categories || []);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line

  const resetCreate = () => setForm(emptyForm);
  const openCreate = () => { setMsg(''); setErr(''); resetCreate(); setCreateOpen(true); };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErr('');
    try {
      if (!form.username || !form.password) throw new Error('Username & password wajib.');
      if (form.password.length < 6) throw new Error('Password minimal 6 karakter.');
      await api(`/api/admin/users`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify(form) });
      setMsg('Pengguna berhasil dibuat.');
      dialog.toast('Pengguna berhasil dibuat.', 'success');
      setCreateOpen(false);
      resetCreate();
      load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (u: U) => {
    setEdit(u);
    setEf({
      displayName: u.displayName || '',
      username: u.username || '',
      role: u.role || 'admin',
      categoryScopes: Array.isArray(u.categoryScopes) ? [...u.categoryScopes] : [],
      active: u.active !== false,
      password: '',
    });
    setMsg(''); setErr('');
  };

  const saveEdit = async () => {
    if (!edit) return;
    setBusy(true); setMsg(''); setErr('');
    try {
      const body: any = {
        displayName: ef.displayName,
        username: ef.username,
        role: ef.role,
        categoryScopes: ef.role === 'superadmin' ? [] : ef.categoryScopes,
        active: ef.active,
      };
      if (ef.password) {
        if (String(ef.password).length < 6) throw new Error('Password baru minimal 6 karakter.');
        body.password = ef.password;
      }
      await api(`/api/admin/users/${edit.id}`, { method: 'PUT', headers: authHeaders(token), body: JSON.stringify(body) });
      setMsg(`Pengguna ${ef.username} diperbarui.`);
      dialog.toast('Pengguna diperbarui.', 'success');
      setEdit(null);
      load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (u: U) => {
    setErr(''); setMsg('');
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PUT', headers: authHeaders(token), body: JSON.stringify({ active: u.active === false ? true : false }) });
      load();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const doDelete = async (u: U) => {
    const ok = await dialog.confirm({
      title: 'Hapus Pengguna',
      message: <>Hapus akun <b>@{u.username}</b> ({u.displayName || '-'})? Tindakan ini permanen.</>,
      confirmLabel: 'Hapus',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'DELETE', headers: authHeaders(token) });
      setMsg(`Pengguna ${u.username} dihapus.`);
      dialog.toast('Pengguna dihapus.', 'success');
      load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const catName = (id: string) => cats.find((c) => c.id === id)?.name || id;
  const toggleFormScope = (id: string) => setForm((f) => ({ ...f, categoryScopes: f.categoryScopes.includes(id) ? f.categoryScopes.filter((x) => x !== id) : [...f.categoryScopes, id] }));
  const toggleEfScope = (id: string) => setEf((f: any) => ({ ...f, categoryScopes: (f.categoryScopes || []).includes(id) ? f.categoryScopes.filter((x: string) => x !== id) : [...(f.categoryScopes || []), id] }));

  const filtered = users.filter((u) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [u.username, u.displayName || '', u.role, (u.categoryScopes || []).map(catName).join(' ')].join(' ').toLowerCase().includes(s);
  });

  return (
    <div className="space-y-4">
      {msg && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-300 px-4 py-3 text-sm">{msg}</div>}
      {err && <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-400 px-4 py-3 text-sm">{err}</div>}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ws-hd">
          <div>
            <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <UserCog className="w-4 h-4 text-blue-500" />
              Pengguna & Role
              <span className="text-xs font-medium text-slate-500">({users.length})</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Kelola akun admin, role, status aktif, dan scope kategori.</p>
          </div>
          <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 text-sm font-semibold shadow-sm transition">
            <Plus className="w-4 h-4" />Tambah Pengguna
          </button>
        </div>

        <div className="p-4 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/20">
          <label className="relative block max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama, username, role..." className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] pl-9 pr-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none" />
          </label>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
          {filtered.map((u) => {
            const isSelf = u.id === ((user?.id as string) || (user as any)?.userId);
            return (
              <div key={u.id} className={cn('px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between', u.active === false && 'opacity-65')}>
                <div className="flex items-start gap-3 min-w-0">
                  <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', u.role === 'superadmin' ? 'bg-violet-500/10 text-violet-400 ring-1 ring-violet-500/20' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700')}>
                    <Shield className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                      <span className="truncate">{u.displayName || u.username}</span>
                      <span className="text-slate-400 font-normal">@{u.username}</span>
                      {isSelf && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 font-semibold">Anda</span>}
                      {u.active === false && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 font-semibold">Nonaktif</span>}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn('font-bold uppercase tracking-wide', u.role === 'superadmin' ? 'text-violet-400' : 'text-amber-500')}>{u.role}</span>
                      {u.role === 'admin' && <span className="text-slate-400">· Scope: {(u.categoryScopes || []).map(catName).join(', ') || '(belum diatur)'}</span>}
                      {u.role === 'superadmin' && <span className="text-slate-400">· Akses penuh</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 sm:pl-4">
                  <button onClick={() => openEdit(u)} title="Edit pengguna" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-blue-500 transition">
                    <Pencil className="w-3.5 h-3.5" /><span className="hidden sm:inline">Edit</span>
                  </button>
                  <button onClick={() => toggleActive(u)} title={u.active === false ? 'Aktifkan' : 'Nonaktifkan'} className={cn('p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition', u.active === false ? 'text-emerald-500' : 'text-slate-400 hover:text-amber-500')}>
                    <Power className="w-4 h-4" />
                  </button>
                  <button onClick={() => doDelete(u)} title="Hapus" disabled={isSelf} className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition disabled:opacity-30 disabled:cursor-not-allowed">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {!filtered.length && <div className="px-5 py-10 text-center text-slate-500 text-sm">{users.length ? 'Tidak ada pengguna yang cocok.' : 'Belum ada pengguna.'}</div>}
        </div>
      </div>

      {/* Modal Tambah Pengguna */}
      <Modal open={createOpen} onClose={() => { if (!busy) setCreateOpen(false); }} title="Tambah Pengguna" icon={<Plus className="w-4 h-4 text-blue-400" />} size="lg"
        footer={<>
          <button type="button" onClick={() => setCreateOpen(false)} disabled={busy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
          <button type="submit" form="create-user-form" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50"><Save className="w-4 h-4" />{busy ? 'Menyimpan…' : 'Buat Pengguna'}</button>
        </>}>
        <form id="create-user-form" onSubmit={create} className="space-y-4">
          {err && createOpen && <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-400 px-4 py-3 text-sm">{err}</div>}
          <div className="grid sm:grid-cols-2 gap-3">
            <Inp label="Username" value={form.username} onChange={(v) => setForm({ ...form, username: v.toLowerCase().replace(/\s+/g, '') })} placeholder="huruf/angka, unik" />
            <Inp label="Nama Lengkap" value={form.displayName} onChange={(v) => setForm({ ...form, displayName: v })} placeholder="Nama tampilan" />
            <Inp label="Password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} type="password" placeholder="min. 6 karakter" />
            <div className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase">Role</span>
              <div className="mt-1">
                <Dropdown value={form.role} onChange={(v) => setForm({ ...form, role: v as Role, categoryScopes: v === 'superadmin' ? [] : form.categoryScopes })} options={[{ value: 'admin', label: 'Admin' }, { value: 'superadmin', label: 'Superadmin' }]} />
              </div>
            </div>
          </div>
          {form.role === 'admin' && (
            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">Scope Kategori</span>
              <div className="flex flex-wrap gap-2">
                {cats.map((c) => {
                  const on = form.categoryScopes.includes(c.id);
                  return <button type="button" key={c.id} onClick={() => toggleFormScope(c.id)} className={cn('px-3 py-1.5 rounded-lg text-xs font-semibold border transition', on ? 'bg-blue-600/15 border-blue-500/30 text-blue-300' : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:border-slate-300 dark:hover:border-slate-600')}>{c.name}</button>;
                })}
                {!cats.length && <span className="text-xs text-slate-500">Belum ada kategori.</span>}
              </div>
              <p className="text-[11px] text-slate-500">Admin hanya dapat mengakses kategori yang dipilih.</p>
            </div>
          )}
        </form>
      </Modal>

      {/* Modal Edit Pengguna */}
      <Modal open={!!edit} onClose={() => { if (!busy) setEdit(null); }} title={`Edit Pengguna`} icon={<Pencil className="w-4 h-4 text-blue-400" />} size="lg"
        footer={<>
          <button onClick={() => setEdit(null)} disabled={busy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
          <button disabled={busy} onClick={saveEdit} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50"><Save className="w-4 h-4" />Simpan Perubahan</button>
        </>}>
        <div className="space-y-4">
          {err && edit && <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-400 px-4 py-3 text-sm">{err}</div>}
          <div className="grid sm:grid-cols-2 gap-3">
            <Inp label="Username" value={ef.username || ''} onChange={(v) => setEf({ ...ef, username: v.toLowerCase().replace(/\s+/g, '') })} />
            <Inp label="Nama Lengkap" value={ef.displayName || ''} onChange={(v) => setEf({ ...ef, displayName: v })} />
            <div className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase">Role</span>
              <div className="mt-1"><Dropdown value={ef.role || 'admin'} onChange={(v) => setEf({ ...ef, role: v, categoryScopes: v === 'superadmin' ? [] : (ef.categoryScopes || []) })} options={[{ value: 'admin', label: 'Admin' }, { value: 'superadmin', label: 'Superadmin' }]} /></div>
            </div>
            <div className="block">
              <span className="text-xs font-semibold text-slate-500 uppercase">Status</span>
              <div className="mt-1"><Dropdown value={ef.active === false ? '0' : '1'} onChange={(v) => setEf({ ...ef, active: v === '1' })} options={[{ value: '1', label: 'Aktif' }, { value: '0', label: 'Nonaktif' }]} /></div>
            </div>
            <div className="sm:col-span-2"><Inp label="Reset Password (kosongkan jika tidak diubah)" value={ef.password || ''} onChange={(v) => setEf({ ...ef, password: v })} type="password" placeholder="min. 6 karakter" /></div>
          </div>
          {ef.role === 'admin' && (
            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase">Scope Kategori</span>
              <div className="flex flex-wrap gap-2">
                {cats.map((c) => {
                  const on = (ef.categoryScopes || []).includes(c.id);
                  return <button type="button" key={c.id} onClick={() => toggleEfScope(c.id)} className={cn('px-3 py-1.5 rounded-lg text-xs font-semibold border transition', on ? 'bg-blue-600/15 border-blue-500/30 text-blue-300' : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:border-slate-300 dark:hover:border-slate-600')}>{c.name}</button>;
                })}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}

function Inp({ label, value, onChange, type = 'text', placeholder }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-semibold text-slate-500 uppercase">{label}</span>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none" />
    </label>
  );
}
