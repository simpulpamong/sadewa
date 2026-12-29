/**
 * Kartu kolom laporan bergaya Google Form — dipakai di halaman Buat Laporan
 * dan pratinjau Format & Parser.
 *
 * Setiap tipe kontrol punya tampilan yang tepat:
 *   - teks/number/paragraf : input biasa / textarea
 *   - date                 : DatePicker kalender
 *   - time                 : TimePicker jam WIB
 *   - datetime             : DatePicker + TimePicker berdampingan
 *   - location             : tombol buka peta Leaflet (LocationPicker)
 *   - select               : Dropdown
 *   - radio                : tombol-tombol pilihan eksklusif
 *   - checklist            : kotak centang berantai
 *   - table                : tabel dengan baris bebas
 *   - photo / file         : placeholder info
 */

import React, { useState } from 'react';
import {
  AlignLeft, CalendarDays, CalendarClock, Camera, ChevronDown,
  CircleDot, Hash, ListChecks, MapPin, Paperclip, Table2, Type, Clock,
  Check, AlertCircle, Info,
} from 'lucide-react';
import { DatePicker } from '@/components/ui/DatePicker';
import { TimePicker } from '@/components/ui/TimePicker';
import { LocationPicker } from '@/components/ui/LocationPicker';
import { Dropdown } from '@/components/ui/Dropdown';
import { cn } from '@/lib/cn';
import type { FormatField } from '@/types';
import { splitChoices } from '@/engine/fieldCodec';
import { effectiveFieldType } from '@/engine/fields';
import { isFilledValue, joinDateTime, splitDateTime, type FieldValue } from '@/engine/formValues';
import { TableField } from './TableField';
import { FIELD_TYPE_LABEL } from '@/features/format/lib/builder';

export type { FieldValue };

export interface FormFieldControlProps {
  field: FormatField;
  value: FieldValue | undefined;
  onChange: (next: FieldValue) => void;
  disabled?: boolean;
}

export interface FormFieldCardProps extends FormFieldControlProps {
  /** Nomor urut (1-based) — ditampilkan di kiri label. */
  index?: number;
  /** Tampilkan kartu dalam mode compact (tanpa border card penuh). */
  compact?: boolean;
}

const inputBase = [
  'w-full rounded-xl border border-slate-200 dark:border-slate-700',
  'bg-white dark:bg-[#0B1120]',
  'px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-100',
  'placeholder:text-slate-400 dark:placeholder:text-slate-500',
  'focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none',
  'transition disabled:opacity-60 disabled:cursor-not-allowed',
].join(' ');

function asStr(v: FieldValue | undefined): string {
  if (Array.isArray(v)) return v.join(', ');
  return String(v ?? '');
}
function isoDate(raw: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? raw.trim() : '';
}
function isoTime(raw: string): string {
  return /^\d{1,2}[:.]\d{2}$/.test(raw.trim()) ? raw.trim().replace('.', ':') : '';
}

