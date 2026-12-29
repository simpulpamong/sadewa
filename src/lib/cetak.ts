import { DEFAULT_PRINT_SETTINGS, mergePrintSettings, resolveKopLogoSrc, type PrintSettings } from './printSettings';

type AnyItem = Record<string, any>;

export type PaperSize = 'A4' | 'F4';
export type Orientation = 'portrait' | 'landscape';
export interface PrintOptions { paper?: PaperSize; orientation?: Orientation; }

export interface BeritaAcaraField {
  key: string;
  label?: string;
  type?: string;
}

export interface BeritaAcaraMeta {
  catName?: string;
  subName?: string;
  /** Definisi kolom sesuai format subkategori laporan (Format & Parser). */
  fields?: BeritaAcaraField[];
  /** Pengambil nilai kolom laporan untuk tiap field. */
  getValue?: (item: AnyItem, key: string, field?: BeritaAcaraField) => string;
  /** Tanggal surat pada blok tanda tangan (opsional). */
  date?: string;
  /** Token sesi untuk memuat foto Drive lewat endpoint preview terautentikasi. */
  token?: string;
  /** Kustomisasi URL sumber foto (opsional). */
  photoUrl?: (photo: any, item: AnyItem, index: number) => string;
  /** Matikan lampiran foto untuk dokumen tertentu. */
  includePhotos?: boolean;
}

export interface RekapMeta {
  catName?: string;
  subName?: string;
  start?: string;
  end?: string;
  scope?: string;
  fields?: Array<{ key: string; label: string }>;
  getValue?: (item: AnyItem, key: string) => string;
  catNameFor?: (item: AnyItem) => string;
  subNameFor?: (item: AnyItem) => string;
  showCategory?: boolean;
}

function esc(v: any): string {
  return String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function val(v: any, dash = '-') { const s = v == null ? '' : String(v).trim(); return s || dash; }
function nowId() { return new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }); }
function todayLong() { return new Date().toLocaleDateString('id-ID', { timeZone:'Asia/Jakarta', day:'numeric', month:'long', year:'numeric' }); }

function fmtDateId(raw?: string) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
}
function formatPeriod(start?: string, end?: string) {
  const a = fmtDateId(start);
  const b = fmtDateId(end);
  if (!a && !b) return 'Semua tanggal';
  if (a && b) return a === b ? a : `${a} s.d. ${b}`;
  if (a) return `Sejak ${a}`;
  return `Sampai ${b}`;
}

function resolvePrintSettings(settingsOrResolver: any, item?: AnyItem): PrintSettings {
  const raw = typeof settingsOrResolver === 'function' ? settingsOrResolver(item) : settingsOrResolver;
  return mergePrintSettings(raw ?? DEFAULT_PRINT_SETTINGS);
}

function fallbackValue(it: AnyItem, key: string): string {
  if (!it || !key) return '';
  const dv = it.dynamicValues || it.parsed?.dynamic || it.dynamic || {};
  const candidates = [dv, it.fields, it.parsed, it];
  for (const obj of candidates) {
    if (!obj || typeof obj !== 'object') continue;
    const direct = obj[key];
    if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
      if (Array.isArray(direct)) return direct.join(', ');
      if (typeof direct === 'object') return JSON.stringify(direct);
      return String(direct);
    }
  }
  return '';
}

function formatFieldValue(raw: any, field?: BeritaAcaraField): string {
  if (raw == null) return '';
  let text = Array.isArray(raw)
    ? raw.join(', ')
    : (typeof raw === 'object' ? JSON.stringify(raw) : String(raw));
  text = text.trim();
  if (!text) return '';
  if ((field?.type === 'date' || /date|tanggal|tgl/i.test(field?.key || '')) && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return fmtDateId(text);
  }
  if (field?.type === 'datetime') {
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(text);
    if (m) return `${fmtDateId(m[1])} ${m[2]}.${m[3]}`;
  }
  return text;
}

function driveFileIdFromLink(link?: string): string {
  const s = String(link || '');
  if (!s) return '';
  const patterns = [
    /drive\.google\.com\/file\/d\/([\w-]+)/i,
    /drive\.google\.com\/open\?id=([\w-]+)/i,
    /drive\.google\.com\/uc\?[^#]*id=([\w-]+)/i,
    /lh3\.googleusercontent\.com\/d\/([\w-]+)/i,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m?.[1]) return m[1];
  }
  return '';
}

