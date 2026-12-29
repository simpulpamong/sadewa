/**
 * Halaman Buat Laporan — form terstruktur berbasis kolom format subkategori
 * (bergaya Google Form), foto dengan watermark GPS/QR, dan pengiriman ke
 * Firestore + Google Drive + WhatsApp otomatis.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, ImagePlus, Send, Trash2, FileText, CheckCircle2, AlertCircle, Loader2,
  MapPin, RotateCcw, ChevronDown, ChevronUp, Settings2, Save, FolderOpen,
  Download, X, ExternalLink, Image as ImageIcon,
  ChevronLeft, ChevronRight, Navigation, ArrowUp, ArrowDown,
  ClipboardCheck, FileImage, Info, ZoomIn, RefreshCw,
} from 'lucide-react';
import { api, invalidatePrefix } from '@/lib/api';
import { TransferOverlay } from '@/components/TransferOverlay';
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
import type { FormatConfig } from '@/engine/fieldCodec';
import { buildEffectiveFields, findLocationField, visibleFormFields } from '@/engine/fields';
import {
  buildFormText, createInitialValues, extractCoords, isFilledValue, mergeParsedText, normalizeFieldValue,
  serializeDynamicValues, validateFormValues, valueAsText,
} from '@/engine/formValues';
import { setProgress, startLoading, stopLoading } from '@/engine/loadingStore';
import { fetchDraft, sendDraft, sendReport, type TransferPhoto } from '@/engine/transfer';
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

const SUBMIT_STEPS = ['Menyiapkan laporan', 'Unggah foto ke Drive', 'Simpan ke Spreadsheet', 'Selesai'].map(label => ({ icon: '', label }));
const SAVE_DRAFT_STEPS = ['Menyiapkan data', 'Unggah foto', 'Selesai'].map(label => ({ icon: '', label }));
const LOAD_DRAFT_STEPS = ['Mencari draft', 'Mengunduh foto', 'Selesai'].map(label => ({ icon: '', label }));

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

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
  const rawScopes = (user as { categoryScopes?: string[] } | null)?.categoryScopes;
  const scopes: string[] = useMemo(() => rawScopes || [], [rawScopes]);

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
  const format: FormatConfig | null = sub?.format || null;
  const scope = String(sub?.slug || sub?.id || '');
  const fields = useMemo(() => buildEffectiveFields(template, format, scope), [template, format, scope]);
  const formFields = useMemo(() => visibleFormFields(fields), [fields]);
  const locationField = useMemo(() => findLocationField(fields), [fields]);

  /* ----- Pre-isi nilai kolom saat subkategori berganti / restore draft ----- */
  const skipDraftSave = useRef(false);
  useEffect(() => {
    const next = createInitialValues(fields);
    if (!embedded && subId) {
      try {
        const raw = sessionStorage.getItem(`${DRAFT_FORM_KEY}:${subId}`);
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && typeof saved === 'object') {
            for (const field of fields) {
              if (saved[field.key] !== undefined) next[field.key] = normalizeFieldValue(field, saved[field.key]);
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
  const locationValue = locationField ? valueAsText(fieldValues[locationField.key]) : '';

  useEffect(() => {
    const point = extractCoords(locationValue);
    if (point) setCoords(p => ({ lat: p.lat || String(point.lat), lng: p.lng || String(point.lng) }));
  }, [locationValue]);

  /* ----- Teks WA dirakit dari kolom ----- */
  const waTemplate = String((format as any)?.whatsappTemplate || template || '').trim();
  const text = useMemo(() => buildFormText(fields, fieldValues, template, format), [fields, fieldValues, template, format]);

  /* ----- Kelengkapan kolom ----- */
  const checklist = useMemo(() => formFields.map(field => ({ field, filled: isFilledValue(fieldValues[field.key]) })), [formFields, fieldValues]);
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
      setFieldValues(createInitialValues(fields));
      setPhotos([]);
    }
  };


  /** GPS hanya dari EXIF; titik manual dikirim sebagai titik laporan, bukan titik foto. */
  const toTransfer = (ph: LocalPhoto): TransferPhoto => ({
    id: ph.id, data: ph.data, mime: ph.mime, source: ph.source,
    meta: {
      hasGps: Boolean(ph.exif?.gps), lat: ph.exif?.gps?.lat ?? null, lng: ph.exif?.gps?.lng ?? null,
      datetime: ph.exif ? formatExifTime(ph.exif) : null, address: ph.exifAddr?.full || null,
    },
  });

  /* ----- Kirim laporan ----- */
  const submit = async () => {
    if (!sub || !cat) return dialog.toast('Pilih kategori dan subkategori terlebih dahulu.', 'warning');
    if (!text.trim()) return dialog.toast('Isi kolom laporan terlebih dahulu.', 'warning');
    const issue = validateFormValues(formFields, fieldValues)[0];
    if (issue) return dialog.toast(issue.message, 'warning');
    const ready = photos.filter(p => p.status === 'ready' && p.data);
    if (!ready.length) return dialog.toast('Tambahkan minimal 1 foto yang berhasil diproses.', 'warning');
    if (photos.some(p => p.status === 'processing')) return dialog.toast('Tunggu semua foto selesai diproses.', 'warning');

    setBusy(true);
    startLoading('Mengirim laporan', 'Menyiapkan laporan…', SUBMIT_STEPS);
    try {
      const result = await sendReport('/api/admin/sadewa', {
        kategori: sub.slug || sub.id, laporan: text, dynamicValues: serializeDynamicValues(fields, fieldValues),
        alamat: locationValue || fallbackAddress || undefined, lat: manualGps?.lat, lng: manualGps?.lng, draftId: activeDraftId,
      }, ready.map(toTransfer), ({ step, percent, sub: note }) => setProgress(step, percent, note), authHeaders(token));
      stopLoading();
      invalidatePrefix('/api/admin/');
      const waUrl = `https://wa.me/?text=${encodeURIComponent(result.whatsapp.message)}`;
      const { folderUrl } = result.whatsapp;

      dialog.alert({
        title: 'Laporan Terkirim',
        tone: 'success',
        message: (
          <div className="space-y-2.5 text-sm leading-relaxed">
            <div>
              <b>{result.reportId}</b> tersimpan. {result.jumlahFoto} foto terunggah ke Google Drive.
              {result.draftRemoved ? ' Draft server ikut dihapus.' : ''}
              {result.sheet === 'failed' ? ' Spreadsheet belum terbarui; gunakan Sinkron Sheet di menu Rekap.' : ''}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={waUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500 transition">
                <WhatsAppIcon className="h-4 w-4" />Bagikan ke WhatsApp
              </a>
              {folderUrl && (
                <a href={folderUrl} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition">
                  <FolderOpen className="h-4 w-4" />Folder Drive
                </a>
              )}
            </div>
          </div>
        ),
      } as any);

      try { if (subId) sessionStorage.removeItem(`${DRAFT_FORM_KEY}:${subId}`); } catch {}
      setFieldValues(createInitialValues(fields));
      setPhotos([]);
      setActiveDraftId(null);
      if (onDone) onDone();
    } catch (e: any) {
      stopLoading();
      dialog.alert({
        title: 'Gagal Mengirim',
        message: `${e?.message || 'Terjadi kesalahan saat mengirim laporan.'} Isian dan foto masih ada. Tekan Kirim lagi untuk melanjutkan: foto yang sudah terunggah tidak diulang dan laporan tidak akan ganda.`,
        tone: 'danger',
      } as any);
    } finally { setBusy(false); }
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
    setBusy(true);
    startLoading('Menyimpan draft', 'Menyiapkan data…', SAVE_DRAFT_STEPS);
    try {
      const draftId = await sendDraft('/api/admin/drafts', {
        draftId: activeDraftId, teks: text, label: sub?.name || cat?.name || 'Draft', kategori: sub?.name || cat?.name || '',
        dynamicValues: serializeDynamicValues(fields, fieldValues),
        lat: manualGps?.lat ?? null, lng: manualGps?.lng ?? null, alamat: locationValue || fallbackAddress || null,
      }, ready.map(ph => ({ ...toTransfer(ph), sizeKB: ph.sizeKB })), ({ step, percent, sub: note }) => setProgress(step, percent, note), authHeaders(token));
      setActiveDraftId(draftId);
      stopLoading();
      dialog.alert({ title: 'Draft Tersimpan', tone: 'success', message: <div className="text-sm"><b>{ready.length}</b> foto dan isian tersimpan. <span className="text-slate-500">ID: {draftId}</span></div> } as any);
    } catch (e: any) { stopLoading(); dialog.toast(e?.message || 'Gagal menyimpan draft.', 'danger'); }
    finally { setBusy(false); }
  };

  const loadDraft = async (draftId: string) => {
    if (!sub) return dialog.toast('Pilih subkategori dulu agar isian draft masuk ke kolom yang tepat.', 'warning');
    setDraftOpen(false);
    setBusy(true);
    startLoading('Memuat draft', 'Menghubungi server…', LOAD_DRAFT_STEPS);
    try {
      const draft = await fetchDraft('/api/admin/drafts', draftId, ({ step, percent, sub: note }) => setProgress(step, percent, note), authHeaders(token));
      if (photos.length + draft.photos.length > MAX_PHOTOS) throw new Error(`Draft berisi ${draft.photos.length} foto, sedangkan batasnya ${MAX_PHOTOS} per laporan. Hapus sebagian foto lebih dulu.`);
      const saved = draft.dynamicValues;
      setFieldValues(current => {
        if (!format || !saved || !Object.values(saved).some(Boolean)) return mergeParsedText(fields, { ...format, fields }, draft.teks, current);
        const restored = fields.map(f => [f.key, normalizeFieldValue(f, saved[f.key])] as const).filter(([, value]) => isFilledValue(value));
        return { ...current, ...Object.fromEntries(restored) };
      });
      if (draft.lat !== null && draft.lng !== null) setCoords({ lat: String(draft.lat), lng: String(draft.lng) });
      setPhotos(prev => [...prev, ...draft.photos.map((p): LocalPhoto => ({
        id: uid(), data: p.data, mime: p.mime, sizeKB: p.sizeKB, source: p.source,
        exif: p.meta.hasGps && p.meta.lat !== null && p.meta.lng !== null ? { gps: { lat: p.meta.lat, lng: p.meta.lng } } : null,
        exifAddr: p.meta.address ? { full: p.meta.address, road: '', parts: [] } : null,
        watermarked: false, status: 'ready', fromDraft: true,
      }))]);
      setActiveDraftId(draftId);
      stopLoading();
      dialog.toast(`Draft dimuat: ${draft.photos.length} foto dipulihkan.`, 'success');
    } catch (e: any) { stopLoading(); dialog.toast(e?.message || 'Gagal memuat draft.', 'danger'); }
    finally { setBusy(false); }
  };

  const removeDraft = async (draftId: string) => {
    const ok = await dialog.confirm({ title: 'Hapus Draft', message: 'Draft dan fotonya akan dihapus permanen dari server.', confirmLabel: 'Hapus', tone: 'danger' });
    if (!ok) return;
    try {
      await api<any>('/api/admin/drafts', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ action: 'delete', draftId }) });
      setDrafts(d => d.filter(x => x.draftId !== draftId));
      setActiveDraftId(id => (id === draftId ? null : id));
    } catch (e: any) { dialog.toast(e?.message || 'Gagal menghapus draft.', 'danger'); }
  };

  /* ----- Navigasi viewer foto ----- */
  const processingCount = photos.filter(p => p.status === 'processing').length;
  const readyCount = photos.filter(p => p.status === 'ready').length;
  const viewPhoto = viewer != null ? photos[viewer] : null;
  const mapPhoto = mapModal != null ? photos[mapModal] : null;
  const canNav = useCallback((idx: number | null, dir: -1 | 1) => idx != null && photos[idx + dir]?.status === 'ready', [photos]);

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
  }, [viewer, photos, canNav]);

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
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block mb-1">Kategori</span>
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
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[.9fr_1.1fr]">
        {/* Dokumentasi foto */}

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
                    <span className="cursor-grab text-slate-300 dark:text-slate-600" title="Geser untuk urutkan"><ChevronRight className="h-4 w-4 rotate-90" /></span>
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

        </div>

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
      </div>

      {/* Tombol kirim */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
        <button
          type="button"
          onClick={submit}
          disabled={busy || !sub || !text.trim() || !readyCount || processingCount > 0 || requiredMissing > 0}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0b63b6] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0a579f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Memproses…</> : <><Send className="h-4 w-4" />Kirim Laporan</>}
        </button>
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
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-2xl" onClick={e => e.stopPropagation()}>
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

      <TransferOverlay />

      {/* Modal draft */}
      <Modal open={draftOpen} onClose={() => setDraftOpen(false)} title="Draft Tersimpan" size="lg">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-500">Draft dihapus otomatis setelah laporannya terkirim.</p>
            <button type="button" onClick={refreshDrafts} disabled={draftBusy} aria-label="Muat ulang" title="Muat ulang" className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-500 disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" /></button>
          </div>
          {draftBusy && !drafts.length ? <div className="py-8 text-center text-sm text-slate-500"><Loader2 className="mr-2 inline h-5 w-5 animate-spin" />Memuat…</div> : null}
          {!draftBusy && !drafts.length ? <div className="py-8 text-center text-sm text-slate-500">Belum ada draft.</div> : null}
          {drafts.map((d: any) => (
            <div key={d.draftId} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{d.draftId}</div>
                <div className="truncate text-xs text-slate-500">
                  {d.jumlahFoto ?? 0} foto · {d.createdAt ? new Date(d.createdAt).toLocaleString('id-ID') : ''} · {String(d.teksPreview || '').slice(0, 60)}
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
