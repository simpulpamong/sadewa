import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshCw, ExternalLink, Filter, MapPin, Pencil, Trash2, Image as ImageIcon,
  Save, AlertTriangle, Printer, FileSignature, TableProperties, Download, Plus,
  Eye, X, Search,
  ClipboardCheck, Navigation, Route, FolderOpen,
  CheckCircle2, SortAsc, SortDesc, FileText, BarChart3,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import { Dropdown, DateRangePicker, Modal, ImageLightbox, DatePicker, useDialog, type LightboxImage } from '@/components/ui';
import { buildBeritaAcara, buildBeritaAcaraBulk, buildRekap, DEFAULT_PRINT_SETTINGS, mergePrintSettings, type PrintOptions } from '@/lib/cetak';
import { PrintPreviewModal, type PrintDoc } from '@/components/PrintPreviewModal';
import { renderTemplateTokens, formatIsoDateId } from '@/features/input/lib/dynamicParse';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory, FormatField } from '@/types';

type RekapItem = any;
type SortKey = 'waktuSubmit' | 'reportId' | 'lokasi' | '';
type SortDir = 'asc' | 'desc';

const DEFAULT_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'lokasi', label: 'Lokasi' },
  { key: 'pelapor', label: 'Pelapor/Petugas' },
  { key: 'tanggal', label: 'Tanggal' },
  { key: 'waktu', label: 'Waktu' },
  { key: 'kronologi', label: 'Kronologi' },
  { key: 'tindakan', label: 'Tindakan' },
  { key: 'keterangan', label: 'Keterangan' },
];

