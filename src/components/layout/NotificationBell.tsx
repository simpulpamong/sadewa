/**
 * Lonceng notifikasi di Topbar — menampilkan badge jumlah laporan masuk baru.
 * Klik lonceng membuka dropdown daftar laporan; klik item → navigasi ke rekap.
 *
 * Tidak memakai FCM/WebSocket; hanya polling ringan via useNotifications().
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Bell, BellRing, X, MapPin, Image as ImgIcon, ArrowRight, CheckCheck,
  RefreshCw, FileText,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { NotificationState, ReportNotification } from '@/hooks/useNotifications';

function timeLabel(seenAt: number): string {
  const diff = Date.now() - seenAt;
  if (diff < 60_000) return 'baru saja';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} mnt lalu`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} jam lalu`;
  return new Date(seenAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

interface NotifItemProps {
  notif: ReportNotification;
  onNavigate: (id: string, reportId?: string) => void;
  onDismiss: (id: string) => void;
}

function NotifItem({ notif, onNavigate, onDismiss }: NotifItemProps) {
  return (
    <div className="group relative flex items-start gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors border-b border-slate-100 dark:border-slate-800 last:border-b-0">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
        <FileText className="h-4 w-4" />
      </span>
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => onNavigate(notif.id, notif.reportId)}
      >
        <div className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
          {notif.reportId || 'Laporan Baru'}
          <span className="ml-2 text-[11px] font-normal text-slate-500">
            {notif.categoryName || '-'}{notif.subcategoryName ? ` / ${notif.subcategoryName}` : ''}
          </span>
        </div>
        {notif.lokasi && (
          <div className="mt-0.5 text-[11px] text-slate-500 truncate">{notif.lokasi}</div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
          {notif.jumlahFoto != null && (
            <span className="inline-flex items-center gap-0.5"><ImgIcon className="h-3 w-3" />{notif.jumlahFoto} foto</span>
          )}
          {notif.hasGps && (
            <span className="inline-flex items-center gap-0.5 text-emerald-500"><MapPin className="h-3 w-3" />GPS</span>
          )}
          <span>{timeLabel(notif.seenAt)}</span>
        </div>
      </button>
      <button
        type="button"
        onClick={e => { e.stopPropagation(); onDismiss(notif.id); }}
        title="Tutup notifikasi"
        className="shrink-0 opacity-0 group-hover:opacity-100 mt-0.5 p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

interface NotificationBellProps extends NotificationState {}

export function NotificationBell({
  items, unreadCount, markAllRead, dismiss, dismissAll, refresh,
}: NotificationBellProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const computePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: window.innerWidth - r.right });
  };

  useEffect(() => {
    if (!open) return;
    computePos();
    if (unreadCount > 0) markAllRead();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', computePos);
    window.addEventListener('scroll', computePos, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', computePos);
      window.removeEventListener('scroll', computePos, true);
    };
  }, [open, unreadCount, markAllRead]);

  const handleNavigate = (_docId: string, reportId?: string) => {
    setOpen(false);
    dismissAll();
    // Navigasi ke rekap — query string agar bisa highlight laporan terkait
    const q = reportId ? `?q=${encodeURIComponent(reportId)}` : '';
    navigate(`/rekap${q}`);
  };

  const hasNew = unreadCount > 0;

  const panel = open && pos && typeof document !== 'undefined' ? createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Notifikasi laporan masuk"
      style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 11300 }}
      className="w-[min(380px,96vw)] rounded-2xl border border-[var(--app-border)] bg-[var(--app-card)] shadow-2xl shadow-slate-900/15 dark:shadow-black/40 overflow-hidden"
    >
      {/* Header panel */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--app-border)] bg-[var(--app-head)] px-4 py-3">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-blue-500" />
          <span className="text-sm font-bold text-[var(--app-fg)]">Notifikasi Laporan</span>
          {items.length > 0 && (
            <span className="rounded-full bg-blue-100 dark:bg-blue-500/20 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:text-blue-300">
              {items.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => refresh()}
            title="Muat ulang"
            className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={dismissAll}
              title="Hapus semua"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] transition"
            >
              <CheckCheck className="h-3.5 w-3.5" />Bersihkan
            </button>
          )}
        </div>
      </div>

      {/* Daftar notifikasi */}
      <div className="max-h-[60vh] overflow-y-auto custom-scrollbar">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Bell className="h-8 w-8 text-slate-200 dark:text-slate-700" />
            <p className="font-medium">Tidak ada laporan masuk baru</p>
            <p className="text-xs text-slate-400">Notifikasi muncul otomatis saat laporan baru masuk</p>
          </div>
        ) : (
          items.map(notif => (
            <NotifItem
              key={notif.id}
              notif={notif}
              onNavigate={handleNavigate}
              onDismiss={dismiss}
            />
          ))
        )}
      </div>

      {/* Footer panel */}
      <div className="border-t border-[var(--app-border)] bg-[var(--app-head)] px-4 py-2.5">
        <button
          type="button"
          onClick={() => { setOpen(false); dismissAll(); navigate('/rekap'); }}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-500"
        >
          Lihat Semua di Rekap Laporan <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <p className="mt-1.5 text-center text-[10px] text-slate-400">
          Polling otomatis setiap 30 detik · Klik notif untuk membuka laporan
        </p>
      </div>
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label={`Notifikasi${unreadCount > 0 ? ` (${unreadCount} baru)` : ''}`}
        title="Notifikasi laporan masuk"
        className="relative grid h-9 w-9 place-items-center rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--app-muted-fg)] transition hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] active:scale-95"
      >
        {hasNew
          ? <BellRing className="h-4 w-4 text-blue-500 animate-[wiggle_0.5s_ease-in-out_2]" />
          : <Bell className="h-4 w-4" />
        }
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-extrabold text-white ring-2 ring-white dark:ring-[#101c2d]"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
      {panel}
    </>
  );
}

export default NotificationBell;
