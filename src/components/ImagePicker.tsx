import React from 'react';
import { Check, ImageOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { KATEGORI } from '@/components/KategoriIcons';

export function ImagePicker({ value, onChange, label = 'Ikon Subkategori' }: { value?: string; onChange: (v: string) => void; label?: string }) {
  const selected = value ? String(value) : '';
  return (
    <div className="block">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500 uppercase">{label}</span>
        {selected && <button type="button" onClick={() => onChange('')} className="text-[11px] text-slate-400 hover:text-rose-400 inline-flex items-center gap-1"><ImageOff className="w-3 h-3"/>Tanpa ikon</button>}
      </div>
      <div className="mt-2 grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2">
        {KATEGORI.map(({ id, nama, Icon }) => {
          const on = selected === id;
          return (
            <button key={id} type="button" onClick={() => onChange(id)} title={nama}
              className={cn('relative aspect-square rounded-xl border overflow-hidden bg-slate-100 dark:bg-slate-800 transition-all focus:outline-none', on ? 'border-blue-500 ring-2 ring-blue-500/30' : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600')}>
              <Icon size={48} aria-hidden="true" />
              <span className="absolute bottom-0 inset-x-0 text-[8px] font-bold text-white/90 bg-black/45 py-0.5 text-center truncate px-1">{nama}</span>
              {on && <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center"><Check className="w-2.5 h-2.5"/></span>}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] text-slate-500">Pilih ikon aktivitas yang sesuai. Ikon komponen ini dipakai di SADEWA dan Admin.</p>
    </div>
  );
}