export function FieldControl({ field, value, onChange, disabled }: FormFieldControlProps) {
  const [locOpen, setLocOpen] = useState(false);
  const type = effectiveFieldType(field);
  const text = asStr(value);
  const set = (v: string) => onChange(v);

  switch (type) {
    case 'multiline':
      return (
        <textarea value={text} disabled={disabled} rows={4}
          placeholder={field.placeholder || `Uraikan ${field.label.toLowerCase()}…`}
          onChange={e => set(e.target.value)}
          className={cn(inputBase, 'resize-y custom-scrollbar min-h-[96px]')} />
      );

    case 'number':
      return (
        <input type="number" inputMode="decimal" value={text} disabled={disabled}
          placeholder={field.placeholder || '0'}
          onChange={e => set(e.target.value)}
          className={inputBase} />
      );

    case 'date':
      return (
        <DatePicker value={isoDate(text)} onChange={set} disabled={disabled}
          placeholder={field.placeholder || 'Pilih tanggal'} />
      );

    case 'time':
      return (
        <TimePicker value={isoTime(text)} onChange={set} disabled={disabled}
          placeholder={field.placeholder || 'Pilih jam WIB'} />
      );

    case 'datetime': {
      const { date: d, time: t } = splitDateTime(text);
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <DatePicker value={isoDate(d)} onChange={v => set(joinDateTime(v, t))} disabled={disabled} placeholder="Tanggal" />
          <TimePicker value={isoTime(t)} onChange={v => set(joinDateTime(d, v))} disabled={disabled} placeholder="Jam WIB" />
        </div>
      );
    }

    case 'select': {
      const opts = (field.options || []).map(o => ({ value: o, label: o }));
      if (!opts.length) return <p className="text-xs text-slate-400 italic">Belum ada opsi — tambahkan pada pengaturan kolom di Format &amp; Parser.</p>;
      return (
        <Dropdown value={text} onChange={set} disabled={disabled}
          options={[{ value: '', label: field.placeholder || 'Pilih…' }, ...opts]} />
      );
    }

    case 'radio': {
      const opts = field.options || [];
      if (!opts.length) return <p className="text-xs text-slate-400 italic">Belum ada opsi — tambahkan pada pengaturan kolom di Format &amp; Parser.</p>;
      return (
        <div role="radiogroup" aria-label={field.label} className="flex flex-wrap gap-2">
          {opts.map(o => {
            const on = text === o;
            return (
              <button key={o} type="button" role="radio" aria-checked={on} disabled={disabled}
                onClick={() => set(on ? '' : o)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold transition',
                  on ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600',
                  disabled && 'opacity-50 cursor-not-allowed',
                )}>
                <span className={cn('grid h-4 w-4 place-items-center rounded-full border', on ? 'border-blue-500' : 'border-slate-300 dark:border-slate-600')}>
                  {on && <span className="h-2 w-2 rounded-full bg-blue-500" />}
                </span>
                {o}
              </button>
            );
          })}
        </div>
      );
    }

    case 'checklist': {
      const opts = field.options || [];
      const chosen = splitChoices(value, opts);
      if (!opts.length) return <p className="text-xs text-slate-400 italic">Belum ada opsi — tambahkan pada pengaturan kolom di Format &amp; Parser.</p>;
      const toggle = (o: string) => {
        const next = chosen.includes(o) ? chosen.filter(x => x !== o) : [...chosen, o];
        onChange(next);
      };
      return (
        <div role="group" aria-label={field.label} className="grid gap-2 sm:grid-cols-2">
          {opts.map(o => {
            const on = chosen.includes(o);
            return (
              <label key={o} className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition',
                on ? 'border-blue-500 bg-blue-500/5' : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600',
                disabled && 'opacity-60 cursor-not-allowed',
              )}>
                <input type="checkbox" className="sr-only" checked={on} disabled={disabled} onChange={() => toggle(o)} />
                <span className={cn('grid h-[18px] w-[18px] place-items-center rounded-md border transition', on ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900')}>
                  {on && <Check className="h-3 w-3" />}
                </span>
                <span className="text-slate-700 dark:text-slate-200 select-none">{o}</span>
              </label>
            );
          })}
        </div>
      );
    }

    case 'table':
      return <TableField label={field.label} columns={field.options || []} value={text} disabled={disabled} onChange={set} />;

    case 'location': {
      const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text.trim());
      const hasCoord = !!m;
      return (
        <>
          <button type="button" disabled={disabled} onClick={() => setLocOpen(true)}
            className={cn(
              'flex w-full items-center gap-2 rounded-xl border bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-left text-sm transition',
              hasCoord ? 'border-sky-400 dark:border-sky-600' : 'border-slate-200 dark:border-slate-700 hover:border-blue-400',
              disabled && 'opacity-50 cursor-not-allowed',
            )}>
            <MapPin className={cn('h-4 w-4 shrink-0', hasCoord ? 'text-sky-500' : 'text-slate-400')} />
            <span className={cn('min-w-0 flex-1 truncate', hasCoord ? 'text-slate-700 dark:text-slate-100' : 'text-slate-400')}>
              {text || field.placeholder || 'Pilih titik lokasi pada peta'}
            </span>
            {hasCoord && (
              <span className="shrink-0 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-600 dark:text-sky-400">GPS</span>
            )}
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
          <LocationPicker
            open={locOpen}
            onClose={() => setLocOpen(false)}
            initial={m ? { lat: Number(m[1]), lng: Number(m[2]) } : null}
            onPick={loc => {
              const addr = loc.address ? ` — ${loc.address}` : '';
              set(`${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}${addr}`);
            }}
          />
        </>
      );
    }

    case 'photo':
      return (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-3 text-sm text-slate-500">
          <Camera className="h-4 w-4 shrink-0 text-slate-400" />
          <span>Dokumentasi diunggah lewat panel <b>Dokumentasi Foto</b> di bawah.</span>
        </div>
      );

    case 'file':
      return (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-3 text-sm text-slate-500">
          <Paperclip className="h-4 w-4 shrink-0 text-slate-400" />
          <span>Lampiran pendukung disertakan bersama dokumentasi foto laporan.</span>
        </div>
      );

    default:
      return (
        <input type="text" value={text} disabled={disabled}
          placeholder={field.placeholder || `Isi ${field.label.toLowerCase()}…`}
          onChange={e => set(e.target.value)}
          className={inputBase} />
      );
  }
}

