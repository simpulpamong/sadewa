/**
 * Pratinjau di halaman Format & Parser: form dengan kontrol nyata (DatePicker,
 * TimePicker, LocationPicker, Radio, Checklist, dsb.) dan pesan WhatsApp hasil render.
 */

import React, { useMemo, useState } from 'react';
import { Eye, Copy } from 'lucide-react';
import { FormFieldCard, type FieldValue } from '@/components/form/FormFieldCard';
import { buildReportText } from '@/engine/reportText';
import type { FormatField } from '@/types';

export type SampleMap = Record<string, FieldValue>;

const isPhoto = (field: FormatField) => ['photo', 'file'].includes(field.type || 'text');

interface FormPreviewProps {
  fields: FormatField[];
  samples: SampleMap;
  onSampleChange: (key: string, value: FieldValue) => void;
}

export function FormPreview({ fields, samples, onSampleChange }: FormPreviewProps) {
  const photoFields = fields.filter(isPhoto);

  if (!fields.length) {
    return (
      <div className="px-4 py-10 text-center text-sm text-slate-500">
        <Eye className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
        Pratinjau form muncul setelah kolom ditambahkan.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {fields.filter(f => !isPhoto(f)).map((field, i) => (
        <FormFieldCard
          key={`${field.key}-${i}`}
          compact
          index={i + 1}
          field={field}
          value={samples[field.key]}
          onChange={v => onSampleChange(field.key, v)}
        />
      ))}

      {photoFields.length > 0 && (
        <p className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-sm text-slate-500">
          <span className="font-semibold">{photoFields.map(f => f.label).join(', ')}</span>: kolom foto/file diisi lewat panel Dokumentasi Foto di halaman Buat Laporan.
        </p>
      )}
    </div>
  );
}

interface MessagePreviewProps {
  fields: FormatField[];
  samples: SampleMap;
  waTemplate: string;
  subName?: string;
  catName?: string;
}

export function MessagePreview({ fields, samples, waTemplate, subName, catName }: MessagePreviewProps) {
  const [copied, setCopied] = useState(false);

  // Pesan WA dari nilai sampel
  const waPreview = useMemo(() => {
    const meta = {
      reportId: 'CONTOH-ID-' + new Date().toISOString().slice(2, 10).replace(/-/g, ''),
      jumlahFoto: '3',
      folderUrl: 'https://drive.google.com/…',
      tanggalSubmit: new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }),
      kategori: catName || 'Kategori',
      subkategori: subName || 'Subkategori',
    };
    if (!fields.some(f => !isPhoto(f))) return 'Belum ada kolom untuk dirakit.';
    return buildReportText(fields, samples, { whatsappTemplate: waTemplate }, meta) || 'Isi kolom di Pratinjau Form untuk melihat pesan.';
  }, [waTemplate, fields, samples, catName, subName]);

  const copyWa = async () => {
    try {
      await navigator.clipboard.writeText(waPreview);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* Clipboard tidak tersedia */ }
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Hasil pesan</h3>
        <button type="button" onClick={copyWa}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
          <Copy className="h-3.5 w-3.5" />{copied ? 'Tersalin!' : 'Salin'}
        </button>
      </div>
      <pre className="whitespace-pre-wrap break-words rounded-xl bg-emerald-500/5 px-3.5 py-3 font-sans text-sm leading-relaxed text-slate-700 dark:text-slate-200">{waPreview}</pre>
      <p className="mt-2 text-xs text-slate-500">
        {waTemplate.trim() ? 'Memakai contoh isian dari Pratinjau Form.' : 'Template belum diatur, jadi pesan disusun otomatis dari kolom.'}
      </p>
    </div>
  );
}
