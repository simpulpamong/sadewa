/**
 * Halaman Sampah — daftar laporan yang di-soft-delete.
 * Fitur: pulihkan ke Firestore, hapus permanen (Firestore + Drive),
 * filter kategori/subkategori/rentang tanggal, pencarian, stats bar.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw, RotateCcw, Trash2, AlertTriangle, Image as ImageIcon,
  MapPin, X, FolderOpen, Eye,
} from 'lucide-react';
import { syncNote, type SideEffects } from '@/lib/syncNote';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Modal, ImageLightbox, useDialog, type LightboxImage } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory } from '@/types';

interface TrashItem {
  id: string;
  reportId?: string;
  categoryId?: string;
  subcategoryId?: string;
  lokasi?: string;
  pelapor?: string;
  tanggal?: string;
  waktuSubmit?: string;
  deletedAt?: string | number;
  jumlahFoto?: number;
  folderDrive?: string;
  lat?: number; longitude?: number; latitude?: number;
  photos?: Array<{ link?: string; fileId?: string; namaFile?: string }>;
  status?: string;
}

function statBadge(label: string, value: React.ReactNode, tone: string) {
  const tones: Record<string, string> = {
    rose: 'border-rose-200/70 bg-rose-500/5 text-rose-600 dark:border-rose-900/40 dark:text-rose-300',
    amber: 'border-amber-200/70 bg-amber-500/5 text-amber-600 dark:border-amber-900/40 dark:text-amber-300',
    slate: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300',
    blue: 'border-blue-200/70 bg-blue-500/5 text-blue-600 dark:border-blue-900/40 dark:text-blue-300',
  };
  return (
    <div className={cn('rounded-2xl border px-4 py-3 shadow-sm', tones[tone] || tones.slate)}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-extrabold tabular-nums">{value}</div>
    </div>
  );
}

export default function Sampah() {
  const { token, isSuper, user } = useAuth();
  const dialog = useDialog();
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState<TrashItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [lb, setLb] = useState<{ open: boolean; images: LightboxImage[]; index: number }>({ open: false, images: [], index: 0 });
  const [detailItem, setDetailItem] = useState<TrashItem | null>(null);

  /* ----- Load meta ----- */
  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>('/api/admin/categories', { headers: authHeaders(token) });
        setCats(r.categories || []);
        setSubs(r.subcategories || []);
      } catch {}
    })();
  }, [token]);

  /* ----- Load sampah ----- */
  const load = async () => {
    setLoading(true); setErr('');
    try {
      const r = await api<{ success: true; items: TrashItem[] }>(`/api/admin/rekap?trash=1`, { headers: authHeaders(token) });
      setItems((r.items || []) as TrashItem[]);
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Pulihkan ----- */
  const restore = async (it: TrashItem) => {
    setBusy(true); setMsg(''); setErr('');
    try {
      const note = syncNote(await api<SideEffects>(`/api/admin/rekap/${it.id}/restore`, { method: 'POST', headers: authHeaders(token) }));
      setMsg(`Dipulihkan: ${it.reportId || it.id}. ${note || 'Spreadsheet dan foto Drive ikut kembali.'}`);
      void load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  /* ----- Hapus permanen ----- */
  const delPermanent = async (it: TrashItem) => {
    setBusy(true); setMsg(''); setErr(''); setConfirm(null);
    try {
      const note = syncNote(await api<SideEffects>(`/api/admin/rekap/${it.id}`, { method: 'DELETE', headers: authHeaders(token) }));
      setMsg(`Dihapus permanen: ${it.reportId || it.id}. ${note || 'Foto berada di Sampah Drive dan dibersihkan Google setelah 30 hari.'}`);
      void load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const restoreAll = async () => {
    if (!items.length) return;
    const ok = await dialog.confirm({
      title: 'Pulihkan Semua',
      message: `Pulihkan ${items.length} laporan dari sampah?`,
      confirmLabel: 'Pulihkan Semua',
      cancelLabel: 'Batal',
      tone: 'info',
    });
    if (!ok) return;
    setBusy(true); setMsg(''); setErr('');
    let okCount = 0; let fail = 0;
    for (const it of items) {
      try { await api(`/api/admin/rekap/${it.id}/restore`, { method: 'POST', headers: authHeaders(token) }); okCount++; }
      catch { fail++; }
    }
    setBusy(false);
    if (okCount) setMsg(`${okCount} laporan dipulihkan.${fail ? ` ${fail} gagal.` : ''}`);
    if (!okCount && fail) setErr(`Gagal memulihkan ${fail} laporan.`);
    void load();
  };

  const deleteAllPermanent = async () => {
    if (!items.length) return;
    const ok = await dialog.confirm({
      title: 'Hapus Permanen Semua',
      message: `Hapus permanen ${items.length} laporan di sampah? Data laporan dan file Drive akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`,
      confirmLabel: 'Hapus Permanen Semua',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true); setMsg(''); setErr('');
    let okCount = 0; let fail = 0;
    for (const it of items) {
      try { await api(`/api/admin/rekap/${it.id}`, { method: 'DELETE', headers: authHeaders(token) }); okCount++; }
      catch { fail++; }
    }
    setBusy(false);
    if (okCount) setMsg(`${okCount} laporan dihapus permanen.${fail ? ` ${fail} gagal.` : ''}`);
    if (!okCount && fail) setErr(`Gagal menghapus permanen ${fail} laporan.`);
    void load();
  };

  /* ----- Foto lightbox ----- */
  const openPhotos = (it: TrashItem) => {
    const imgs: LightboxImage[] = (Array.isArray(it.photos) ? it.photos : []).map((p: any) => ({
      src: p.link || (p.fileId ? `https://drive.google.com/uc?export=view&id=${p.fileId}` : ''),
      name: p.namaFile, fileId: p.fileId, link: p.link,
    })).filter((x: LightboxImage) => x.src);
    if (!imgs.length) { setErr('Tidak ada tautan foto tersimpan untuk laporan ini.'); return; }
    setLb({ open: true, images: imgs, index: 0 });
  };

  /* ----- Derived values ----- */
  const scopeNames = (user?.categoryScopes || []).map(id => cats.find(c => c.id === id)?.name || id).filter(Boolean);
  const scopeNote = !isSuper ? (scopeNames.length ? `Admin ${scopeNames.join(', ')}` : 'Admin') : null;
  const catName = (id: string) => cats.find(c => c.id === id)?.name || id || '-';
  const subName = (id: string) => subs.find(s => s.id === id)?.name || id || '-';
  const filtered = items;
  const gpsCount = useMemo(() => items.filter(it => Number.isFinite(Number(it.lat ?? it.latitude)) && Number.isFinite(Number(it.longitude ?? (it as any).lng))).length, [items]);
  const photoCount = useMemo(() => items.reduce((n, it) => n + (Number(it.jumlahFoto) || 0), 0), [items]);

  /* ---------------------------------------------------------------- Render */

  return (
    <div className="space-y-5">
      {/* Stats bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {statBadge('Total Sampah', items.length, 'rose')}
        {statBadge('Titik GPS', gpsCount, 'blue')}
        {statBadge('Total Foto', photoCount, 'slate')}
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-800 dark:text-white">Sampah</h2>
            {scopeNote && <span className="inline-flex items-center rounded-full border border-blue-200/80 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300">{scopeNote}</span>}
          </div>
          <p className="mt-0.5 text-sm text-slate-500">Laporan yang dihapus sementara. Item akan dihapus permanen otomatis setelah 7 hari.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void load()} aria-label="Muat ulang" title="Muat ulang"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 shadow-sm transition">
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </button>
          <button type="button" disabled={busy || items.length === 0} onClick={() => void restoreAll()}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 transition">
            <RotateCcw className="h-4 w-4" />Pulihkan Semua
          </button>
          {isSuper && (
            <button type="button" disabled={busy || items.length === 0} onClick={() => void deleteAllPermanent()}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-2.5 text-sm font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 disabled:opacity-50 transition">
              <Trash2 className="h-4 w-4" />Hapus Permanen Semua
            </button>
          )}
        </div>
      </div>

      {msg && <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-4 py-3 text-sm">{msg}</div>}
      {err && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 px-4 py-3 text-sm flex items-center gap-2">
          <span className="flex-1">{err}</span>
          <button onClick={() => setErr('')}><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Tabel */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900/30">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1.5">
            <Trash2 className="h-3.5 w-3.5" />Daftar Sampah
          </span>
          <span className="text-[11px] text-slate-400">{filtered.length} laporan</span>
        </div>
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-sm min-w-[700px]">
            <thead className="bg-slate-50/80 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">ID / Waktu</th>
                <th className="px-4 py-3 text-left font-semibold">Kategori</th>
                <th className="px-4 py-3 text-left font-semibold">Lokasi</th>
                <th className="px-4 py-3 text-left font-semibold">Foto/GPS</th>
                <th className="px-4 py-3 text-left font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.map((it: TrashItem) => {
                const lat = Number(it.lat ?? it.latitude);
                const lng = Number((it as any).lng ?? it.longitude);
                const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
                return (
                  <tr key={it.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20 transition-colors">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setDetailItem(it)} className="font-medium text-blue-600 dark:text-blue-400 hover:underline">{it.reportId || '-'}</button>
                      <div className="text-[11px] text-slate-500 mt-0.5">{it.waktuSubmit || it.tanggal || '-'}</div>
                      {it.deletedAt && <div className="text-[10px] text-rose-400 mt-0.5">Dihapus: {typeof it.deletedAt === 'number' ? new Date(it.deletedAt).toLocaleString('id-ID') : String(it.deletedAt)}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">{catName(it.categoryId || '')}</div>
                      <div className="text-[11px] text-slate-500">{subName(it.subcategoryId || '')}</div>
                    </td>
                    <td className="px-4 py-3 max-w-[220px]">
                      <div className="truncate text-slate-700 dark:text-slate-200" title={it.lokasi}>{it.lokasi || '-'}</div>
                      {it.pelapor && <div className="truncate text-[11px] text-slate-500">{it.pelapor}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1">
                        <button type="button" onClick={() => openPhotos(it)} className="inline-flex items-center gap-1 text-[12px] text-blue-500 hover:underline">
                          <ImageIcon className="h-3.5 w-3.5" />{it.jumlahFoto ?? 0} foto
                        </button>
                        {hasGps && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold rounded-full bg-blue-500/10 px-1.5 py-0.5 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                            <MapPin className="h-2.5 w-2.5" />GPS
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button type="button" onClick={() => setDetailItem(it)} title="Detail laporan" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500 transition"><Eye className="h-4 w-4" /></button>
                        <button type="button" disabled={busy} onClick={() => restore(it)} title="Pulihkan laporan" className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50 transition">
                          <RotateCcw className="h-3.5 w-3.5" />Pulihkan
                        </button>
                        {isSuper && (
                          <button type="button" disabled={busy} onClick={() => setConfirm(it)} title="Hapus permanen" className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/5 px-2.5 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 disabled:opacity-50 transition">
                            <Trash2 className="h-3.5 w-3.5" />Hapus Permanen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!filtered.length && !loading && (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-500">
                    <Trash2 className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                    Sampah kosong.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detail modal */}
      <Modal
        open={!!detailItem}
        onClose={() => setDetailItem(null)}
        title={detailItem?.reportId ? `Detail — ${detailItem.reportId}` : 'Detail Laporan Sampah'}
        icon={<Trash2 className="h-4 w-4 text-rose-400" />}
        size="md"
        footer={
          detailItem ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => { const it = detailItem; setDetailItem(null); restore(it); }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">
                <RotateCcw className="h-4 w-4" />Pulihkan
              </button>
              <button type="button" disabled={busy} onClick={() => { const it = detailItem; setDetailItem(null); setConfirm(it); }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
                <Trash2 className="h-4 w-4" />Hapus Permanen
              </button>
              {detailItem.folderDrive && (
                <a href={detailItem.folderDrive} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/30">
                  <FolderOpen className="h-4 w-4" />Folder Drive
                </a>
              )}
            </div>
          ) : undefined
        }
      >
        {detailItem && (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { label: 'ID Laporan', value: detailItem.reportId || '-' },
                { label: 'Waktu Submit', value: detailItem.waktuSubmit || '-' },
                { label: 'Kategori', value: catName(detailItem.categoryId || '') },
                { label: 'Subkategori', value: subName(detailItem.subcategoryId || '') },
                { label: 'Tanggal', value: detailItem.tanggal || '-' },
                { label: 'Jumlah Foto', value: String(detailItem.jumlahFoto ?? 0) },
              ].map(r => (
                <div key={r.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{r.label}</div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">{r.value}</div>
                </div>
              ))}
            </div>
            {detailItem.lokasi && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3.5 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Lokasi</div>
                <div className="mt-0.5 text-sm text-slate-700 dark:text-slate-200">{detailItem.lokasi}</div>
              </div>
            )}
            {Number.isFinite(Number(detailItem.lat ?? detailItem.latitude)) && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <iframe
                  title="Peta sampah"
                  src={`https://www.google.com/maps?q=${Number(detailItem.lat ?? detailItem.latitude).toFixed(6)},${Number((detailItem as any).lng ?? detailItem.longitude).toFixed(6)}&output=embed&z=16`}
                  className="w-full h-[200px] bg-slate-100 dark:bg-slate-900"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            )}
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3.5 py-3 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="inline h-3.5 w-3.5 mr-1" />
              Hapus Permanen menghapus data laporan dan mencoba menghapus folder Drive. Tindakan ini tidak dapat dibatalkan dari aplikasi.
            </div>
          </div>
        )}
      </Modal>

      {/* Konfirmasi hapus permanen */}
      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Hapus Permanen"
        icon={<AlertTriangle className="h-4 w-4 text-rose-400" />}
        size="sm"
        footer={<>
          <button onClick={() => setConfirm(null)} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold">Batal</button>
          <button disabled={busy} onClick={() => void delPermanent(confirm!)} className="rounded-xl bg-rose-600 hover:bg-rose-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">Hapus Permanen</button>
        </>}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Laporan <b>{confirm?.reportId}</b> akan dihapus permanen beserta file/folder Drive-nya. Tindakan ini tidak dapat dibatalkan dari aplikasi.
        </p>
      </Modal>

      <ImageLightbox open={lb.open} images={lb.images} index={lb.index} onClose={() => setLb(s => ({ ...s, open: false }))} onIndex={i => setLb(s => ({ ...s, index: i }))} />
    </div>
  );
}
