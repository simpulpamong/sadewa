import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, ChevronDown, X } from 'lucide-react';
import { cn } from '@/lib/cn';

function pad2(n: number) { return String(n).padStart(2, '0'); }

function parseTime(v?: string): { h: number; m: number } {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(v || '').trim());
  if (!m) return { h: 7, m: 0 };
  return { h: Math.max(0, Math.min(23, Number(m[1]))), m: Math.max(0, Math.min(59, Number(m[2]))) };
}

export function isTimeValue(v?: string): boolean {
  return /^(\d{1,2})[:.](\d{2})$/.test(String(v || '').trim());
}

export interface TimePickerProps {
  /** Nilai "HH:mm"; dikosongkan dengan string kosong. */
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  /** Kelangkahan daftar menit (default 5). */
  minuteStep?: number;
  id?: string;
}

const QUICK_PRESETS = ['06:30', '07:00', '08:00', '12:00', '13:00', '17:00'];

export function TimePicker({ value, onChange, disabled = false, className = '', placeholder = 'Pilih jam', minuteStep = 5, id }: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseTime(value), [value]);
  const hasValue = isTimeValue(value);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  const minutes = useMemo(() => {
    const step = Math.max(1, Math.min(30, minuteStep | 0 || 5));
    const arr: number[] = [];
    for (let i = 0; i < 60; i += step) arr.push(i);
    if (!arr.includes(parsed.m)) arr.push(parsed.m);
    return arr.sort((a, b) => a - b);
  }, [minuteStep, parsed.m]);

  const computePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const up = spaceBelow < 300 && spaceAbove > spaceBelow;
    const width = Math.max(r.width, 248);
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
    const top = up ? Math.max(8, r.top - 320) : r.bottom + 6;
    setPos({ top, left, width, up });
  };

  useLayoutEffect(() => { if (open) computePos(); }, [open]);  

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = () => computePos();
    const onResize = () => computePos();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);  

  const setHM = (h: number, m: number) => onChange(`${pad2(h)}:${pad2(m)}`);
  const display = hasValue ? `${pad2(parsed.h)}:${pad2(parsed.m)}` : '';

  const menu = open && pos && typeof document !== 'undefined' ? createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Pilih jam"
      style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 11500 }}
      className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-2xl shadow-slate-900/15 dark:shadow-black/40 overflow-hidden"
    >
      <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-slate-700">
        <div className="p-2">
          <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Jam</div>
          <div className="max-h-56 space-y-1 overflow-y-auto pr-1 custom-scrollbar">
            {hours.map((h) => (
              <button key={h} type="button" onClick={() => setHM(h, parsed.m)}
                className={cn('w-full rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center transition-colors', h === parsed.h ? 'bg-blue-600 text-white' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60')}>
                {pad2(h)}
              </button>
            ))}
          </div>
        </div>
        <div className="p-2">
          <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Menit</div>
          <div className="max-h-56 space-y-1 overflow-y-auto pr-1 custom-scrollbar">
            {minutes.map((m) => (
              <button key={m} type="button" onClick={() => { setHM(parsed.h, m); setOpen(false); }}
                className={cn('w-full rounded-lg px-2.5 py-1.5 text-sm font-semibold text-center transition-colors', m === parsed.m ? 'bg-blue-600 text-white' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60')}>
                {pad2(m)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 overflow-x-auto border-t border-slate-100 dark:border-slate-700 px-3 py-2 custom-scrollbar">
        {QUICK_PRESETS.map((p) => (
          <button key={p} type="button" onClick={() => { onChange(p); setOpen(false); }}
            className="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
            {p}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 px-3 py-2">
        <span className={cn('text-xs font-semibold font-mono', hasValue ? 'text-slate-700 dark:text-slate-200' : 'text-slate-400')}>{display ? `${display} WIB` : 'Belum dipilih'}</span>
        <div className="flex items-center gap-2">
          {hasValue && <button type="button" onClick={() => onChange('')} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-rose-500"><X className="h-3.5 w-3.5" />Hapus</button>}
          <button type="button" onClick={() => setOpen(false)} className="rounded-lg bg-slate-100 dark:bg-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-600 transition">Tutup</button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null;

  return (
    <div className={cn('relative', className)}>
      <button
        ref={btnRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-xl border bg-white dark:bg-[#0F172A] px-3.5 py-2.5 text-sm text-left transition',
          disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-slate-300 dark:hover:border-slate-600',
          open ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200 dark:border-slate-700',
        )}
      >
        <span className={cn('inline-flex min-w-0 items-center gap-2', display ? 'text-slate-700 dark:text-slate-100' : 'text-slate-400')}>
          <Clock className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="truncate font-mono">{display || placeholder}</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>
      {menu}
    </div>
  );
}
