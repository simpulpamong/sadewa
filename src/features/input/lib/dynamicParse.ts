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
const MARK_OPEN = '\u0001';
const MARK_CLOSE = '\u0002';
const MONTH_INDEX: Record<string, number> = { januari:0,februari:1,maret:2,april:3,mei:4,juni:5,juli:6,agustus:7,september:8,oktober:9,november:10,desember:11 };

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

function normalizeRaw(text: string): string {
  return String(text || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/\r\n?/g, '\n')
    .replace(/[ \t]*[•●▪‣◦\-–—][ \t]+/g, '\n')
    .replace(/\n\s*[-–—]\s*/g, '\n');
}
function stripMarkup(text: string): string {
  return text
    .replace(/[*~`]/g, ' ')
    .replace(/(^|[^\p{L}\p{N}])_([^\p{L}\p{N}]|$)/gu, '$1 $2')
    .replace(/(^|[^\p{L}\p{N}])_/gu, '$1 ')
    .replace(/_([^\p{L}\p{N}]|$)/gu, ' $1');
}
function tidy(line: string, keepDot = false): string {
  let v = line.replace(/\s+/g, ' ').replace(/^[\s.:;,\-–—]+/, '').replace(/[\s;,]+$/, '');
  if (!keepDot) v = v.replace(/[\s.]+$/, '');
  return v.trim();
}
function linesOf(value = '', keepDot = false): string[] { return value.split('\n').map((l) => tidy(l, keepDot)).filter(Boolean); }
const single = (value = '', keepDot = false) => linesOf(value, keepDot).join(' ');

function escRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function aliasPattern(alias: string): string {
  const parts = alias.trim().split(/\s+/).filter(Boolean).map(escRe);
  return parts.join('\\s+');
}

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

function markLabels(raw: string, fields: DynamicFormatField[]): string {
  let t = normalizeRaw(raw)
    .replace(/[ \t]*\b(GPS|KOORDINAT)\b(?=[ \t]*[:：]?[ \t]*[-+]?\d)/gi, '\n$1')
    // eslint-disable-next-line no-control-regex -- strips stray control marker from copied WA text
    .replace(/(\bWIB\b)[ \t]*\n[ \t]*(?=[*\u0001A-Z])/gi, '$1 ');
  const defs = fields.map((f) => ({ key: f.key, patterns: Array.from(new Set([f.label, ...(f.aliases || [])])).filter(Boolean).map(aliasPattern) }))
    .filter((d) => d.patterns.length).sort((a, b) => (b.patterns[0]?.length || 0) - (a.patterns[0]?.length || 0));
  for (const d of defs) for (const p of d.patterns)
    t = t.replace(new RegExp(`\\*[ \\t]*(?:${p})[ \\t]*[:：.,-]*[ \\t]*\\*(?:[ \\t]*[:：.,-]*)?`, 'giu'), `\n${MARK_OPEN}${d.key}${MARK_CLOSE} `);
  for (const d of defs) for (const p of d.patterns)
    t = t.replace(new RegExp(`(^|\\n)[ \\t]*(?:${p})(?![\\p{L}\\p{N}])[ \\t]*[:：.,-]*[ \\t]*`, 'giu'), (_m, nl: string) => `${nl}\n${MARK_OPEN}${d.key}${MARK_CLOSE} `);
  return t;
}

function splitSections(raw: string, fields: DynamicFormatField[]): Record<string, string> {
  const marked = stripMarkup(markLabels(raw, fields));
  const parts = marked.split(new RegExp(`${MARK_OPEN}([\\w-]+)${MARK_CLOSE}`));
  const sections: Record<string, string> = {};
  for (let i = 1; i < parts.length; i += 2) { if (!(parts[i] in sections)) sections[parts[i]] = parts[i + 1] || ''; }
  return sections;
}

function normalizeTime(value: string): string {
  if (!value) return '';
  const s = String(value).replace(/wib|wita|wit/gi, ' ').replace(/\s+/g, ' ').trim();
  const m = /(\d{1,2})\s*[.:,]\s*(\d{1,2})(?:\s*[.:,]\s*(\d{1,2}))?/.exec(s);
  if (m) return `${m[1].padStart(2, '0')}.${m[2].padStart(2, '0')} WIB`;
  const h = /(\d{1,2})\s*(?:jam|j)\b/i.exec(s);
  if (h) return `${h[1].padStart(2, '0')}.00 WIB`;
  const p = /^(\d{1,2})\s+(\d{2})\b/.exec(s);
  if (p) return `${p[1].padStart(2, '0')}.${p[2].padStart(2, '0')} WIB`;
  return single(value);
}

