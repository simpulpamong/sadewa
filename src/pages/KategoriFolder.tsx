import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Pencil, Save, FolderTree, ChevronDown, ChevronRight, Zap, Loader2, CheckCircle2,
  RefreshCw, FileText, Search, Shapes, BarChart3, ArrowRight, Copy, Trash2, AlertTriangle,
  Tag, Eye, ExternalLink, Settings, Info as InfoIcon,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { IconPicker } from '@/components/IconPicker';
import { getKategoriIcon, suggestKategoriIconId } from '@/components/KategoriIcons';
import { getCategoryLogoSrc, isDamkarCategory } from '@/lib/categoryLogo';
import { Modal, Switch, Dropdown, useDialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory } from '@/types';

type TabState = 'list' | 'stats';

const emptyCat = (): Partial<ReportCategory> => ({
  name: '', slug: '', description: '', order: 0, active: true,
  config: { driveFolder: '' },
} as any);

const emptySub = (categoryId = ''): Partial<ReportSubcategory> => ({
  categoryId, name: '', slug: '', description: '', image: '', order: 0, active: true,
  format: { template: '', fields: [], version: 1 },
  config: { driveFolder: '', reportSheet: '', photoSheet: '', narrativeSheet: '' },
});

export default function KategoriFolder() {
  const { token, isSuper } = useAuth();
  const dialog = useDialog();
  const navigate = useNavigate();
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [editCat, setEditCat] = useState<Partial<ReportCategory> | null>(null);
  const [editSub, setEditSub] = useState<Partial<ReportSubcategory> | null>(null);
  const [subView, setSubView] = useState<ReportSubcategory | null>(null);
  const params = useParams();
  const rawTab = String(params.tab || sessionStorage.getItem('sadewa-admin:kategori:tab') || 'list');
  const tab: TabState = rawTab === 'statistik' || rawTab === 'stats' ? 'stats' : 'list';
  const setTab = (next: TabState) => {
    try { sessionStorage.setItem('sadewa-admin:kategori:tab', next); } catch {}
    navigate(next === 'stats' ? '/kategori/statistik' : '/kategori/daftar', { replace: true });
  };
  const hasData = useRef(false);

  const load = async (firstLoad = false) => {
    if (firstLoad) setLoading(true); else setRefreshing(true);
    setErr('');
    try {
      const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>(
        '/api/admin/categories', { headers: authHeaders(token), fresh: true } as any,
      );
      setCats(r.categories || []);
      setSubs(r.subcategories || []);
      hasData.current = true;
      // Auto-buka semua kategori bila data pertama dimuat
      if (firstLoad && r.categories?.length) {
        setOpenCats(Object.fromEntries(r.categories.map((c: ReportCategory) => [c.id, true])));
      }
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat kategori.');
    } finally {
      setLoading(false); setRefreshing(false);
    }
  };

  useEffect(() => { void load(true); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const provision = async (cat: ReportCategory) => {
    const ok = await dialog.confirm({
      title: 'Otomasi & Aktifkan Kategori', tone: 'info', confirmLabel: 'Aktifkan',
      message: <>Siapkan Folder Drive (foto) dan Spreadsheet ekspor (opsional) untuk <b>{cat.name}</b>? Database utama laporan tetap Firestore.</>,
    });
    if (!ok) return;
    setBusy(cat.id);
    try {
      const r = await api<any>(`/api/admin/categories/${cat.id}/provision`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({}) });
      dialog.toast(r.message || 'Berhasil diaktifkan.', 'success');
      await load(false);
    } catch (e: any) {
      dialog.toast('Gagal: ' + e.message, 'danger');
    } finally { setBusy(null); }
  };

  const saveCat = async () => {
    if (!editCat?.name) { dialog.toast('Nama kategori wajib diisi.', 'warning'); return; }
    setBusy('cat');
    try {
      const { icon, tone, ...rest } = editCat as any;
      const payload = { ...rest, order: Number(rest.order || 0) };
      const url = editCat.id ? `/api/admin/categories/${editCat.id}` : '/api/admin/categories';
      await api<any>(url, { method: editCat.id ? 'PUT' : 'POST', headers: authHeaders(token), body: JSON.stringify(payload) });
      setEditCat(null);
      dialog.toast('Kategori tersimpan.', 'success');
      await load(false);
    } catch (e: any) {
      dialog.toast(e?.message || 'Gagal menyimpan kategori.', 'danger');
    } finally { setBusy(null); }
  };

  const saveSub = async () => {
    if (!editSub?.name || !editSub?.categoryId) { dialog.toast('Nama & kategori sub wajib diisi.', 'warning'); return; }
    setBusy('sub');
    try {
      const catName = cats.find(c => c.id === editSub.categoryId)?.name || '';
      const suggested = !editSub.image ? suggestKategoriIconId(`${editSub.name} ${catName}`) : (editSub.image || '');
      const payload = { ...editSub, image: suggested, order: Number(editSub.order ?? 0) };
      const url = editSub.id ? `/api/admin/subcategories/${editSub.id}` : '/api/admin/subcategories';
      await api<any>(url, { method: editSub.id ? 'PUT' : 'POST', headers: authHeaders(token), body: JSON.stringify(payload) });
      setEditSub(null);
      dialog.toast('Subkategori tersimpan.', 'success');
      await load(false);
    } catch (e: any) {
      dialog.toast(e?.message || 'Gagal menyimpan subkategori.', 'danger');
    } finally { setBusy(null); }
  };

  const duplicateSub = async (sub: ReportSubcategory) => {
    const ok = await dialog.confirm({
      title: 'Duplikat Subkategori', tone: 'info', confirmLabel: 'Duplikat',
      message: <>Buat salinan <b>{sub.name}</b> beserta kolom formatnya (ikon, sheet, folder dikosongkan)?</>,
    });
    if (!ok) return;
    setBusy('dup');
    try {
      const payload = {
        ...emptySub(sub.categoryId),
        name: `${sub.name} (salinan)`,
        slug: '',
        description: sub.description || '',
        format: sub.format,
        active: false, // salinan nonaktif agar tidak langsung terpakai
      };
      await api<any>('/api/admin/subcategories', { method: 'POST', headers: authHeaders(token), body: JSON.stringify(payload) });
      dialog.toast(`Salinan "${sub.name}" dibuat (nonaktif).`, 'success');
      await load(false);
    } catch (e: any) {
      dialog.toast(e?.message || 'Gagal menduplikat.', 'danger');
    } finally { setBusy(null); }
  };

  // Stats per kategori
  const statsPerCat = useMemo(() => cats.map(cat => {
    const children = subs.filter(s => s.categoryId === cat.id);
    const totalFields = children.reduce((n, s) => n + (s.format?.fields?.length || 0), 0);
    const hasFormat = children.some(s => s.format?.fields?.length);
    const hasWa = children.some(s => (s.format as any)?.whatsappTemplate);
    return {
      cat,
      count: children.length,
      active: children.filter(s => s.active !== false).length,
      inactive: children.filter(s => s.active === false).length,
      totalFields,
      hasFormat,
      hasWa,
      driveReady: !!(cat.config?.spreadsheetId && cat.config?.driveRootFolderId),
    };
  }), [cats, subs]);

  const totalFieldsAll = useMemo(() => subs.reduce((n, s) => n + (s.format?.fields?.length || 0), 0), [subs]);
  const totalWa = useMemo(() => subs.filter(s => (s.format as any)?.whatsappTemplate).length, [subs]);

  const visibleCats = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return cats;
    return cats.filter((c) => {
      const children = subs.filter(s => s.categoryId === c.id);
      return `${c.name} ${c.slug} ${c.description || ''}`.toLowerCase().includes(needle)
        || children.some(s => `${s.name} ${s.slug} ${s.description || ''}`.toLowerCase().includes(needle));
    });
  }, [cats, subs, q]);

  const filteredSubs = useCallback((catId: string) => {
    const all = subs.filter(s => s.categoryId === catId);
    if (!q.trim()) return all;
    const needle = q.trim().toLowerCase();
    return all.filter(s => `${s.name} ${s.slug} ${s.description || ''}`.toLowerCase().includes(needle));
  }, [subs, q]);

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="h-5 w-40 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="h-9 w-36 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
        </div>
        {[1, 2, 3].map(i => (
          <div key={i} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 animate-pulse dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-slate-200 dark:bg-slate-700" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-700" />
                <div className="h-3 w-64 rounded bg-slate-100 dark:bg-slate-800" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  const savingCat = busy === 'cat';
  const savingSub = busy === 'sub';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-white">Kategori &amp; Folder</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
            <span><b className="text-slate-700 dark:text-slate-200 tabular-nums">{cats.length}</b> kategori</span>
            <span>·</span>
            <span><b className="text-slate-700 dark:text-slate-200 tabular-nums">{subs.length}</b> subkategori</span>
            <span>·</span>
            <span><b className="text-slate-700 dark:text-slate-200 tabular-nums">{totalFieldsAll}</b> kolom format</span>
            <span>·</span>
            <span><b className="text-slate-700 dark:text-slate-200 tabular-nums">{totalWa}</b> template WA aktif</span>
            {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" /> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-1 shadow-sm">
            {([
              { id: 'list' as const, label: 'Daftar', icon: FolderTree },
              { id: 'stats' as const, label: 'Statistik', icon: BarChart3 },
            ]).map(t => {
              const Icon = t.icon; const on = tab === t.id;
              return (
                <button key={t.id} onClick={() => setTab(t.id)}
                  className={cn('inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all', on ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800')}>
                  <Icon className="h-4 w-4" />{t.label}
                </button>
              );
            })}
          </div>
          <span className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari kategori/subkategori…" className="w-52 rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm dark:border-slate-700 dark:bg-[#0B1120]" />
          </span>
          <button type="button" onClick={() => void load(false)} disabled={refreshing} title="Muat ulang" className="rounded-xl border border-slate-200 p-2 text-slate-400 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          </button>
          {isSuper && (
            <button type="button" onClick={() => setEditCat(emptyCat())} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500">
              <Plus className="h-4 w-4" />Kategori Baru
            </button>
          )}
        </div>
      </div>

      {err ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-500">
          <span className="flex-1">{err}</span>
          <button type="button" onClick={() => void load(false)} className="text-xs font-semibold text-rose-400 underline hover:text-rose-300">Coba lagi</button>
        </div>
      ) : null}

      {/* Stats tab */}
      {tab === 'stats' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Kategori', value: cats.length, icon: FolderTree, tone: 'blue' },
              { label: 'Total Subkategori', value: subs.length, icon: Shapes, tone: 'violet' },
              { label: 'Kolom Format', value: totalFieldsAll, icon: FileText, tone: 'emerald' },
              { label: 'Template WA', value: totalWa, icon: Tag, tone: 'amber' },
            ].map(s => {
              const I = s.icon;
              const t: Record<string, string> = {
                blue: 'bg-blue-500/10 text-blue-600 dark:text-blue-300 border-blue-200/70 dark:border-blue-900/40',
                violet: 'bg-violet-500/10 text-violet-600 dark:text-violet-300 border-violet-200/70 dark:border-violet-900/40',
                emerald: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-900/40',
                amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-300 border-amber-200/70 dark:border-amber-900/40',
              };
              return (
                <div key={s.label} className={cn('rounded-2xl border bg-white px-4 py-3 shadow-sm dark:bg-[#0F172A]', t[s.tone])}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{s.label}</div>
                      <div className="mt-1 text-2xl font-extrabold tabular-nums text-slate-800 dark:text-slate-50">{s.value}</div>
                    </div>
                    <span className={cn('grid h-10 w-10 place-items-center rounded-xl', t[s.tone])}><I className="h-5 w-5" /></span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 font-bold text-sm text-slate-800 dark:text-slate-100">Statistik Per Kategori</div>
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-sm min-w-[700px]">
                <thead className="bg-slate-50/80 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Kategori</th>
                    <th className="text-center px-3 py-3 font-semibold">Sub (aktif)</th>
                    <th className="text-center px-3 py-3 font-semibold">Total Kolom</th>
                    <th className="text-center px-3 py-3 font-semibold">Format</th>
                    <th className="text-center px-3 py-3 font-semibold">Template WA</th>
                    <th className="text-center px-3 py-3 font-semibold">Drive/Sheet</th>
                    <th className="px-3 py-3 font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {statsPerCat.map(stat => (
                    <tr key={stat.cat.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <img src={getCategoryLogoSrc(stat.cat as any)} alt="" className="h-7 w-7 rounded-lg border border-slate-200 bg-white object-contain p-0.5 dark:border-slate-700 dark:bg-slate-800" />
                          <div>
                            <div className="font-semibold text-slate-700 dark:text-slate-200">{stat.cat.name}</div>
                            <div className="text-[11px] text-slate-500">/{stat.cat.slug}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center tabular-nums">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">{stat.active}</span>
                        {stat.inactive ? <span className="text-slate-400">+{stat.inactive}↓</span> : null}
                      </td>
                      <td className="px-3 py-3 text-center tabular-nums font-semibold">{stat.totalFields}</td>
                      <td className="px-3 py-3 text-center">{stat.hasFormat ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mx-auto" /> : <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 text-center">{stat.hasWa ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mx-auto" /> : <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 text-center">{stat.driveReady ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mx-auto" /> : <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1">
                          {isSuper && <button type="button" onClick={() => setEditCat(stat.cat)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500" title="Edit kategori"><Pencil className="h-4 w-4" /></button>}
                          <button type="button" onClick={() => navigate('/format')} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-violet-500" title="Atur format & parser"><FileText className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* List tab */}
      {tab === 'list' && (
        <div className="space-y-3">
          {visibleCats.map(cat => {
            const children = filteredSubs(cat.id);
            const isOpen = openCats[cat.id] ?? true;
            const catLogo = getCategoryLogoSrc(cat as any);
            const provisioning = busy === cat.id;
            const totalF = children.reduce((n, s) => n + (s.format?.fields?.length || 0), 0);
            return (
              <div key={cat.id} className={cn('overflow-hidden rounded-2xl border bg-white transition-all dark:bg-[#0F172A]', cat.config?.spreadsheetId && cat.config?.driveRootFolderId ? 'border-emerald-500/25' : 'border-slate-200 dark:border-slate-800')}>
                {/* Kategori header */}
                <div className="flex items-center gap-3 px-4 py-3.5">
                  <button type="button" onClick={() => setOpenCats(o => ({ ...o, [cat.id]: !isOpen }))} aria-expanded={isOpen} className="shrink-0 text-slate-400 transition hover:text-slate-600 dark:hover:text-slate-200">
                    {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                  <img src={catLogo} alt={cat.name} className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 bg-white object-contain p-1 dark:border-slate-700 dark:bg-slate-800" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {cat.name}
                      {!cat.active ? <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300">nonaktif</span> : null}
                      {cat.config?.spreadsheetId && cat.config?.driveRootFolderId ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />Drive siap
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {cat.description ? <>{cat.description} · </> : null}
                      slug: {cat.slug} · {children.length} sub · {totalF} kolom · logo {isDamkarCategory(cat as any) ? 'Damkar' : 'Satpol PP'}
                    </div>
                  </div>
                  {isSuper && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <button type="button" onClick={() => void provision(cat)} disabled={!!busy} title="Otomasi folder Drive & spreadsheet ekspor" className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600/90 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">
                        {provisioning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                        {cat.config?.spreadsheetId ? 'Otomasi ulang' : 'Aktifkan Drive'}
                      </button>
                      <button type="button" onClick={() => setEditCat(cat)} disabled={!!busy} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800" title="Edit kategori"><Pencil className="h-4 w-4" /></button>
                      <button type="button" onClick={() => setEditSub(emptySub(cat.id))} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
                        <Plus className="h-3.5 w-3.5" />Tambah Sub
                      </button>
                    </div>
                  )}
                </div>

                {/* Subkategori */}
                {isOpen && (
                  <div className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800/80 dark:border-slate-800">
                    {!children.length ? (
                      <div className="px-12 py-4 text-sm text-slate-500 flex items-center gap-2">
                        <Shapes className="h-4 w-4 text-slate-300" />Belum ada subkategori.
                        {isSuper && (
                          <button type="button" onClick={() => setEditSub(emptySub(cat.id))} className="ml-1 text-blue-500 hover:underline text-xs font-semibold inline-flex items-center gap-1">
                            <Plus className="h-3 w-3" />Tambah sekarang
                          </button>
                        )}
                      </div>
                    ) : null}
                    {children.map(sub => {
                      const Icon = getKategoriIcon(sub.image);
                      const fieldCount = sub.format?.fields?.length || 0;
                      const hasWaTemplate = !!(sub.format as any)?.whatsappTemplate;
                      return (
                        <div key={sub.id} className="flex items-center gap-3 px-6 py-3 transition hover:bg-slate-50/60 dark:hover:bg-slate-800/20 sm:px-12 group">
                          <span title={Icon ? `Ikon: ${sub.image}` : 'Belum ada ikon'} className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-slate-50 shadow-sm dark:bg-slate-900/60">
                            {Icon
                              ? <Icon size={44} aria-label={`Ikon ${sub.name}`} />
                              : <span className="grid h-full w-full place-items-center rounded-xl border border-dashed border-slate-300 text-slate-400 dark:border-slate-700"><Shapes className="h-4 w-4" /></span>
                            }
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                              {sub.name}
                              {!sub.active && <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300">nonaktif</span>}
                              {sub.image && <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">ikon {sub.image}</span>}
                              {fieldCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                                  <FileText className="h-3 w-3" />{fieldCount} kolom
                                </span>
                              )}
                              {hasWaTemplate && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/20 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">
                                  <Tag className="h-3 w-3" />WA template
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              slug: {sub.slug}
                              {sub.config?.reportSheet ? ` · sheet: ${sub.config.reportSheet}` : ''}
                              {sub.config?.driveFolder ? ` · drive: ${sub.config.driveFolder}` : ''}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button type="button" onClick={() => setSubView(sub)} title="Lihat detail format" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500"><Eye className="h-3.5 w-3.5" /></button>
                            {isSuper && (
                              <>
                                <button type="button" onClick={() => navigate('/format')} title="Edit kolom format" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-violet-500"><FileText className="h-3.5 w-3.5" /></button>
                                <button type="button" onClick={() => void duplicateSub(sub)} disabled={!!busy} title="Duplikat subkategori" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-amber-500 disabled:opacity-30"><Copy className="h-3.5 w-3.5" /></button>
                                <button type="button" onClick={() => setEditSub({ ...sub, image: sub.image ?? '' })} disabled={!!busy} title="Edit subkategori" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500 disabled:opacity-30"><Pencil className="h-3.5 w-3.5" /></button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {!visibleCats.length && !loading && (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500 dark:border-slate-700">
              {cats.length
                ? 'Tidak ada kategori/subkategori yang cocok dengan pencarian.'
                : <>Belum ada kategori. {isSuper ? 'Buat kategori baru atau jalankan bootstrap default via API /api/admin/bootstrap-defaults.' : ''}</>}
            </div>
          )}
        </div>
      )}

      {/* Modal detail subkategori */}
      <Modal open={!!subView} onClose={() => setSubView(null)} title={subView ? `Detail — ${subView.name}` : ''} icon={<Shapes className="h-4 w-4 text-blue-400" />} size="xl"
        footer={
          <div className="flex flex-wrap gap-2">
            {isSuper && (
              <button type="button" onClick={() => { setSubView(null); if (subView) setEditSub({ ...subView, image: subView.image ?? '' }); }} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"><Pencil className="h-4 w-4" />Edit</button>
            )}
            <button type="button" onClick={() => navigate('/format')} className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500"><FileText className="h-4 w-4" />Format &amp; Parser</button>
          </div>
        }
      >
        {subView && (
          <div className="space-y-4">
            {/* Ikon + meta */}
            <div className="flex items-center gap-4">
              <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-slate-50 shadow dark:bg-slate-900/60">
                {(() => { const I = getKategoriIcon(subView.image); return I ? <I size={64} /> : <Shapes className="h-8 w-8 text-slate-400" />; })()}
              </span>
              <div>
                <div className="text-base font-bold text-slate-800 dark:text-slate-100">{subView.name}</div>
                <div className="text-sm text-slate-500">/{subView.slug}</div>
                {subView.description && <div className="mt-1 text-xs text-slate-500">{subView.description}</div>}
              </div>
            </div>
            {/* Kolom format */}
            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Kolom Format ({subView.format?.fields?.length || 0})</h4>
              {(subView.format?.fields?.length || 0) > 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Label</th>
                        <th className="text-left px-3 py-2 font-semibold">Key</th>
                        <th className="text-left px-3 py-2 font-semibold">Tipe</th>
                        <th className="text-center px-3 py-2 font-semibold">Wajib</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {(subView.format?.fields || []).map((f, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">{f.label}</td>
                          <td className="px-3 py-2 font-mono text-[12px] text-slate-500">{f.key}</td>
                          <td className="px-3 py-2 text-slate-500 capitalize">{f.type || 'text'}</td>
                          <td className="px-3 py-2 text-center">{f.required ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mx-auto" /> : <span className="text-slate-300">—</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-6 text-center text-sm text-slate-500">
                  Belum ada kolom format. <button type="button" onClick={() => navigate('/format')} className="text-blue-500 hover:underline">Tambahkan di Format &amp; Parser →</button>
                </div>
              )}
            </div>
            {/* Konfigurasi */}
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { label: 'Folder Drive', value: subView.config?.driveFolder || '-' },
                { label: 'Sheet Laporan', value: subView.config?.reportSheet || '-' },
                { label: 'Sheet Foto', value: subView.config?.photoSheet || '-' },
                { label: 'Sheet Narasi', value: subView.config?.narrativeSheet || '-' },
              ].map(r => (
                <div key={r.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{r.label}</div>
                  <div className="mt-0.5 text-sm text-slate-700 dark:text-slate-200">{r.value}</div>
                </div>
              ))}
            </div>
            {/* Template WA */}
            {(subView.format as any)?.whatsappTemplate && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Pratinjau Template WhatsApp</h4>
                <pre className="max-h-48 overflow-y-auto rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-3 font-sans text-xs leading-relaxed text-slate-700 dark:bg-emerald-950/20 dark:text-slate-200 custom-scrollbar whitespace-pre-wrap">{(subView.format as any).whatsappTemplate}</pre>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Modal kategori */}
      <Modal
        open={!!editCat && isSuper}
        onClose={() => { if (!savingCat) setEditCat(null); }}
        title={editCat?.id ? 'Edit Kategori' : 'Kategori Baru'}
        icon={<FolderTree className="h-4 w-4 text-blue-400" />}
        size="lg"
        footer={<>
          <button type="button" onClick={() => setEditCat(null)} disabled={savingCat} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50 dark:border-slate-600">Batal</button>
          <button type="button" onClick={saveCat} disabled={savingCat} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60">
            {savingCat ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{savingCat ? 'Menyimpan…' : 'Simpan'}
          </button>
        </>}
      >
        {editCat && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800/40">
              <img src={getCategoryLogoSrc(editCat as any)} alt="" className="h-12 w-12 rounded-xl border border-slate-200 bg-white object-contain p-1 dark:border-slate-700 dark:bg-slate-900" />
              <div className="text-sm">
                <div className="font-semibold">Logo kategori otomatis</div>
                <div className="text-xs text-slate-500">{isDamkarCategory(editCat as any) ? 'Damkar' : 'Satpol PP'} · tidak perlu dipilih manual.</div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Inp label="Nama" value={editCat.name || ''} onChange={v => setEditCat({ ...editCat, name: v })} />
              <Inp label="Slug" value={editCat.slug || ''} onChange={v => setEditCat({ ...editCat, slug: v })} placeholder="otomatis dari nama" />
              <div className="sm:col-span-2"><Inp label="Deskripsi" value={editCat.description || ''} onChange={v => setEditCat({ ...editCat, description: v })} /></div>
              <Inp label="Urutan" type="number" value={String(editCat.order ?? 0)} onChange={v => setEditCat({ ...editCat, order: Number(v) })} />
              <Inp label="Folder Drive (nama folder utama)" value={editCat.config?.driveFolder || ''} onChange={v => setEditCat({ ...editCat, config: { ...(editCat.config || {}), driveFolder: v } })} />
            </div>
            <Switch checked={editCat.active !== false} onChange={v => setEditCat({ ...editCat, active: v })} label="Aktif" size="sm" />
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3.5 py-3 text-xs text-blue-700 dark:text-blue-300">
              <InfoIcon className="inline h-3.5 w-3.5 mr-1" />Setelah menyimpan, klik <b>Aktifkan Drive</b> untuk menyiapkan Folder Drive dan Spreadsheet ekspor secara otomatis.
            </div>
          </div>
        )}
      </Modal>

      {/* Modal subkategori */}
      <Modal
        open={!!editSub && isSuper}
        onClose={() => { if (!savingSub) setEditSub(null); }}
        title={editSub?.id ? 'Edit Subkategori' : 'Subkategori Baru'}
        icon={<Shapes className="h-4 w-4 text-blue-400" />}
        size="xl"
        footer={<>
          <button type="button" onClick={() => setEditSub(null)} disabled={savingSub} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50 dark:border-slate-600">Batal</button>
          <button type="button" onClick={saveSub} disabled={savingSub} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60">
            {savingSub ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{savingSub ? 'Menyimpan…' : 'Simpan'}
          </button>
        </>}
      >
        {editSub && (
          <div className="space-y-4">
            {/* Info hint */}
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3.5 py-3 text-xs text-blue-700 dark:text-blue-300">
              <InfoIcon className="inline h-3.5 w-3.5 mr-1" />Kolom laporan (tipe teks/tanggal/jam/lokasi/dropdown/checklist) dikonfigurasi di menu <b>Format &amp; Parser</b> — persis seperti Google Form.
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Inp label="Nama" value={editSub.name || ''} onChange={v => setEditSub({ ...editSub, name: v })} />
              <Inp label="Slug" value={editSub.slug || ''} onChange={v => setEditSub({ ...editSub, slug: v })} placeholder="otomatis dari nama" />
              <div className="sm:col-span-2"><Inp label="Deskripsi" value={editSub.description || ''} onChange={v => setEditSub({ ...editSub, description: v })} /></div>
              <Inp label="Urutan" type="number" value={String(editSub.order ?? 0)} onChange={v => setEditSub({ ...editSub, order: Number(v) })} />
              <Inp label="Folder Drive" value={editSub.config?.driveFolder || ''} onChange={v => setEditSub({ ...editSub, config: { ...(editSub.config || {}), driveFolder: v } })} />
              <Inp label="Tab Sheet Laporan (ekspor, opsional)" value={editSub.config?.reportSheet || ''} onChange={v => setEditSub({ ...editSub, config: { ...(editSub.config || {}), reportSheet: v } })} />
              <Inp label="Tab Sheet Foto (ekspor, opsional)" value={editSub.config?.photoSheet || ''} onChange={v => setEditSub({ ...editSub, config: { ...(editSub.config || {}), photoSheet: v } })} />
              <div className="sm:col-span-2">
                <Inp label="Tab Sheet Narasi (ekspor, opsional)" value={editSub.config?.narrativeSheet || ''} onChange={v => setEditSub({ ...editSub, config: { ...(editSub.config || {}), narrativeSheet: v } })} />
              </div>
            </div>

            {/* Ikon React */}
            <IconPicker value={editSub.image || ''} onChange={v => setEditSub({ ...editSub, image: v })} />

            <Switch checked={editSub.active !== false} onChange={v => setEditSub({ ...editSub, active: v })} label="Aktif" size="sm" />
          </div>
        )}
      </Modal>
    </div>
  );
}

type InpProps = { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string };
function Inp({ label, value, onChange, placeholder, type = 'text' }: InpProps) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-100" />
    </label>
  );
}