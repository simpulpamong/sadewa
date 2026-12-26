/**
 * Dropdown akun di topbar — mengikuti gaya JADHUMAN/SIPD.
 * Menampilkan avatar inisial, nama, role, dan opsi: profil, pengaturan, keluar.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  UserRound, Settings, LogOut, ChevronDown, Shield, Keyboard,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { SessionUser } from '@/types';

function getInitials(name?: string | null, username?: string | null): string {
  const src = (name || username || 'A').trim();
  return src.split(/\s+/).slice(0, 2).map(s => s[0]?.toUpperCase() || '').join('') || 'A';
}

export function AccountDropdown({
  user,
  onLogout,
}: {
  user: SessionUser;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const isSuper = user.role === 'superadmin';

  const computePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: window.innerWidth - r.right });
  };

  useEffect(() => {
    if (!open) return;
    computePos();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = () => computePos();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', computePos);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', computePos);
    };
  }, [open]);

  const displayName = (user as any)?.displayName || user.username || 'Admin';
  const initials = getInitials((user as any)?.displayName, user.username);

  const menu = open && pos && typeof document !== 'undefined' ? createPortal(
    <div
      ref={panelRef}
      role="menu"
      aria-label="Menu akun"
      style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 11200 }}
      className="w-[220px] rounded-2xl border border-[var(--app-border)] bg-[var(--app-card)] shadow-xl shadow-slate-900/10 dark:shadow-black/30 overflow-hidden"
    >
      {/* Info akun */}
      <div className="px-4 py-3.5 border-b border-[var(--app-border)] bg-[var(--app-head)]">
        <div className="flex items-center gap-3">
          <div className={cn(
            'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-sm font-bold text-white shadow-sm',
            isSuper ? 'bg-gradient-to-br from-violet-500 to-indigo-600' : 'bg-gradient-to-br from-blue-500 to-blue-700',
          )}>
            {initials}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--app-fg)] truncate">{displayName}</div>
            <div className="text-[11px] text-[var(--app-muted-fg)] truncate">@{user.username}</div>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <span className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold uppercase tracking-wide',
            isSuper
              ? 'bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300'
              : 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300',
          )}>
            <Shield className="w-3 h-3" />{isSuper ? 'Superadmin' : 'Admin'}
          </span>
        </div>
      </div>

      {/* Menu items */}
      <div className="py-1">
        <MenuBtn icon={UserRound} label="Profil & Akun" onClick={() => { navigate('/pengaturan'); setOpen(false); }} />
        <MenuBtn icon={Settings} label="Pengaturan" onClick={() => { navigate('/pengaturan'); setOpen(false); }} />
        <MenuBtn icon={Keyboard} label="Navigasi Cepat (Ctrl+K)" onClick={() => {
          setOpen(false);
          setTimeout(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); }, 60);
        }} />
      </div>

      <div className="border-t border-[var(--app-border)] py-1">
        <MenuBtn icon={LogOut} label="Keluar" onClick={() => { setOpen(false); onLogout(); }} danger />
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
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Akun ${displayName}`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] px-2 py-1.5 text-sm transition-colors hover:bg-[var(--app-accent)] active:scale-95"
      >
        <div className={cn(
          'w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-extrabold text-white shadow-sm shrink-0',
          isSuper ? 'bg-gradient-to-br from-violet-500 to-indigo-600' : 'bg-gradient-to-br from-blue-500 to-blue-700',
        )}>
          {initials}
        </div>
        <span className="hidden lg:block max-w-[90px] truncate font-semibold text-[var(--app-muted-fg)] text-xs">{displayName}</span>
        <ChevronDown className={cn('w-3.5 h-3.5 text-[var(--app-muted-fg)] transition-transform shrink-0', open && 'rotate-180')} />
      </button>
      {menu}
    </>
  );
}

function MenuBtn({
  icon: Icon, label, onClick, danger,
}: { icon: any; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 px-4 py-2.5 text-[13px] font-semibold transition-colors',
        danger
          ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
          : 'text-[var(--app-fg)] hover:bg-[var(--app-accent)]',
      )}
    >
      <Icon className="w-4 h-4 shrink-0 opacity-70" />
      {label}
    </button>
  );
}
