/**
 * Domain logic Format & Parser — sumber kebenaran untuk:
 *   - Metadata tipe kolom (ikon, label, hint, needsOptions)
 *   - Pembuatan key unik dari label
 *   - Nilai sampel default per tipe
 *   - Template teks & template WA default
 *   - Validasi format sebelum disimpan
 *
 * File ini tidak bergantung pada React — dapat diimpor dari mana saja.
 */

import {
  AlignLeft, CalendarDays, CalendarClock, ChevronDown, CircleDot, Hash,
  ListChecks, MapPin, Table2, Type, Clock,
  type LucideIcon,
} from 'lucide-react';
import type { FieldRole } from '@/engine/fieldCodec';
import type { FormatField, FormatFieldType } from '@/types';

/* -------------------------------------------------------------------------- */
/* Metadata tipe kolom                                                         */
/* -------------------------------------------------------------------------- */

export interface FieldTypeMeta {
  type: FormatFieldType;
  label: string;
  hint: string;
  icon: LucideIcon;
  needsOptions: boolean;
}

export const FIELD_TYPE_META: FieldTypeMeta[] = [
  { type: 'text', label: 'Teks singkat', hint: 'Satu baris jawaban singkat.', icon: Type, needsOptions: false },
  { type: 'multiline', label: 'Paragraf', hint: 'Jawaban panjang, boleh beberapa baris.', icon: AlignLeft, needsOptions: false },
  { type: 'number', label: 'Angka', hint: 'Jawaban numerik (jumlah, ukuran).', icon: Hash, needsOptions: false },
  { type: 'date', label: 'Tanggal', hint: 'Kalender (date picker).', icon: CalendarDays, needsOptions: false },
  { type: 'time', label: 'Jam', hint: 'Pemilih jam WIB.', icon: Clock, needsOptions: false },
  { type: 'datetime', label: 'Tanggal & jam', hint: 'Kalender lalu pemilih jam.', icon: CalendarClock, needsOptions: false },
  { type: 'select', label: 'Dropdown', hint: 'Satu pilihan dari daftar.', icon: ChevronDown, needsOptions: true },
  { type: 'radio', label: 'Pilihan (radio)', hint: 'Pilih satu dari opsi.', icon: CircleDot, needsOptions: true },
  { type: 'checklist', label: 'Checklist', hint: 'Centang beberapa sekaligus.', icon: ListChecks, needsOptions: true },
  { type: 'table', label: 'Tabel', hint: 'Baris bebas dengan kolom yang Anda tentukan.', icon: Table2, needsOptions: true },
  { type: 'location', label: 'Lokasi (peta)', hint: 'Koordinat + reverse geocoding OSM.', icon: MapPin, needsOptions: false },
];

/** Peran yang bisa diberikan admin kepada satu kolom. */
export const ROLES: { value: FieldRole; label: string }[] = [
  { value: 'lokasi', label: 'Peran: Lokasi' },
  { value: 'tanggal', label: 'Peran: Tanggal' },
  { value: 'pelapor', label: 'Peran: Pelapor' },
];

export const FIELD_TYPE_LABEL: Record<FormatFieldType, string> = Object.fromEntries(
  FIELD_TYPE_META.map(m => [m.type, m.label]),
) as Record<FormatFieldType, string>;

/** Kembalikan metadata tipe, fallback ke `text` bila tidak dikenal. */
export function metaOf(type?: string | null): FieldTypeMeta {
  return FIELD_TYPE_META.find(m => m.type === type) || FIELD_TYPE_META[0];
}

/* -------------------------------------------------------------------------- */
/* Slug / key unik                                                             */
/* -------------------------------------------------------------------------- */

