import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronRight, Download, ExternalLink, File, FileArchive, FileAudio, FileImage,
  FileSpreadsheet, FileText, FileVideo, Folder, FolderOpen, FolderPlus, HardDrive, Home,
  Image as ImageIcon, Info, LayoutGrid, List, Loader2, MoreHorizontal, RefreshCw, Search,
  Trash2, Upload, X, RotateCcw, Pencil, FolderInput, Copy, AlertTriangle, FolderSearch,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Modal, ImageLightbox, useDialog, type LightboxImage } from '@/components/ui';
import { cn } from '@/lib/cn';

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number;
  createdTime: string | null;
  modifiedTime: string | null;
  parents: string[];
  webViewLink: string;
  webContentLink: string;
  iconLink: string;
  thumbnailLink: string;
  trashed: boolean;
  owner: string;
  modifiedBy: string;
};

type Breadcrumb = { id: string; name: string };
type StorageInfo = { limit: number | null; usage: number | null; usageInDrive: number | null; usageInDriveTrash: number; percentUsed?: number | null; trashCount?: number; trashHasMore?: boolean; quotaAvailable?: boolean };

const FOLDER_MIME = 'application/vnd.google-apps.folder';

function fmtBytes(n: number, emptyLabel = '0 B') {
  if (!Number.isFinite(n) || n < 0) return emptyLabel;
  if (n === 0) return emptyLabel;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
function fmtDate(s: string | null) {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function kindOf(mime: string, isFolder: boolean): 'folder' | 'image' | 'video' | 'audio' | 'pdf' | 'sheet' | 'doc' | 'archive' | 'other' {
  if (isFolder) return 'folder';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('spreadsheet') || mime.includes('excel') || mime.includes('csv')) return 'sheet';
  if (mime.includes('document') || mime.includes('word') || mime.includes('text/') || mime.includes('presentation') || mime.includes('powerpoint')) return 'doc';
  if (mime.includes('zip') || mime.includes('rar') || mime.includes('tar') || mime.includes('7z') || mime.includes('compressed')) return 'archive';
  return 'other';
}
function KindIcon({ mime, isFolder, className }: { mime: string; isFolder: boolean; className?: string }) {
  const k = kindOf(mime, isFolder);
  const cls = cn('h-5 w-5', className);
  if (k === 'folder') return <Folder className={cn(cls, 'text-amber-500')} />;
  if (k === 'image') return <FileImage className={cn(cls, 'text-emerald-500')} />;
  if (k === 'video') return <FileVideo className={cn(cls, 'text-violet-500')} />;
  if (k === 'audio') return <FileAudio className={cn(cls, 'text-pink-500')} />;
  if (k === 'pdf') return <FileText className={cn(cls, 'text-rose-500')} />;
  if (k === 'sheet') return <FileSpreadsheet className={cn(cls, 'text-green-600')} />;
  if (k === 'doc') return <FileText className={cn(cls, 'text-blue-500')} />;
  if (k === 'archive') return <FileArchive className={cn(cls, 'text-orange-500')} />;
  return <File className={cn(cls, 'text-slate-400')} />;
}
function isPreviewable(mime: string) {
  return mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf' || mime.startsWith('text/');
}

async function fetchBlobUrl(path: string, token: string): Promise<string> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, credentials: 'include' });
  if (!res.ok) {
    let msg = `Gagal memuat file (${res.status})`;
    try { const j = await res.json(); if (j?.message) msg = j.message; } catch {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export default function Drive() {
  const { token, isSuper } = useAuth();
  const dialog = useDialog();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [configured, setConfigured] = useState<boolean | null>(null);
  const [rootId, setRootId] = useState('');
  const [currentId, setCurrentId] = useState('');
  const [breadcrumb, setBreadcrumb] = useState<Breadcrumb[]>([]);
  const [items, setItems] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [q, setQ] = useState('');
  const [qDraft, setQDraft] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [showTrash, setShowTrash] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [accountEmail, setAccountEmail] = useState('');

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [moveTarget, setMoveTarget] = useState<DriveFile | null>(null);
  const [movePicker, setMovePicker] = useState<{ id: string; name: string; stack: Breadcrumb[]; folders: DriveFile[]; loading: boolean }>({ id: '', name: '', stack: [], folders: [], loading: false });
  const [detail, setDetail] = useState<DriveFile | null>(null);
  const [preview, setPreview] = useState<{ file: DriveFile; url: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [lb, setLb] = useState<{ open: boolean; images: LightboxImage[]; index: number }>({ open: false, images: [], index: 0 });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<{ name: string; pct: number } | null>(null);

  const [emptyScan, setEmptyScan] = useState<{ open: boolean; loading: boolean; items: Array<{ id: string; name: string; path: string }> }>({ open: false, loading: false, items: [] });

  const selectedItems = useMemo(() => items.filter(i => selected.has(i.id)), [items, selected]);
  const allSelected = items.length > 0 && selected.size === items.length;
  const someSelected = selected.size > 0 && !allSelected;

  const loadConfig = useCallback(async () => {
    try {
      const r = await api<{ success: true; configured: boolean; rootId: string; root: any }>('/api/admin/drive/config', { headers: authHeaders(token), swr: false });
      setConfigured(Boolean(r.configured));
      setRootId(r.rootId || '');
      setCurrentId((prev) => prev || r.rootId || '');
    } catch (e: any) {
      setConfigured(false);
      setErr(e.message || 'Gagal memuat konfigurasi Drive.');
    }
  }, [token]);

  const loadStorage = useCallback(async () => {
    try {
      const r = await api<{ success: true; storage: StorageInfo; user: { displayName: string; emailAddress: string } }>('/api/admin/drive/storage', { headers: authHeaders(token), swr: false });
      setStorage(r.storage);
      // Email service account sengaja tidak ditampilkan.
      setAccountEmail('');
    } catch { /* non-blocking */ }
  }, [token]);

  const loadList = useCallback(async (folderId: string, opts?: { trash?: boolean; query?: string }) => {
    if (!folderId && !opts?.trash) return;
    setLoading(true); setErr('');
    try {
      const params = new URLSearchParams();
      if (opts?.trash) {
        params.set('trashed', '1');
        params.set('global', '1');
        if (opts.query) params.set('q', opts.query);
      } else {
        if (folderId) params.set('parentId', folderId);
        if (opts?.query) params.set('q', opts.query);
      }
      const r = await api<{ success: true; files: DriveFile[]; breadcrumb: Breadcrumb[]; parentId: string }>(`/api/admin/drive/list?${params.toString()}`, { headers: authHeaders(token), swr: false });
      setItems(r.files || []);
      setBreadcrumb(r.breadcrumb || []);
      setSelected(new Set());
    } catch (e: any) {
      setErr(e.message || 'Gagal memuat file Drive.');
      setItems([]);
    } finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void loadConfig(); void loadStorage(); }, [loadConfig, loadStorage]);
  useEffect(() => {
    if (configured && (currentId || showTrash)) void loadList(currentId, { trash: showTrash, query: q });
  }, [configured, currentId, showTrash, q, loadList]);

  const openFolder = (f: DriveFile) => {
    if (!f.isFolder) { void openPreview(f); return; }
    setShowTrash(false);
    setQ(''); setQDraft('');
    setCurrentId(f.id);
  };
  const goUp = () => {
    if (breadcrumb.length > 1) {
      const parent = breadcrumb[breadcrumb.length - 2];
      setCurrentId(parent.id);
    } else if (rootId) {
      setCurrentId(rootId);
    }
  };
  const goBreadcrumb = (id: string) => { setShowTrash(false); setQ(''); setQDraft(''); setCurrentId(id); };

  const refresh = () => { void loadList(currentId, { trash: showTrash, query: q }); void loadStorage(); };

  const toggleSelect = (id: string) => {
    setSelected(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };
  const toggleSelectAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(items.map(i => i.id)));
  };

  const openPreview = async (file: DriveFile) => {
    if (file.isFolder) { openFolder(file); return; }
    // File Google Workspace (Docs/Sheets/Slides) lebih pas dibuka langsung di Google.
    const isGoogleWorkspace = file.mimeType.startsWith('application/vnd.google-apps.');
    if (isGoogleWorkspace) {
      if (file.webViewLink) {
        window.open(file.webViewLink, '_blank', 'noopener,noreferrer');
        return;
      }
      // fallback: coba preview PDF
    }
    if (!isPreviewable(file.mimeType)) {
      setDetail(file);
      return;
    }

    // Foto: pakai ImageLightbox yang sama dengan halaman lain (Sampah/Rekap).
    if (file.mimeType.startsWith('image/')) {
      const imageItems = items.filter((it) => !it.isFolder && it.mimeType.startsWith('image/'));
      const gallery: LightboxImage[] = imageItems.map((it) => ({
        src: `/api/admin/drive/preview/${encodeURIComponent(it.id)}?token=${encodeURIComponent(token || '')}`,
        name: it.name,
        link: it.webViewLink || undefined,
      }));
      const idx = imageItems.findIndex((it) => it.id === file.id);
      setLb({ open: true, images: gallery.length ? gallery : [{ src: `/api/admin/drive/preview/${encodeURIComponent(file.id)}?token=${encodeURIComponent(token || '')}`, name: file.name, link: file.webViewLink || undefined }], index: Math.max(0, idx) });
      return;
    }

    setPreviewLoading(true); setErr('');
    try {
      const url = await fetchBlobUrl(`/api/admin/drive/preview/${encodeURIComponent(file.id)}`, token || '');
      setPreview(p => { if (p?.url) URL.revokeObjectURL(p.url); return { file, url }; });
    } catch (e: any) {
      // fallback ke Google Drive bila preview gagal
      if (file.webViewLink) window.open(file.webViewLink, '_blank', 'noopener,noreferrer');
      else setErr(e.message || 'Gagal memuat pratinjau.');
    } finally { setPreviewLoading(false); }
  };
  const closePreview = () => setPreview(p => { if (p?.url) URL.revokeObjectURL(p.url); return null; });

  const downloadFile = async (file: DriveFile) => {
    try {
      const url = await fetchBlobUrl(`/api/admin/drive/download/${encodeURIComponent(file.id)}`, token || '');
      const a = document.createElement('a');
      a.href = url; a.download = file.name || 'download';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) { setErr(e.message || 'Gagal mengunduh file.'); }
  };

  const createFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    setBusy(true); setErr('');
    try {
      await api('/api/admin/drive/folder', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ parentId: currentId, name }) });
      setNewFolderOpen(false); setNewFolderName('');
      setMsg(`Folder "${name}" dibuat.`);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const name = renameValue.trim();
    if (!name || name === renameTarget.name) { setRenameTarget(null); return; }
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/drive/${encodeURIComponent(renameTarget.id)}/rename`, { method: 'PATCH', headers: authHeaders(token), body: JSON.stringify({ name }) });
      setMsg(`Nama diubah menjadi "${name}".`);
      setRenameTarget(null);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const doTrash = async (targets: DriveFile[]) => {
    if (!targets.length) return;
    const ok = await dialog.confirm({
      title: 'Pindahkan ke Sampah',
      message: `Pindahkan ${targets.length} item ke sampah Drive? Item masih bisa dipulihkan dari menu Sampah.`,
      confirmLabel: 'Pindahkan',
      cancelLabel: 'Batal',
      tone: 'warning',
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ success: true; moved: number; failed: number }>(`/api/admin/drive/trash`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ ids: targets.map(t => t.id) }) });
      setMsg(`${r.moved} item dipindahkan ke sampah.${r.failed ? ` ${r.failed} gagal.` : ''}`);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const doRestore = async (targets: DriveFile[]) => {
    if (!targets.length) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ success: true; restored: number; failed: number }>(`/api/admin/drive/restore`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ ids: targets.map(t => t.id) }) });
      setMsg(`${r.restored} item dipulihkan.${r.failed ? ` ${r.failed} gagal.` : ''}`);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const doDeletePermanent = async (targets: DriveFile[]) => {
    if (!targets.length) return;
    const ok = await dialog.confirm({
      title: 'Hapus Permanen',
      message: `Hapus permanen ${targets.length} item dari Google Drive? Tindakan ini TIDAK dapat dibatalkan.`,
      confirmLabel: 'Hapus Permanen',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ success: true; deleted: number; failed: number }>(`/api/admin/drive/delete-permanent`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ ids: targets.map(t => t.id) }) });
      setMsg(`${r.deleted} item dihapus permanen.${r.failed ? ` ${r.failed} gagal.` : ''}`);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const doEmptyTrash = async () => {
    const ok = await dialog.confirm({
      title: 'Kosongkan Sampah Drive',
      message: 'Hapus permanen semua file yang ada di sampah Drive (yang terlihat oleh akun ini)? Tindakan ini tidak dapat dibatalkan.',
      confirmLabel: 'Kosongkan Sampah',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ success: true; deleted: number; failed: number; message?: string }>(`/api/admin/drive/empty-trash`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({}) });
      setMsg(r.message || `${r.deleted} item dihapus permanen dari sampah.${r.failed ? ` ${r.failed} gagal.` : ''}`);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const openMovePicker = async (target: DriveFile) => {
    setMoveTarget(target);
    const startId = rootId || currentId;
    setMovePicker({ id: startId, name: 'Root', stack: [{ id: startId, name: 'Root Sadewa' }], folders: [], loading: true });
    await loadMoveFolders(startId);
  };
  const loadMoveFolders = async (folderId: string) => {
    setMovePicker(p => ({ ...p, loading: true, id: folderId }));
    try {
      const params = new URLSearchParams({ parentId: folderId, onlyFolders: '1' });
      const r = await api<{ success: true; files: DriveFile[] }>(`/api/admin/drive/list?${params.toString()}`, { headers: authHeaders(token), swr: false });
      setMovePicker(p => ({ ...p, folders: (r.files || []).filter(f => f.isFolder), loading: false }));
    } catch {
      setMovePicker(p => ({ ...p, folders: [], loading: false }));
    }
  };
  const movePickerEnter = async (f: DriveFile) => {
    setMovePicker(p => ({ ...p, stack: [...p.stack, { id: f.id, name: f.name }] }));
    await loadMoveFolders(f.id);
  };
  const movePickerGo = async (idx: number) => {
    const next = movePicker.stack.slice(0, idx + 1);
    setMovePicker(p => ({ ...p, stack: next }));
    await loadMoveFolders(next[next.length - 1].id);
  };
  const submitMove = async () => {
    if (!moveTarget) return;
    const dest = movePicker.id;
    if (!dest) return;
    setBusy(true); setErr('');
    try {
      await api(`/api/admin/drive/${encodeURIComponent(moveTarget.id)}/move`, { method: 'PATCH', headers: authHeaders(token), body: JSON.stringify({ parentId: dest }) });
      setMsg(`"${moveTarget.name}" dipindahkan.`);
      setMoveTarget(null);
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const onUpload = async (files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    setErr(''); setMsg('');
    let okCount = 0; let fail = 0;
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      setUploading({ name: file.name, pct: Math.round((i / list.length) * 100) });
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error(`"${file.name}" terlalu besar (maks 2MB per file untuk upload dari web admin). Untuk file besar, upload lewat Google Drive lalu refresh.`);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Gagal membaca file.'));
          reader.readAsDataURL(file);
        });
        await api('/api/admin/drive/upload', {
          method: 'POST', headers: authHeaders(token),
          body: JSON.stringify({ parentId: currentId, name: file.name, dataUrl }),
        });
        okCount++;
      } catch (e: any) {
        fail++;
        setErr(e.message || `Gagal upload ${file.name}`);
      }
    }
    setUploading(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (okCount) setMsg(`${okCount} file berhasil diunggah.${fail ? ` ${fail} gagal.` : ''}`);
    refresh();
  };

  const scanEmptyFolders = async () => {
    setEmptyScan({ open: true, loading: true, items: [] });
    try {
      const root = rootId || currentId;
      const r = await api<{ success: true; empty: Array<{ id: string; name: string; path: string }> }>(`/api/admin/drive/empty-folders?rootId=${encodeURIComponent(root)}&depth=4`, { headers: authHeaders(token), swr: false });
      setEmptyScan({ open: true, loading: false, items: r.empty || [] });
    } catch (e: any) {
      setEmptyScan({ open: true, loading: false, items: [] });
      setErr(e.message || 'Gagal memindai folder kosong.');
    }
  };

  const trashEmptyFolders = async () => {
    if (!emptyScan.items.length) return;
    const ok = await dialog.confirm({
      title: 'Pindahkan Folder Kosong ke Sampah',
      message: `Ditemukan ${emptyScan.items.length} folder kosong. Pindahkan semuanya ke sampah Drive?`,
      confirmLabel: 'Pindahkan ke Sampah',
      cancelLabel: 'Batal',
      tone: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ success: true; moved: number; failed: number }>(`/api/admin/drive/trash`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ ids: emptyScan.items.map(i => i.id) }) });
      setMsg(`${r.moved} folder kosong dipindahkan ke sampah.${r.failed ? ` ${r.failed} gagal.` : ''}`);
      setEmptyScan(s => ({ ...s, open: false }));
      refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const usagePct = storage?.percentUsed != null
    ? Math.min(100, Number(storage.percentUsed))
    : (storage?.limit && storage.usage != null ? Math.min(100, (storage.usage / storage.limit) * 100) : null);

  /* ---------- render ---------- */
  if (configured === false) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-500/10 p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-amber-800 dark:text-amber-200">Google Drive belum dikonfigurasi</h2>
              <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">
                Tambahkan kredensial Google (GOOGLE_SERVICE_ACCOUNT_JSON atau OAuth) dan GOOGLE_DRIVE_FOLDER_ID pada environment server, lalu muat ulang.
              </p>
              {err && <p className="mt-2 text-sm text-rose-600">{err}</p>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header / stats */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Akses Drive</div>
          <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-white truncate">Admin Sadewa</div>
          <div className="text-[11px] text-slate-500 mt-0.5 truncate">Folder proyek: {rootId ? 'Terhubung' : 'Belum disetel'}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Penyimpanan Drive</div>
            {usagePct != null && <span className="text-[11px] font-semibold text-slate-500">{usagePct.toFixed(1)}%</span>}
          </div>
          <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-white">
            {storage
              ? (storage.usage != null
                  ? (storage.limit ? `${fmtBytes(storage.usage)} / ${fmtBytes(storage.limit)}` : `${fmtBytes(storage.usage)} terpakai`)
                  : 'Tidak tersedia')
              : 'Memuat…'}
          </div>
          {usagePct != null ? (
            <div className="mt-2 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className={cn('h-full rounded-full', usagePct > 90 ? 'bg-rose-500' : usagePct > 70 ? 'bg-amber-500' : 'bg-blue-500')} style={{ width: `${usagePct}%` }} />
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 mt-1.5">
              {storage
                ? (storage.usage != null
                    ? (storage.limit ? 'Kuota terdeteksi.' : 'Kuota total tidak terdeteksi dari akun ini.')
                    : 'Kuota tidak tersedia (pastikan OAuth akun pemilik Drive aktif).')
                : 'Mendeteksi penggunaan…'}
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Sampah Drive</div>
          <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-white">
            {storage ? fmtBytes(storage.usageInDriveTrash) : 'Memuat…'}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Di sampah: {storage ? fmtBytes(storage.usageInDriveTrash) : '…'}</span>
            <button
              type="button"
              onClick={() => { setShowTrash(true); setQ(''); setQDraft(''); setSelected(new Set()); }}
              className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {storage ? `${Number(storage.trashCount || 0)}${storage.trashHasMore ? '+' : ''} item` : '…'}
            </button>
          </div>
        </div>
      </div>

      {/* Main card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
                <HardDrive className="h-5 w-5 text-blue-500" />
                Google Drive Sadewa
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">Kelola file & folder Drive proyek Sadewa langsung dari admin.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={refresh} aria-label="Muat ulang" title="Muat ulang"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 transition">
                <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
              </button>
              <button type="button" onClick={() => setNewFolderOpen(true)} disabled={showTrash || !currentId}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-3 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 disabled:opacity-50 transition">
                <FolderPlus className="h-4 w-4" />Folder Baru
              </button>
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={showTrash || !currentId || !!uploading}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 transition shadow-sm">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {uploading ? 'Mengunggah…' : 'Upload'}
              </button>
              <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void onUpload(e.target.files)} />
            </div>
          </div>

          {/* Breadcrumb + search */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto custom-scrollbar pb-0.5">
              <button type="button" onClick={() => { setShowTrash(false); setQ(''); setQDraft(''); if (rootId) setCurrentId(rootId); }}
                className={cn('inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition shrink-0', !showTrash && currentId === rootId ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800')}
                title="Root Sadewa">
                <Home className="h-3.5 w-3.5" /> Root
              </button>
              {!showTrash && breadcrumb.map((b, idx) => {
                const isLast = idx === breadcrumb.length - 1;
                const isRoot = rootId && b.id === rootId;
                if (isRoot && idx === 0) return null; // already shown as Root
                return (
                  <React.Fragment key={`${b.id}-${idx}`}>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <button type="button" onClick={() => goBreadcrumb(b.id)}
                      className={cn('rounded-lg px-2 py-1.5 text-xs font-medium truncate max-w-[180px] transition', isLast ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200')}
                      title={b.name}>
                      {b.name}
                    </button>
                  </React.Fragment>
                );
              })}
              {showTrash && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span className="rounded-lg px-2 py-1.5 text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5"><Trash2 className="h-3.5 w-3.5" />Sampah Drive</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  value={qDraft}
                  onChange={(e) => setQDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') setQ(qDraft.trim()); }}
                  placeholder={showTrash ? 'Cari di sampah…' : 'Cari nama file/folder…'}
                  className="h-10 w-full sm:w-[260px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 pl-9 pr-9 text-sm text-slate-800 dark:text-white placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                {qDraft && (
                  <button type="button" onClick={() => { setQDraft(''); setQ(''); }} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                <button type="button" onClick={() => setView('list')} className={cn('h-10 w-10 grid place-items-center transition', view === 'list' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-800/60 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-700')} title="Tampilan list"><List className="h-4 w-4" /></button>
                <button type="button" onClick={() => setView('grid')} className={cn('h-10 w-10 grid place-items-center border-l border-slate-200 dark:border-slate-700 transition', view === 'grid' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-800/60 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-700')} title="Tampilan grid"><LayoutGrid className="h-4 w-4" /></button>
              </div>
              <button type="button" onClick={() => { setShowTrash(v => !v); setQ(''); setQDraft(''); setSelected(new Set()); }}
                className={cn('inline-flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition', showTrash ? 'border-rose-300 bg-rose-500/10 text-rose-600 dark:border-rose-900/40 dark:text-rose-300' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60')}>
                <Trash2 className="h-4 w-4" />{showTrash ? 'Lihat File' : 'Sampah'}
              </button>
            </div>
          </div>

          {/* Bulk actions */}
          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50/70 dark:bg-blue-500/10 px-3 py-2">
              <span className="text-xs font-semibold text-blue-700 dark:text-blue-300 mr-1">{selected.size} dipilih</span>
              {!showTrash ? (
                <>
                  <button type="button" onClick={() => void doTrash(selectedItems)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition"><Trash2 className="h-3.5 w-3.5" />Pindah ke Sampah</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => void doRestore(selectedItems)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition"><RotateCcw className="h-3.5 w-3.5" />Pulihkan</button>
                  {isSuper && <button type="button" onClick={() => void doDeletePermanent(selectedItems)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 transition"><Trash2 className="h-3.5 w-3.5" />Hapus Permanen</button>}
                </>
              )}
              <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200">Batal pilih</button>
            </div>
          )}

          {uploading && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50/70 dark:bg-blue-500/10 px-3 py-2 text-xs text-blue-700 dark:text-blue-300 flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Mengunggah: <span className="font-semibold truncate">{uploading.name}</span>
            </div>
          )}
          {msg && <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-4 py-2.5 text-sm">{msg}</div>}
          {err && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-sm flex items-center gap-2">
              <span className="flex-1">{err}</span>
              <button onClick={() => setErr('')}><X className="h-4 w-4" /></button>
            </div>
          )}
        </div>

        {/* Content */}
        {loading ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin mx-auto mb-3 text-blue-500" />
            Memuat isi Drive…
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 grid place-items-center mb-3">
              {showTrash ? <Trash2 className="h-6 w-6 text-slate-400" /> : <FolderOpen className="h-6 w-6 text-slate-400" />}
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{showTrash ? 'Sampah kosong' : 'Folder ini kosong'}</p>
            <p className="text-xs text-slate-500 mt-1">{showTrash ? 'Tidak ada file yang dibuang.' : 'Upload file atau buat folder baru untuk mulai mengelola.'}</p>
          </div>
        ) : view === 'list' ? (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-sm min-w-[860px]">
              <thead className="bg-slate-50/80 dark:bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3 w-10">
                    <input type="checkbox" checked={allSelected} ref={(el) => { if (el) el.indeterminate = someSelected; }}
                      onChange={toggleSelectAll} className="rounded border-slate-300" />
                  </th>
                  <th className="px-4 py-3 text-left font-semibold">Nama</th>
                  <th className="px-4 py-3 text-left font-semibold">Ukuran</th>
                  <th className="px-4 py-3 text-left font-semibold">Diubah</th>
                  <th className="px-4 py-3 text-left font-semibold">Pemilik/Editor</th>
                  <th className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {items.map((f) => (
                  <tr key={f.id} className={cn('hover:bg-slate-50/60 dark:hover:bg-slate-800/20 transition-colors', selected.has(f.id) && 'bg-blue-50/40 dark:bg-blue-500/5')}>
                    <td className="px-4 py-3">
                      <input type="checkbox" checked={selected.has(f.id)} onChange={() => toggleSelect(f.id)} className="rounded border-slate-300" />
                    </td>
                    <td className="px-4 py-3 min-w-[280px]">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="shrink-0 w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 grid place-items-center">
                          <KindIcon mime={f.mimeType} isFolder={f.isFolder} />
                        </span>
                        <div className="min-w-0">
                          {f.isFolder && !showTrash ? (
                            <button type="button" onClick={() => openFolder(f)} className="font-medium text-slate-800 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 truncate block max-w-full text-left">
                              {f.name}
                            </button>
                          ) : (
                            <button type="button" onClick={() => void openPreview(f)} className="font-medium text-slate-800 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 truncate block max-w-full text-left">
                              {f.name}
                            </button>
                          )}
                          <div className="text-[11px] text-slate-500 truncate">{f.isFolder ? 'Folder' : f.mimeType}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{f.isFolder ? '—' : fmtBytes(f.size)}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{fmtDate(f.modifiedTime)}</td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap max-w-[180px] truncate">{f.modifiedBy || f.owner || '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {!showTrash && !f.isFolder && (
                          <button type="button" onClick={() => void downloadFile(f)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200" title="Download"><Download className="h-4 w-4" /></button>
                        )}
                        {f.webViewLink && (
                          <a href={f.webViewLink} target="_blank" rel="noreferrer" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200" title="Buka di Google Drive"><ExternalLink className="h-4 w-4" /></a>
                        )}
                        {!showTrash && (
                          <>
                            <button type="button" onClick={() => { setRenameTarget(f); setRenameValue(f.name); }} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Ganti nama"><Pencil className="h-4 w-4" /></button>
                            <button type="button" onClick={() => void openMovePicker(f)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Pindahkan"><FolderInput className="h-4 w-4" /></button>
                            <button type="button" onClick={() => void doTrash([f])} className="p-2 rounded-lg text-amber-600 hover:bg-amber-500/10" title="Pindah ke sampah"><Trash2 className="h-4 w-4" /></button>
                          </>
                        )}
                        {showTrash && (
                          <>
                            <button type="button" onClick={() => void doRestore([f])} className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-500/10" title="Pulihkan"><RotateCcw className="h-4 w-4" /></button>
                            {isSuper && <button type="button" onClick={() => void doDeletePermanent([f])} className="p-2 rounded-lg text-rose-600 hover:bg-rose-500/10" title="Hapus permanen"><Trash2 className="h-4 w-4" /></button>}
                          </>
                        )}
                        <button type="button" onClick={() => setDetail(f)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Detail"><Info className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
            {items.map((f) => (
              <div key={f.id} className={cn('group relative rounded-xl border p-3 transition hover:shadow-sm', selected.has(f.id) ? 'border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-500/5' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/20 hover:border-slate-300 dark:hover:border-slate-700')}>
                <div className="absolute top-2 left-2 z-10">
                  <input type="checkbox" checked={selected.has(f.id)} onChange={() => toggleSelect(f.id)} className="rounded border-slate-300" />
                </div>
                <button type="button" onClick={() => f.isFolder && !showTrash ? openFolder(f) : void openPreview(f)} className="w-full text-left">
                  <div className="h-20 rounded-lg bg-slate-50 dark:bg-slate-800/70 grid place-items-center mb-2 overflow-hidden">
                    {f.thumbnailLink && !f.isFolder ? (
                      <img src={f.thumbnailLink.replace(/=s\d+$/, '=s320')} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <KindIcon mime={f.mimeType} isFolder={f.isFolder} className="h-9 w-9" />
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate" title={f.name}>{f.name}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5 truncate">{f.isFolder ? 'Folder' : fmtBytes(f.size)}</div>
                </button>
                <div className="mt-2 flex items-center justify-end gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition">
                  {!showTrash && !f.isFolder && <button type="button" onClick={() => void downloadFile(f)} className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Download"><Download className="h-3.5 w-3.5" /></button>}
                  {!showTrash && <button type="button" onClick={() => { setRenameTarget(f); setRenameValue(f.name); }} className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Rename"><Pencil className="h-3.5 w-3.5" /></button>}
                  {!showTrash ? (
                    <button type="button" onClick={() => void doTrash([f])} className="p-1.5 rounded text-amber-600 hover:bg-amber-500/10" title="Sampah"><Trash2 className="h-3.5 w-3.5" /></button>
                  ) : (
                    <button type="button" onClick={() => void doRestore([f])} className="p-1.5 rounded text-emerald-600 hover:bg-emerald-500/10" title="Pulihkan"><RotateCcw className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/20">
          <div className="text-[11px] text-slate-500">
            {items.length} item{items.length !== 1 ? '' : ''}{q ? ` untuk "${q}"` : ''}{showTrash ? ' di sampah' : ''}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSuper && !showTrash && (
              <button type="button" onClick={() => void scanEmptyFolders()} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                <FolderSearch className="h-3.5 w-3.5" />Scan Folder Kosong
              </button>
            )}
            {isSuper && showTrash && items.length > 0 && (
              <button type="button" onClick={() => void doEmptyTrash()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 transition">
                <Trash2 className="h-3.5 w-3.5" />Kosongkan Sampah
              </button>
            )}
            {!showTrash && currentId !== rootId && breadcrumb.length > 1 && (
              <button type="button" onClick={goUp} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                <ArrowLeft className="h-3.5 w-3.5" />Naik
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Modal: Folder Baru */}
      <Modal open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="Buat Folder Baru" size="sm">
        <div className="space-y-4">
          <label className="block">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Nama folder</span>
            <input autoFocus value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void createFolder(); }}
              placeholder="Mis. Dokumentasi 2026"
              className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40 px-3 text-sm outline-none focus:ring-2 focus:ring-blue-500/30" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNewFolderOpen(false)} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Batal</button>
            <button type="button" onClick={() => void createFolder()} disabled={busy || !newFolderName.trim()} className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50">Buat Folder</button>
          </div>
        </div>
      </Modal>

      {/* Modal: Rename */}
      <Modal open={!!renameTarget} onClose={() => setRenameTarget(null)} title="Ganti Nama" size="sm">
        <div className="space-y-4">
          <label className="block">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Nama baru</span>
            <input autoFocus value={renameValue} onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitRename(); }}
              className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40 px-3 text-sm outline-none focus:ring-2 focus:ring-blue-500/30" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRenameTarget(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Batal</button>
            <button type="button" onClick={() => void submitRename()} disabled={busy || !renameValue.trim()} className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50">Simpan</button>
          </div>
        </div>
      </Modal>

      {/* Modal: Move */}
      <Modal open={!!moveTarget} onClose={() => setMoveTarget(null)} title="Pindahkan ke Folder" size="md">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">Pindahkan <span className="font-semibold text-slate-800 dark:text-white">{moveTarget?.name}</span> ke:</p>
          <div className="flex items-center gap-1.5 overflow-x-auto text-xs text-slate-500 pb-1">
            {movePicker.stack.map((s, idx) => (
              <React.Fragment key={`${s.id}-${idx}`}>
                {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0" />}
                <button type="button" onClick={() => void movePickerGo(idx)} className={cn('px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap', idx === movePicker.stack.length - 1 && 'font-semibold text-slate-800 dark:text-white')}>{s.name}</button>
              </React.Fragment>
            ))}
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 max-h-[280px] overflow-auto">
            {movePicker.loading ? (
              <div className="p-6 text-center text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />Memuat folder…</div>
            ) : movePicker.folders.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">Tidak ada subfolder.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {movePicker.folders.filter(f => f.id !== moveTarget?.id).map(f => (
                  <button key={f.id} type="button" onClick={() => void movePickerEnter(f)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                    <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="text-sm text-slate-700 dark:text-slate-200 truncate flex-1">{f.name}</span>
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex justify-between gap-2">
            <div className="text-[11px] text-slate-500 self-center truncate">Tujuan: <span className="font-medium text-slate-700 dark:text-slate-300">{movePicker.stack[movePicker.stack.length - 1]?.name || '-'}</span></div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setMoveTarget(null)} className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Batal</button>
              <button type="button" onClick={() => void submitMove()} disabled={busy || !movePicker.id} className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50">Pindahkan ke Sini</button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Modal: Detail */}
      <Modal open={!!detail} onClose={() => setDetail(null)} title="Detail File" size="md">
        {detail && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 grid place-items-center shrink-0">
                <KindIcon mime={detail.mimeType} isFolder={detail.isFolder} className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-slate-800 dark:text-white break-words">{detail.name}</p>
                <p className="text-xs text-slate-500 mt-0.5 break-all">{detail.mimeType}</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">ID</div><div className="mt-1 text-slate-700 dark:text-slate-200 break-all text-xs font-mono">{detail.id}</div></div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">Ukuran</div><div className="mt-1 text-slate-700 dark:text-slate-200">{detail.isFolder ? '—' : fmtBytes(detail.size)}</div></div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">Dibuat</div><div className="mt-1 text-slate-700 dark:text-slate-200">{fmtDate(detail.createdTime)}</div></div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">Diubah</div><div className="mt-1 text-slate-700 dark:text-slate-200">{fmtDate(detail.modifiedTime)}</div></div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">Pemilik</div><div className="mt-1 text-slate-700 dark:text-slate-200 break-words">{detail.owner || '—'}</div></div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3"><div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">Terakhir diubah oleh</div><div className="mt-1 text-slate-700 dark:text-slate-200 break-words">{detail.modifiedBy || '—'}</div></div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {!detail.isFolder && (
                <button type="button" onClick={() => void downloadFile(detail)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"><Download className="h-4 w-4" />Download</button>
              )}
              {detail.webViewLink && (
                <a href={detail.webViewLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"><ExternalLink className="h-4 w-4" />Buka di Drive</a>
              )}
              <button type="button" onClick={() => { navigator.clipboard?.writeText(detail.id).catch(() => {}); setMsg('ID file disalin.'); }} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"><Copy className="h-4 w-4" />Salin ID</button>
            </div>
          </div>
        )}
      </Modal>

      <ImageLightbox
        open={lb.open}
        images={lb.images}
        index={lb.index}
        onClose={() => setLb(s => ({ ...s, open: false }))}
        onIndex={(i) => setLb(s => ({ ...s, index: i }))}
      />

      {/* Modal: Preview (non-foto) */}
      <Modal open={!!preview} onClose={closePreview} title={preview?.file.name || 'Pratinjau'} size="lg">
        {preview && (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950/40 overflow-hidden min-h-[140px] max-h-[52vh] grid place-items-center">
              {preview.file.mimeType.startsWith('image/') ? (
                <img src={preview.url} alt={preview.file.name} className="max-h-[52vh] max-w-full w-auto object-contain" />
              ) : preview.file.mimeType.startsWith('video/') ? (
                <video src={preview.url} controls className="max-h-[52vh] w-full bg-black" />
              ) : preview.file.mimeType.startsWith('audio/') ? (
                <div className="p-6 w-full max-w-xl"><audio src={preview.url} controls className="w-full" /></div>
              ) : preview.file.mimeType === 'application/pdf' || preview.file.mimeType.startsWith('text/') ? (
                <iframe src={preview.url} title={preview.file.name} className="w-full h-[52vh] bg-white" />
              ) : (
                <div className="p-8 text-sm text-slate-500">Pratinjau tidak tersedia untuk tipe file ini.</div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500 truncate min-w-0 flex-1">{preview.file.isFolder ? 'Folder' : fmtBytes(preview.file.size)} • {fmtDate(preview.file.modifiedTime)}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void downloadFile(preview.file)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"><Download className="h-4 w-4" />Download</button>
                {preview.file.webViewLink && <a href={preview.file.webViewLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 px-3 py-2 text-sm font-semibold text-white"><ExternalLink className="h-4 w-4" />Buka di Drive</a>}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal: Empty folders scan */}
      <Modal open={emptyScan.open} onClose={() => setEmptyScan(s => ({ ...s, open: false }))} title="Folder Kosong (Sampah Folder)" size="lg">
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">Hasil pemindaian folder kosong di dalam root Sadewa. Folder kosong bisa jadi sisa upload/gagal dan aman dipindahkan ke sampah.</p>
          {emptyScan.loading ? (
            <div className="py-10 text-center text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin inline mr-2" />Memindai folder…</div>
          ) : emptyScan.items.length === 0 ? (
            <div className="py-8 text-center text-sm text-emerald-600 dark:text-emerald-400 font-medium">Tidak ditemukan folder kosong. 👍</div>
          ) : (
            <>
              <div className="max-h-[360px] overflow-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                {emptyScan.items.map((it) => (
                  <div key={it.id} className="px-3 py-2.5 flex items-center gap-3">
                    <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">{it.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">{it.path}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500">{emptyScan.items.length} folder kosong ditemukan</span>
                <button type="button" onClick={() => void trashEmptyFolders()} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 text-sm font-semibold disabled:opacity-50">
                  <Trash2 className="h-4 w-4" />Pindahkan Semua ke Sampah
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* preview loading overlay */}
      {previewLoading && (
        <div className="fixed inset-0 z-[120] pointer-events-none flex items-end justify-center pb-6">
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-slate-900/90 text-white px-4 py-2 text-sm shadow-lg">
            <Loader2 className="h-4 w-4 animate-spin" />Memuat pratinjau…
          </div>
        </div>
      )}
    </div>
  );
}