function buildPrintDocument(title: string, bodyHtml: string, opt: PrintOptions = {}) {
  const paper = opt.paper || 'A4';
  const orient = opt.orientation || 'portrait';
  const size = paper === 'F4' ? (orient === 'landscape' ? '330mm 215mm' : '215mm 330mm') : (orient === 'landscape' ? 'A4 landscape' : 'A4 portrait');
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${esc(title)}</title>
  <style>
    @page { size: ${size}; margin: 12mm 13mm 14mm; }
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff}
    body{font-family:"Times New Roman",Georgia,serif;color:#111827;font-size:10.5pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .doc{width:100%;max-width:100%}
    .kop{display:flex;gap:14px;align-items:center;border-bottom:3px double #111827;padding-bottom:10px;margin-bottom:14px}
    .kop .logo{width:62px;height:62px;object-fit:contain;flex:0 0 62px}
    .kop .logo-slot{width:62px;height:62px;flex:0 0 62px}
    .kop .tx{flex:1;min-width:0;text-align:center}
    .kop h1{margin:0;font-size:14pt;line-height:1.2;letter-spacing:.35px;font-weight:700;color:#0f172a}
    .kop h2{margin:1px 0 0;font-size:12.2pt;line-height:1.2;font-weight:700;color:#0f172a}
    .kop .sub{margin:3px 0 0;font-size:9.5pt;font-style:italic;color:#374151}
    .kop .contact{margin:3px 0 0;font-size:8.6pt;color:#374151;line-height:1.35}
    .doc-title{text-align:center;margin:13px 0 12px}
    .doc-title h3{margin:0;font-size:13pt;line-height:1.25;text-decoration:underline;text-transform:uppercase;letter-spacing:.45px;color:#0f172a}
    .doc-title p{margin:4px 0 0;font-size:10pt;color:#374151}
    .para{text-align:justify;margin:0 0 10px;font-size:10.2pt;line-height:1.55}
    .para.indent{text-indent:10mm}
    table.meta{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:10pt;table-layout:fixed}
    table.meta td{padding:6px 9px;vertical-align:top;line-height:1.5;border-top:1px solid #111827;border-bottom:1px solid #111827}
    table.meta tr:first-child td{border-top:1px solid #111827}
    table.meta td.k{width:34%;font-weight:700;color:#111827;border-left:1px solid #111827;background:#f8fafc}
    table.meta td.s{width:20px;text-align:center;padding-left:0;padding-right:0;color:#111827}
    table.meta td.v{border-right:1px solid #111827;word-break:break-word;overflow-wrap:anywhere}
    table.meta tr{break-inside:avoid;page-break-inside:avoid}
    .meta-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;margin:8px 0 13px}
    .meta-item{display:flex;flex-direction:column;gap:1px;border:1px solid #cbd5e1;border-radius:4px;padding:5px 8px;background:#f8fafc;min-width:0}
    .meta-item .mk{font-size:7.2pt;font-weight:700;letter-spacing:.35px;text-transform:uppercase;color:#64748b}
    .meta-item .mv{font-size:9.6pt;font-weight:600;color:#111827;word-break:break-word}
    .table-wrap{width:100%;margin-top:6px}
    table.grid{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.4pt;line-height:1.35}
    table.grid thead{display:table-header-group}
    table.grid tr{break-inside:avoid;page-break-inside:avoid}
    table.grid th,table.grid td{border:1px solid #64748b;padding:4px 5px;vertical-align:top;word-break:break-word;overflow-wrap:anywhere}
    table.grid th{background:#e2e8f0;font-weight:700;text-align:left;text-transform:uppercase;letter-spacing:.2px;font-size:7.4pt;color:#0f172a}
    table.grid th.c,table.grid td.c{text-align:center}
    table.grid tbody tr:nth-child(even) td{background:#f8fafc}
    table.grid td .muted{display:block;margin-top:1px;font-size:7.2pt;color:#64748b;line-height:1.25}
    .status{display:inline-block;border:1px solid #94a3b8;border-radius:3px;padding:1px 4px;font-size:7.1pt;font-weight:700;letter-spacing:.15px;background:#fff;color:#334155;white-space:nowrap}
    .dash{color:#94a3b8}
    .check{font-weight:700;color:#0f172a}
    .muted{color:#475569;font-size:9pt}
    .lampiran{margin-top:16px}
    .lampiran-title{font-size:11pt;font-weight:700;text-decoration:underline;letter-spacing:.3px;margin:0 0 3px;break-after:avoid;page-break-after:avoid}
    .lampiran-sub{font-size:8.6pt;color:#475569;margin:0 0 7px;break-after:avoid;page-break-after:avoid}
    table.foto-grid{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 10px}
    table.foto-grid tr{break-inside:avoid;page-break-inside:avoid}
    td.foto-cell{width:50%;border:1px solid #111827;padding:6px;vertical-align:top;text-align:center;background:#fff}
    td.foto-cell.foto-empty{border:1px solid #111827;background:#fff}
    .photo-wrap{height:68mm;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#f8fafc}
    .photo-wrap img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}
    .foto-cap{margin-top:4px;font-size:8pt;font-weight:700;letter-spacing:.35px;text-transform:uppercase;color:#111827}
    .foto-meta{margin-top:1px;font-size:7.2pt;color:#475569;word-break:break-word;line-height:1.3}
    .sign{display:flex;justify-content:space-between;align-items:flex-start;gap:28px;margin-top:26px;width:100%;break-inside:avoid;page-break-inside:avoid}
    .sign.only-right{justify-content:flex-end}
    .sign .box{width:44%;min-width:0;text-align:left;font-size:10pt;line-height:1.4}
    .sign.only-right .box{width:44%}
    .sign .role{min-height:15px;color:#111827}
    .sign .space{height:62px}
    .sign .name{font-weight:700;text-decoration:underline;word-break:break-word}
    .sign .nip{margin-top:2px;font-size:9pt;color:#111827}
    .sign .city-date{margin-bottom:2px;color:#111827}
    .footer{margin-top:18px;padding-top:6px;border-top:1px solid #cbd5e1;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;font-size:8pt;color:#475569;line-height:1.35;break-inside:avoid;page-break-inside:avoid}
    .footer .r{white-space:nowrap}
    .page-break{break-after:page;page-break-after:always;height:0;margin:0;padding:0}
    @media print {
      .kop,.doc-title,table.meta,.meta-grid,.footer,.sign,.lampiran-title,.lampiran-sub,table.foto-grid tr{break-inside:avoid;page-break-inside:avoid}
      .lampiran-title,.lampiran-sub{break-after:avoid;page-break-after:avoid}
    }
    @media (max-width: 520px) {
      .meta-grid{grid-template-columns:1fr}
      .sign,.sign.only-right{justify-content:flex-start}
      .sign .box,.sign.only-right .box{width:100%}
      .photo-wrap{height:48mm}
    }
  </style></head><body><div class="doc">${bodyHtml}</div></body></html>`;
}

function logoSrc(ps: PrintSettings, side: 'left'|'right') {
  let raw = side === 'left' ? (ps.kop.logoLeftUrl || '') : (ps.kop.logoRightUrl || '');
  // Fallback bawaan: logo Satpol PP bila logo kiri kosong dan opsi logo bawaan aktif.
  if (!raw && ps.kop.showLogo && side === 'left') raw = 'builtin:satpol';
  const url = resolveKopLogoSrc(raw);
  if (!url) return '';
  if (url.startsWith('/') && typeof window !== 'undefined') return `${window.location.origin}${url}`;
  return url;
}

function renderKop(ps: PrintSettings) {
  const contact = [ps.kop.alamat, ps.kop.telepon ? `Telp. ${ps.kop.telepon}` : '', ps.kop.email, ps.kop.website].filter(Boolean).join(' · ');
  const L = logoSrc(ps, 'left');
  const R = logoSrc(ps, 'right');
  return `<div class="kop">
    ${L ? `<img class="logo" src="${esc(L)}" alt="" onerror="this.style.display='none'"/>` : `<span class="logo-slot"></span>`}
    <div class="tx">
      <h1>${esc(ps.kop.instansi1)}</h1>
      ${ps.kop.instansi2 ? `<h2>${esc(ps.kop.instansi2)}</h2>` : ''}
      ${ps.kop.sub ? `<div class="sub">${esc(ps.kop.sub)}</div>` : ''}
      ${contact ? `<div class="contact">${esc(contact)}</div>` : ''}
    </div>
    ${R ? `<img class="logo" src="${esc(R)}" alt="" onerror="this.style.display='none'"/>` : `<span class="logo-slot"></span>`}
  </div>`;
}

function renderNip(nip?: string) {
  const v = String(nip || '').trim();
  return v ? `<div class="nip">NIP. ${esc(v)}</div>` : '';
}

function renderSign(
  block: PrintSettings['tandaTangan']['beritaAcara'],
  opts: { forceRight?: boolean; rightDate?: string; leftName?: string } = {},
) {
  const layout = opts.forceRight ? 'kanan' : (block.layout === 'kanan' ? 'kanan' : 'kanan-kiri');
  const showLeft = layout === 'kanan-kiri';
  const leftName = opts.leftName || block.kiriNama || '(............................)';
  const city = String(block.kananKota || '').trim().replace(/[\s,]+$/, '');
  const dateText = String(opts.rightDate || todayLong()).trim();
  const cityDate = [city, dateText].filter(Boolean).join(', ');

  const left = showLeft ? `<div class="box">
      <div class="role">${block.kiriJabatan ? esc(block.kiriJabatan) : '&nbsp;'}</div>
      <div class="space"></div>
      <div class="name">${esc(leftName)}</div>
      ${renderNip(block.kiriNip)}
    </div>` : '';

  const right = `<div class="box">
      <div class="city-date">${esc(cityDate)}</div>
      <div class="role">${block.kananJabatan ? esc(block.kananJabatan) : '&nbsp;'}</div>
      <div class="space"></div>
      <div class="name">${esc(block.kananNama || '(............................)')}</div>
      ${renderNip(block.kananNip)}
    </div>`;

  return `<div class="sign ${showLeft ? '' : 'only-right'}">${left}${right}</div>`;
}

function renderFooter(ps: PrintSettings) {
  return `<div class="footer"><span>${esc(ps.footer || 'SADEWA Admin')}</span><span class="r">Dicetak: ${esc(nowId())} WIB</span></div>`;
}

function reportTime(it: AnyItem): string {
  const created = it?.createdAt?.toDate
    ? it.createdAt.toDate().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
    : '';
  return val(it?.waktuSubmit || created || it?.tanggal, '-');
}

function resolveBeritaAcaraFields(it: AnyItem, meta: BeritaAcaraMeta): BeritaAcaraField[] {
  if (Array.isArray(meta.fields) && meta.fields.length) {
    return meta.fields.filter((f) => f && f.key);
  }
  const stored = Array.isArray(it?.formatFields) ? it.formatFields : [];
  if (stored.length) {
    return stored
      .map((f: any) => ({ key: String(f?.key || f?.label || ''), label: String(f?.label || f?.key || ''), type: f?.type }))
      .filter((f: BeritaAcaraField) => f.key);
  }
  return [];
}

function resolvePhotoSrc(photo: any, item: AnyItem, index: number, meta: BeritaAcaraMeta): string {
  if (!photo) return '';
  if (meta.photoUrl) {
    try {
      const custom = meta.photoUrl(photo, item, index);
      if (custom) return String(custom);
    } catch {}
  }
  const direct = photo.previewSrc || photo.dataUrl || photo.src || photo.url || '';
  if (direct) return String(direct);
  const fileId = String(photo.fileId || driveFileIdFromLink(photo.link) || '').trim();
  if (fileId) {
    if (meta.token) {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      return `${origin}/api/admin/drive/preview/${encodeURIComponent(fileId)}?token=${encodeURIComponent(meta.token)}`;
    }
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`;
  }
  return String(photo.link || '');
}

function renderPhotoLampiran(it: AnyItem, meta: BeritaAcaraMeta): string {
  if (meta.includePhotos === false) return '';
  const photos = Array.isArray(it?.photos) ? it.photos.filter(Boolean) : [];
  if (!photos.length) return '';

  const entries = photos.map((photo: any, index: number) => {
    const src = resolvePhotoSrc(photo, it, index, meta);
    if (!src) return null;
    const fileId = String(photo?.fileId || driveFileIdFromLink(photo?.link) || '').trim();
    const fallback = fileId
      ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`
      : '';
    const onerror = fallback && fallback !== src
      ? `this.onerror=null;this.src='${fallback}';`
      : `this.style.visibility='hidden';`;
    const fileName = String(photo?.namaFile || photo?.name || `Foto ${index + 1}`).trim();
    const metaParts = [photo?.meta?.datetime, photo?.meta?.address]
      .filter(Boolean)
      .map((v: any) => String(v))
      .join(' · ');
    return { src, onerror, fileName, metaParts, n: index + 1 };
  }).filter(Boolean) as Array<{ src: string; onerror: string; fileName: string; metaParts: string; n: number }>;

  if (!entries.length) return '';

  const rows: string[] = [];
  for (let i = 0; i < entries.length; i += 2) {
    const cells = [entries[i], entries[i + 1]].map((p) => p ? `<td class="foto-cell">
        <div class="photo-wrap"><img src="${esc(p.src)}" alt="Foto ${p.n}" onerror="${esc(p.onerror)}"/></div>
        <div class="foto-cap">FOTO ${p.n}</div>
        <div class="foto-meta">${esc(p.fileName)}${p.metaParts ? ` · ${esc(p.metaParts)}` : ''}</div>
      </td>` : `<td class="foto-cell foto-empty"></td>`).join('');
    rows.push(`<tr>${cells}</tr>`);
  }

  return `<div class="lampiran">
    <div class="lampiran-title">LAMPIRAN DOKUMENTASI</div>
    <div class="lampiran-sub">Dokumentasi laporan ${esc(val(it?.reportId, '-'))} — ${esc(meta.catName || it?.categoryName || it?.categoryId || '-')} / ${esc(meta.subName || it?.subcategoryName || it?.subcategoryId || '-')}</div>
    <table class="foto-grid"><tbody>${rows.join('')}</tbody></table>
  </div>`;
}

function buildBeritaAcaraBody(it: AnyItem, meta: BeritaAcaraMeta, ps: PrintSettings): string {
  const fields = resolveBeritaAcaraFields(it, meta)
    .filter((f) => {
      const key = String(f.key || '').trim();
      const type = String(f.type || '').toLowerCase();
      if (type === 'photo' || type === 'file') return false;
      return !/^(reportid|id|waktusubmit|status|categoryid|subcategoryid)$/i.test(key);
    });
  const waktu = reportTime(it);
  const lat = Number(it.lat ?? it.latitude); const lng = Number(it.lng ?? it.longitude);
  const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
  const photos = Array.isArray(it.photos) ? it.photos : [];

  const coreRows: Array<[string, any]> = [
    ['ID Laporan', it.reportId],
    ['Kategori / Subkategori', `${meta.catName || it.categoryName || it.categoryId || '-'} / ${meta.subName || it.subcategoryName || it.subcategoryId || '-'}`],
    ['Waktu / Tanggal', waktu],
    ['Status', it.status || 'TERSIMPAN'],
  ];
  const rows: Array<[string, any]> = [...coreRows];

  if (fields.length) {
    for (const field of fields) {
      const raw = meta.getValue ? meta.getValue(it, field.key, field) : fallbackValue(it, field.key);
      rows.push([field.label || field.key, formatFieldValue(raw, field)]);
    }
    if (hasGps && !fields.some((f) => /lat|lng|gps|koordinat/i.test(`${f.key} ${f.label || ''}`))) {
      rows.push(['Koordinat (GPS/EXIF)', `${lat.toFixed(6)}, ${lng.toFixed(6)}`]);
    }
  } else {
    rows.push(
      ['Lokasi', it.lokasi],
      ['Pelapor / Petugas', it.pelapor],
      ['Kronologi', it.kronologi],
      ['Tindakan / Penanganan', it.tindakan],
      ['Keterangan / Kendala', it.keterangan],
    );
    if (hasGps) rows.push(['Koordinat (GPS/EXIF)', `${lat.toFixed(6)}, ${lng.toFixed(6)}`]);
    if (photos.length) rows.push(['Dokumentasi Foto', `${photos.length} file${it.folderDrive ? ' (folder Drive tersedia)' : ''}`]);
    else if (it.jumlahFoto != null) rows.push(['Dokumentasi Foto', `${it.jumlahFoto} file`]);
    if (it.folderDrive) rows.push(['Folder Drive', it.folderDrive]);
    if (it.rawText) rows.push(['Isi Laporan (mentah)', String(it.rawText).slice(0, 4000)]);
  }

  const signDate = meta.date || fmtDateId(it.tanggal) || todayLong();
  const lampiran = renderPhotoLampiran(it, meta);
  const body = `${renderKop(ps)}
    <div class="doc-title"><h3>Berita Acara Laporan</h3><p>Nomor: ${esc(val(it.reportId))}</p></div>
    <p class="para indent">Pada hari ini, berdasarkan laporan yang masuk dan tercatat pada sistem SADEWA, dengan ini dibuat Berita Acara dengan rincian sebagai berikut:</p>
    <table class="meta">${rows.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="s">:</td><td class="v">${esc(val(v)).replace(/\r?\n/g, '<br/>')}</td></tr>`).join('')}</table>
    <p class="para">Demikian Berita Acara ini dibuat dengan sebenar-benarnya untuk dapat dipergunakan sebagaimana mestinya.</p>
    ${lampiran}
    ${renderSign(ps.tandaTangan.beritaAcara, { forceRight: true, rightDate: signDate })}
    ${renderFooter(ps)}`;
  return body;
}

export function buildBeritaAcara(it: AnyItem, meta: BeritaAcaraMeta = {}, settings?: any, opt: PrintOptions = {}) {
  const ps = resolvePrintSettings(settings, it);
  const body = buildBeritaAcaraBody(it, meta, ps);
  const title = `Berita Acara - ${val(it.reportId, 'Laporan')}`;
  return { title, html: buildPrintDocument(title, body, { orientation: 'portrait', ...opt }), orientation: (opt.orientation || 'portrait') as Orientation };
}

export function buildRekap(items: AnyItem[], meta: RekapMeta, settings?: any, opt: PrintOptions = {}) {
  const ps = resolvePrintSettings(settings);
  const period = formatPeriod(meta.start, meta.end);
  const showCategory = meta.showCategory !== false;
  const fields = (meta.fields && meta.fields.length
    ? meta.fields
    : [
        { key: 'lokasi', label: 'Lokasi' },
        { key: 'pelapor', label: 'Pelapor / Petugas' },
      ])
    .filter((f) => f && f.key && !['reportid', 'waktusubmit', 'status', 'jumlahfoto'].includes(String(f.key).toLowerCase()));

  const columns: Array<{ key: string; fieldKey?: string; label: string; weight: number; align?: 'center' }> = [
    { key: 'no', label: 'No', weight: 4, align: 'center' },
    { key: 'id', label: 'ID Laporan', weight: 14 },
    { key: 'waktu', label: 'Waktu Submit', weight: 11 },
    ...(showCategory ? [{ key: 'cat', label: 'Kategori / Subkategori', weight: 14 }] : []),
    ...fields.map((f) => ({ key: `f:${f.key}`, fieldKey: f.key, label: f.label || f.key, weight: 11 })),
    { key: 'foto', label: 'Foto', weight: 5, align: 'center' as const },
    { key: 'gps', label: 'GPS', weight: 5, align: 'center' as const },
    { key: 'status', label: 'Status', weight: 9 },
  ];
  const totalWeight = columns.reduce((n, c) => n + c.weight, 0) || 1;

  const rows = items.map((it, i) => {
    const lat = Number(it.lat ?? it.latitude); const lng = Number(it.lng ?? it.longitude);
    const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
    const photoCount = Number(it.jumlahFoto ?? (Array.isArray(it.photos) ? it.photos.length : 0)) || 0;
    const waktu = val(it.waktuSubmit || it.tanggal);
    const cells = columns.map((col) => {
      const align = col.align === 'center' ? ' class="c"' : '';
      if (col.key === 'no') return `<td${align}>${i + 1}</td>`;
      if (col.key === 'id') return `<td><strong>${esc(val(it.reportId))}</strong></td>`;
      if (col.key === 'waktu') return `<td>${esc(waktu)}</td>`;
      if (col.key === 'cat') {
        const cName = meta.catNameFor ? meta.catNameFor(it) : val(it.categoryId);
        const sName = meta.subNameFor ? meta.subNameFor(it) : val(it.subcategoryId);
        return `<td>${esc(val(cName))}<span class="muted">${esc(val(sName))}</span></td>`;
      }
      if (col.key === 'foto') return `<td${align}>${photoCount > 0 ? photoCount : '<span class="dash">—</span>'}</td>`;
      if (col.key === 'gps') return `<td${align}>${hasGps ? '<span class="check">✓</span>' : '<span class="dash">—</span>'}</td>`;
      if (col.key === 'status') return `<td><span class="status">${esc(val(it.status || 'TERSIMPAN'))}</span></td>`;
      if (col.fieldKey) {
        const raw = meta.getValue ? meta.getValue(it, col.fieldKey) : fallbackValue(it, col.fieldKey);
        const text = String(raw ?? '').trim();
        return `<td>${text ? esc(text).replace(/\n/g, '<br/>') : '<span class="dash">—</span>'}</td>`;
      }
      return '<td></td>';
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  const metaItems: Array<[string, string]> = [
    ['Periode', period],
    ['Kategori', val(meta.catName, 'Semua kategori')],
    ['Subkategori', val(meta.subName, 'Semua subkategori')],
    ['Jumlah Laporan', `${items.length} laporan`],
  ];
  if (meta.scope) metaItems.push(['Cakupan Akses', meta.scope]);

  const body = `${renderKop(ps)}
    <div class="doc-title"><h3>Rekapitulasi Laporan</h3><p>${esc(ps.kop.sub || 'SADEWA — Satpol PP Kabupaten Ponorogo')}</p></div>
    <div class="meta-grid">${metaItems.map(([k, v]) => `<div class="meta-item"><span class="mk">${esc(k)}</span><span class="mv">${esc(v)}</span></div>`).join('')}</div>
    <div class="table-wrap">
      <table class="grid">
        <colgroup>${columns.map((c) => `<col style="width:${((c.weight / totalWeight) * 100).toFixed(2)}%"/>`).join('')}</colgroup>
        <thead><tr>${columns.map((c) => `<th${c.align === 'center' ? ' class="c"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${columns.length}" class="c" style="padding:14px;color:#64748b">Tidak ada data.</td></tr>`}</tbody>
      </table>
    </div>
    ${renderSign(ps.tandaTangan.rekap)}
    ${renderFooter(ps)}`;
  const title = meta.catName ? `Rekap Laporan — ${meta.catName}` : 'Rekap Laporan SADEWA';
  return { title, html: buildPrintDocument(title, body, { orientation: 'landscape', ...opt }), orientation: (opt.orientation || 'landscape') as Orientation };
}

export function printDocumentHtml(html: string) {
  const w = window.open('', '_blank');
  if (!w) { if (typeof document !== 'undefined') { const el = document.createElement('div'); el.setAttribute('style','position:fixed;z-index:99999;top:16px;right:16px;padding:12px 14px;border-radius:14px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font:600 13px/1.4 system-ui,sans-serif'); el.textContent='Popup diblokir. Izinkan popup untuk mencetak.'; document.body.appendChild(el); setTimeout(()=>el.remove(),4500);} return; }
  w.document.write(html);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 350);
}

export function buildBeritaAcaraBulk(items: AnyItem[], metaFor: (it: AnyItem) => BeritaAcaraMeta | undefined, settingsOrResolver?: any, opt: PrintOptions = {}) {
  const blocks = items.map((it, idx) => {
    const ps = resolvePrintSettings(settingsOrResolver, it);
    const meta = metaFor(it) || {};
    const body = buildBeritaAcaraBody(it, meta, ps);
    const pageBreak = idx < items.length - 1 ? '<div class="page-break"></div>' : '';
    return `${body}${pageBreak}`;
  }).join('\n');
  const title = items.length === 1 ? `Berita Acara - ${val(items[0]?.reportId,'Laporan')}` : `Berita Acara (${items.length} Laporan)`;
  return { title, html: buildPrintDocument(title, blocks || '<p>Tidak ada data.</p>', { orientation: 'portrait', ...opt }), orientation: (opt.orientation || 'portrait') as Orientation };
}

export { DEFAULT_PRINT_SETTINGS, mergePrintSettings };
export type { PrintSettings };
