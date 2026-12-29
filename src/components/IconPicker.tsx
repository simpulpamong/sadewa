import React, { useMemo, useState } from 'react';
import { Check, Search, Shapes, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { GRUP, KATEGORI } from '@/components/KategoriIcons';

export interface IconPickerProps {
  value?: string;
  onChange: (next: string) => void;
  label?: string;
}

/**
 * Pemilih ikon subkategori — React icon (bukan foto). Kanvas ikon selalu
 * berada tepat di tengah tombol agar preview konsisten di admin & aplikasi.
 */
export function IconPicker({ value, onChange, label = 'Ikon Subkategori' }: IconPickerProps) {
  const [q, setQ] = useState('');
  const selected = String(value || '');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return GRUP.map((group) => ({
      ...group,
      items: KATEGORI.filter((item) => item.grup === group.id
        && (!needle || `${item.nama} ${item.id}`.toLowerCase().includes(needle))),
    })).filter((group) => group.items.length > 0);
  }, [q]);

  const filteredCount = groups.reduce((total, group) => total + group.items.length, 0);
  const chosen = KATEGORI.find((item) => item.id === selected) || null;

  return (
    <div className="block">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase text-slate-500">{label}</span>
        <div className="flex items-center gap-2">
          {selected ? <button type="button" onClick={() => onChange('')} className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-400"><X className="h-3 w-3" />Tanpa ikon</button> : null}
          <span className="text-[11px] text-slate-400">{filteredCount}/{KATEGORI.length} ikon</span>
        </div>
      </div>

      {chosen ? (
        <div className="mt-2 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2.5 dark:border-blue-500/30 dark:bg-blue-500/10">
          <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-white dark:bg-slate-900">
            <chosen.Icon size={48} aria-label={`Ikon ${chosen.nama}`} />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-blue-700 dark:text-blue-300">Ikon terpilih: {chosen.nama}</div>
            <div className="text-xs text-slate-500">React icon <code className="font-mono">{chosen.id}</code> — tampil di aplikasi SADEWA & daftar admin.</div>
          </div>
        </div>
      ) : (
        <p className="mt-2 px-1 text-xs text-slate-400">Belum ada ikon dipilih — subkategori tampil dengan ikon generik.</p>
      )}

      <div className="mt-2 flex items-center gap-2">
        <span className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari ikon (kebakaran, ODNK, piket…)"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-[#0B1120]"
          />
        </span>
      </div>

      <div className="custom-scrollbar mt-2 max-h-[350px] space-y-2 overflow-y-auto pr-1">
        {groups.map((group) => (
          <div key={group.id}>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{group.nama}</span>
              <span className="text-[10px] text-slate-400">{group.items.length} ikon</span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
              {group.items.map(({ id, nama, Icon }) => {
                const on = selected === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChange(id)}
                    aria-pressed={on}
                    title={nama}
                    className={cn(
                      'group relative flex aspect-square items-center justify-center overflow-hidden rounded-2xl border bg-white transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 dark:bg-slate-900',
                      on ? 'border-blue-500 ring-2 ring-blue-500/30' : 'border-slate-200 hover:border-slate-300 hover:shadow-md dark:border-slate-700 dark:hover:border-slate-600',
                    )}
                  >
                    {/* Ikon tepat di tengah; label muncul sebagai overlay bawah */}
                    <span className="grid h-full w-full place-items-center p-3 pb-7">
                      <Icon size={64} aria-hidden="true" />
                    </span>
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1 py-0.5 text-center text-[9px] font-bold text-white/95">{nama}</span>
                    {on ? <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-blue-600 text-white shadow"><Check className="h-3 w-3" /></span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {!filteredCount ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 py-8 text-sm text-slate-500 dark:border-slate-700">
            <Shapes className="h-4 w-4 text-slate-400" />Ikon tidak ditemukan — coba kata kunci lain.
          </div>
        ) : null}
      </div>
    </div>
  );
}
