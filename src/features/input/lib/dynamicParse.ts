/**
 * Parser & komposer laporan dinamis (klien SADEWA Admin) — konfigurasi dari
 * Format & Parser (Firestore). Form mengikuti definisi kolom; teks WhatsApp
 * dirakit dari nilai kolom, termasuk template WA per format (token {key}).
 */

export type DynamicFieldType =
  | 'text' | 'number' | 'date' | 'time' | 'datetime'
  | 'multiline' | 'location' | 'photo' | 'file'
  | 'select' | 'radio' | 'checklist';

export interface DynamicFormatField {
  key: string;
  label: string;
  aliases?: string[];
  required?: boolean;
  type?: DynamicFieldType;
  placeholder?: string;
  options?: string[];
  helper?: string;
}

export interface DynamicFormatConfig {
  template?: string;
  fields: DynamicFormatField[];
  stopLabels?: string[];
  whatsappTemplate?: string;
  whatsappHeader?: string;
  whatsappFooter?: string;
  version?: number;
}

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

/* -------------------------------------------------------------------------- */
/* Format nilai kolom → teks laporan                                           */
/* -------------------------------------------------------------------------- */

export function formatIsoDateId(value: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!iso) return String(value || '').trim();
  const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  if (Number.isNaN(d.getTime())) return String(value).trim();
  return `${DAY_NAMES[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatTimeToken(value: string): string {
  const raw = String(value || '').trim();
  const m = /^(\d{1,2})[:.](\d{2})/.exec(raw.replace(/\s+/g, ''));
  if (m) return `${String(Number(m[1])).padStart(2, '0')}.${m[2]} WIB`;
  return raw;
}

/** Nilai mentah kontrol (ISO/HH:mm/array checklist) → teks laporan yang rapi. */
export function formatFieldValue(field: { type?: string; key?: string }, raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean).join(', ');
  const value = String(raw).trim();
  if (!value) return '';
  const type = field.type || 'text';
  const key = String(field.key || '').toLowerCase();
  if (type === 'date') return formatIsoDateId(value);
  if (type === 'time') return formatTimeToken(value);
  if (type === 'datetime') {
    const [d, t] = value.split(/[T ]+/);
    const parts = [d ? formatIsoDateId(d) : '', t ? formatTimeToken(t.slice(0, 5)) : ''].filter(Boolean);
    return parts.join(' pukul ');
  }
  if (/tanggal|tgl|date/.test(key) && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatIsoDateId(value);
  if (/jam|waktu|pukul|time/.test(key) && /^\d{1,2}[:.]\d{2}/.test(value)) return formatTimeToken(value);
  return value;
}

/* -------------------------------------------------------------------------- */
/* Komposer teks laporan & pesan WhatsApp                                     */
/* -------------------------------------------------------------------------- */

const TOKEN_RE = /\{\{\s*([\w.-]+)\s*\}\}|\{\s*([\w.-]+)\s*\}/g;

/** Render token `{key}`/`{{key}}` dari nilai kolom + token meta. */
export function renderTemplateTokens(template: string, values: Record<string, unknown>, meta?: Record<string, unknown>): string {
  const source = String(template || '');
  if (!source.trim()) return '';
  const flat: Record<string, unknown> = { ...(meta || {}), ...values };
  return source.replace(TOKEN_RE, (match, doubleToken?: string, singleToken?: string) => {
    const key = String(doubleToken || singleToken || '');
    if (!key) return match;
    if (!Object.prototype.hasOwnProperty.call(flat, key)) return match;
    const raw = flat[key];
    if (raw === null || raw === undefined) return '';
    if (Array.isArray(raw)) return raw.filter(Boolean).join(', ');
    return String(raw);
  }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}


/** Teks WhatsApp final: template per format bila ada, kalau tidak rakit dari kolom. */
export function buildDynamicText(
  fields: DynamicFormatField[],
  values: Record<string, unknown>,
  template?: string,
  header = '',
  footer = '',
  meta?: Record<string, unknown>,
  whatsappTemplate?: string,
): string {
  const formatted: Record<string, string> = {};
  for (const field of fields) formatted[field.key] = formatFieldValue(field, values[field.key]);

  if (whatsappTemplate && String(whatsappTemplate).trim()) {
    const rendered = renderTemplateTokens(whatsappTemplate, formatted, meta);
    if (rendered) {
      const h = renderTemplateTokens(header || '', formatted, meta);
      const f = renderTemplateTokens(footer || '', formatted, meta);
      return [h, rendered, f].filter(Boolean).join('\n\n');
    }
  }

  const body = fields
    .map((field) => {
      const value = formatted[field.key];
      return value ? `*${field.label}:* ${value}` : '';
    })
    .filter(Boolean)
    .join('\n');
  if (!body) return String(template || '').trim();
  const replace = (source: string) => renderTemplateTokens(source, formatted);
  const prefix = replace(header) || String(template || '').split(/\n(?=[A-ZÀ-ÿ][^\n]{1,80}:)/i)[0].trim();
  const suffix = replace(footer);
  return [prefix, body, suffix].filter(Boolean).join('\n\n');
}

/* -------------------------------------------------------------------------- */
/* Ekstraksi kolom dari template teks (fallback bila belum ada definisi)       */
/* -------------------------------------------------------------------------- */



function inferType(label: string): DynamicFormatField['type'] {
  const lower = label.toLowerCase();
  if (/waktu|jam|pukul/.test(lower)) return 'time';
  if (/tanggal|tgl|date/.test(lower)) return 'date';
  if (/lokasi|alamat|tempat/.test(lower)) return 'location';
  if (/foto|dokumentasi|photo/.test(lower)) return 'photo';
  if (/kronolog|tindakan|uraian|rincian|kegiatan|kendala|personil|keterangan|catatan/.test(lower)) return 'multiline';
  return 'text';
}

export function extractFieldsFromTemplate(template: string): DynamicFormatField[] {
  const lines = String(template || '').split(/\r?\n/);
  const found: DynamicFormatField[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const m = raw.replace(/[*_`~]/g, '').match(/^\s*([A-ZÀ-ÿ0-9 /()&.,-]{3,70}?)\s*[:：]\s*/i);
    if (!m) continue;
    const label = m[1].trim().replace(/\s+/g, ' ');
    if (/^(kepada|yth|tembusan|dokumentasi|lampiran|nomor|hal|perihal)\b/i.test(label)) continue;
    const key = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/(^_|_$)/g, '').slice(0, 48);
    if (!key || seen.has(key)) continue; seen.add(key);
    found.push({ key, label, aliases: [label, label.toUpperCase()], required: false, type: inferType(label) });
  }
  return found;
}

/* -------------------------------------------------------------------------- */
/* Parser dinamis                                                             */
/* -------------------------------------------------------------------------- */




