/**
 * Topbar SADEWA Admin — gaya mengikuti JADHUMAN (SIPD Kemendagri):
 * - Latar putih/dark, frame SIPD dari shell-frame CSS var
 * - Tombol Palet Perintah (Ctrl/Cmd+K)
 * - Lonceng notifikasi laporan masuk (polling 30 dtk, klik → rekap)
 * - Pemilih tema gelap/terang
 * - Jam WIB real-time
 * - Dropdown akun
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Moon, Sun, Home, ChevronRight, Command, Search } from 'lucide-react';
import { JamWib } from './JamWib';
import { AccountDropdown } from './AccountDropdown';
import { NotificationBell } from './NotificationBell';
import type { SessionUser } from '@/types';
import type { NotificationState } from '@/hooks/useNotifications';

export function Topbar({
  title,
  dark,
  onToggleTheme,
  onOpenMobile,
  user,
  onLogout,
  notifications,
}: {
  title: string;
  dark: boolean;
  onToggleTheme: () => void;
  onOpenMobile: () => void;
  user: SessionUser | null;
  onLogout: () => void;
  notifications?: NotificationState;
}) {
  const navigate = useNavigate();

  const triggerCommandPalette = () => {
    const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true });
    window.dispatchEvent(e);
  };

  return (
    <header
      role="banner"
      className="app-mobile-header flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/90 dark:border-slate-800 bg-[var(--app-card)] px-3 py-2 sm:gap-3 sm:px-4 lg:px-5 lg:py-2.5 z-20"
      style={{ minHeight: 48 }}
    >
      {/* Kiri: hamburger mobile + breadcrumb */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {/* Hamburger mobile */}
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Buka menu navigasi"
          className="grid size-9 shrink-0 place-items-center rounded-lg text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] active:scale-95 lg:hidden"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Breadcrumb: Beranda > Judul */}
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={() => navigate('/beranda')}
            aria-label="Kembali ke Beranda"
            title="Beranda"
            className="hidden sm:grid size-7 shrink-0 place-items-center rounded-md text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)]"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
          <ChevronRight className="hidden sm:block w-3 h-3 shrink-0 text-[var(--app-muted-fg)]/40" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-bold leading-tight tracking-[-0.01em] text-[var(--app-fg)]">
              {title}
            </h1>
          </div>
        </nav>
      </div>

      {/* Kanan: command palette + jam + akun + tema */}
      <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-1.5">
        {/* Palet perintah (shortcut Ctrl/Cmd+K) */}
        <button
          type="button"
          onClick={triggerCommandPalette}
          title="Navigasi cepat — Ctrl+K"
          aria-label="Palet perintah (Ctrl+K)"
          className="hidden sm:grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] active:scale-95"
        >
          <Command className="w-4 h-4" />
        </button>

        {/* Search shortcut */}
        <button
          type="button"
          onClick={triggerCommandPalette}
          title="Cari menu — Ctrl+K"
          aria-label="Cari"
          className="hidden lg:grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] active:scale-95"
        >
          <Search className="w-4 h-4" />
        </button>

        {/* Lonceng notifikasi */}
        {notifications && (
          <NotificationBell
            items={notifications.items}
            unreadCount={notifications.unreadCount}
            markAllRead={notifications.markAllRead}
            dismiss={notifications.dismiss}
            dismissAll={notifications.dismissAll}
            refresh={notifications.refresh}
          />
        )}

        {/* Jam WIB */}
        <JamWib />

        {/* Dropdown akun */}
        {user && <AccountDropdown user={user} onLogout={onLogout} />}

        {/* Toggle tema */}
        <button
          type="button"
          onClick={onToggleTheme}
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-fg)] active:scale-95"
          aria-label={dark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
          title={dark ? 'Mode terang' : 'Mode gelap'}
        >
          {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