/** Label → slug key (huruf kecil, underscored, maks 48 karakter). */
export function slugKey(label: string): string {
  return String(label || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'kolom';
}

/** Pastikan key unik dalam koleksi existing keys. */
export function uniqueKey(label: string, existing: string[]): string {
  const base = slugKey(label);
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}


/* -------------------------------------------------------------------------- */
/* Pabrik kolom baru                                                           */
/* -------------------------------------------------------------------------- */

/** Opsi awal kolom baru. Untuk tabel, opsi adalah nama kolomnya. */
export function defaultOptions(type: string): string[] | undefined {
  if (type === 'table') return ['Nama', 'Jumlah', 'Keterangan'];
  return metaOf(type).needsOptions ? ['Opsi A', 'Opsi B', 'Opsi C'] : undefined;
}

function fieldId(): string {
  return `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createField(type: FormatFieldType, existingKeys: string[], order: number): FormatField {
  const label = `Kolom ${order}`;
  return {
    id: fieldId(),
    key: uniqueKey(label, existingKeys),
    label,
    aliases: [],
    required: false,
    type,
    options: defaultOptions(type),
    placeholder: '',
    helper: '',
  };
}

/* -------------------------------------------------------------------------- */
/* Pembangun template                                                          */
/* -------------------------------------------------------------------------- */

/** Template awal yang disusun hanya dari kolom buatan admin: satu baris `Label : {key}` per kolom. */
export function defaultWaTemplate(fields: FormatField[], subName: string): string {
  const lines = fields
    .filter(f => !['photo', 'file'].includes(f.type || 'text'))
    .map(f => (f.type === 'multiline' || f.type === 'table' ? `\n*${f.label} :*\n{${f.key}}` : `- ${f.label} : {${f.key}}`));
  return [`*${(subName || 'Laporan').toUpperCase()}*`, lines.join('\n').trim()].filter(Boolean).join('\n\n');
}

/* -------------------------------------------------------------------------- */
/* Validasi format                                                             */
/* -------------------------------------------------------------------------- */

export interface FormatValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateFormat(fields: FormatField[], template: string, waTemplate: string): FormatValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const keys = fields.map(f => String(f.key || '').trim());

  if (!fields.length) errors.push('Tambahkan minimal satu kolom sebelum menyimpan format.');
  if (fields.some(f => !String(f.key || '').trim() || !String(f.label || '').trim())) {
    errors.push('Setiap kolom wajib memiliki label dan key.');
  }
  if (new Set(keys).size !== keys.length) errors.push('Key kolom tidak boleh duplikat.');
  if (fields.some(f => metaOf(f.type).needsOptions && !(f.options || []).filter(Boolean).length)) {
    errors.push('Kolom dropdown, pilihan, checklist, dan tabel membutuhkan minimal satu opsi atau nama kolom.');
  }
  if (String(template || '').length > 20000) errors.push('Template teks melebihi 20.000 karakter.');
  if (String(waTemplate || '').length > 20000) errors.push('Template WhatsApp melebihi 20.000 karakter.');

  /* Periksa token tidak dikenal di template WA */
  const waTokens = Array.from(String(waTemplate || '').matchAll(/\{\{\s*([\w.-]+)\s*\}\}|\{\s*([\w.-]+)\s*\}/g))
    .map(m => m[1] || m[2]).filter(Boolean);
  const knownTokens = new Set([
    ...keys,
    'reportId', 'jumlahFoto', 'folderUrl', 'tanggalSubmit', 'kategori', 'subkategori',
  ]);
  const unknownTokens = Array.from(new Set(waTokens.filter(t => !knownTokens.has(t))));
  if (unknownTokens.length) {
    warnings.push(`Token template WA tidak dikenal: ${unknownTokens.map(t => `{${t}}`).join(', ')}. Pastikan nama token sesuai key kolom.`);
  }

  /* Label duplikat */
  const labelCount = new Map<string, number>();
  for (const f of fields) labelCount.set(f.label, (labelCount.get(f.label) || 0) + 1);
  const dupLabels = Array.from(labelCount.entries()).filter(([, n]) => n > 1).map(([l]) => l);
  if (dupLabels.length) warnings.push(`Label kolom duplikat (disarankan unik): ${dupLabels.join(', ')}.`);

  if (waTemplate.trim() && !waTokens.length) warnings.push('Template belum memakai token {key}. Isian ditempel ke baris yang labelnya sama dengan label atau nama lain kolom; sisanya ditambahkan di bawah.');
  if (!waTemplate.trim()) warnings.push('Template WhatsApp masih kosong — pesan WA akan memakai format bawaan kolom-per-baris.');

  return { ok: errors.length === 0, errors, warnings };
}

/* -------------------------------------------------------------------------- */
/* Ekspor / impor JSON format                                                  */
/* -------------------------------------------------------------------------- */

const IMPORT_FIELD_TYPES = new Set<string>([
  ...FIELD_TYPE_META.map(m => m.type),
  'photo',
  'file',
]);

export function splitFormatList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/\r?\n|,\s*/) : []);
  return Array.from(new Set(
    raw.map((v: any) => String(v ?? '').trim()).filter(Boolean),
  ));
}

export function serializeFormatField(field: FormatField): Record<string, any> {
  const aliases = splitFormatList(field.aliases || []);
  const out: Record<string, any> = {
    key: field.key,
    label: field.label,
    aliases,
    required: Boolean(field.required),
    type: field.type || 'text',
  };
  if (field.role) out.role = field.role;
  if (field.placeholder && String(field.placeholder).trim()) out.placeholder = String(field.placeholder);
  if (field.helper && String(field.helper).trim()) out.helper = String(field.helper);
  if (metaOf(field.type).needsOptions) {
    const options = splitFormatList(field.options || []);
    if (options.length) out.options = options;
  }
  return out;
}

export function normalizeImportedField(raw: any, index: number, seenKeys: Set<string>): FormatField {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Kolom ke-${index + 1} tidak valid.`);
  }
  const rawLabel = String(raw.label ?? raw.title ?? raw.name ?? '').trim();
  const rawKey = String(raw.key ?? raw.id ?? '').trim();
  if (!rawLabel && !rawKey) throw new Error(`Kolom ke-${index + 1} tidak memiliki label atau key.`);

  const label = rawLabel || rawKey;
  const key = slugKey(rawKey || label);
  if (!key) throw new Error(`Key kolom "${label}" tidak valid.`);
  if (seenKeys.has(key)) throw new Error(`Key kolom duplikat: "${key}".`);
  seenKeys.add(key);

  const type = IMPORT_FIELD_TYPES.has(String(raw.type || '')) ? (raw.type as FormatFieldType) : 'text';
  const aliases = splitFormatList(raw.aliases).slice(0, 24);
  const options = metaOf(type).needsOptions ? splitFormatList(raw.options).slice(0, 40) : [];
  if (metaOf(type).needsOptions && !options.length) {
    throw new Error(`Kolom "${label}" (${FIELD_TYPE_LABEL[type] || type}) membutuhkan minimal satu opsi.`);
  }
  const required = raw.required === true || raw.required === 'true' || raw.required === 1 || raw.required === '1';

  return {
    id: fieldId(),
    key,
    label,
    aliases,
    required,
    type,
    role: ROLES.some(r => r.value === raw.role) ? raw.role : undefined,
    options: metaOf(type).needsOptions ? options : undefined,
    placeholder: typeof raw.placeholder === 'string' ? raw.placeholder : '',
    helper: typeof raw.helper === 'string' ? raw.helper : '',
  };
}

