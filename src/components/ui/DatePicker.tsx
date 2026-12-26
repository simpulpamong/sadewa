import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { cn } from '@/lib/cn';

/* -------------------------------------------------------------------------- */
/* Utilitas tanggal                                                            */
/* -------------------------------------------------------------------------- */

const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const WEEKDAYS = ['Sn','Sl','Rb','Km','Jm','Sb','Mg'];
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function pad2(n: number) { return String(n).padStart(2, '0'); }
function toIso(d: Date) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function fromIso(v?: string): Date | null {
  if (!v || !ISO_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}
function daysInMonth(y: number, m: number) { return new Date(y, m + 1, 0).getDate(); }
function sameMonth(a: Date, y: number, m: number) { return a.getFullYear() === y && a.getMonth() === m; }

export function formatIsoDateId(value?: string): string {
  const d = fromIso(value);
  if (!d) return '';
  return `${['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'][d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

interface DatePickerProps {
  value?: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  /** Tampilkan nama hari pendek di tombol nilai. */
  withDayName?: boolean;
  /** Batas pilihan. */
  minIso?: string;
  maxIso?: string;
}

export function DatePicker({
  value,
  onChange,
  placeholder = 'Pilih tanggal',
  className,
  disabled,
  id,
  withDayName = true,
  minIso,
  maxIso,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const [cursor, setCursor] = useState(() => {
    const base = fromIso(value) || new Date();
    return { y: base.getFullYear(), m: base.getMonth() };
  });
  const [decadeOpen, setDecadeOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const selected = fromIso(value);
  const todayIso = useMemo(() => toIso(new Date()), []);

  useEffect(() => { if (selected) setCursor({ y: selected.getFullYear(), m: selected.getMonth() }); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const updatePos = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < 360 && r.top > spaceBelow;
    setPos({
      left: Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - 308)),
      top: up ? r.top : r.bottom,
      up,
    });
  }, []);

  useLayoutEffect(() => { if (open) updatePos(); }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) return;
      const active = document.activeElement as HTMLElement | null;
      if (!gridRef.current?.contains(active)) return;
      e.preventDefault();
      const cells = Array.from(gridRef.current.querySelectorAll<HTMLButtonElement>('button[data-day]'));
      const idx = cells.findIndex((c) => c === active);
      const focusAt = (i: number) => { const next = cells[Math.max(0, Math.min(cells.length - 1, i))]; next?.focus(); };
      if (e.key === 'ArrowRight') focusAt(idx + 1);
      else if (e.key === 'ArrowLeft') focusAt(idx - 1);
      else if (e.key === 'ArrowDown') focusAt(idx + 7);
      else if (e.key === 'ArrowUp') focusAt(idx - 7);
      else if (e.key === 'Home') focusAt(0);
      else if (e.key === 'End') focusAt(cells.length - 1);
      else if (e.key === 'PageUp') shift(-1);
      else if (e.key === 'PageDown') shift(1);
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
  }, [open, updatePos]);  

  const shift = (months: number) => setCursor((c) => {
    const d = new Date(c.y, c.m + months, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });

  const cells = useMemo(() => {
    const first = new Date(cursor.y, cursor.m, 1).getDay(); // 0 = Minggu
    const lead = (first + 6) % 7; // Senin-first offset
    const dim = daysInMonth(cursor.y, cursor.m);
    const out: Array<{ iso: string; day: number; inMonth: boolean } | null> = [];
    const prevDim = daysInMonth(cursor.y, cursor.m - 1 < 0 ? 11 : cursor.m - 1);
    for (let i = lead - 1; i >= 0; i--) out.push(null);
    for (let d = 1; d <= dim; d++) out.push({ iso: `${cursor.y}-${pad2(cursor.m + 1)}-${pad2(d)}`, day: d, inMonth: true });
    while (out.length % 7 !== 0) out.push(null);
    void prevDim;
    return out;
  }, [cursor]);

  const pick = (iso: string) => { onChange(iso); setOpen(false); setDecadeOpen(false); };
  const clear = () => { onChange(''); setOpen(false); };

  const isDisabledDay = (iso: string) => Boolean((minIso && iso < minIso) || (maxIso && iso > maxIso));
  const display = selected
    ? (withDayName ? formatIsoDateId(value!) : `${pad2(selected.getDate())} ${MONTHS[selected.getMonth()].slice(0, 3)} ${selected.getFullYear()}`)
    : '';

  const decadeYears = useMemo(() => {
    const start = Math.floor(cursor.y / 10) * 10;
    return Array.from({ length: 12 }, (_, i) => start + i);
  }, [cursor.y]);

  const menu = open && pos && typeof document !== 'undefined' ? createPortal(
    <div
      ref={menuRef}
      role="dialog"
      aria-label="Pilih tanggal"
      className="fixed z-[11500] w-[300px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-2xl shadow-slate-900/15 dark:shadow-black/40 p-3"
      style={{ left: pos.left, ...(pos.up ? { bottom: window.innerHeight - pos.top + 6 } : { top: pos.top + 6 }) }}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <button type="button" onClick={() => shift(-1)} aria-label="Bulan sebelumnya" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setDecadeOpen((v) => !v)}
          aria-expanded={decadeOpen}
          className="flex-1 rounded-lg px-2 py-1.5 text-sm font-bold text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
        >
          {MONTHS[cursor.m]} {cursor.y}
        </button>
        <button type="button" onClick={() => shift(1)} aria-label="Bulan berikutnya" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {decadeOpen ? (
        <div className="grid grid-cols-3 gap-1.5 pb-1">
          {decadeYears.map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => { setCursor((c) => ({ ...c, y })); setDecadeOpen(false); }}
              className={cn('rounded-lg py-2 text-sm font-semibold transition', y === cursor.y ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700')}
            >
              {y}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
          </div>
          <div ref={gridRef} className="grid grid-cols-7 gap-1">
            {cells.map((cell, i) => cell && cell.inMonth ? (
              <button
                key={cell.iso}
                type="button"
                data-day={cell.day}
                onClick={() => pick(cell.iso)}
                disabled={isDisabledDay(cell.iso)}
                aria-pressed={value === cell.iso}
                className={cn(
                  'h-9 rounded-lg text-sm font-semibold transition-colors disabled:opacity-30 disabled:cursor-not-allowed',
                  value === cell.iso && 'bg-blue-600 text-white hover:bg-blue-500',
                  value !== cell.iso && cell.iso === todayIso && 'border border-blue-500/50 text-blue-600 dark:text-blue-300',
                  value !== cell.iso && cell.iso !== todayIso && 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700',
                )}
              >
                {cell.day}
              </button>
            ) : <div key={`blank-${i}`} aria-hidden="true" />)}
          </div>
        </>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-slate-100 dark:border-slate-700 pt-2">
        <button type="button" onClick={clear} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-rose-500 transition">
          <X className="h-3.5 w-3.5" />Hapus
        </button>
        <button type="button" onClick={() => pick(todayIso)} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline">
          <CalendarDays className="h-3.5 w-3.5" />Hari ini
        </button>
      </div>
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
          <Calendar className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="truncate">{display || placeholder}</span>
        </span>
      </button>
      {menu}
    </div>
  );
}

export function DateRangePicker({ start, end, onChange }: { start?: string; end?: string; onChange: (r: { start: string; end: string }) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DatePicker value={start} placeholder="Dari" onChange={(v) => onChange({ start: v, end: end || '' })} className="w-full sm:w-auto sm:min-w-[170px]" />
      <span className="hidden text-slate-400 sm:inline" aria-hidden="true"><CalendarRange className="h-4 w-4" /></span>
      <DatePicker value={end} placeholder="Sampai" onChange={(v) => onChange({ start: start || '', end: v })} className="w-full sm:w-auto sm:min-w-[170px]" />
    </div>
  );
}