function getFieldIcon(type?: string): React.ComponentType<{ className?: string }> {
  switch (type) {
    case 'multiline': return AlignLeft;
    case 'number': return Hash;
    case 'date': return CalendarDays;
    case 'time': return Clock;
    case 'datetime': return CalendarClock;
    case 'select': return ChevronDown;
    case 'radio': return CircleDot;
    case 'checklist': return ListChecks;
    case 'table': return Table2;
    case 'location': return MapPin;
    case 'photo': return Camera;
    case 'file': return Paperclip;
    default: return Type;
  }
}

/** Kartu kolom bergaya Google Form: label, tanda wajib, helper, kontrol. */
export function FormFieldCard({ field, value, onChange, disabled, index, compact }: FormFieldCardProps) {
  const type = effectiveFieldType(field);
  const Icon = getFieldIcon(type);
  const typeLbl = FIELD_TYPE_LABEL[type] || type;

  if (compact) {
    return (
      <div className="space-y-1.5">
        <label className="block text-sm font-bold text-slate-800 dark:text-slate-100">
          {typeof index === 'number' ? <span className="mr-1.5 text-slate-400 tabular-nums">{index}.</span> : null}
          {field.label}
          {field.required ? <b className="ml-1 text-rose-500" aria-label="Wajib">*</b> : null}
        </label>
        {field.helper ? <p className="text-xs text-slate-500">{field.helper}</p> : null}
        <FieldControl field={field} value={value} onChange={onChange} disabled={disabled} />
      </div>
    );
  }

  return (
    <div className={cn(
      'rounded-2xl border bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm transition-shadow hover:shadow-md',
      field.required ? 'border-slate-200 dark:border-slate-700' : 'border-slate-200/80 dark:border-slate-800',
    )}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <label className="block text-sm font-bold text-slate-800 dark:text-slate-100 leading-snug">
            {typeof index === 'number' ? (
              <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-500 tabular-nums">{index}</span>
            ) : null}
            {field.label}
            {field.required ? (
              <span className="ml-1 inline-flex items-center gap-0.5 text-rose-500" title="Kolom wajib diisi">
                <b>*</b>
              </span>
            ) : (
              <span className="ml-1.5 text-[11px] font-normal text-slate-400">(opsional)</span>
            )}
          </label>
          {field.helper ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
              <Info className="h-3 w-3 shrink-0" />{field.helper}
            </p>
          ) : null}
        </div>
        <span title={typeLbl} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500">
          <Icon className="h-4 w-4" />
        </span>
      </div>

      <FieldControl field={field} value={value} onChange={onChange} disabled={disabled} />

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">{typeLbl}</span>
        {field.required && !isFilledValue(value) ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-amber-500">
            <AlertCircle className="h-3 w-3" />Wajib diisi
          </span>
        ) : null}
      </div>
    </div>
  );
}