export function composeImportedTemplate(incoming: any): string {
  const rawTpl = String(incoming?.whatsappTemplate || incoming?.template || '');
  const header = String(incoming?.whatsappHeader || '').trim();
  const footer = String(incoming?.whatsappFooter || '').trim();
  return (header || footer) ? [header, rawTpl.trim(), footer].filter(Boolean).join('\n\n') : rawTpl;
}

/** Validasi & normalisasi isi berkas JSON format sebelum diterapkan ke editor. */
export function parseFormatImport(parsed: unknown): { fields: FormatField[]; template: string } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Struktur berkas JSON tidak dikenali.');
  }
  const root = parsed as any;
  const incoming = root.format && typeof root.format === 'object' && !Array.isArray(root.format)
    ? root.format
    : root;
  if (!Array.isArray(incoming.fields)) {
    throw new Error('Berkas tidak memuat daftar kolom (format.fields).');
  }
  if (!incoming.fields.length) {
    throw new Error('Daftar kolom pada berkas kosong. Tambahkan minimal satu kolom.');
  }

  const seen = new Set<string>();
  const fields: FormatField[] = incoming.fields.map((f: any, i: number) => normalizeImportedField(f, i, seen));
  const template = composeImportedTemplate(incoming);
  if (template.length > 20000) throw new Error('Template pesan melebihi 20.000 karakter.');
  const check = validateFormat(fields, template, template);
  if (!check.ok) throw new Error(check.errors[0] || 'Format pada berkas tidak valid.');
  return { fields, template };
}
