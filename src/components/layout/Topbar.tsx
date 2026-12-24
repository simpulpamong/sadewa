import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Moon, Sun, Home, ChevronRight } from 'lucide-react';
import { JamWib } from './JamWib';
import { AccountDropdown } from './AccountDropdown';
import type { SessionUser } from '@/types';

export function Topbar({
  title,
  dark,
  onToggleTheme,
  onOpenMobile,
  user,
  onLogout,
}: {
  title: string;
  dark: boolean;
  onToggleTheme: () => void;
  onOpenMobile: () => void;
  user: SessionUser | null;
  onLogout: () => void;
}) {
  const navigate = useNavigate();

  return (
    <header className="app-mobile-header flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)]/70 bg-[var(--app-canvas)] px-3 py-2.5 transition-colors duration-300 sm:gap-3 sm:px-4 lg:py-3 lg:pl-6 lg:pr-5 z-20">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Buka menu"
          className="grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--app-border)] bg-[var(--app-card)] text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-primary)] active:scale-95 lg:hidden"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/beranda')}
            aria-label="Beranda"
            className="hidden sm:grid size-8 shrink-0 place-items-center rounded-lg text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-primary)]"
          >
            <Home className="w-4 h-4" />
          </button>
          <ChevronRight className="hidden sm:block w-3.5 h-3.5 shrink-0 text-[var(--app-muted-fg)]/50" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="truncate text-base sm:text-lg font-bold tracking-[-0.015em] text-[var(--app-fg)] leading-tight">{title}</h2>
          </div>
        </nav>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2.5">
        <JamWib />

        {user && <AccountDropdown user={user} onLogout={onLogout} />}

        {/* Kontrol tema sengaja berada paling kanan agar mudah dijangkau. */}
        <button
          type="button"
          onClick={onToggleTheme}
          className="grid size-9 shrink-0 place-items-center rounded-xl border border-[var(--app-border)] bg-[var(--app-card)] text-[var(--app-muted-fg)] transition-colors hover:bg-[var(--app-accent)] hover:text-[var(--app-primary)] active:scale-95 shadow-sm"
          aria-label={dark ? 'Mode terang' : 'Mode gelap'}
          title={dark ? 'Mode terang' : 'Mode gelap'}
        >
          {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
