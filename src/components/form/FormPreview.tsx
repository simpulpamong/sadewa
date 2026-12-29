/**
 * Pratinjau form laporan lengkap — dipakai di halaman Format & Parser
 * untuk menampilkan semua kolom dengan kontrol nyata (DatePicker,
 * TimePicker, LocationPicker, Radio, Checklist, dsb.)
 * plus ringkasan pratinjau pesan WhatsApp hasil render.
 */

import React, { useMemo, useState } from 'react';
import {
  Eye, EyeOff, Copy, CheckCircle2, AlertCircle, ClipboardCheck,
} from 'lucide-react';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import { FormFieldCard, type FieldValue } from '@/components/form/FormFieldCard';
import { renderTemplateTokens, formatFieldValue } from '@/features/input/lib/dynamicParse';
import { cn } from '@/lib/cn';
import type { FormatField } from '@/types';

export type SampleMap = Record<string, FieldValue>;

interface FormPreviewProps {
  fields: FormatField[];
  samples: SampleMap;
  onSampleChange: (key: string, value: FieldValue) => void;
  waTemplate: string;
  subName?: string;
  catName?: string;
  showCompleteness?: boolean;
}

export function FormPreview({
  fields,
  samples,
  onSampleChange,
  waTemplate,
  subName,
  catName,
  showCompleteness = true,
}: FormPreviewProps) {
  const [showWa, setShowWa] = useState(true);
  const [copied, setCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(true);

  const displayFields = useMemo(() => fields.filter(f => !['photo', 'file'].includes(f.type || 'text')), [fields]);
  const photoFields = useMemo(() => fields.filter(f => ['photo', 'file'].includes(f.type || 'text')), [fields]);

  // Pesan WA dari nilai sampel
  const waPreview = useMemo(() => {
    const flat: Record<string, string> = {};
    for (const f of fields) {
      flat[f.key] = formatFieldValue(f as any, samples[f.key]);
    }
    const meta = {
      reportId: 'CONTOH-ID-' + new Date().toISOString().slice(2, 10).replace(/-/g, ''),
      jumlahFoto: '3',
      folderUrl: 'https://drive.google.com/…',
      tanggalSubmit: new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }),
      kategori: catName || 'Kategori',
      subkategori: subName || 'Subkategori',
    };
    if (waTemplate.trim()) {
      const rendered = renderTemplateTokens(waTemplate, flat, meta);
      if (rendered.trim()) return rendered;
    }
    if (!displayFields.length) return 'Belum ada kolom untuk dirakit.';
    const lines = displayFields
      .map(f => {
        const v = flat[f.key];
        return v ? `*${f.label}:* ${v}` : null;
      })
      .filter(Boolean);
    return lines.length ? lines.join('\n') : 'Isi kolom di atas untuk melihat pratinjau pesan WhatsApp.';
  }, [waTemplate, fields, displayFields, samples, catName, subName]);

  // Cek kelengkapan
  const checklist = useMemo(() => displayFields.map(f => {
    const v = samples[f.key];
    const str = Array.isArray(v) ? v.join('') : String(v ?? '');
    return { field: f, filled: !!str.trim() };
  }), [displayFields, samples]);

  const filledCount = checklist.filter(c => c.filled).length;
  const requiredMissing = checklist.filter(c => c.field.required && !c.filled).length;

  const copyWa = async () => {
    try {
      await navigator.clipboard.writeText(waPreview);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* Clipboard tidak tersedia */ }
  };

  if (!fields.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-10 text-center text-sm text-slate-500">
        <Eye className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
        Pratinjau form muncul setelah kolom ditambahkan.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toggle header */}
      <button
        type="button"
        onClick={() => setPreviewOpen(v => !v)}
        className="flex w-full items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3.5 shadow-sm hover:bg-slate-50/60 dark:hover:bg-slate-800/20 transition"
      >
        <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <ClipboardCheck className="h-4 w-4 text-blue-500" />
          Pratinjau Form ({displayFields.length} kolom)
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', requiredMissing ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')}>
            {filledCount}/{displayFields.length} terisi
          </span>
        </span>
        <span className="text-xs font-semibold text-slate-400">{previewOpen ? 'sembunyikan' : 'tampilkan'}</span>
      </button>

      {previewOpen && (
        <div className="space-y-3">
          <p className="text-xs text-slate-500 px-1">
            Kontrol di bawah mengikuti tipe kolom yang ditetapkan — isi untuk melihat pratinjau pesan WhatsApp di panel bawah.
          </p>

          {displayFields.map((field, i) => (
            <FormFieldCard
              key={`${field.key}-${i}`}
              index={i + 1}
              field={field as any}
              value={samples[field.key]}
              onChange={v => onSampleChange(field.key, v)}
            />
          ))}

          {photoFields.length > 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-4 text-sm text-slate-500">
              <span className="font-semibold">{photoFields.map(f => f.label).join(', ')}</span> — kolom foto/file diisi lewat panel Dokumentasi Foto di halaman Buat Laporan.
            </div>
          )}

          {/* Kelengkapan kolom */}
          {showCompleteness && displayFields.length > 0 && (
            <div className={cn('rounded-xl border p-3.5', requiredMissing ? 'border-amber-500/25 bg-amber-500/5' : 'border-emerald-500/25 bg-emerald-500/5')}>
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  {requiredMissing ? <AlertCircle className="h-3.5 w-3.5 text-amber-500" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                  Kelengkapan Kolom
                </span>
                <span className={cn('text-[11px] font-semibold', requiredMissing ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400')}>
                  {filledCount}/{displayFields.length} terisi {requiredMissing ? `· ${requiredMissing} wajib belum` : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {checklist.map(({ field, filled }) => (
                  <div key={field.key}
                    className={cn('flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs', filled ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-white dark:bg-slate-900/40 text-slate-500')}>
                    <span className={cn('grid h-4 w-4 place-items-center rounded-md text-[9px] font-bold shrink-0', filled ? 'bg-emerald-500 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-400')}>
                      {filled ? '✓' : ''}
                    </span>
                    <span className="truncate">{field.label}</span>
                    {field.required && !filled ? <span className="ml-auto shrink-0 font-semibold text-amber-500">wajib</span> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pratinjau WA */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
            <WhatsAppIcon className="h-4 w-4 text-emerald-500" />
            Pratinjau Pesan WhatsApp
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={copyWa}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              <Copy className="h-3.5 w-3.5" />{copied ? 'Tersalin!' : 'Salin'}
            </button>
            <button type="button" onClick={() => setShowWa(v => !v)}
              className="text-xs font-semibold text-slate-500 hover:text-blue-500">
              {showWa ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {showWa && (
          <pre className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-emerald-500/20 bg-emerald-500/5 dark:bg-emerald-950/20 px-3.5 py-3 font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap custom-scrollbar">
            {waPreview}
          </pre>
        )}
        <p className="mt-2 text-[11px] text-slate-500">
          {waTemplate.trim() ? 'Memakai template WA format ini — token {key} diganti nilai kolom di atas.' : 'Template WA belum diatur — pesan disusun otomatis dari baris kolom.'}
        </p>
      </div>
    </div>
  );
}
