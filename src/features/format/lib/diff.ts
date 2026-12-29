/** Ringkasan perubahan kolom antara format tersimpan dan format yang akan disimpan. */
import type { FormatField } from '@/types';
import { FIELD_TYPE_LABEL } from './builder';

export interface FormatDiff {
  lines: { kind: 'added' | 'removed' | 'changed'; text: string }[];
  /** Perubahan besar: separuh kolom lama atau lebih dihapus atau berganti jenis. */
  major: boolean;
}

export function diffFields(before: FormatField[], after: FormatField[]): FormatDiff {
  const lines: FormatDiff['lines'] = [];
  const typeOf = (f: FormatField) => f.type || 'text';
  let broken = 0;
  for (const old of before) {
    const now = after.find(f => f.key === old.key);
    if (!now) { lines.push({ kind: 'removed', text: old.label }); broken += 1; continue; }
    if (typeOf(now) !== typeOf(old)) {
      lines.push({ kind: 'changed', text: `${now.label}: jenis ${FIELD_TYPE_LABEL[typeOf(old)] || typeOf(old)} menjadi ${FIELD_TYPE_LABEL[typeOf(now)] || typeOf(now)}` });
      broken += 1;
    }
    if (now.label !== old.label) lines.push({ kind: 'changed', text: `${old.label} menjadi ${now.label}` });
  }
  for (const f of after) if (!before.some(old => old.key === f.key)) lines.push({ kind: 'added', text: f.label });
  return { lines, major: before.length > 0 && broken * 2 >= before.length };
}
