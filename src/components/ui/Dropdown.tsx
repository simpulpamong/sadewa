/**
 * Komponen Dropdown SADEWA Admin.
 * - Portal ke document.body agar tidak terpotong parent overflow
 * - Mendukung flat options[] dan grouped groups[]
 * - Ikon per opsi opsional
 * - Keyboard navigation (Esc, Enter, ArrowUp/Down)
 * - Aksesibilitas: role listbox/option, aria-selected
 */
import React, {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface DropdownOption { value: string; label: string; icon?: React.ReactNode }
export interface DropdownGroup { label: string; options: DropdownOption[] }

export interface DropdownProps {
  value: string;
  onChange: (v: string) => void;
  options?: DropdownOption[];
  groups?: DropdownGroup[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
}

export function Dropdown({
  value, onChange, options, groups, placeholder = 'Pilih…', className, disabled, id,
}: DropdownProps) {
  const flat = options ?? (groups || []).flatMap(g => g.options);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePos = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < 220 && r.top > spaceBelow;
    setPos({ top: up ? r.top : r.bottom, left: r.left, width: r.width, up });
  }, []);

  useLayoutEffect(() => { if (open) { updatePos(); setHighlight(-1); } }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(h => Math.min(flat.length - 1, h + 1)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(h => Math.max(0, h - 1)); return; }
      if (e.key === 'Enter' && highlight >= 0) { e.preventDefault(); const opt = flat[highlight]; if (opt) { onChange(opt.value); setOpen(false); } return; }
    };
    const onMove = () => updatePos();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, flat, highlight, onChange, updatePos]);

  /* Scroll highlight ke tampilan */
  useEffect(() => {
    if (!menuRef.current || highlight < 0) return;
    const btn = menuRef.current.querySelectorAll<HTMLElement>('[role="option"]')[highlight];
    btn?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const sel = flat.find(o => o.value === value);

  const renderOpt = (o: DropdownOption, i: number) => (
    <button
      key={o.value}
      type="button"
      role="option"
      aria-selected={o.value === value}
      onMouseEnter={() => setHighlight(i)}
      onClick={() => { onChange(o.value); setOpen(false); }}
      className={cn(
        'w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm text-left transition-colors',
        highlight === i
          ? 'bg-blue-600 text-white'
          : o.value === value
            ? 'text-blue-600 dark:text-blue-400 bg-blue-500/5'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60',
      )}
    >
      <span className="inline-flex items-center gap-2 min-w-0 truncate">
        {o.icon}
        <span className="truncate">{o.label}</span>
      </span>
      {o.value === value && highlight !== i && <Check className="w-4 h-4 shrink-0" />}
    </button>
  );

  /* Renumerasi flat dengan index global untuk keyboard highlight */
  let globalIdx = 0;
  const renderGroup = (g: DropdownGroup) => (
    <div key={g.label}>
      <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        {g.label}
      </div>
      {g.options.map(o => renderOpt(o, globalIdx++))}
    </div>
  );

  const menu = open && pos && typeof document !== 'undefined' ? createPortal(
    <div
      ref={menuRef}
      role="listbox"
      aria-label="Pilihan"
      className="fixed z-[11500] max-h-60 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl shadow-slate-900/10 dark:shadow-black/30 py-1 custom-scrollbar"
      style={{
        left: pos.left,
        width: Math.max(pos.width, 180),
        ...(pos.up
          ? { bottom: window.innerHeight - pos.top + 4 }
          : { top: pos.top + 4 }),
      }}
    >
      {groups
        ? groups.map(renderGroup)
        : (options || []).map((o, i) => renderOpt(o, i))}
      {!flat.length && (
        <div className="px-3 py-3 text-sm text-slate-500 text-center">Tidak ada opsi.</div>
      )}
    </div>,
    document.body,
  ) : null;

  return (
    <div ref={wrapRef} className={cn('relative', className)}>
      <button
        ref={btnRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-xl border bg-white dark:bg-[#0F172A] px-3.5 py-2.5 text-sm text-left transition',
          disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-slate-300 dark:hover:border-slate-600',
          open
            ? 'border-blue-500 ring-2 ring-blue-500/20'
            : 'border-slate-200 dark:border-slate-700',
        )}
      >
        <span className={cn('inline-flex items-center gap-2 min-w-0 truncate', !sel && 'text-slate-400')}>
          {sel?.icon}
          <span className="truncate">{sel?.label || placeholder}</span>
        </span>
        <ChevronDown className={cn('w-4 h-4 text-slate-400 transition-transform shrink-0', open && 'rotate-180')} />
      </button>
      {menu}
    </div>
  );
}
