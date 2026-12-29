import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  minuteStep?: number;
  id?: string;
}

const ITEM_H = 36;
const VISIBLE = 3;
const PAD = Math.floor(VISIBLE / 2) * ITEM_H;

function WheelColumn({
  label,
  values,
  selected,
  onSelect,
}: {
  label: string;
  values: number[];
  selected: number;
  onSelect: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const internal = useRef(false);

  const indexFor = useCallback((v: number) => {
    const idx = values.indexOf(v);
    return idx >= 0 ? idx : 0;
  }, [values]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const idx = indexFor(selected);
    internal.current = true;
    el.scrollTop = idx * ITEM_H;
    const t = window.setTimeout(() => { internal.current = false; }, 60);
    return () => window.clearTimeout(t);
  }, [selected, indexFor]);

  const settle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(values.length - 1, Math.round(el.scrollTop / ITEM_H)));
    const next = values[idx];
    el.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' });
    if (next !== selected) onSelect(next);
  }, [values, selected, onSelect]);

  const onScroll = () => {
    if (internal.current) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, 70);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col items-center">
      <div className="mb-1 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">{label}</div>
      <div className="relative w-full" style={{ height: ITEM_H * VISIBLE }}>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-1 top-1/2 -translate-y-1/2 rounded-lg border border-blue-500/20 bg-blue-500/10" style={{ height: ITEM_H }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-10" style={{ height: PAD, background: 'linear-gradient(to bottom, var(--picker-bg, #fff) 18%, transparent)' }} />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10" style={{ height: PAD, background: 'linear-gradient(to top, var(--picker-bg, #fff) 18%, transparent)' }} />
        <div
          ref={ref}
          onScroll={onScroll}
          className="h-full overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={{ scrollSnapType: 'y mandatory', paddingTop: PAD, paddingBottom: PAD }}
        >
          {values.map((v) => {
            const active = v === selected;
            return (
              <button
                key={v}
                type="button"
                onClick={() => {
                  const el = ref.current;
                  const idx = values.indexOf(v);
                  if (el) el.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' });
                  onSelect(v);
                }}
                className={cn(
                  'flex w-full items-center justify-center tabular-nums transition-[color,opacity] duration-150',
                  active ? 'text-[20px] font-bold text-blue-600 dark:text-blue-400' : 'text-[14px] font-medium text-slate-400 dark:text-slate-500 opacity-65 hover:opacity-100',
                )}
                style={{ height: ITEM_H, scrollSnapAlign: 'center' }}
              >
                {pad2(v)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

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
    const panelH = 180;
    const up = spaceBelow < panelH && spaceAbove > spaceBelow;
    const width = Math.max(Math.min(r.width, 260), 220);
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8));
    const top = up ? Math.max(8, r.top - panelH - 6) : r.bottom + 6;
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
      <div className="px-3 py-3 [--picker-bg:#fff] dark:[--picker-bg:#1e293b]">
        <div className="flex items-stretch gap-2">
          <WheelColumn label="Jam" values={hours} selected={parsed.h} onSelect={(h) => setHM(h, parsed.m)} />
          <div className="flex items-center pt-4 text-xl font-bold text-slate-300 dark:text-slate-600">:</div>
          <WheelColumn label="Menit" values={minutes} selected={parsed.m} onSelect={(m) => setHM(parsed.h, m)} />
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
        onClick={() => !disabled && setOpen(o => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          'flex w-full items-center gap-2 rounded-xl border bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-left text-sm transition',
          'border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500',
          open && 'border-blue-500 ring-2 ring-blue-500/15 dark:border-blue-500',
          disabled && 'opacity-50 cursor-not-allowed',
        )}
      >
        <Clock className={cn('h-4 w-4 shrink-0', hasValue ? 'text-blue-500' : 'text-slate-400')} />
        <span className={cn('min-w-0 flex-1 truncate', hasValue ? 'text-slate-700 dark:text-slate-100' : 'text-slate-400')}>
          {display || placeholder}
        </span>
        <span className="text-[10px] font-semibold text-slate-400 mr-1">WIB</span>
        {hasValue && !disabled ? (
          <span role="button" tabIndex={-1} aria-label="Kosongkan jam"
            onClick={(e) => { e.stopPropagation(); onChange(''); }}
            className="rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700">
            <X className="h-3.5 w-3.5" />
          </span>
        ) : null}
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>
      {menu}
    </div>
  );
}
