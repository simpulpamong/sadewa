/**
 * Halaman Buat Laporan — form terstruktur berbasis kolom format subkategori
 * (bergaya Google Form), foto dengan watermark GPS/QR, dan pengiriman ke
 * Firestore + Google Drive + WhatsApp otomatis.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, ImagePlus, Send, Trash2, FileText, CheckCircle2, AlertCircle, Loader2,
  MapPin, Copy, RotateCcw, ChevronDown, ChevronUp, Settings2, Save, FolderOpen,
  Download, Eye, GripVertical, X, ExternalLink, Image as ImageIcon,
  ChevronLeft, ChevronRight, Navigation, ArrowUp, ArrowDown,
  ClipboardCheck, FileImage, Info, ZoomIn, RefreshCw,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useSearchParams } from 'react-router-dom';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import { Dropdown, Switch, useDialog, Modal } from '@/components/ui';
import { FormFieldCard, type FieldValue } from '@/components/form/FormFieldCard';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory } from '@/types';
import { readExif, formatExifTime } from '@/features/input/lib/exif';
import { reverseGeocode } from '@/features/input/lib/geocoding';
import { processPhoto, autoWatermarkLogo, composeManualAddress } from '@/features/input/lib/watermark';
import { extractOcrCoordinates, releaseOcrWorker } from '@/features/input/lib/ocr';
import { formatSizeKB, stampCompact } from '@/features/input/lib/format';
import type { ExifData, GeoAddress, GpsPoint } from '@/features/input/lib/types';
import {
  buildDynamicText, extractFieldsFromTemplate, formatFieldValue,
  type DynamicFormatField, type DynamicFormatConfig,
} from '@/features/input/lib/dynamicParse';
import {
  MAX_PHOTOS, MAX_PHOTO_KB, APP_KABUPATEN, APP_PROVINSI,
} from '@/features/input/lib/constants';

/* -------------------------------------------------------------------------- */
/* Tipe-tipe lokal                                                             */
/* -------------------------------------------------------------------------- */

type LocalPhoto = {
  id: string;
  data: string;
  mime: string;
  sizeKB: number;
  source: 'camera' | 'gallery';
  exif: ExifData | null;
  exifAddr: GeoAddress | null;
  watermarked: boolean;
  status: 'processing' | 'ready' | 'error';
  error?: string;
  procLabel?: string;
  sourceFileName?: string;
  fromDraft?: boolean;
};

interface ManualLocation {
  jalan: string; nodukuh: string; desa: string; kec: string; kab: string; prov: string;
}

const defaultLocation: ManualLocation = {
  jalan: '', nodukuh: '', desa: '', kec: '', kab: APP_KABUPATEN, prov: APP_PROVINSI,
};

const SESSION_KEY = 'sadewa-admin:input:v2';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function normKey(s: string) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function enrichAliases(f: DynamicFormatField): DynamicFormatField {
  const base = [f.label, ...(f.aliases || [])].filter(Boolean);
  const k = normKey(`${f.key} ${f.label}`);
  const extra: string[] = [];
  const add = (...a: string[]) => {
    for (const x of a) if (x && !base.some(b => normKey(b) === normKey(x))) extra.push(x);
  };
  if (/hari|tanggal|tgl/.test(k)) add('HARI DAN TANGGAL', 'HARI, TANGGAL', 'Tanggal', 'Tgl', 'Hari Pelaksanaan');
  if (/laporan masuk|waktu masuk/.test(k)) add('Laporan masuk', 'LAPORAN MASUK');
  if (/berangkat/.test(k)) add('Waktu berangkat', 'WAKTU BERANGKAT');
  if (/tiba/.test(k) && !/kembali/.test(k)) add('Tiba dilokasi', 'TIBA DILOKASI', 'TIBA DI LOKASI');
  if (/mulai/.test(k)) add('Mulai Kegiatan', 'MULAI KEGIATAN');
  if (/selesai/.test(k) && !/kembali/.test(k)) add('Selesai Kegiatan', 'SELESAI KEGIATAN');
  if (/kembali|mako/.test(k)) add('Kembali ke Mako', 'KEMBALI KE MAKO', 'TIBA KEMBALI DI MAKO');
  if (/lokasi|alamat|tempat/.test(k)) add('LOKASI', 'Lokasi', 'Alamat');
  if (/gps|koordinat|lintang|bujur/.test(k)) add('GPS', 'Koordinat');
  if (/personil|petugas/.test(k)) add('PERSONIL YANG TERLIBAT', 'Personil', 'Petugas');
  if (/kronolog/.test(k)) add('Kronologi', 'KRONOLOGI');
  if (/pelapor|pemohon|pemberi informasi|yang melaporkan/.test(k)) add('PELAPOR', 'PEMOHON', 'Yang melaporkan');
  return { ...f, aliases: Array.from(new Set([...base, ...extra])) };
}

const DAY_RE = /(senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)/i;
const DATE_RE = /(\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}\b|\b\d{1,2}\s+[A-Za-zÀ-ÿ.]+\s+\d{2,4}\b)/i;
const TIME_RE = /\b\d{1,2}\s*[.:]\s*\d{2}\b/;
const GPS_RE = /-?\d{1,2}[.,]\d+\s*[,;]?\s*-?\d{2,3}[.,]\d+|[NS]\s*-?\d|[EW]\s*-?\d/i;

