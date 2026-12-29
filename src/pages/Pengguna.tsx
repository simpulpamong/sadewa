/**
 * Halaman Pengguna & Role — manajemen akun admin SADEWA.
 * Hanya superadmin yang dapat mengakses.
 *
 * Fitur:
 *  - Daftar pengguna (tabel + kartu mobile-friendly)
 *  - Buat pengguna baru: username, password, nama tampilan, role, scope kategori
 *  - Edit pengguna: nama, role, scope, reset password, aktif/nonaktif
 *  - Hapus permanen (dengan konfirmasi)
 *  - Aktif/nonaktif toggle cepat
 *  - Pencarian real-time
 *  - Statistik ringkas (total, superadmin, admin, nonaktif)
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus, Save, Shield, UserCog, Pencil, Trash2, Power, Search,
  Users, CheckCircle2, AlertCircle, Eye, EyeOff, Loader2,
  X, Info, ChevronDown, ChevronUp, RefreshCw, UserCheck, UserX,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Modal, Dropdown, useDialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ReportCategory, Role } from '@/types';

type U = {
  id: string;
  username: string;
  displayName?: string;
  role: Role;
  categoryScopes?: string[];
  active?: boolean;
  createdAt?: number | string | { seconds?: number; _seconds?: number; milliseconds?: number; _milliseconds?: number; toDate?: () => Date; toMillis?: () => number } | null;
};

function toDateMs(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? (v < 1e12 ? Math.round(v * 1000) : Math.round(v)) : null;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n) && v.trim() !== '') return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    const p = Date.parse(v);
    return Number.isNaN(p) ? null : p;
  }
  if (typeof v === 'object') {
    const o = v as any;
    if (typeof o.toMillis === 'function') { const ms = o.toMillis(); return Number.isFinite(ms) ? ms : null; }
    if (typeof o.toDate === 'function') { const d = o.toDate(); return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null; }
    const sec = typeof o.seconds === 'number' ? o.seconds : (typeof o._seconds === 'number' ? o._seconds : null);
    if (sec !== null) return Math.round(sec * 1000);
    const ms = typeof o.milliseconds === 'number' ? o.milliseconds : (typeof o._milliseconds === 'number' ? o._milliseconds : null);
    if (ms !== null) return ms < 1e12 ? Math.round(ms * 1000) : Math.round(ms);
  }
  return null;
}

function formatCreatedAt(v: unknown): string {
  const ms = toDateMs(v);
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

const emptyForm = {
  username: '',
  password: '',
  displayName: '',
  role: 'admin' as Role,
  categoryScopes: [] as string[],
};

function PasswordStrength({ value }: { value: string }) {
  const len = value.length;
  const hasUpper = /[A-Z]/.test(value);
  const hasNum = /[0-9]/.test(value);
  const hasSpec = /[^A-Za-z0-9]/.test(value);
  const score = (len >= 6 ? 1 : 0) + (len >= 8 ? 1 : 0) + (hasUpper ? 1 : 0) + (hasNum ? 1 : 0) + (hasSpec ? 1 : 0);
  if (!value) return null;
  const colors = ['', 'bg-rose-500', 'bg-amber-500', 'bg-amber-400', 'bg-emerald-500', 'bg-emerald-600'];
  const labels = ['', 'Lemah', 'Cukup', 'Sedang', 'Kuat', 'Sangat Kuat'];
  return (
    <div className="mt-1.5 space-y-1">
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map(i => (
          <div key={i} className={cn('h-1 flex-1 rounded-full transition-colors', i <= score ? colors[score] : 'bg-slate-200 dark:bg-slate-700')} />
        ))}
      </div>
      <p className="text-[11px] text-slate-500">Kekuatan: <span className="font-semibold">{labels[score]}</span></p>
    </div>
  );
}

function PwInput({
  label, value, onChange, autoComplete, placeholder,
}: { label: string; value: string; onChange: (v: string) => void; autoComplete?: string; placeholder?: string }) {
  const [show, setShow] = useState(false);
  return (
    <label className="block">
      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <div className="mt-1.5 relative">
        <input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] pl-3.5 pr-10 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition"
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setShow(v => !v)}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
          aria-label={show ? 'Sembunyikan' : 'Tampilkan'}
        >
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </label>
  );
}

export default function Pengguna({ embedded = false }: { embedded?: boolean }) {
  const { token, user } = useAuth();
  const dialog = useDialog();
  const [users, setUsers] = useState<U[]>([]);
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [sortOpen, setSortOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'username' | 'role' | 'createdAt'>('username');

  /* Create modal */
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formErr, setFormErr] = useState('');

  /* Edit modal */
  const [edit, setEdit] = useState<U | null>(null);
  const [ef, setEf] = useState<any>({});
  const [editErr, setEditErr] = useState('');

  /* Delete confirm */
  const [delTarget, setDelTarget] = useState<U | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [u, c] = await Promise.all([
        api<{ success: true; items: U[] }>('/api/admin/users', { headers: authHeaders(token) }),
        api<{ success: true; categories: ReportCategory[] }>('/api/admin/categories', { headers: authHeaders(token) }),
      ]);
      setUsers(u.items || []);
      setCats(c.categories || []);
    } catch (e: any) {
      setErr(e.message);
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* Stats */
  const stats = useMemo(() => ({
    total: users.length,
    super: users.filter(u => u.role === 'superadmin').length,
    admin: users.filter(u => u.role === 'admin').length,
    inactive: users.filter(u => u.active === false).length,
  }), [users]);

  /* Filter + sort */
  const filtered = useMemo(() => {
    let list = [...users];
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      const catName = (id: string) => cats.find(c => c.id === id)?.name || '';
      list = list.filter(u =>
        [u.username, u.displayName || '', u.role, (u.categoryScopes || []).map(catName).join(' ')]
          .join(' ').toLowerCase().includes(needle),
      );
    }
    list.sort((a, b) => {
      if (sortBy === 'createdAt') return (toDateMs(b.createdAt) || 0) - (toDateMs(a.createdAt) || 0);
      if (sortBy === 'role') return a.role.localeCompare(b.role);
      return a.username.localeCompare(b.username, 'id');
    });
    return list;
  }, [users, q, sortBy, cats]);

  const catName = (id: string) => cats.find(c => c.id === id)?.name || id;
  const toggleFormScope = (id: string) => setForm(f => ({
    ...f,
    categoryScopes: f.categoryScopes.includes(id)
      ? f.categoryScopes.filter(x => x !== id)
      : [...f.categoryScopes, id],
  }));
  const toggleEfScope = (id: string) => setEf((f: any) => ({
    ...f,
    categoryScopes: (f.categoryScopes || []).includes(id)
      ? (f.categoryScopes || []).filter((x: string) => x !== id)
      : [...(f.categoryScopes || []), id],
  }));

  const resetCreate = () => { setForm(emptyForm); setFormErr(''); };
  const openCreate = () => { setMsg(''); setErr(''); resetCreate(); setCreateOpen(true); };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    if (!form.username) { setFormErr('Username wajib diisi.'); return; }
    if (!form.password) { setFormErr('Password wajib diisi.'); return; }
    if (form.password.length < 6) { setFormErr('Password minimal 6 karakter.'); return; }
    if (form.role === 'admin' && form.categoryScopes.length === 0) {
      const ok = await dialog.confirm({ title: 'Konfirmasi', message: 'Admin ini belum punya scope kategori. Lanjutkan?', tone: 'warning', confirmLabel: 'Lanjutkan' });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api('/api/admin/users', { method: 'POST', headers: authHeaders(token), body: JSON.stringify(form) });
      setMsg('Pengguna berhasil dibuat.');
      dialog.toast('Pengguna berhasil dibuat.', 'success');
      setCreateOpen(false);
      resetCreate();
      void load();
    } catch (e: any) {
      setFormErr(e.message);
    } finally { setBusy(false); }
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
    setMsg(''); setErr(''); setEditErr('');
  };

  const saveEdit = async () => {
    if (!edit) return;
    setEditErr('');
    if (ef.password && ef.password.length < 6) { setEditErr('Password baru minimal 6 karakter.'); return; }
    setBusy(true);
    try {
      const body: any = {
        displayName: ef.displayName,
        role: ef.role,
        categoryScopes: ef.categoryScopes,
        active: ef.active,
      };
      if (ef.password) body.password = ef.password;
      await api(`/api/admin/users/${edit.id}`, { method: 'PUT', headers: authHeaders(token), body: JSON.stringify(body) });
      setMsg(`Pengguna ${ef.username} diperbarui.`);
      dialog.toast('Pengguna diperbarui.', 'success');
      setEdit(null);
      void load();
    } catch (e: any) {
      setEditErr(e.message);
    } finally { setBusy(false); }
  };

  const toggleActive = async (u: U) => {
    setBusy(true);
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'PUT', headers: authHeaders(token), body: JSON.stringify({ active: u.active === false }) });
      void load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const doDelete = async (u: U) => {
    setDelTarget(null);
    setBusy(true); setMsg(''); setErr('');
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'DELETE', headers: authHeaders(token) });
      setMsg(`Pengguna ${u.username} dihapus.`);
      dialog.toast('Pengguna dihapus.', 'success');
      void load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const isSelf = (u: U) => u.id === ((user?.id as string) || (user as any)?.userId);

  if (loading && !embedded) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-20 rounded-2xl bg-slate-200 dark:bg-slate-800" />)}
        </div>
        <div className="h-80 rounded-2xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!embedded && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-800 dark:text-white">Pengguna &amp; Role</h2>
              <p className="mt-0.5 text-sm text-slate-500">Kelola akun admin, role, status aktif, dan scope kategori akses.</p>
            </div>
            <button type="button" onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500">
              <Plus className="h-4 w-4" />Tambah Pengguna
            </button>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: Users, label: 'Total Akun', value: stats.total, tone: 'blue' },
              { icon: Shield, label: 'Superadmin', value: stats.super, tone: 'violet' },
              { icon: UserCheck, label: 'Admin', value: stats.admin, tone: 'emerald' },
              { icon: UserX, label: 'Nonaktif', value: stats.inactive, tone: 'rose' },
            ].map(s => {
              const I = s.icon;
              const tones: Record<string, string> = {
                blue: 'border-blue-200/70 dark:border-blue-900/40 bg-blue-500/5 text-blue-600 dark:text-blue-300',
                violet: 'border-violet-200/70 dark:border-violet-900/40 bg-violet-500/5 text-violet-600 dark:text-violet-300',
                emerald: 'border-emerald-200/70 dark:border-emerald-900/40 bg-emerald-500/5 text-emerald-600 dark:text-emerald-300',
                rose: 'border-rose-200/70 dark:border-rose-900/40 bg-rose-500/5 text-rose-600 dark:text-rose-300',
              };
              return (
                <div key={s.label} className={cn('rounded-2xl border bg-white dark:bg-[#0F172A] px-4 py-3 shadow-sm', tones[s.tone])}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{s.label}</div>
                      <div className="mt-1 text-2xl font-extrabold tabular-nums">{s.value}</div>
                    </div>
                    <span className={cn('grid h-10 w-10 place-items-center rounded-xl', tones[s.tone])}><I className="h-5 w-5" /></span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {msg && <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-4 py-3 text-sm">{msg}</div>}
      {err && <div className="rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 px-4 py-3 text-sm flex items-center gap-2"><span className="flex-1">{err}</span><button onClick={() => setErr('')}><X className="h-4 w-4" /></button></div>}

      {/* Tabel pengguna */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/30 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-800 dark:text-slate-100">
            <UserCog className="h-4 w-4 text-blue-500" />Pengguna &amp; Role
            <span className="text-xs font-medium text-slate-500">({users.length})</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {/* Sort */}
            <div className="relative">
              <button type="button" onClick={() => setSortOpen(v => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                Urutkan {sortOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {sortOpen && (
                <div className="absolute right-0 top-9 z-50 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-1 shadow-xl min-w-[160px]">
                  {([['username', 'Username A–Z'], ['role', 'Role'], ['createdAt', 'Terbaru']] as const).map(([key, lbl]) => (
                    <button key={key} type="button" onClick={() => { setSortBy(key); setSortOpen(false); }}
                      className={cn('w-full text-left px-3 py-2 text-xs font-semibold transition', sortBy === key ? 'text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700')}>
                      {lbl}{sortBy === key ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari nama, username, role…"
                className="w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] pl-8 pr-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none" />
            </div>
            <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition">
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          </div>
        </div>

        {/* Daftar */}
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {filtered.length === 0 && !loading && (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              <Users className="mx-auto mb-2 h-6 w-6 text-slate-300" />
              {q ? `Tidak ditemukan akun "${q}".` : 'Belum ada pengguna.'}
            </div>
          )}
          {filtered.map(u => {
            const self = isSelf(u);
            return (
              <div key={u.id} className={cn('flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between', u.active === false && 'opacity-60')}>
                <div className="flex items-start gap-3 min-w-0">
                  <div className={cn(
                    'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ring-1',
                    u.role === 'superadmin'
                      ? 'bg-violet-500/10 text-violet-500 ring-violet-500/20'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 ring-slate-200 dark:ring-slate-700',
                  )}>
                    <Shield className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-sm text-slate-800 dark:text-slate-100">
                      <span className="truncate">{u.displayName || u.username}</span>
                      <span className="font-normal text-slate-400 text-xs">@{u.username}</span>
                      {self && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 font-semibold">Anda</span>}
                      {u.active === false && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 font-semibold">Nonaktif</span>}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={cn('font-bold uppercase tracking-wide', u.role === 'superadmin' ? 'text-violet-500' : 'text-amber-500')}>{u.role}</span>
                      {u.role === 'admin' && (
                        <span className="text-slate-400">
                          · Scope: {(u.categoryScopes || []).map(catName).join(', ') || '(belum diatur)'}
                        </span>
                      )}
                      {u.role === 'superadmin' && <span className="text-slate-400">· Akses penuh</span>}
                      {formatCreatedAt(u.createdAt) && <span className="text-slate-400">· Dibuat {formatCreatedAt(u.createdAt)}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button type="button" onClick={() => openEdit(u)} title="Edit pengguna"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-blue-500 transition">
                    <Pencil className="w-3.5 h-3.5" /><span className="hidden sm:inline">Edit</span>
                  </button>
                  <button type="button" onClick={() => toggleActive(u)} title={u.active === false ? 'Aktifkan akun' : 'Nonaktifkan akun'}
                    disabled={busy || self}
                    className={cn('p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-30 disabled:cursor-not-allowed', u.active === false ? 'text-emerald-500 hover:text-emerald-400' : 'text-slate-400 hover:text-amber-500')}>
                    <Power className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => setDelTarget(u)} title="Hapus akun" disabled={busy || self}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition disabled:opacity-30 disabled:cursor-not-allowed">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal buat pengguna */}
      <Modal open={createOpen} onClose={() => { setCreateOpen(false); resetCreate(); }} title="Tambah Pengguna"
        icon={<Plus className="w-4 h-4 text-blue-400" />} size="md"
        footer={<>
          <button type="button" onClick={() => { setCreateOpen(false); resetCreate(); }} disabled={busy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
          <button type="submit" form="create-form" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}{busy ? 'Membuat…' : 'Buat Pengguna'}
          </button>
        </>}
      >
        <form id="create-form" onSubmit={create} className="space-y-4">
          {formErr && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2.5 text-sm text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />{formErr}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Inp label="Username" value={form.username} onChange={v => setForm(f => ({ ...f, username: v }))} autoComplete="username" placeholder="huruf_angka_saja" />
            <Inp label="Nama Lengkap / Tampilan" value={form.displayName} onChange={v => setForm(f => ({ ...f, displayName: v }))} placeholder="Nama yang ditampilkan" />
          </div>
          <PwInput label="Password" value={form.password} onChange={v => setForm(f => ({ ...f, password: v }))} autoComplete="new-password" placeholder="Min. 6 karakter" />
          <PasswordStrength value={form.password} />
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Role</span>
            <div className="mt-1.5">
              <Dropdown value={form.role} onChange={v => setForm(f => ({ ...f, role: v as Role }))}
                options={[{ value: 'admin', label: 'Admin (scope kategori)' }, { value: 'superadmin', label: 'Superadmin (akses penuh)' }]} />
            </div>
          </div>
          {form.role === 'admin' && cats.length > 0 && (
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Scope Kategori</span>
              <p className="mt-0.5 text-[11px] text-slate-500">Centang kategori yang bisa diakses admin ini.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {cats.map(c => {
                  const on = form.categoryScopes.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => toggleFormScope(c.id)}
                      className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition', on ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-blue-400')}>
                      {on && <CheckCircle2 className="h-3.5 w-3.5" />}{c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex items-start gap-2 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3.5 py-3 text-xs text-blue-700 dark:text-blue-300">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>Username tidak dapat diubah setelah dibuat. Password dapat di-reset dari halaman edit pengguna.</span>
          </div>
        </form>
      </Modal>

      {/* Modal edit pengguna */}
      <Modal open={!!edit} onClose={() => !busy && setEdit(null)} title={`Edit — @${edit?.username || ''}`}
        icon={<Pencil className="w-4 h-4 text-amber-400" />} size="md"
        footer={<>
          <button type="button" onClick={() => setEdit(null)} disabled={busy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
          <button type="button" onClick={saveEdit} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{busy ? 'Menyimpan…' : 'Simpan'}
          </button>
        </>}
      >
        {edit && (
          <div className="space-y-4">
            {editErr && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2.5 text-sm text-rose-700 dark:text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />{editErr}
              </div>
            )}
            <Inp label="Nama Lengkap / Tampilan" value={ef.displayName || ''} onChange={v => setEf((p: any) => ({ ...p, displayName: v }))} placeholder="Nama tampilan" />
            <Inp label="Username" value={ef.username || ''} onChange={() => {}} disabled placeholder="Tidak dapat diubah" />
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Role</span>
              <div className="mt-1.5">
                <Dropdown value={ef.role || 'admin'} onChange={v => setEf((p: any) => ({ ...p, role: v }))}
                  options={[{ value: 'admin', label: 'Admin' }, { value: 'superadmin', label: 'Superadmin' }]} />
              </div>
            </div>
            {ef.role === 'admin' && cats.length > 0 && (
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Scope Kategori</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {cats.map(c => {
                    const on = (ef.categoryScopes || []).includes(c.id);
                    return (
                      <button key={c.id} type="button" onClick={() => toggleEfScope(c.id)}
                        className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition', on ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-blue-400')}>
                        {on && <CheckCircle2 className="h-3.5 w-3.5" />}{catName(c.id)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <PwInput label="Reset Password (kosongkan jika tidak diubah)" value={ef.password || ''} onChange={v => setEf((p: any) => ({ ...p, password: v }))} autoComplete="new-password" placeholder="min. 6 karakter" />
            {ef.password && <PasswordStrength value={ef.password} />}
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Status Akun</span>
              <div className="mt-1.5">
                <Dropdown value={ef.active === false ? '0' : '1'} onChange={v => setEf((p: any) => ({ ...p, active: v === '1' }))}
                  options={[{ value: '1', label: 'Aktif' }, { value: '0', label: 'Nonaktif' }]} />
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Konfirmasi hapus */}
      <Modal open={!!delTarget} onClose={() => setDelTarget(null)} title="Hapus Akun"
        icon={<AlertCircle className="w-4 h-4 text-rose-400" />} size="sm"
        footer={<>
          <button type="button" onClick={() => setDelTarget(null)} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold">Batal</button>
          <button type="button" disabled={busy} onClick={() => delTarget && doDelete(delTarget)}
            className="rounded-xl bg-rose-600 hover:bg-rose-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
            Hapus Permanen
          </button>
        </>}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Hapus akun <b>@{delTarget?.username}</b>? Tindakan ini permanen dan tidak dapat dibatalkan. Semua sesi aktif akun ini akan langsung berakhir.
        </p>
      </Modal>
    </div>
  );
}

function Inp({ label, value, onChange, autoComplete, placeholder, disabled }: {
  label: string; value: string; onChange: (v: string) => void;
  autoComplete?: string; placeholder?: string; disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          'mt-1.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition',
          disabled && 'opacity-60 cursor-not-allowed',
        )}
      />
    </label>
  );
}
