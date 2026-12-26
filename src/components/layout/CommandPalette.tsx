import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Search, CornerDownLeft, Command } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface PaletteCommand {
  to: string;
  label: string;
  hint?: string;
  keywords?: string;
  show?: boolean;
}

/**
 * Palet perintah (Ctrl/Cmd+K): navigasi cepat antar modul — mempercepat kerja
 * admin tanpa harus menghafal struktur sidebar. Esc menutup, panah memilih.
 */
export function CommandPalette({ commands }: { commands: PaletteCommand[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const nav = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => commands.filter((c) => c.show !== false), [commands]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((c) => `${c.label} ${c.hint || ''} ${c.keywords || ''} ${c.to}`.toLowerCase().includes(needle));
  }, [items, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        setQ(''); setCursor(0);
        return;
      }
      if (!open) return;
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(filtered.length - 1, c + 1)); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
      if (e.key === 'Enter') {
        e.preventDefault();
        const target = filtered[cursor];
        if (target) { nav(target.to); setOpen(false); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, cursor, nav]);

  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 30); }, [open]);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[12600] flex items-start justify-center bg-slate-950/60 p-4 pt-[12vh]"
      onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
      role="dialog"
      aria-label="Palet perintah"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => { setQ(e.target.value); setCursor(0); }}
            placeholder="Cari menu atau modul… (mis. buat laporan, format, peta)"
            className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <span className="hidden items-center gap-1 text-[11px] text-slate-400 sm:inline-flex"><Command className="h-3 w-3" />K untuk buka/tutup</span>
        </div>
        <div ref={listRef} className="max-h-[46vh] overflow-y-auto py-1.5 custom-scrollbar">
          {filtered.map((c, i) => (
            <button
              key={c.to + c.label}
              type="button"
              data-idx={i}
              onMouseEnter={() => setCursor(i)}
              onClick={() => { nav(c.to); setOpen(false); }}
              className={cn('flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition', i === cursor ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800')}
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold">{c.label}</span>
                {c.hint ? <span className={cn('block truncate text-[11px]', i === cursor ? 'text-white/75' : 'text-slate-500')}>{c.hint}</span> : null}
              </span>
              {i === cursor ? <CornerDownLeft className="h-4 w-4 shrink-0 opacity-80" /> : null}
            </button>
          ))}
          {!filtered.length ? <p className="px-4 py-8 text-center text-sm text-slate-500">Tidak ada modul yang cocok.</p> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