function fallbackFilled(f: DynamicFormatField, text: string, parsedValue: string): boolean {
  if (String(parsedValue || '').trim()) return true;
  const t = String(text || '');
  const k = normKey(`${f.key} ${f.label}`);
  if (/hari|tanggal|tgl/.test(k)) return DAY_RE.test(t) || DATE_RE.test(t);
  if (/waktu|jam|masuk|berangkat|tiba|mulai|selesai|kembali/.test(k)) return TIME_RE.test(t);
  if (/gps|koordinat|lat|lng/.test(k)) return GPS_RE.test(t);
  const labelToken = String(f.label || '').split(/[/(]/)[0].trim();
  if (labelToken.length >= 4) {
    const re = new RegExp(`${labelToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-]?\\s*([^\\n]{2,})`, 'i');
    const m = re.exec(t);
    if (m && m[1] && !/^[-\s.]+$/.test(m[1])) return true;
  }
  return false;
}

function buildEffectiveFields(
  template: string,
  format?: DynamicFormatConfig | null,
  scope?: string,
): DynamicFormatField[] {
  const fromFormat = Array.isArray(format?.fields)
    ? format!.fields.filter(f => f && (f.key || f.label)).map(enrichAliases)
    : [];
  const fromTemplate = template ? extractFieldsFromTemplate(template).map(enrichAliases) : [];
  let fields = fromFormat.length ? fromFormat : fromTemplate;
  if (!fromFormat.length && fromTemplate.length >= 4) fields = fromTemplate;

  // Jika format parser sudah mengatur kolom, ikuti persis (sinkron).
  if (fromFormat.length > 0) {
    const seen = new Set<string>();
    return fields.filter(f => {
      const k = normKey(f.key || f.label);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 60);
  }

  const essentials: DynamicFormatField[] = ([
    { key: 'tanggal', label: 'Hari/Tanggal', required: true, aliases: ['hari dan tanggal', 'hari,tanggal'], type: 'date' },
    { key: 'lokasi', label: 'Lokasi', required: true, aliases: ['alamat', 'tempat kejadian'], type: 'location' },
    { key: 'personil', label: 'Personil', required: scope === 'kebakaran' || scope === 'odnk', aliases: ['petugas', 'regu', 'personil yang terlibat'], type: 'multiline' },
    { key: 'pelapor', label: 'Pelapor/Yang Melaporkan', required: false, aliases: ['pelapor', 'pemohon', 'pemberi informasi'] },
  ] as DynamicFormatField[]).map(enrichAliases);

  for (const e of essentials) {
    if (!fields.some(f => normKey(`${f.key} ${f.label}`) === normKey(`${e.key} ${e.label}`) || normKey(f.label) === normKey(e.label))) {
      fields.push(e);
    }
  }
  const seen = new Set<string>();
  return fields.filter(f => {
    const k = normKey(f.label || f.key);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 60);
}

function uid() { return `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; }
function parseCoord(v: string): number | null {
  const n = Number(String(v || '').trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
/* -------------------------------------------------------------------------- */
/* Komponen                                                                    */
/* -------------------------------------------------------------------------- */

const DRAFT_FORM_KEY = 'sadewa-admin:input:draft:v1';

export default function InputLaporan({ onDone, embedded = false }: { onDone?: () => void; embedded?: boolean } = {}) {
  const { token, user } = useAuth();
  const dialog = useDialog();
  const [sp, setSp] = useSearchParams();
  const isSuper = user?.role === 'superadmin';
  const scopes: string[] = useMemo(() => (user as any)?.categoryScopes || [], [(user as any)?.categoryScopes]);

  /* ----- State metadata ----- */
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [catId, setCatId] = useState(() => {
    if (embedded) return '';
    return sp.get('cat') || sp.get('category') || sessionStorage.getItem('sadewa-admin:input:cat') || '';
  });
  const [subId, setSubId] = useState(() => {
    if (embedded) return '';
    return sp.get('sub') || sp.get('subcategory') || sessionStorage.getItem('sadewa-admin:input:sub') || '';
  });
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  /* ----- State form ----- */
  const [fieldValues, setFieldValues] = useState<Record<string, FieldValue>>({});
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [wmCam, setWmCam] = useState(true);
  const [wmGal, setWmGal] = useState(false);
  const [ocrGal, setOcrGal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  /* ----- State UI ----- */
  const [locOpen, setLocOpen] = useState(false);
  const [loc, setLoc] = useState<ManualLocation>(defaultLocation);
  const [coords, setCoords] = useState({ lat: '', lng: '' });
  const [viewer, setViewer] = useState<number | null>(null);
  const [mapModal, setMapModal] = useState<number | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [draftBusy, setDraftBusy] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);

  const dragFrom = useRef<number | null>(null);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);

  /* ----- Load metadata ----- */
  const loadMeta = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadErr('');
    try {
      const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>(
        '/api/admin/categories', { headers: authHeaders(token), fresh: true } as any,
      );
      const rawCats = Array.isArray(r?.categories) ? r.categories : [];
      const rawSubs = Array.isArray(r?.subcategories) ? r.subcategories : [];
      const vc = rawCats
        .filter((x: any) => x && x.active !== false)
        .filter((x: any) => isSuper || !scopes.length || scopes.includes(x.id));
      const allowed = new Set(vc.map((c: any) => c.id));
      const vs = rawSubs.filter((x: any) => x && x.active !== false).filter((x: any) => allowed.has(x.categoryId));
      setCats(vc as any);
      setSubs(vs as any);
      setCatId(prev => (prev && vc.some((c: any) => c.id === prev)) ? prev : (vc.length === 1 ? vc[0].id : ''));
      if (!vc.length) setLoadErr(isSuper ? 'Belum ada kategori aktif. Buat/aktifkan di menu Kategori.' : 'Akun ini belum punya scope kategori. Minta superadmin mengatur akses.');
    } catch (e: any) {
      const msg = e?.message || 'Gagal memuat kategori/subkategori.';
      setLoadErr(msg);
      if (!silent) dialog.toast(msg, 'danger');
    } finally { setLoading(false); }
  }, [token, isSuper, scopes, dialog]);

  useEffect(() => { void loadMeta(); }, [loadMeta]);

  /* ----- Persist sesi ----- */
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s.loc) setLoc({ ...defaultLocation, ...s.loc });
        if (s.coords) setCoords({ lat: s.coords.lat || '', lng: s.coords.lng || '' });
        if (s.wmCam != null) setWmCam(!!s.wmCam);
        if (s.wmGal != null) setWmGal(!!s.wmGal);
        if (s.ocrGal != null) setOcrGal(!!s.ocrGal);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ loc, coords, wmCam, wmGal, ocrGal })); } catch {}
  }, [loc, coords, wmCam, wmGal, ocrGal]);

  /* ----- Auto-select subkategori ----- */
  useEffect(() => {
    if (!catId) { setSubId(''); return; }
    const scoped = subs.filter(s => s.categoryId === catId);
    if (!subs.length) return; // tunggu metadata siap agar pilihan restore tidak hilang
    setSubId(prev => (prev && scoped.some(s => s.id === prev)) ? prev : (scoped.length === 1 ? scoped[0].id : ''));
  }, [catId, subs]);

  /* ----- Restore dari URL/session saat metadata siap ----- */
  useEffect(() => {
    if (embedded || !subs.length) return;
    const wantedSub = sp.get('sub') || sp.get('subcategory') || sessionStorage.getItem('sadewa-admin:input:sub') || '';
    if (wantedSub) {
      const found = subs.find((s: any) => s.id === wantedSub);
      if (found) {
        setCatId((prev) => prev || found.categoryId);
        setSubId((prev) => (prev === wantedSub ? prev : wantedSub));
        return;
      }
    }
    const wantedCat = sp.get('cat') || sp.get('category') || sessionStorage.getItem('sadewa-admin:input:cat') || '';
    if (wantedCat && cats.some((c: any) => c.id === wantedCat)) setCatId((prev) => prev || wantedCat);
  }, [embedded, subs, cats]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Sinkron URL + sessionStorage ----- */
  useEffect(() => {
    if (embedded) return;
    try {
      if (catId) sessionStorage.setItem('sadewa-admin:input:cat', catId); else sessionStorage.removeItem('sadewa-admin:input:cat');
      if (subId) sessionStorage.setItem('sadewa-admin:input:sub', subId); else sessionStorage.removeItem('sadewa-admin:input:sub');
    } catch {}
    const next = new URLSearchParams(sp);
    if (catId) next.set('cat', catId); else next.delete('cat');
    if (subId) next.set('sub', subId); else next.delete('sub');
    next.delete('category'); next.delete('subcategory');
    if (next.toString() !== sp.toString()) setSp(next, { replace: true });
  }, [catId, subId, embedded]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Derivasi format & field ----- */
  const cat = cats.find(c => c.id === catId) || null;
  const scopedSubs = subs.filter(s => s.categoryId === catId);
  const sub = subs.find(s => s.id === subId) || null;
  const template = String((sub as any)?.format?.template || '').trim();
  const format: DynamicFormatConfig | null = (sub as any)?.format || null;
  const scope = String(sub?.slug || sub?.id || '');
  const fields = useMemo(() => buildEffectiveFields(template, format, scope), [template, format, scope]);
  const formFields = useMemo(() => fields.filter(f => !['photo', 'file'].includes(f.type || 'text')), [fields]);

  /* ----- Pre-isi nilai kolom saat subkategori berganti / restore draft ----- */
  const skipDraftSave = useRef(false);
  useEffect(() => {
    const next: Record<string, FieldValue> = {};
    for (const field of fields) {
      if (field.type === 'date' || field.type === 'time' || field.type === 'datetime') next[field.key] = '';
      else if (field.type === 'checklist') next[field.key] = [];
      else next[field.key] = '';
    }
    if (!embedded && subId) {
      try {
        const raw = sessionStorage.getItem(`${DRAFT_FORM_KEY}:${subId}`);
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && typeof saved === 'object') {
            for (const field of fields) {
              if (saved[field.key] !== undefined) next[field.key] = saved[field.key];
            }
          }
        }
      } catch {}
    }
    skipDraftSave.current = true;
    setFieldValues(next);
  }, [subId, fields, embedded]);  

  /* ----- Persist progres form per subkategori ----- */
  useEffect(() => {
    if (embedded || !subId) return;
    if (skipDraftSave.current) { skipDraftSave.current = false; return; }
    try { sessionStorage.setItem(`${DRAFT_FORM_KEY}:${subId}`, JSON.stringify(fieldValues)); } catch {}
  }, [fieldValues, subId, embedded]);

  /* ----- Sinkron koordinat dari kolom lokasi ----- */
  const locationValue = useMemo(() => {
    const f = fields.find(x => x.type === 'location' || /lokasi|alamat|tempat/i.test(`${x.key} ${x.label}`));
    if (!f) return '';
    const v = fieldValues[f.key];
    return Array.isArray(v) ? '' : String(v ?? '');
  }, [fields, fieldValues]);

  useEffect(() => {
    const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(locationValue.trim());
    if (m) setCoords(p => ({ lat: p.lat || m[1], lng: p.lng || m[2] }));
  }, [locationValue]);

  /* ----- Teks WA dirakit dari kolom ----- */
  const waTemplate = String((format as any)?.whatsappTemplate || template || '').trim();
  const text = useMemo(
    () => buildDynamicText(
      fields, fieldValues, template,
      format?.whatsappHeader, format?.whatsappFooter,
      undefined,
      waTemplate,
    ),
    [fields, fieldValues, template, format?.whatsappHeader, format?.whatsappFooter, waTemplate],
  );

  /* ----- Kelengkapan kolom ----- */
  const checklist = useMemo(() => formFields.map(field => {
    const v = fieldValues[field.key];
    const raw = Array.isArray(v) ? v.join('') : String(v ?? '');
    return { field, filled: Boolean(raw.trim()), value: raw };
  }), [formFields, fieldValues]);
  const filledCount = checklist.filter(c => c.filled).length;
  const requiredMissing = checklist.filter(c => c.field.required && !c.filled).length;

  /* ----- GPS manual ----- */
  const manualGps = useMemo<GpsPoint | null>(() => {
    const lat = parseCoord(coords.lat), lng = parseCoord(coords.lng);
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) return null;
    return { lat, lng };
  }, [coords]);

  const fallbackAddress = useMemo(() => composeManualAddress(loc), [loc]);

  /* ----- Tambah foto ----- */
  const addFiles = async (files: FileList | null, source: 'camera' | 'gallery') => {
    if (!files?.length || !sub) return;
    const room = Math.max(0, MAX_PHOTOS - photos.length);
    const arr = Array.from(files).filter(f => f.type.startsWith('image/')).slice(0, room);
    if (!arr.length) { dialog.toast(`Maksimal ${MAX_PHOTOS} foto.`, 'warning'); return; }
    const wmLogo = autoWatermarkLogo({
      slug: cat?.slug, name: cat?.name, id: cat?.id,
      watermarkLogo: (cat as any)?.watermarkLogo,
      parentCategory: cat ? { id: cat.id, name: cat.name, slug: cat.slug } : null,
    } as any);
    const isDamkar = wmLogo === 'damkar';
    const isLinmas = wmLogo === 'linmas';
    const brand = (cat as any)?.watermarkBrand || (isDamkar ? 'DAMKAR PONOROGO' : isLinmas ? 'LINMAS PONOROGO' : 'SATPOL PP PONOROGO');
    const categoryLabel = String((cat as any)?.parentCategory?.name || cat?.name || 'LAPORAN').trim().toUpperCase();
    const watermark = source === 'camera' ? wmCam : wmGal;

    for (const file of arr) {
      const id = uid();
      setPhotos(p => [...p, {
        id, data: '', mime: 'image/jpeg', sizeKB: 0, source,
        exif: null, exifAddr: null, watermarked: false,
        status: 'processing', procLabel: 'Menyiapkan foto…', sourceFileName: file.name,
      }]);

      (async () => {
        try {
          let exif: ExifData | null = await readExif(file).catch(() => null);
          let addr: GeoAddress | null = null;

          if (exif?.gps) {
            setPhotos(p => p.map(x => x.id === id ? { ...x, procLabel: 'Mencari nama jalan…' } : x));
            addr = await reverseGeocode(exif!.gps!.lat, exif!.gps!.lng).catch(() => null);
          } else if (source === 'gallery' && ocrGal) {
            setPhotos(p => p.map(x => x.id === id ? { ...x, procLabel: 'Mendeteksi lokasi (OCR)…' } : x));
            try {
              const detected = await extractOcrCoordinates(file);
              if (detected) {
                addr = await reverseGeocode(detected.lat, detected.lng).catch(() => null);
                exif = { ...(exif || {}), gps: detected };
              }
            } finally { await releaseOcrWorker().catch(() => {}); }
          }

          const gps = exif?.gps || manualGps;
          const ctx = {
            program: categoryLabel, unit: '', fallbackAddress,
            gps, manualGps: !exif?.gps && !!gps, address: addr,
            capturedAt: exif?.dto || exif?.dtd || exif?.dateTime || '',
            brand, watermarkLogo: wmLogo,
          };
          setPhotos(p => p.map(x => x.id === id ? { ...x, procLabel: watermark ? 'Menerapkan watermark…' : 'Mengompresi foto…' } : x));
          const result = await processPhoto({ source: file, sourceKind: source, watermark, watermarkLogo: wmLogo, context: ctx as any, maxBytes: MAX_PHOTO_KB * 1024 });
          if (!result) throw new Error('Gagal memproses foto.');
          setPhotos(p => p.map(x => x.id === id ? { ...x, ...result, exif, exifAddr: addr, status: 'ready', procLabel: '' } : x));
        } catch (e: any) {
          setPhotos(p => p.map(x => x.id === id ? { ...x, status: 'error', error: e?.message || 'Gagal memproses foto.', procLabel: '' } : x));
        }
      })();
    }
  };

  const removePhoto = (id: string) => setPhotos(p => p.filter(x => x.id !== id));
  const movePhoto = (from: number, to: number) => setPhotos(p => {
    if (from === to || from < 0 || to < 0 || from >= p.length || to >= p.length) return p;
    const n = [...p]; const [it] = n.splice(from, 1); n.splice(to, 0, it); return n;
  });

  const clearAll = async () => {
    const ok = await dialog.confirm({ title: 'Bersihkan Input', message: 'Hapus semua nilai kolom dan foto? (Draft server tidak terpengaruh.)', confirmLabel: 'Bersihkan', tone: 'warning' });
    if (ok) {
      try { if (subId) sessionStorage.removeItem(`${DRAFT_FORM_KEY}:${subId}`); } catch {}
      const next: Record<string, FieldValue> = {};
      for (const field of fields) {
        if (field.type === 'date' || field.type === 'time' || field.type === 'datetime') next[field.key] = '';
        else if (field.type === 'checklist') next[field.key] = [];
        else next[field.key] = '';
      }
      setFieldValues(next);
      setPhotos([]);
    }
  };


  const metaOfPhoto = (ph: LocalPhoto) => {
    const gps = ph.exif?.gps || manualGps;
    return {
      hasGps: !!gps, lat: gps?.lat ?? null, lng: gps?.lng ?? null,
      gpsSource: ph.exif?.gps ? 'exif' : (manualGps ? 'manual' : null),
      datetime: ph.exif ? formatExifTime(ph.exif) : null,
      address: ph.exifAddr?.full || (manualGps ? fallbackAddress : null),
      source: ph.source,
    };
  };

  /* ----- Kirim laporan ----- */
  const submit = async () => {
    if (!sub || !cat) return dialog.toast('Pilih kategori dan subkategori terlebih dahulu.', 'warning');
    if (!text.trim()) return dialog.toast('Isi kolom laporan terlebih dahulu.', 'warning');
    if (requiredMissing) return dialog.toast(`${requiredMissing} kolom wajib belum diisi.`, 'warning');
    const ready = photos.filter(p => p.status === 'ready' && p.data);
    if (!ready.length) return dialog.toast('Tambahkan minimal 1 foto yang berhasil diproses.', 'warning');
    if (photos.some(p => p.status === 'processing')) return dialog.toast('Tunggu semua foto selesai diproses.', 'warning');

    setBusy(true); setProgress('Membuat ID laporan…');
    try {
      const kategori = sub.slug || sub.id;
      const idRes = await api<any>('/api/admin/sadewa', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ action: 'generateReportId', data: { kategori } }) });
      const reportId = String(idRes?.reportId || '');
      if (!reportId) throw new Error(idRes?.message || 'Gagal membuat ID laporan.');

      const uploaded: any[] = [];
      for (let i = 0; i < ready.length; i++) {
        const ph = ready[i];
        setProgress(`Mengunggah foto ${i + 1}/${ready.length}…`);
        const up = await api<any>('/api/admin/sadewa', {
          method: 'POST', headers: authHeaders(token),
          body: JSON.stringify({
            action: 'uploadFoto',
            data: {
              foto: { data: ph.data, mime: ph.mime, source: ph.source },
              meta: metaOfPhoto(ph),
              laporan: text, kategori, reportId,
              noFoto: i + 1, jumlahTotal: ready.length,
              idempotencyKey: `${reportId}-${i + 1}-${(ph.data || '').slice(-24)}`,
            },
          }),
        });
        uploaded.push({ link: up?.linkFile, namaFile: up?.namaFile, source: ph.source, meta: metaOfPhoto(ph), fileId: up?.fileId, folderId: up?.folderId, folderUrl: up?.folderUrl });
      }

      setProgress('Menyimpan laporan…');
      const dynamicValues: Record<string, string> = {};
      for (const field of fields) dynamicValues[field.key] = formatFieldValue(field, fieldValues[field.key]);
      const locField = fields.find(x => x.type === 'location' || /lokasi|alamat|tempat/i.test(`${x.key} ${x.label}`));
      const locVal = locField ? String(dynamicValues[locField.key] || '') : '';
      const manualGpsVal = (() => { const la = parseCoord(coords.lat), lo = parseCoord(coords.lng); return (la!=null&&lo!=null&&Math.abs(la)<=90&&Math.abs(lo)<=180) ? {lat:la,lng:lo} : null; })();

      const subRes = await api<any>('/api/admin/sadewa', {
        method: 'POST', headers: authHeaders(token),
        body: JSON.stringify({
          action: 'submitLaporan',
          data: { laporan: text, kategori, reportId, linkFoto: uploaded, folderUrl: uploaded[0]?.folderUrl || null, draftId: activeDraftId, dynamicValues, alamat: locVal || undefined, lat: manualGpsVal?.lat, lng: manualGpsVal?.lng },
        }),
      });

      const waMsg = subRes?.whatsapp?.message || text;
      const waUrl = `https://wa.me/?text=${encodeURIComponent(waMsg)}`;

      dialog.alert({
        title: 'Laporan Terkirim',
        tone: 'success',
        message: (
          <div className="space-y-2.5 text-sm leading-relaxed">
            <div>
              <b>{subRes?.reportId || reportId}</b> tersimpan di Firestore. {ready.length} foto terunggah ke Google Drive.
              {subRes?.draftRemoved ? ' Draft server ikut dihapus.' : ''}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={waUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500 transition">
                <WhatsAppIcon className="h-4 w-4" />Bagikan ke WhatsApp
              </a>
              {uploaded[0]?.folderUrl && (
                <a href={uploaded[0].folderUrl} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition">
                  <FolderOpen className="h-4 w-4" />Folder Drive
                </a>
              )}
            </div>
          </div>
        ),
      } as any);

      try { if (subId) sessionStorage.removeItem(`${DRAFT_FORM_KEY}:${subId}`); } catch {}
      const next: Record<string, FieldValue> = {};
      for (const field of fields) {
        if (field.type === 'date' || field.type === 'time' || field.type === 'datetime') next[field.key] = '';
        else if (field.type === 'checklist') next[field.key] = [];
        else next[field.key] = '';
      }
      setFieldValues(next);
      setPhotos([]);
      setActiveDraftId(null);
      if (onDone) onDone();
    } catch (e: any) {
      dialog.alert({
        title: 'Gagal Mengirim',
        message: e?.message || 'Terjadi kesalahan saat mengirim laporan. Data di perangkat masih aman, silakan coba lagi.',
        tone: 'danger',
      } as any);
    } finally { setBusy(false); setProgress(''); }
  };

  /* ----- Draft ----- */
  const refreshDrafts = async () => {
    setDraftBusy(true);
    try {
      const r = await api<any>('/api/admin/drafts?scope=sadewa', { headers: authHeaders(token), fresh: true } as any);
      setDrafts(Array.isArray(r?.drafts) ? r.drafts : []);
    } catch (e: any) { dialog.toast(e?.message || 'Gagal memuat draft.', 'danger'); }
    finally { setDraftBusy(false); }
  };

  const openDrafts = async () => { setDraftOpen(true); await refreshDrafts(); };

  const saveDraft = async () => {
    if (!text.trim() && !photos.some(p => p.status === 'ready' && p.data)) return dialog.toast('Isi kolom atau tambahkan foto dulu.', 'warning');
    if (photos.some(p => p.status === 'processing')) return dialog.toast('Tunggu foto selesai diproses.', 'warning');
    const ready = photos.filter(p => p.status === 'ready' && p.data);
    if (!ready.length) return dialog.toast('Draft minimal memuat satu foto.', 'warning');
    setBusy(true); setProgress('Menyimpan draft…');
    try {
      const dynamicValues = Object.fromEntries(fields.map((f) => {
        const v = fieldValues[f.key];
        const raw = Array.isArray(v) ? JSON.stringify(v) : String(v ?? '');
        return [f.key, raw];
      }).filter(([,v]) => String(v || '').trim() && v !== '[]'));
      const locField = fields.find(x => x.type === 'location' || /lokasi|alamat|tempat/i.test(`${x.key} ${x.label}`));
      const draftLoc = locField ? String(formatFieldValue(locField, fieldValues[locField.key]) || '') : (fallbackAddress || '');
      const cr = await api<any>('/api/admin/drafts', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ action: 'create', scope: 'sadewa', teks: text, label: sub?.name || cat?.name || 'Draft', kategori: sub?.name || cat?.name || '', dynamicValues, lat: manualGps?.lat ?? null, lng: manualGps?.lng ?? null, alamat: draftLoc || '' }) });
      const draftId = String(cr?.draftId || '');
      if (!draftId) throw new Error(cr?.message || 'Gagal membuat draft.');
      setActiveDraftId(draftId);
      for (let i = 0; i < ready.length; i++) {
        const ph = ready[i];
        setProgress(`Simpan draft foto ${i + 1}/${ready.length}…`);
        await api<any>('/api/admin/drafts', {
          method: 'POST', headers: authHeaders(token),
          body: JSON.stringify({
            action: 'append', draftId, scope: 'sadewa',
            photoKey: `${draftId}-${ph.sizeKB}-${(ph.data || '').slice(-24) || i}`,
            foto: { data: ph.data, mime: ph.mime, source: ph.source },
            sizeKB: ph.sizeKB, exifMeta: metaOfPhoto(ph),
          }),
        });
      }
      dialog.alert({ title: 'Draft Tersimpan', tone: 'success', message: <div className="text-sm"><b>{ready.length}</b> foto dan teks tersimpan. <span className="text-slate-500">ID: {draftId}</span></div> } as any);
    } catch (e: any) { dialog.toast(e?.message || 'Gagal menyimpan draft.', 'danger'); }
    finally { setBusy(false); setProgress(''); }
  };

  const loadDraft = async (draftId: string) => {
    setDraftOpen(false);
    if (photos.length >= MAX_PHOTOS) return dialog.toast('Kapasitas foto sudah penuh.', 'warning');
    setBusy(true); setProgress('Memuat draft…');
    try {
      const r = await api<any>('/api/admin/drafts', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ action: 'load', draftId }) });
      const restored: Record<string, FieldValue> = {};
      const sourceValues = (r?.dynamicValues && typeof r.dynamicValues === 'object') ? r.dynamicValues as Record<string, unknown> : null;
      const text = String(r?.teks || '');
      for (const field of fields) {
        const aliases = [field.key, field.label, ...(field.aliases || [])].filter(Boolean);
        let raw: unknown = undefined;
        if (sourceValues) {
          for (const alias of aliases) {
            if (Object.prototype.hasOwnProperty.call(sourceValues, alias) && String((sourceValues as any)[alias] ?? '').trim()) { raw = (sourceValues as any)[alias]; break; }
            const hit = Object.keys(sourceValues).find((k) => normKey(k) === normKey(alias) && String((sourceValues as any)[k] ?? '').trim());
            if (hit) { raw = (sourceValues as any)[hit]; break; }
          }
        }
        if (raw === undefined && text) {
          for (const alias of aliases) {
            const label = String(alias || '').trim();
            if (!label) continue;
            const re = new RegExp(`\\*?${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*?\\s*[:：]\\s*([^\\n]+)`, 'i');
            const m = re.exec(text);
            if (m && String(m[1] || '').trim()) { raw = m[1].trim(); break; }
          }
        }
        if (raw === undefined) continue;
        const isPlaceholder = (v: string) => {
          const t = String(v || '').trim();
          if (!t) return true;
          if (/\{\{?\s*[\w.-]+\s*\}?\}/.test(t)) return true;
          if (/^\(?nama\s*\/\s*jabatan(?:\s+petugas)?\)?$/i.test(t)) return true;
          if (/\(nama\s*\/\s*jabatan[^)]*\)/i.test(t)) return true;
          if (/demikian laporan kami sampaikan/i.test(t)) return true;
          return false;
        };
        if (field.type === 'checklist') {
          let items: string[] = [];
          if (Array.isArray(raw)) items = raw.map((x) => String(x ?? '').trim()).filter(Boolean);
          else {
            const txt = String(raw ?? '').trim();
            if (txt.startsWith('[')) {
              try { const parsed = JSON.parse(txt); if (Array.isArray(parsed)) items = parsed.map((x) => String(x ?? '').trim()).filter(Boolean); } catch {}
            }
            if (!items.length && txt) items = txt.split(/\s*,\s*|\s*;\s*/).map((x) => x.trim()).filter(Boolean);
          }
          items = items.filter((x) => !isPlaceholder(x));
          if (items.length) restored[field.key] = items;
        } else {
          const val = String(raw ?? '').trim();
          if (val && !isPlaceholder(val)) restored[field.key] = val;
        }
      }
      if (Object.keys(restored).length) setFieldValues((p) => ({ ...p, ...restored }));
      if (typeof r?.lat === 'number' && Number.isFinite(r.lat) && typeof r?.lng === 'number' && Number.isFinite(r.lng) && !(Math.abs(r.lat) < 0.000001 && Math.abs(r.lng) < 0.000001)) {
        setCoords({ lat: String(r.lat), lng: String(r.lng) });
      }
      const incoming = Array.isArray(r?.photos) ? r.photos : [];
      const room = Math.max(0, MAX_PHOTOS - photos.length);
      const loaded: LocalPhoto[] = incoming.slice(0, room).map((p: any, i: number) => {
        const meta = p.exifMeta || {};
        const lat = Number(meta.lat), lng = Number(meta.lng);
        const hasGps = (meta.hasGps === true || meta.hasGps === 'true') && Number.isFinite(lat) && Number.isFinite(lng);
        const gps = hasGps ? { lat, lng } : undefined;
        const exif: ExifData | null = gps ? { gps } : null;
        const data = String(p.data || p.dataUrl || '');
        return {
          id: uid() + i, data, mime: String(p.mime || 'image/jpeg'), sizeKB: Number(p.sizeKB) || 0,
          source: p.source === 'camera' ? 'camera' : 'gallery',
          exif, exifAddr: meta.address ? { full: String(meta.address), road: '', parts: [] } : null,
          watermarked: false, status: data ? 'ready' : 'error',
          error: data ? undefined : 'Data foto draft tidak tersedia.', fromDraft: true,
        };
      });
      setPhotos(prev => [...prev, ...loaded.filter(p => p.status === 'ready')]);
      setActiveDraftId(null);
      setDrafts(current => current.filter(item => item.draftId !== draftId));
      const okCount = loaded.filter(p => p.status === 'ready').length;
      dialog.alert({ title: 'Draft Dimuat', tone: okCount ? 'success' : 'warning', message: <div className="text-sm"><b>{okCount}</b> foto dipulihkan; kolom diisi dari teks bila cocok.</div> } as any);
    } catch (e: any) { dialog.toast(e?.message || 'Gagal memuat draft.', 'danger'); }
    finally { setBusy(false); setProgress(''); }
  };

  const removeDraft = async (draftId: string) => {
    const ok = await dialog.confirm({ title: 'Hapus Draft', message: 'Draft dan fotonya akan dihapus permanen dari server.', confirmLabel: 'Hapus', tone: 'danger' });
    if (!ok) return;
    try {
      await api<any>('/api/admin/drafts', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ action: 'delete', draftId }) });
      setDrafts(d => d.filter(x => x.draftId !== draftId));
    } catch (e: any) { dialog.toast(e?.message || 'Gagal menghapus draft.', 'danger'); }
  };

  /* ----- Navigasi viewer foto ----- */
  const processingCount = photos.filter(p => p.status === 'processing').length;
  const readyCount = photos.filter(p => p.status === 'ready').length;
  const viewPhoto = viewer != null ? photos[viewer] : null;
  const mapPhoto = mapModal != null ? photos[mapModal] : null;
  const canNav = (idx: number | null, dir: -1 | 1) => idx != null && photos[idx + dir]?.status === 'ready';

  const confirmRemovePhoto = async (id: string) => {
    const ok = await dialog.confirm({ title: 'Hapus Foto', message: 'Yakin ingin menghapus foto ini dari daftar?', confirmLabel: 'Hapus', tone: 'danger' });
    if (ok) removePhoto(id);
  };

  const openMap = (idx: number) => { if (photos[idx]?.exif?.gps) setMapModal(idx); };

  const downloadPhoto = (ph: LocalPhoto, i: number) => {
    if (!ph.data) return;
    const a = document.createElement('a');
    a.href = ph.data;
    a.download = `SADEWA_Foto${i + 1}_${stampCompact()}.jpg`;
    a.click();
  };

  useEffect(() => {
    if (viewer == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewer(null);
      else if (e.key === 'ArrowRight') setViewer(v => (v != null && canNav(v, 1) ? v + 1 : v));
      else if (e.key === 'ArrowLeft') setViewer(v => (v != null && canNav(v, -1) ? v - 1 : v));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewer, photos]);

  useEffect(() => {
    if (mapModal == null) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMapModal(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mapModal]);

  /* ---------------------------------------------------------------- Render */

  return (
    <div className="space-y-5">
      {/* Kartu pemilih kategori & info */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5">
        {!embedded && (
          <div className="mb-4">
            <h2 className="text-lg font-bold text-slate-800 dark:text-white">Buat Laporan</h2>
          </div>
        )}

        {/* Tombol aksi */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={openDrafts} disabled={busy}
              className="relative inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">
              <FolderOpen className="h-4 w-4" />Draft
              {activeDraftId ? <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#0F172A]" title={`Draft aktif: ${activeDraftId}`} /> : null}
            </button>
            <button type="button" onClick={saveDraft} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">
              <Save className="h-4 w-4" />Simpan Draft
            </button>
            <button type="button" onClick={clearAll} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">
              <RotateCcw className="h-4 w-4" />Bersihkan
            </button>
          </div>
        </div>

        {/* Kategori & Subkategori */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Kategori</span>
              {!loading && (
                <button type="button" onClick={() => void loadMeta()} disabled={busy} aria-label="Muat ulang" title="Muat ulang"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-500 disabled:opacity-50">
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Dropdown
              value={catId}
              onChange={setCatId}
              placeholder={loading ? 'Memuat…' : (cats.length ? 'Pilih kategori' : 'Tidak ada kategori')}
              options={cats.map(c => ({ value: c.id, label: c.name }))}
              disabled={loading || busy || !cats.length}
            />
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block mb-1">Subkategori</span>
            <Dropdown
              value={subId}
              onChange={setSubId}
              placeholder={!catId ? 'Pilih kategori dulu' : (scopedSubs.length ? 'Pilih subkategori' : 'Tidak ada subkategori aktif')}
              options={scopedSubs.map(s => ({ value: s.id, label: s.name }))}
              disabled={!catId || busy || !scopedSubs.length}
            />
          </div>
        </div>

        {/* Error / hint */}
        {!loading && loadErr && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-700 dark:text-amber-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <div>{loadErr}</div>
              <button type="button" onClick={() => void loadMeta()} className="mt-1 text-xs font-semibold underline underline-offset-2">Coba muat ulang</button>
            </div>
          </div>
        )}
        {!loading && !loadErr && cats.length > 0 && catId && !scopedSubs.length && (
          <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 px-3 py-2.5 text-sm text-slate-600 dark:text-slate-300">
            Kategori ini belum punya subkategori aktif. Tambahkan di menu <b>Kategori &amp; Folder</b>.
          </div>
        )}
        {sub && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1">
              <FileText className="h-3.5 w-3.5" />{template ? 'Template tersedia' : 'Format dari kolom'}
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1">
              {formFields.length} kolom{formFields.some(f => f.required) ? ' · ada wajib' : ''}
            </span>
            {waTemplate && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-600 dark:text-emerald-400">
                <WhatsAppIcon className="h-3.5 w-3.5" />Template pesan aktif
              </span>
            )}
          </div>
        )}

        {/* Pengaturan foto & lokasi manual */}
        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700/70">
          <button type="button" onClick={() => setLocOpen(o => !o)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
            <span className="inline-flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-slate-400" />
              Pengaturan Foto &amp; Lokasi Manual
              {manualGps ? <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">GPS manual aktif</span> : null}
            </span>
            {locOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
          </button>
          {locOpen && (
            <div className="border-t border-slate-200 dark:border-slate-700/70 px-3 pb-3 pt-2 space-y-3">
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <Switch checked={wmCam} onChange={setWmCam} label="Watermark kamera" size="sm" />
                <Switch checked={wmGal} onChange={setWmGal} label="Watermark galeri" size="sm" />
                <Switch checked={ocrGal} onChange={setOcrGal} label="OCR lokasi galeri" size="sm" />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(['jalan', 'nodukuh', 'desa', 'kec', 'kab', 'prov'] as const).map(k => {
                  const labels: Record<string, string> = { jalan: 'Jalan/Gang', nodukuh: 'No/Dukuh', desa: 'Desa/Kelurahan', kec: 'Kecamatan', kab: 'Kabupaten', prov: 'Provinsi' };
                  return (
                    <label key={k} className="text-xs">
                      <span className="text-slate-500">{labels[k]}</span>
                      <input value={loc[k]} onChange={e => setLoc(p => ({ ...p, [k]: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none" />
                    </label>
                  );
                })}
                <label className="text-xs">
                  <span className="text-slate-500">Latitude</span>
                  <input value={coords.lat} onChange={e => setCoords(p => ({ ...p, lat: e.target.value }))} inputMode="decimal" placeholder="-7.865900"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none" />
                </label>
                <label className="text-xs">
                  <span className="text-slate-500">Longitude</span>
                  <input value={coords.lng} onChange={e => setCoords(p => ({ ...p, lng: e.target.value }))} inputMode="decimal" placeholder="111.464900"
                    className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none" />
                </label>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-slate-500">
                  {manualGps ? `GPS manual: ${manualGps.lat.toFixed(6)}, ${manualGps.lng.toFixed(6)}` : 'Koordinat manual belum valid'}
                </span>
                <button type="button" onClick={() => { setLoc({ ...defaultLocation }); setCoords({ lat: '', lng: '' }); }}
                  className="shrink-0 font-semibold text-blue-500 hover:text-blue-400">Reset</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Grid kerja */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.15fr_.85fr]">
        {/* Kolom laporan */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h3 className="inline-flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                <ClipboardCheck className="h-4 w-4 text-blue-500" />
                Kolom Laporan{sub ? ` — ${sub.name}` : ''}
              </h3>
              <span className={cn('text-xs font-semibold', requiredMissing ? 'text-amber-500' : 'text-emerald-500')}>
                {filledCount}/{formFields.length} terisi
              </span>
            </div>

            {formFields.length > 0 ? (
              <div className="space-y-3">
                {formFields.map((field, i) => (
                  <FormFieldCard
                    key={`${field.key}-${i}`}
                    index={i + 1}
                    field={field as any}
                    value={fieldValues[field.key]}
                    onChange={v => setFieldValues(p => ({ ...p, [field.key]: v }))}
                    disabled={busy}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-8 text-center text-sm text-slate-500">
                <Info className="mx-auto mb-2 h-5 w-5 text-slate-300" />
                Format subkategori belum memiliki kolom.
                Atur di menu <b>Format &amp; Parser</b> — tambah kolom seperti Google Form.
              </div>
            )}
          </div>

          {/* Kelengkapan */}
          {formFields.length > 0 && (
            <div className={cn('rounded-2xl border p-4 sm:p-5 shadow-sm', requiredMissing ? 'border-amber-500/25 bg-white dark:bg-[#0F172A]' : 'border-emerald-500/25 bg-white dark:bg-[#0F172A]')}>
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                  {requiredMissing ? <AlertCircle className="h-4 w-4 text-amber-500" /> : <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                  Kelengkapan Kolom
                </span>
                <span className={cn('rounded-lg px-2 py-1 text-xs font-semibold', requiredMissing ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')}>
                  {filledCount}/{formFields.length} terisi {requiredMissing ? `· ${requiredMissing} wajib belum` : '· lengkap'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {checklist.map(({ field, filled }) => (
                  <div key={`${field.key}-${field.label}`}
                    className={cn('flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs', filled ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-500')}>
                    <span className={cn('grid h-4 w-4 place-items-center rounded-md text-[9px] font-bold shrink-0', filled ? 'bg-emerald-500 text-white' : 'bg-slate-200 dark:bg-slate-700')}>{filled ? '✓' : ''}</span>
                    <span className="truncate">{field.label}</span>
                    {field.required && !filled ? <span className="ml-auto shrink-0 text-[10px] text-amber-500">wajib</span> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Panel kanan */}
        <div className="space-y-5">
          {/* Dokumentasi foto */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                <FileImage className="h-4 w-4 text-blue-500" />Dokumentasi Foto
              </h3>
              <span className="text-xs text-slate-500">{readyCount}/{photos.length} siap · maks {MAX_PHOTOS}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { void addFiles(e.target.files, 'camera'); e.target.value = ''; }} />
              <input ref={galRef} type="file" accept="image/*" multiple className="hidden" onChange={e => { void addFiles(e.target.files, 'gallery'); e.target.value = ''; }} />
              <button type="button" onClick={() => camRef.current?.click()} disabled={busy || !sub || photos.length >= MAX_PHOTOS}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50 transition">
                <Camera className="h-4 w-4" />Kamera
              </button>
              <button type="button" onClick={() => galRef.current?.click()} disabled={busy || !sub || photos.length >= MAX_PHOTOS}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition">
                <ImagePlus className="h-4 w-4" />Galeri
              </button>
            </div>
            {!sub && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">Pilih subkategori sebelum menambah foto.</p>}
            <div className="mt-3 max-h-[460px] space-y-2 overflow-y-auto pr-1 custom-scrollbar">
              {photos.map((ph, i) => (
                <div key={ph.id}
                  draggable={!busy && ph.status !== 'processing'}
                  onDragStart={e => { dragFrom.current = i; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch {} }}
                  onDragOver={e => { e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch {} }}
                  onDrop={e => { e.preventDefault(); if (dragFrom.current != null) movePhoto(dragFrom.current, i); dragFrom.current = null; }}
                  className="group flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700/70 p-2 bg-white dark:bg-transparent">
                  {/* Navigasi urutan */}
                  <div className="flex shrink-0 flex-col items-center gap-0.5">
                    <button type="button" disabled={busy || i === 0} onClick={() => movePhoto(i, i - 1)} className="rounded p-0.5 text-slate-400 hover:text-slate-600 disabled:opacity-25" title="Naik"><ArrowUp className="h-3.5 w-3.5" /></button>
                    <span className="cursor-grab text-slate-300 dark:text-slate-600" title="Geser untuk urutkan"><GripVertical className="h-4 w-4" /></span>
                    <button type="button" disabled={busy || i === photos.length - 1} onClick={() => movePhoto(i, i + 1)} className="rounded p-0.5 text-slate-400 hover:text-slate-600 disabled:opacity-25" title="Turun"><ArrowDown className="h-3.5 w-3.5" /></button>
                  </div>
                  {/* Thumbnail */}
                  <button type="button" onClick={() => ph.status === 'ready' && ph.data && setViewer(i)}
                    className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 ring-offset-2 focus:outline-none focus:ring-2 focus:ring-blue-500/40">
                    {ph.data ? <img src={ph.data} alt={`Foto ${i + 1}`} className="h-full w-full object-cover" loading="lazy" /> : <Loader2 className="absolute inset-0 m-auto h-5 w-5 animate-spin text-slate-400" />}
                    {ph.status === 'ready' ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition hover:bg-black/20">
                        <ZoomIn className="h-4 w-4 text-white opacity-0 drop-shadow group-hover:opacity-100" />
                      </span>
                    ) : null}
                    <span className="absolute left-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-black/55 px-1 text-[10px] font-bold text-white">{i + 1}</span>
                  </button>
                  {/* Info */}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      Foto {i + 1} <span className="font-normal text-slate-400">· {ph.source === 'camera' ? 'Kamera' : 'Galeri'}{ph.fromDraft ? ' · draft' : ''}</span>
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {ph.status === 'processing' ? (ph.procLabel || 'Memproses…') : ph.status === 'error' ? <span className="text-rose-500">{ph.error}</span> : (
                        <span className="inline-flex flex-wrap items-center gap-1">
                          {ph.exif?.gps ? <><MapPin className="h-3 w-3 text-emerald-500" />GPS{ph.exifAddr?.road ? ` · ${ph.exifAddr.road}` : ''}</> : (manualGps ? 'GPS manual' : 'Tanpa GPS')}
                          {' · '}{ph.watermarked ? 'watermark+QR' : 'tanpa watermark'}
                          {' · '}{formatSizeKB(ph.sizeKB)}
                        </span>
                      )}
                    </div>
                  </div>
                  {/* Aksi */}
                  <div className="flex shrink-0 items-center gap-0.5">
                    {ph.exif?.gps && <button type="button" onClick={() => openMap(i)} className="rounded-lg p-2 text-sky-600 hover:bg-sky-500/10 dark:text-sky-400" title="Lihat peta"><MapPin className="h-4 w-4" /></button>}
                    {ph.status === 'ready' && ph.data && <button type="button" onClick={() => downloadPhoto(ph, i)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" title="Unduh"><Download className="h-4 w-4" /></button>}
                    <button type="button" onClick={() => void confirmRemovePhoto(ph.id)} disabled={busy} className="rounded-lg p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-50" title="Hapus foto"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
              {!photos.length && (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500">
                  <ImageIcon className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
                  Belum ada foto. Tambah dari kamera atau galeri, lalu urutkan jika perlu.
                </div>
              )}
            </div>
          </div>

          {/* Pratinjau WA */}
          {/* Tombol kirim */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
            <button
              type="button"
              onClick={submit}
              disabled={busy || !sub || !text.trim() || !readyCount || processingCount > 0 || requiredMissing > 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0b63b6] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0a579f] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" />{progress || 'Memproses…'}</> : <><Send className="h-4 w-4" />Kirim Laporan</>}
            </button>
            <p className="mt-2 text-center text-[11px] text-slate-500">
              Pastikan kolom wajib lengkap dan minimal 1 foto siap sebelum mengirim.
            </p>
          </div>
        </div>
      </div>

      {/* Viewer foto full-screen */}
      {viewer != null && viewPhoto ? (
        <div
          className="fixed inset-0 z-[12000] flex items-center justify-center bg-black/90 p-3 sm:p-4"
          onClick={() => setViewer(null)}
        >
          <div className="relative flex max-h-[94vh] w-full max-w-5xl flex-col"
            onClick={e => e.stopPropagation()}
            onTouchStart={e => { touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={e => {
              const s = touchRef.current; touchRef.current = null; if (!s) return;
              const dx = e.changedTouches[0].clientX - s.x;
              const dy = Math.abs(e.changedTouches[0].clientY - s.y);
              if (Math.abs(dx) > 48 && dy < 80) setViewer(v => v == null ? v : (dx < 0 ? (canNav(v, 1) ? v + 1 : v) : (canNav(v, -1) ? v - 1 : v)));
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2 text-white">
              <div className="min-w-0">
                <div className="text-sm font-semibold">Foto {viewer + 1} / {photos.length} · {viewPhoto.source === 'camera' ? 'Kamera' : 'Galeri'}</div>
                <div className="truncate text-[11px] text-white/70">
                  {viewPhoto.exif?.gps ? `GPS ${viewPhoto.exif.gps.lat.toFixed(6)}, ${viewPhoto.exif.gps.lng.toFixed(6)}` : 'Tanpa GPS'} · {formatSizeKB(viewPhoto.sizeKB)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {viewPhoto.exif?.gps && <button type="button" onClick={() => openMap(viewer)} className="rounded-lg bg-white/10 p-2 hover:bg-white/20" title="Lihat peta"><MapPin className="h-4 w-4" /></button>}
                <button type="button" onClick={() => downloadPhoto(viewPhoto, viewer)} className="rounded-lg bg-white/10 p-2 hover:bg-white/20" title="Unduh"><Download className="h-4 w-4" /></button>
                <button type="button" onClick={() => setViewer(null)} className="rounded-lg bg-white/10 p-2 hover:bg-white/20" title="Tutup (Esc)"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center">
              <button type="button" disabled={!canNav(viewer, -1)} onClick={() => setViewer(v => v != null && canNav(v, -1) ? v - 1 : v)}
                className="absolute left-1 z-10 rounded-full bg-black/40 p-2 text-white hover:bg-black/60 disabled:opacity-25 sm:left-2">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <img src={viewPhoto.data} alt={`Foto ${viewer + 1}`} className="max-h-[72vh] select-none rounded-xl bg-black object-contain sm:max-h-[76vh]" draggable={false} />
              <button type="button" disabled={!canNav(viewer, 1)} onClick={() => setViewer(v => v != null && canNav(v, 1) ? v + 1 : v)}
                className="absolute right-1 z-10 rounded-full bg-black/40 p-2 text-white hover:bg-black/60 disabled:opacity-25 sm:right-2">
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
            {viewPhoto.exifAddr?.full && <div className="mt-2 line-clamp-2 px-2 text-center text-xs text-white/70">{viewPhoto.exifAddr.full}</div>}
            <div className="mt-2 text-center text-[11px] text-white/40">Geser atau tombol panah untuk navigasi · Esc untuk tutup</div>
          </div>
        </div>
      ) : null}

      {/* Modal peta koordinat foto */}
      {mapModal != null && mapPhoto?.exif?.gps ? (
        <div className="fixed inset-0 z-[12100] flex items-center justify-center bg-black/70 p-3 sm:p-4" onClick={() => setMapModal(null)}>
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-2 text-sm font-bold"><MapPin className="h-4 w-4 text-sky-500" />Lokasi Foto {mapModal + 1}</div>
                <div className="truncate text-xs text-slate-500">{mapPhoto.exif.gps.lat.toFixed(6)}, {mapPhoto.exif.gps.lng.toFixed(6)}{mapPhoto.exifAddr?.road ? ` · ${mapPhoto.exifAddr.road}` : ''}</div>
              </div>
              <button type="button" onClick={() => setMapModal(null)} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
            </div>
            <iframe title="Peta lokasi foto" className="h-[50vh] min-h-[280px] w-full bg-slate-100 dark:bg-slate-900"
              src={`https://www.google.com/maps?q=${mapPhoto.exif.gps.lat},${mapPhoto.exif.gps.lng}&output=embed&z=17`}
              loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-700 px-4 py-3">
              <div className="max-w-full truncate text-xs text-slate-500">{mapPhoto.exifAddr?.full || 'Koordinat dari EXIF foto.'}</div>
              <div className="flex items-center gap-2">
                <a href={`https://www.google.com/maps/dir/?api=1&destination=${mapPhoto.exif.gps.lat},${mapPhoto.exif.gps.lng}`} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition">
                  <Navigation className="h-3.5 w-3.5" />Rute
                </a>
                <a href={`https://www.google.com/maps?q=${mapPhoto.exif.gps.lat},${mapPhoto.exif.gps.lng}`} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition">
                  <ExternalLink className="h-3.5 w-3.5" />Google Maps
                </a>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal draft */}
      <Modal open={draftOpen} onClose={() => setDraftOpen(false)} title="Draft Tersimpan" size="lg">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-500">Draft server (scope sadewa). Memuat draft akan menghapusnya dari server.</p>
            <button type="button" onClick={refreshDrafts} disabled={draftBusy} aria-label="Muat ulang" title="Muat ulang" className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-500 disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" /></button>
          </div>
          {draftBusy && !drafts.length ? <div className="py-8 text-center text-sm text-slate-500"><Loader2 className="mr-2 inline h-5 w-5 animate-spin" />Memuat…</div> : null}
          {!draftBusy && !drafts.length ? <div className="py-8 text-center text-sm text-slate-500">Belum ada draft.</div> : null}
          {drafts.map((d: any) => (
            <div key={d.draftId} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{d.draftId}</div>
                <div className="truncate text-xs text-slate-500">
                  {d.jumlahFoto ?? 0} foto · {d.timestamp ? new Date(d.timestamp).toLocaleString('id-ID') : ''} · {String(d.teksPreview || '').slice(0, 60)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => void loadDraft(d.draftId)} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500">Muat</button>
                <button type="button" onClick={() => void removeDraft(d.draftId)} className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50">Hapus</button>
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
