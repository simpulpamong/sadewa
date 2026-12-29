/** Konfirmasi mengganti format yang sudah dipakai laporan: tab Sheet yang sama atau tab baru. */
import { useState } from 'react';
import { Minus, PencilLine, Plus, Save } from 'lucide-react';
import { Modal } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { FormatDiff } from './lib/diff';

export interface FormatUsage { reports: number; version: number; reportSheet: string; nextSheet: string }
interface Props {
  usage: FormatUsage;
  diff: FormatDiff;
  onCancel: () => void;
  onSave: (newSheet: boolean) => void;
}

const MARK = {
  added: { Icon: Plus, label: 'Ditambah', cls: 'text-emerald-600 dark:text-emerald-400' },
  removed: { Icon: Minus, label: 'Dihapus', cls: 'text-rose-600 dark:text-rose-400' },
  changed: { Icon: PencilLine, label: 'Diubah', cls: 'text-amber-600 dark:text-amber-400' },
} as const;

export function SaveFormatModal({ usage, diff, onCancel, onSave }: Props) {
  const [newSheet, setNewSheet] = useState(diff.major);
  const choices = [
    { value: false, title: `Lanjutkan di tab ${usage.reportSheet}`, note: 'Kolom baru ditambahkan. Kolom yang dihapus dari format tetap menyimpan data lama.' },
    { value: true, title: `Mulai tab baru ${usage.nextSheet}`, note: `Laporan baru masuk ke tab baru. Laporan lama tetap di tab ${usage.reportSheet}.` },
  ];
  return (
    <Modal
      open onClose={onCancel} size="lg" title="Simpan perubahan format" icon={<Save className="h-4 w-4 text-blue-500" />}
      footer={<>
        <button type="button" onClick={onCancel} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold dark:border-slate-600">Batal</button>
        <button type="button" onClick={() => onSave(newSheet)} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500">Simpan Format</button>
      </>}
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Format ini sudah dipakai <b>{usage.reports} laporan</b>. Laporan itu tetap memakai format lamanya saat dilihat, diedit, dan dicetak.
        </p>
        <ul className="custom-scrollbar max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-slate-700">
          {diff.lines.map(({ kind, text }, i) => {
            const { Icon, label, cls } = MARK[kind];
            return (
              <li key={i} className="flex items-start gap-2">
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cls)} aria-hidden="true" />
                <span className="min-w-0 break-words text-slate-700 dark:text-slate-200"><span className={cn('font-semibold', cls)}>{label}</span> {text}</span>
              </li>
            );
          })}
        </ul>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">Tab Spreadsheet untuk laporan berikutnya</legend>
          {choices.map(choice => (
            <label key={String(choice.value)} className={cn('flex cursor-pointer gap-3 rounded-xl border px-3.5 py-3 transition',
              newSheet === choice.value ? 'border-blue-500 bg-blue-500/5' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/60')}>
              <input type="radio" name="sheet-mode" checked={newSheet === choice.value} onChange={() => setNewSheet(choice.value)} className="mt-1 accent-blue-600" />
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {choice.title}{choice.value === diff.major ? <span className="ml-2 text-xs font-medium text-blue-600 dark:text-blue-300">Disarankan</span> : null}
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">{choice.note}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </div>
    </Modal>
  );
}