function getVal(it: RekapItem, key: string): string {
  if (!key) return '';
  const dv = it?.dynamicValues || it?.parsed?.dynamic || it?.dynamic || {};
  const normKey = String(key).toLowerCase().trim();
  const pick = (obj: any) => {
    if (!obj || typeof obj !== 'object') return undefined;
    if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim() !== '') return obj[key];
    if (obj[normKey] !== undefined && obj[normKey] !== null && String(obj[normKey]).trim() !== '') return obj[normKey];
    // case-insensitive exact match
    for (const [k, v] of Object.entries(obj)) {
      if (k.toLowerCase() === normKey && v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return undefined;
  };
  let v = pick(it) ?? pick(dv) ?? pick(it?.fields) ?? pick(it?.parsed);

  // semantic alias fallback (for common naming differences)
  if ((v === undefined || v === null || String(v).trim() === '') && normKey) {
    const aliases: Record<string, RegExp[]> = {
      pelapor: [/pelapor/, /yang.?melapor/, /melaporkan/, /petugas/],
      waktu: [/^waktu$/, /^jam$/, /jam_kejadian/, /waktu_kejadian/, /pukul/],
      tanggal: [/^tanggal$/, /^tgl$/, /hari_tanggal/, /tanggal_kejadian/],
      lokasi: [/^lokasi$/, /alamat/, /tempat/, /lokasi_kejadian/],
      kronologi: [/kronolog/, /uraian_kejadian/],
      tindakan: [/tindakan/, /penanganan/, /upaya/],
      keterangan: [/keterangan/, /catatan/],
    };
    const patterns = aliases[normKey] || [];
    if (patterns.length) {
      const findIn = (obj: any) => {
        if (!obj || typeof obj !== 'object') return undefined;
        for (const [k, val] of Object.entries(obj)) {
          if (val === undefined || val === null || String(val).trim() === '') continue;
          const lk = k.toLowerCase();
          if (patterns.some((re) => re.test(lk))) return val;
        }
        return undefined;
      };
      v = findIn(dv) ?? findIn(it?.parsed) ?? findIn(it);
    }
  }

  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function formatCellValue(key: string, value: string): string {
  if (!value.trim()) return '';
  if (/tanggal|tgl|date/.test(key) && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return formatIsoDateId(value.trim());
  }
  return value;
}

type ViewMode = 'table' | 'cards';

function LocationModal({ lat, lng, lokasi, reportId }: { lat: number; lng: number; lokasi?: string; reportId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`Lihat peta koordinat ${lat.toFixed(5)}, ${lng.toFixed(5)}`}
        className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 hover:bg-blue-500/20 transition"
      >
        <MapPin className="w-2.5 h-2.5" />GPS
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={reportId ? `Lokasi — ${reportId}` : 'Titik Lokasi Laporan'}
        icon={<MapPin className="w-4 h-4 text-sky-500" />}
        size="lg"
        footer={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono text-slate-500 mr-auto">{lat.toFixed(6)}, {lng.toFixed(6)}</span>
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500">
              <Route className="w-3.5 h-3.5" />Rute
            </a>
            <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
              <ExternalLink className="w-3.5 h-3.5" />Google Maps
            </a>
          </div>
        }
      >
        <div className="space-y-3">
          {lokasi ? (
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3.5 py-3">
              <MapPin className="w-4 h-4 shrink-0 text-slate-400 mt-0.5" />
              <p className="text-sm text-slate-700 dark:text-slate-200">{lokasi}</p>
            </div>
          ) : null}
          <div className="relative h-[42vh] min-h-[260px] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
            <iframe
              title={`Peta ${reportId || 'laporan'}`}
              className="w-full h-full"
              src={`https://www.google.com/maps?q=${lat},${lng}&output=embed&z=17`}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
          <p className="text-xs text-slate-500">Koordinat GPS EXIF dari foto laporan. Klik Rute untuk navigasi atau Google Maps untuk membuka di peta penuh.</p>
        </div>
      </Modal>
    </>
  );
}

interface DetailModalProps {
  item: RekapItem | null;
  cats: ReportCategory[];
  subs: ReportSubcategory[];
  formatFields: Array<{ key: string; label: string }>;
  onClose: () => void;
  onEdit: (item: RekapItem) => void;
  onTrash: (item: RekapItem) => void;
  onWa: (item: RekapItem) => void;
  onPrintBA: (item: RekapItem) => void;
  onOpenPhotos: (item: RekapItem, index?: number) => void;
  loadPrintSet: () => Promise<any>;
}

function DetailModal({ item, cats, subs, formatFields, onClose, onEdit, onTrash, onWa, onPrintBA, onOpenPhotos }: DetailModalProps) {
  if (!item) return null;
  const catName = cats.find(c => c.id === item.categoryId)?.name || item.categoryId || '-';
  const subName = subs.find(s => s.id === item.subcategoryId)?.name || item.subcategoryId || '-';
  const sub = subs.find(s => s.id === item.subcategoryId);
  const fields = (sub?.format?.fields?.length
    ? sub.format.fields.map((f: any) => ({ key: f.key, label: f.label || f.key }))
    : (item?.formatFields?.length
      ? item.formatFields.map((f: any) => ({ key: f.key || f.label, label: f.label || f.key }))
      : (Object.keys(item?.dynamicValues || item?.parsed?.dynamic || {}).length
        ? Object.keys(item?.dynamicValues || item?.parsed?.dynamic || {}).map((k) => ({ key: k, label: k }))
        : (formatFields?.length ? formatFields : DEFAULT_FIELDS))));
  const lat = Number(item.lat ?? item.latitude);
  const lng = Number(item.lng ?? item.longitude);
  const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
  return (
    <Modal
      open={!!item}
      onClose={onClose}
      title={`Detail Laporan — ${item.reportId || '-'}`}
      icon={<ClipboardCheck className="w-4 h-4 text-blue-400" />}
      size="lg"
      footer={
        <div className="flex flex-wrap gap-2">
          <button onClick={() => onEdit(item)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"><Pencil className="w-4 h-4" />Edit</button>
          <button onClick={() => onWa(item)} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500"><WhatsAppIcon className="w-4 h-4" />WhatsApp</button>
          <button onClick={() => onPrintBA(item)} className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500"><FileSignature className="w-4 h-4" />Berita Acara</button>
          {item.folderDrive && <a href={item.folderDrive} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/30"><FolderOpen className="w-4 h-4" />Drive</a>}
          <button onClick={() => { onTrash(item); onClose(); }} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/30"><Trash2 className="w-4 h-4" />Sampah</button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Meta info */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: 'ID Laporan', value: item.reportId || '-' },
            { label: 'Kategori', value: catName },
            { label: 'Subkategori', value: subName },
            { label: 'Waktu Submit', value: item.waktuSubmit || '-' },
            { label: 'Jumlah Foto', value: String(item.jumlahFoto ?? 0) + ' foto' },
          ].map(r => (
            <div key={r.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{r.label}</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">{r.value}</div>
            </div>
          ))}
        </div>

        {/* Kolom format */}
        {fields.length > 0 && (
          <div>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Data Laporan</h4>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {fields.map((f: { key: string; label: string }) => {
                    const val = formatCellValue(f.key, getVal(item, f.key));
                    return (
                      <tr key={f.key} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20">
                        <td className="px-4 py-2.5 font-semibold text-slate-600 dark:text-slate-300 w-[40%] align-top text-[13px]">{f.label}</td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">{val || <span className="text-slate-400">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* GPS */}
        {hasGps && (
          <div>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Koordinat GPS</h4>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <iframe
                title="Peta koordinat laporan"
                src={`https://www.google.com/maps?q=${lat},${lng}&output=embed&z=16`}
                className="w-full h-[260px] bg-slate-100 dark:bg-slate-900"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
              <div className="px-4 py-3 flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
                <span className="font-mono text-xs text-slate-500">{lat.toFixed(6)}, {lng.toFixed(6)}</span>
                <div className="flex items-center gap-2">
                  <a href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500">
                    <Navigation className="w-3 h-3" />Rute
                  </a>
                  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
                    <ExternalLink className="w-3 h-3" />Maps
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Foto */}
        {Array.isArray(item.photos) && item.photos.length > 0 && (
          <div>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Foto ({item.photos.length})</h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {item.photos.map((p: any, i: number) => {
                const thumb = p.fileId
                  ? `https://drive.google.com/thumbnail?id=${p.fileId}&sz=w400`
                  : (p.link || '');
                return (
                  <button key={p.fileId || p.link || i} type="button" onClick={() => onOpenPhotos(item, i)}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                    {thumb ? (
                      <img src={thumb} alt={p.namaFile || `Foto ${i + 1}`} className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]" loading="lazy"
                        onError={(e) => {
                          const img = e.currentTarget as HTMLImageElement;
                          const step = Number(img.dataset.fallback || '0');
                          const cands = p.fileId ? [
                            `https://drive.google.com/thumbnail?id=${p.fileId}&sz=w400`,
                            `https://lh3.googleusercontent.com/d/${p.fileId}=w400`,
                            `https://drive.google.com/uc?export=view&id=${p.fileId}`,
                            p.link || '',
                          ].filter(Boolean) : [p.link || ''].filter(Boolean);
                          const next = cands[step + 1];
                          if (next) { img.dataset.fallback = String(step + 1); img.src = next; }
                          else { img.style.display = 'none'; (img.nextElementSibling as HTMLElement | null)?.classList.remove('hidden'); }
                        }} />
                    ) : null}
                    <div className={thumb ? "hidden absolute inset-0 grid place-items-center text-[11px] text-slate-400 p-2 text-center" : "absolute inset-0 grid place-items-center text-[11px] text-slate-400 p-2 text-center"}>
                      Foto tidak dapat dimuat.<br/>Klik untuk coba buka.
                    </div>
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-2 py-1.5 text-[10px] text-white truncate">{p.namaFile || `Foto ${i + 1}`}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function Rekap() {
  const { token, isSuper, user } = useAuth();
  const dialog = useDialog();
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [items, setItems] = useState<RekapItem[]>([]);
  const [catId, setCatId] = useState('');
  const [subId, setSubId] = useState('');
  const [dateRange, setDateRange] = useState<{ start: string; end: string }>({ start: '', end: '' });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('waktuSubmit');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [editItem, setEditItem] = useState<RekapItem | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [trashItem, setTrashItem] = useState<RekapItem | null>(null);
  const [detailItem, setDetailItem] = useState<RekapItem | null>(null);
  const [lb, setLb] = useState<{ open: boolean; images: LightboxImage[]; index: number }>({ open: false, images: [], index: 0 });
  const [printJob, setPrintJob] = useState<{ build: (opt: PrintOptions) => PrintDoc | null; orientation: 'portrait' | 'landscape' } | null>(null);
  const [selRows, setSelRows] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    if (sp.get('buat') === '1') {
      sp.delete('buat');
      navigate({ pathname: '/input', search: sp.toString() ? `?${sp.toString()}` : '' }, { replace: true });
    }
  }, [location.search, navigate]);

  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>('/api/admin/categories', { headers: authHeaders(token), fresh: true } as any);
        setCats(r.categories || []);
        setSubs(r.subcategories || []);
        if (!isSuper && (r.categories || []).length === 1) setCatId(r.categories[0].id);
      } catch {}
    })();
  }, [token, isSuper]);

  const loadPrintSet = useCallback(async (categoryId?: string, fresh = false) => {
    try {
      const qs = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : '';
      const r = await api<any>(`/api/admin/print-settings${qs}`, { headers: authHeaders(token), fresh });
      if (r?.settings) return mergePrintSettings(r.settings);
    } catch {}
    return mergePrintSettings(DEFAULT_PRINT_SETTINGS);
  }, [token]);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const qs = new URLSearchParams();
      if (catId) qs.set('categoryId', catId);
      if (subId) qs.set('subcategoryId', subId);
      const r = await api<{ success: true; items: RekapItem[] }>(`/api/admin/rekap?${qs}`, { headers: authHeaders(token) });
      let rows = r.items || [];
      if (dateRange.start || dateRange.end) {
        rows = rows.filter((it: any) => {
          const raw = it.waktuSubmit || it.tanggal || '';
          const ms = Date.parse(raw);
          if (!Number.isFinite(ms)) return true;
          const d = new Date(ms);
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          if (dateRange.start && day < dateRange.start) return false;
          if (dateRange.end && day > dateRange.end) return false;
          return true;
        });
      }
      setItems(rows);
      setSelRows(new Set());
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }, [catId, subId, dateRange.start, dateRange.end, token]);

  useEffect(() => { void load(); }, [load]);

  const selectedSub = useMemo(() => subs.find(s => s.id === subId) || null, [subs, subId]);

  const formatFields = useMemo((): Array<{ key: string; label: string; type?: string }> => {
    if (selectedSub?.format?.fields?.length) {
      return selectedSub.format.fields.map((f: FormatField) => ({ key: f.key, label: f.label || f.key, type: f.type }));
    }
    // Tanpa subkategori spesifik: tampilkan kolom umum saja agar tidak kosong/mismatch antar format.
    return [
      { key: 'lokasi', label: 'Lokasi', type: 'location' },
      { key: 'tanggal', label: 'Tanggal', type: 'date' },
      { key: 'pelapor', label: 'Pelapor/Petugas' },
    ];
  }, [selectedSub]);

  const editFields = useMemo((): Array<{ key: string; label: string; type?: string }> => {
    if (!editItem) return formatFields;
    const sub = subs.find((s) => s.id === editItem.subcategoryId);
    if (sub?.format?.fields?.length) {
      return sub.format.fields.map((f: FormatField) => ({ key: f.key, label: f.label || f.key, type: f.type }));
    }
    if (Array.isArray(editItem.formatFields) && editItem.formatFields.length) {
      return editItem.formatFields
        .map((f: any) => ({ key: String(f?.key || f?.label || ''), label: String(f?.label || f?.key || ''), type: f?.type }))
        .filter((f: { key: string }) => f.key);
    }
    const dv = editItem.dynamicValues || editItem.parsed?.dynamic || editItem.dynamic || {};
    const keys = Object.keys(dv);
    if (keys.length) return keys.map((k) => ({ key: k, label: k }));
    return formatFields;
  }, [editItem, subs, formatFields]);

  const catName = useCallback((id: string) => cats.find(c => c.id === id)?.name || id || '-', [cats]);
  const subName = useCallback((id: string) => subs.find(s => s.id === id)?.name || id || '-', [subs]);

  const filtered = useMemo(() => {
    let rows = [...items];
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter(it =>
        [it.reportId, it.lokasi, it.pelapor, it.tanggal, catName(it.categoryId), subName(it.subcategoryId), it.status]
          .filter(Boolean).join(' ').toLowerCase().includes(needle)
        || formatFields.some(f => getVal(it, f.key).toLowerCase().includes(needle))
      );
    }
    if (sortKey) {
      rows = rows.sort((a, b) => {
        const av = String(getVal(a, sortKey) || a[sortKey] || '');
        const bv = String(getVal(b, sortKey) || b[sortKey] || '');
        return sortDir === 'asc' ? av.localeCompare(bv, 'id') : bv.localeCompare(av, 'id');
      });
    }
    return rows;
  }, [items, q, sortKey, sortDir, catName, subName, formatFields]);

  const gpsCount = useMemo(() => items.filter(it => Number.isFinite(Number(it.lat ?? it.latitude)) && Number.isFinite(Number(it.lng ?? it.longitude))).length, [items]);
  const photoCount = useMemo(() => items.reduce((n, it) => n + (Number(it.jumlahFoto) || 0), 0), [items]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('desc'); }
  };

  const openEdit = (it: RekapItem) => {
    const form: Record<string, string> = {
      lokasi: it.lokasi || getVal(it, 'lokasi'),
      tanggal: it.tanggal || getVal(it, 'tanggal'),
      pelapor: it.pelapor || getVal(it, 'pelapor'),
      kronologi: it.kronologi || getVal(it, 'kronologi'),
      tindakan: it.tindakan || getVal(it, 'tindakan'),
      keterangan: it.keterangan || getVal(it, 'keterangan'),
      status: it.status || 'TERSIMPAN',
    };
    const sub = subs.find((s) => s.id === it.subcategoryId);
    const itemFields: Array<{ key: string }> = sub?.format?.fields?.length
      ? sub.format.fields.map((f: FormatField) => ({ key: f.key }))
      : (Array.isArray(it.formatFields) && it.formatFields.length
          ? it.formatFields.map((f: any) => ({ key: String(f?.key || f?.label || '') })).filter((f: { key: string }) => f.key)
          : formatFields);
    for (const f of itemFields) {
      if (form[f.key] === undefined || form[f.key] === '') form[f.key] = getVal(it, f.key);
    }
    setEditItem(it);
    setEditForm(form);
  };

  const saveEdit = async () => {
    if (!editItem) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      const payload: Record<string, any> = { ...editForm };
      for (const f of editFields) {
        if ((f as any).type === 'checklist') {
          payload[f.key] = String(editForm[f.key] || '')
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
        }
      }
      await api(`/api/admin/rekap/${editItem.id}`, { method: 'PUT', headers: authHeaders(token), body: JSON.stringify(payload) });
      setMsg(`Laporan ${editItem.reportId || ''} diperbarui.`);
      setEditItem(null);
      void load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const doTrash = async (it?: RekapItem) => {
    const target = it || trashItem;
    if (!target) return;
    setBusy(true); setErr(''); setMsg(''); setTrashItem(null);
    try {
      await api(`/api/admin/rekap/${target.id}/trash`, { method: 'POST', headers: authHeaders(token) });
      setMsg(`Laporan ${target.reportId || ''} dipindah ke Sampah.`);
      void load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };


  const exportCsv = () => {
    const cols = ['No', 'ID Laporan', 'Waktu Submit', ...(!subId ? ['Kategori', 'Subkategori'] : []), ...formatFields.map(f => f.label), 'Foto', 'GPS'];
    const rows = [cols.join(';')];
    filtered.forEach((it, idx) => {
      const cells = [
        String(idx + 1), it.reportId || '-', it.waktuSubmit || '-',
        ...(!subId ? [catName(it.categoryId), subName(it.subcategoryId)] : []),
        ...formatFields.map(f => `"${formatCellValue(f.key, getVal(it, f.key)).replace(/"/g, '""')}"`),
        String(it.jumlahFoto ?? 0),
        String(Number.isFinite(Number(it.lat)) && Number.isFinite(Number(it.lng)) ? `${Number(it.lat).toFixed(6)},${Number(it.lng).toFixed(6)}` : '-'),
      ];
      rows.push(cells.join(';'));
    });
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rekap-${selectedSub?.slug || catId || 'semua'}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const openPhotos = (it: RekapItem, startIndex = 0) => {
    const imgs: LightboxImage[] = (Array.isArray(it.photos) ? it.photos : []).map((p: any) => ({
      src: p.fileId ? `https://drive.google.com/thumbnail?id=${p.fileId}&sz=w1600` : (p.link || ''),
      name: p.namaFile, fileId: p.fileId, link: p.link || p.folderUrl || '',
    })).filter((x: LightboxImage) => x.src || x.fileId || x.link);
    if (imgs.length) { setLb({ open: true, images: imgs, index: Math.min(Math.max(0, startIndex), imgs.length - 1) }); return; }
    if (it.folderDrive) window.open(it.folderDrive, '_blank', 'noopener,noreferrer');
    else dialog_no_photos();
  };
  function dialog_no_photos() { setErr('Tidak ada foto/tautan Drive untuk laporan ini.'); }

  const buildWaFor = useCallback((it: RekapItem) => {
    const subMeta = subs.find(s => s.id === it.subcategoryId);
    const fields = subMeta?.format?.fields || [];
    const templateWa = String((subMeta?.format as any)?.whatsappTemplate || (subMeta?.format as any)?.template || '').trim();
    const header = String((subMeta?.format as any)?.whatsappHeader || '').trim();
    const footer = String((subMeta?.format as any)?.whatsappFooter || '').trim();
    const values: Record<string, string> = {};
    for (const f of fields) values[f.key] = getVal(it, f.key);
    const meta = {
      reportId: String(it.reportId || ''),
      jumlahFoto: String(it.jumlahFoto ?? 0),
      folderUrl: String(it.folderDrive || ''),
      tanggalSubmit: String(it.waktuSubmit || it.tanggal || ''),
      kategori: catName(it.categoryId), subkategori: subName(it.subcategoryId),
    };
    const rendered = templateWa ? renderTemplateTokens(templateWa, values, meta) : '';
    const photosLine = it.folderDrive ? `*Dokumentasi (${it.jumlahFoto ?? 0} foto):*\n${it.folderDrive}` : (!templateWa && (it.jumlahFoto ?? 0) > 0 ? `*Dokumentasi:* ${it.jumlahFoto ?? 0} foto` : '');
    if (rendered) return [header, rendered, footer, photosLine].filter(Boolean).join('\n\n');
    return String(it.rawText || getVal(it, 'lokasi') || it.reportId || 'Laporan SADEWA');
  }, [subs, catName, subName]);

  const openWaFor = useCallback((it: RekapItem) => {
    window.open(`https://wa.me/?text=${encodeURIComponent(buildWaFor(it))}`, '_blank', 'noopener,noreferrer');
  }, [buildWaFor]);

  const baFieldsFor = useCallback((it: RekapItem) => {
    const sub = subs.find((s) => s.id === it?.subcategoryId);
    if (sub?.format?.fields?.length) {
      return sub.format.fields.map((f: FormatField) => ({ key: f.key, label: f.label || f.key, type: f.type }));
    }
    if (Array.isArray(it?.formatFields) && it.formatFields.length) {
      return it.formatFields
        .map((f: any) => ({ key: String(f?.key || f?.label || ''), label: String(f?.label || f?.key || ''), type: f?.type }))
        .filter((f: { key: string }) => f.key);
    }
    const dv = it?.dynamicValues || it?.parsed?.dynamic || it?.dynamic || {};
    const keys = Object.keys(dv);
    if (keys.length) return keys.map((k) => ({ key: k, label: k }));
    return formatFields.map((f) => ({ key: f.key, label: f.label, type: f.type }));
  }, [subs, formatFields]);

  const baValueFor = useCallback((it: RekapItem, key: string) => formatCellValue(key, getVal(it, key)), []);

  const baMetaFor = useCallback((it: RekapItem) => ({
    catName: catName(it.categoryId),
    subName: subName(it.subcategoryId),
    fields: baFieldsFor(it),
    getValue: baValueFor,
    token: token || '',
  }), [catName, subName, baFieldsFor, baValueFor, token]);

  const printBA = useCallback(async (it: RekapItem) => {
    const ps = await loadPrintSet(it.categoryId, true);
    const meta = baMetaFor(it);
    setPrintJob({ orientation: 'portrait', build: (opt) => buildBeritaAcara(it, meta, ps, opt) });
  }, [loadPrintSet, baMetaFor]);

  const selectedItems = useMemo(() => filtered.filter(it => selRows.has(it.id)), [filtered, selRows]);

  const printSelectedBA = useCallback(async () => {
    if (!selectedItems.length) return;
    const categoryIds = Array.from(new Set(selectedItems.map((it) => String(it.categoryId || '')).filter(Boolean)));
    const settingsByCategory = new Map<string, Awaited<ReturnType<typeof loadPrintSet>>>();
    await Promise.all(categoryIds.map(async (cid) => {
      settingsByCategory.set(cid, await loadPrintSet(cid, true));
    }));
    const fallbackSettings = categoryIds.length ? null : await loadPrintSet(undefined, true);
    setPrintJob({
      orientation: 'portrait',
      build: (opt) => buildBeritaAcaraBulk(
        selectedItems,
        (it) => baMetaFor(it),
        (it: RekapItem) => settingsByCategory.get(String(it.categoryId || '')) || fallbackSettings || mergePrintSettings(DEFAULT_PRINT_SETTINGS),
        opt,
      ),
    });
  }, [selectedItems, loadPrintSet, baMetaFor]);

  const trashSelected = useCallback(async () => {
    if (!selectedItems.length) return;
    const ok = await dialog.confirm({
      title: 'Pindahkan ke Sampah',
      message: `Pindahkan ${selectedItems.length} laporan terpilih ke Sampah? Laporan masih bisa dipulihkan dari menu Sampah.`,
      confirmLabel: 'Pindahkan',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true); setErr(''); setMsg('');
    let okCount = 0; let failCount = 0;
    for (const it of selectedItems) {
      try {
        await api(`/api/admin/rekap/${it.id}/trash`, { method: 'POST', headers: authHeaders(token) });
        okCount++;
      } catch {
        failCount++;
      }
    }
    setSelRows(new Set());
    setBusy(false);
    if (okCount) setMsg(`${okCount} laporan dipindah ke Sampah.${failCount ? ` ${failCount} gagal.` : ''}`);
    if (failCount && !okCount) setErr(`Gagal memindahkan ${failCount} laporan ke Sampah.`);
    void load();
  }, [selectedItems, token, load, dialog]);

  const scopeNames = (user?.categoryScopes || []).map(id => catName(id)).filter(Boolean);
  const scopeNote = !isSuper ? (scopeNames.length ? `Admin ${scopeNames.join(', ')}` : 'Admin') : null;

  const catOpts = useMemo(() => (isSuper ? [{ value: '', label: 'Semua kategori' }] : []).concat(cats.map(c => ({ value: c.id, label: c.name }))), [cats, isSuper]);
  const subOpts = useMemo(() => [{ value: '', label: 'Semua subkategori' }].concat(subs.filter(s => !catId || s.categoryId === catId).map(s => ({ value: s.id, label: s.name }))), [subs, catId]);

  const SortBtn = ({ col, label }: { col: SortKey; label: string }) => (
    <button type="button" onClick={() => toggleSort(col)}
      className={cn('inline-flex items-center gap-1 hover:text-blue-500 transition', sortKey === col ? 'text-blue-600 dark:text-blue-300' : '')}
    >
      {label}
      {sortKey === col ? (sortDir === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />) : null}
    </button>
  );

  const allChecked = filtered.length > 0 && filtered.every(it => selRows.has(it.id));
  const toggleAll = () => {
    if (allChecked) setSelRows(new Set());
    else setSelRows(new Set(filtered.map(it => it.id)));
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Stats bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { icon: FileText, label: 'Total Laporan', value: items.length, tone: 'blue' },
          { icon: MapPin, label: 'Titik GPS', value: gpsCount, tone: 'emerald' },
          { icon: ImageIcon, label: 'Total Foto', value: photoCount, tone: 'violet' },
          { icon: CheckCircle2, label: 'Hasil Filter', value: filtered.length, tone: 'amber' },
        ].map((s) => {
          const I = s.icon;
          const toneMap: Record<string, string> = {
            blue: 'bg-blue-500/10 text-blue-600 dark:text-blue-300',
            emerald: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300',
            violet: 'bg-violet-500/10 text-violet-600 dark:text-violet-300',
            amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-300',
          };
          return (
            <div key={s.label} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{s.label}</div>
                  <div className="mt-1 text-2xl font-extrabold tabular-nums text-slate-800 dark:text-slate-50">{s.value}</div>
                </div>
                <span className={cn('grid h-10 w-10 place-items-center rounded-xl', toneMap[s.tone])}><I className="h-5 w-5" /></span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Header aksi */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {scopeNote ? <span className="inline-flex items-center rounded-full border border-blue-200/80 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">{scopeNote}</span> : <span />}
        <div className="flex items-center gap-2 flex-wrap ml-auto">
          <button onClick={() => navigate('/input')} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 text-sm font-semibold shadow-sm transition">
            <Plus className="w-4 h-4" />Buat Laporan
          </button>
          <button onClick={exportCsv} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-700/60">
            <Download className="w-4 h-4" />CSV
          </button>
          <button onClick={async () => {
            const ps = await loadPrintSet(catId || undefined, true);
            setPrintJob({
              orientation: 'landscape',
              build: (opt) => buildRekap(filtered, {
                catName: cats.find(c => c.id === catId)?.name,
                subName: subs.find(s => s.id === subId)?.name,
                start: dateRange.start,
                end: dateRange.end,
                scope: scopeNote || undefined,
                showCategory: !subId,
                fields: formatFields.map(f => ({ key: f.key, label: f.label })),
                getValue: (it: RekapItem, key: string) => formatCellValue(key, getVal(it, key)),
                catNameFor: (it: RekapItem) => catName(it.categoryId),
                subNameFor: (it: RekapItem) => subName(it.subcategoryId),
              }, ps, opt),
            });
          }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-700/60">
            <Printer className="w-4 h-4" />Cetak
          </button>
          <button onClick={() => void load()} aria-label="Muat ulang" title="Muat ulang" className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 shadow-sm transition">
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap gap-x-3 gap-y-2 items-end rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-3 py-2.5 shadow-sm">
        <Filter className="w-3.5 h-3.5 text-slate-400 mb-1.5 shrink-0" />
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Kategori</span>
          <div className="mt-0.5 w-full sm:min-w-[160px]"><Dropdown value={catId} onChange={v => { setCatId(v); setSubId(''); }} options={catOpts} /></div>
        </div>
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Subkategori</span>
          <div className="mt-0.5 w-full sm:min-w-[180px]"><Dropdown value={subId} onChange={setSubId} options={subOpts} /></div>
        </div>
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Rentang Tanggal</span>
          <div className="mt-0.5"><DateRangePicker start={dateRange.start} end={dateRange.end} onChange={setDateRange} /></div>
        </div>
        <div className="relative block w-full sm:w-auto sm:min-w-[200px]">
          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Cari</span>
          <div className="mt-0.5 relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="ID, lokasi, pelapor…"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] py-2 pl-8 pr-3 text-sm focus:border-blue-500 focus:outline-none" />
          </div>
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700">
            <button onClick={() => setViewMode('table')} className={cn('px-2.5 py-1.5 text-xs font-semibold rounded-l-lg transition', viewMode === 'table' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800')}>
              Tabel
            </button>
            <button onClick={() => setViewMode('cards')} className={cn('px-2.5 py-1.5 text-xs font-semibold rounded-r-lg transition', viewMode === 'cards' ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800')}>
              Kartu
            </button>
          </div>
          <span className="text-[11px] text-slate-500">{selectedSub ? selectedSub.name : 'Format umum'}</span>
        </div>
      </div>

      {msg && <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-4 py-3 text-sm">{msg}</div>}
      {err && <div className="rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 px-4 py-3 text-sm flex items-center gap-2"><span className="flex-1">{err}</span><button onClick={() => setErr('')}><X className="w-4 h-4" /></button></div>}

      {/* Bulk-action bar */}
      {selRows.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-4 py-2.5">
          <span className="text-sm font-semibold text-blue-700 dark:text-blue-300">{selRows.size} laporan dipilih</span>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <button onClick={() => void printSelectedBA()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50">
              <FileSignature className="w-3.5 h-3.5" />Cetak BA Terpilih
            </button>
            <button onClick={() => void trashSelected()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
              <Trash2 className="w-3.5 h-3.5" />Hapus Terpilih
            </button>
            <button onClick={() => setSelRows(new Set())} className="text-xs text-blue-600 dark:text-blue-300 hover:underline px-1">Batalkan</button>
          </div>
        </div>
      )}

      {/* Table view */}
      {viewMode === 'table' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900/30">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <TableProperties className="w-3.5 h-3.5" />
              Rekap {selectedSub ? `— ${selectedSub.name}` : '(semua)'}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">{filtered.length} laporan · {formatFields.length} kolom</span>
            </div>
          </div>
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-[13px] border-collapse min-w-[1100px]">
              <thead className="bg-slate-100/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider sticky top-0 z-[1]">
                <tr>
                  <th className="px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 w-10">
                    <input type="checkbox" checked={allChecked} onChange={toggleAll}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500/30" />
                  </th>
                  <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 w-10">No</th>
                  <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap">
                    <SortBtn col="reportId" label="ID Laporan" />
                  </th>
                  <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap">
                    <SortBtn col="waktuSubmit" label="Waktu Submit" />
                  </th>
                  {!subId && <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap">Kategori / Sub</th>}
                  {formatFields.map(f => (
                    <th key={f.key} className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap min-w-[140px]" title={f.label}>
                      {f.label}
                    </th>
                  ))}
                  <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap">Foto</th>
                  <th className="text-left px-3 py-2.5 font-bold border-b border-r border-slate-200 dark:border-slate-700/80 whitespace-nowrap">GPS</th>
                  <th className="text-left px-3 py-2.5 font-bold border-b border-slate-200 dark:border-slate-700/80 whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it: RekapItem, idx: number) => {
                  const latv = Number(it.lat ?? it.latitude);
                  const lngv = Number(it.lng ?? it.longitude);
                  const hasGps = Number.isFinite(latv) && Number.isFinite(lngv);
                  const checked = selRows.has(it.id);
                  return (
                    <tr key={it.id} className={cn('align-top transition-colors', checked ? 'bg-blue-50/60 dark:bg-blue-900/10' : 'hover:bg-blue-50/30 dark:hover:bg-slate-800/20', idx % 2 === 1 && !checked ? 'bg-slate-50/40 dark:bg-slate-900/10' : '')}>
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 text-center">
                        <input type="checkbox" checked={checked} onChange={() => setSelRows(s => { const n = new Set(s); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; })}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500/30" />
                      </td>
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 text-slate-400 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 whitespace-nowrap">
                        <button type="button" onClick={() => setDetailItem(it)} className="font-semibold text-blue-600 dark:text-blue-400 hover:underline">{it.reportId || '-'}</button>
                      </td>
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 whitespace-nowrap text-slate-500 text-[12px]">{it.waktuSubmit || '-'}</td>
                      {!subId && <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 text-[12px] text-slate-600 dark:text-slate-300 whitespace-nowrap">{catName(it.categoryId)} / {subName(it.subcategoryId)}</td>}
                      {formatFields.map((f) => {
                        const rawVal = getVal(it, f.key) || (f.key === 'tanggal' ? it.tanggal : f.key === 'lokasi' ? it.lokasi : f.key === 'pelapor' ? it.pelapor : '') || '';
                        const displayVal = formatCellValue(f.key, rawVal);
                        const isLoc = (f as any).type === 'location' || /^lokasi$/.test(f.key);
                        return (
                          <td key={f.key} className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 text-slate-700 dark:text-slate-300 max-w-[260px]">
                            <div className="line-clamp-3 whitespace-pre-wrap break-words" title={displayVal}>
                              {displayVal || <span className="text-slate-300 dark:text-slate-600">—</span>}
                              {isLoc && hasGps ? (
                                <span className="ml-1 inline-block">
                                  <LocationModal lat={latv} lng={lngv} lokasi={displayVal} reportId={it.reportId} />
                                </span>
                              ) : null}
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 whitespace-nowrap">
                        <button onClick={() => openPhotos(it)} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline text-[12px]">
                          <ImageIcon className="w-3.5 h-3.5" />{it.jumlahFoto ?? 0} foto
                        </button>
                      </td>
                      <td className="px-3 py-2.5 border-b border-r border-slate-100 dark:border-slate-800/80 whitespace-nowrap">
                        {hasGps ? <LocationModal lat={latv} lng={lngv} lokasi={it.lokasi} reportId={it.reportId} /> : <span className="text-slate-400 text-[11px]">—</span>}
                      </td>
                      <td className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800/80">
                        <div className="flex items-center gap-0.5">
                          <button onClick={() => setDetailItem(it)} title="Lihat detail" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500"><Eye className="w-4 h-4" /></button>
                          <button onClick={() => void printBA(it)} title="Cetak Berita Acara" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-violet-500"><FileSignature className="w-4 h-4" /></button>
                          <button onClick={() => openWaFor(it)} title="Kirim WhatsApp" className="p-1.5 rounded-lg hover:bg-emerald-500/10 text-slate-400 hover:text-emerald-500"><WhatsAppIcon className="w-4 h-4" /></button>
                          {it.folderDrive && <a href={it.folderDrive} target="_blank" rel="noreferrer" title="Buka Drive" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-blue-500"><ExternalLink className="w-4 h-4" /></a>}
                          <button onClick={() => openEdit(it)} title="Edit" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-amber-500"><Pencil className="w-4 h-4" /></button>
                          <button onClick={() => setTrashItem(it)} title="Hapus ke Sampah" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-rose-500"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!filtered.length && !loading && (
                  <tr>
                    <td colSpan={formatFields.length + (subId ? 7 : 9)} className="px-4 py-14 text-center text-slate-500">
                      <BarChart3 className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
                      {q ? `Tidak ditemukan laporan yang cocok dengan "${q}".` : 'Belum ada data rekap pada filter ini.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cards view */}
      {viewMode === 'cards' && (
        <div>
          {!filtered.length && !loading ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-slate-500">
              <BarChart3 className="mx-auto mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
              {q ? `Tidak ditemukan laporan yang cocok dengan "${q}".` : 'Belum ada data rekap pada filter ini.'}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((it: RekapItem) => {
                const latv = Number(it.lat ?? it.latitude);
                const lngv = Number(it.lng ?? it.longitude);
                const hasGps = Number.isFinite(latv) && Number.isFinite(lngv);
                const topFields = formatFields.slice(0, 4);
                return (
                  <div key={it.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden hover:shadow-md transition-shadow">
                    <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                      <div className="min-w-0 flex-1">
                        <button type="button" onClick={() => setDetailItem(it)} className="font-bold text-sm text-blue-600 dark:text-blue-400 hover:underline truncate block max-w-full text-left">{it.reportId || '-'}</button>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={`${catName(it.categoryId)} · ${subName(it.subcategoryId)}`}>{catName(it.categoryId)} · {subName(it.subcategoryId)}</div>
                      </div>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-semibold shrink-0 whitespace-nowrap">{it.status || 'TERSIMPAN'}</span>
                    </div>
                    <div className="px-4 py-3 space-y-2 min-w-0">
                      {topFields.map(f => {
                        const val = formatCellValue(f.key, getVal(it, f.key));
                        if (!val) return null;
                        return (
                          <div key={f.key} className="text-xs min-w-0">
                            <span className="font-semibold text-slate-500">{f.label}: </span>
                            <span className="text-slate-700 dark:text-slate-200 line-clamp-2 break-words">{val}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/20">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <button onClick={() => openPhotos(it)} className="inline-flex shrink-0 items-center gap-1 text-[11px] text-blue-500 hover:underline">
                          <ImageIcon className="w-3.5 h-3.5" />{it.jumlahFoto ?? 0}
                        </button>
                        {hasGps && <span className="shrink-0"><LocationModal lat={latv} lng={lngv} lokasi={it.lokasi} reportId={it.reportId} /></span>}
                        <span className="text-[11px] text-slate-400 truncate">{it.waktuSubmit ? it.waktuSubmit.slice(0, 16) : '-'}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5 ml-auto">
                        <button onClick={() => openEdit(it)} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-amber-500" title="Edit"><Pencil className="w-3.5 h-3.5" /></button>
                        <button onClick={() => openWaFor(it)} className="p-1.5 rounded-lg hover:bg-emerald-500/10 text-slate-400 hover:text-emerald-500" title="WhatsApp"><WhatsAppIcon className="w-3.5 h-3.5" /></button>
                        <button onClick={() => setTrashItem(it)} className="p-1.5 rounded-lg hover:bg-rose-500/10 text-slate-400 hover:text-rose-500" title="Sampah"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Detail modal */}
      <DetailModal
        item={detailItem}
        cats={cats}
        subs={subs}
        formatFields={formatFields}
        onClose={() => setDetailItem(null)}
        onEdit={(it) => { setDetailItem(null); openEdit(it); }}
        onTrash={(it) => { setDetailItem(null); setTrashItem(it); }}
        onWa={openWaFor}
        onPrintBA={printBA}
        onOpenPhotos={(it, index=0) => openPhotos(it, index)}
        loadPrintSet={loadPrintSet}
      />

      {/* Edit modal — kolom dari format */}
      <Modal open={!!editItem} onClose={() => setEditItem(null)} title={`Edit Laporan ${editItem?.reportId || ''}`} icon={<Pencil className="w-4 h-4 text-amber-400" />} size="lg"
        footer={<>
          <button onClick={() => setEditItem(null)} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold">Batal</button>
          <button disabled={busy} onClick={saveEdit} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50"><Save className="w-4 h-4" />Simpan</button>
        </>}
      >
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            {editFields.map(f => {
              const type = (f as any).type || 'text';
              const val = editForm[f.key] || '';
              const set = (v: string) => setEditForm(prev => ({ ...prev, [f.key]: v }));
              return (
                <label key={f.key} className={cn('block', type === 'multiline' && 'sm:col-span-2')}>
                  <span className="text-[11px] font-semibold text-slate-500 uppercase">{f.label}</span>
                  {type === 'multiline' ? (
                    <textarea rows={3} value={val} onChange={e => set(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2.5 text-sm custom-scrollbar focus:border-blue-500 focus:outline-none" />
                  ) : type === 'date' ? (
                    <DatePicker value={/^\d{4}-\d{2}-\d{2}$/.test(val) ? val : ''} onChange={set} className="mt-1" />
                  ) : (
                    <input type="text" value={val} onChange={e => set(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none" />
                  )}
                </label>
              );
            })}
          </div>
          {editItem?.folderDrive && <div className="text-xs text-slate-500">Folder Drive: <a className="text-blue-500 hover:underline" href={editItem.folderDrive} target="_blank" rel="noreferrer">buka</a></div>}
        </div>
      </Modal>

      {/* Trash confirm */}
      <Modal open={!!trashItem} onClose={() => setTrashItem(null)} title="Pindahkan ke Sampah" icon={<AlertTriangle className="w-4 h-4 text-amber-400" />} size="sm"
        footer={<>
          <button onClick={() => setTrashItem(null)} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold">Batal</button>
          <button disabled={busy} onClick={() => void doTrash()} className="rounded-xl bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">Pindahkan ke Sampah</button>
        </>}>
        <p className="text-sm text-slate-600 dark:text-slate-300">Laporan <b>{trashItem?.reportId}</b> akan dipindah ke <b>Sampah</b>. File/folder Drive dicoba dipindahkan ke Sampah Drive. Pulihkan dari menu <b>Sampah</b>.</p>
      </Modal>

      <ImageLightbox open={lb.open} images={lb.images} index={lb.index} onClose={() => setLb(s => ({ ...s, open: false }))} onIndex={i => setLb(s => ({ ...s, index: i }))} />
      <PrintPreviewModal open={!!printJob} onClose={() => setPrintJob(null)} build={printJob?.build || (() => null)} defaultOrientation={printJob?.orientation || 'portrait'} />
    </div>
  );
}
