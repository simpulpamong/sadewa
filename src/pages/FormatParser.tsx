/**
 * Format & Parser — perancang formulir laporan bergaya Google Form.
 *
 * Fitur utama:
 *   - Tambah kolom dengan tipe beragam (teks, paragraf, angka, tanggal, jam,
 *     tanggal+jam, dropdown, radio, checklist, lokasi peta, foto, file)
 *   - Urutan drag (naik/turun), duplikat, hapus
 *   - Detail tiap kolom: peran, nama lain di template, opsi
 *   - Pratinjau form langsung dengan kontrol nyata (FormPreview)
 *   - Template teks laporan & template WhatsApp berbasis token {key}
 *   - Rakit template dari kolom
 *   - Ekspor/Impor JSON
 *   - Validasi lengkap sebelum simpan
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Save, Plus, Trash2, Copy, ArrowUp, ArrowDown, Loader2, RefreshCw,
  Sparkles, Download, Upload,
  LayoutList, Hash, CalendarDays, Clock,
  CalendarClock, ChevronDown, CircleDot, ListChecks, MapPin, Camera, Paperclip,
  AlignLeft, Type, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useSearchParams } from 'react-router-dom';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import { Dropdown, Switch, useDialog } from '@/components/ui';
import { FormPreview, type SampleMap } from '@/components/form/FormPreview';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory, FormatField, FormatFieldType } from '@/types';
import {
  FIELD_TYPE_META,
  createField,
  defaultWaTemplate,
  metaOf,
  ROLES,
  splitFormatList,
  uniqueKey,
  validateFormat,
  FIELD_TYPE_LABEL,
  defaultOptions,
  parseFormatImport,
  serializeFormatField,
} from '@/features/format/lib/builder';
import { roleField } from '@/engine/answers';
import { diffFields } from '@/features/format/lib/diff';
import { SaveFormatModal, type FormatUsage } from '@/features/format/SaveFormatModal';
import type { FieldValue } from '@/components/form/FormFieldCard';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function defaultSample(field: FormatField): FieldValue {
  switch (field.type) {
    case 'checklist': return [];
    case 'select':
    case 'radio': return field.options?.[0] || '';
    case 'date': return todayIso();
    case 'time': return '07:30';
    case 'datetime': return `${todayIso()}T07:30`;
    case 'location': return '-7.869500, 111.462000 — Pusat Kota Ponorogo';
    case 'number': return '1';
    case 'table': return (field.options || []).map(o => `Contoh ${o.toLowerCase()}`).join(' | ');
    case 'multiline': return `Contoh isi ${field.label.toLowerCase()}…`;
    default: return '';
  }
}


function getTypeIcon(type?: string): React.ComponentType<{ className?: string }> {
  switch (type) {
    case 'multiline': return AlignLeft;
    case 'number': return Hash;
    case 'date': return CalendarDays;
    case 'time': return Clock;
    case 'datetime': return CalendarClock;
    case 'select': return ChevronDown;
    case 'radio': return CircleDot;
    case 'checklist': return ListChecks;
    case 'location': return MapPin;
    case 'photo': return Camera;
    case 'file': return Paperclip;
    default: return Type;
  }
}

/* -------------------------------------------------------------------------- */
/* Komponen kartu kolom (builder)                                              */
/* -------------------------------------------------------------------------- */

interface FieldCardProps {
  field: FormatField;
  index: number;
  onPatch: (patch: Partial<FormatField>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRekey: () => void;
  /** Peran yang otomatis dipegang kolom ini karena jenisnya. */
  autoRole?: string;
  /** Nama lain hanya berguna bila template memakai label tanpa token. */
  showAliases?: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** Key sudah dipakai laporan tersimpan, jadi tidak boleh diganti. */
  keyLocked?: boolean;
  disabled?: boolean;
}

function FieldCard({
  field, index: _index,
  onPatch, onRemove, onDuplicate, onMoveUp, onMoveDown, onRekey, autoRole, showAliases,
  isFirst, isLast, keyLocked, disabled,
}: FieldCardProps) {
  const Icon = getTypeIcon(field.type);
  const typeMeta = metaOf(field.type);
  const typeLbl = FIELD_TYPE_LABEL[field.type || 'text'] || (field.type || 'teks');

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden shadow-sm">
      {/* Header utama */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
        {/* Nomor & ikon tipe */}
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500">
          <Icon className="h-4 w-4" />
        </span>

        {/* Label (input langsung) */}
        <input
          value={field.label}
          onChange={e => onPatch({ label: e.target.value })}
          disabled={disabled}
          placeholder="Label kolom (pertanyaan untuk petugas)"
          className="min-w-[180px] flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none transition"
        />

        {/* Pemilih tipe */}
        <div className="w-[155px] shrink-0">
          <Dropdown
            value={field.type || 'text'}
            onChange={v => onPatch({
              type: v as FormatFieldType,
              // Pilihan dan nama kolom tabel berbeda makna, jadi tidak dibawa saat berganti jenis.
              options: field.options?.length && metaOf(v).needsOptions && (v === 'table') === (field.type === 'table')
                ? field.options
                : defaultOptions(v),
            })}
            options={FIELD_TYPE_META.map(m => ({ value: m.type, label: m.label }))}
            disabled={disabled}
          />
        </div>

        {/* Toggle wajib */}
        <Switch
          checked={!!field.required}
          onChange={v => onPatch({ required: v })}
          label={<span className="text-xs">Wajib</span>}
          size="sm"
          disabled={disabled}
        />

        {/* Aksi */}
        <div className="ml-auto flex items-center gap-0.5">
          <button type="button" onClick={onMoveUp} disabled={isFirst || disabled} title="Naik"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-25 transition">
            <ArrowUp className="h-4 w-4" />
          </button>
          <button type="button" onClick={onMoveDown} disabled={isLast || disabled} title="Turun"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-25 transition">
            <ArrowDown className="h-4 w-4" />
          </button>
          <button type="button" onClick={onDuplicate} disabled={disabled} title="Duplikat kolom"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition">
            <Copy className="h-4 w-4" />
          </button>
          <button type="button" onClick={onRemove} disabled={disabled} title="Hapus kolom"
            className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10 transition">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Baris key + tombol-tombol kecil */}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-slate-800 px-3 py-2 sm:px-4 bg-slate-50/40 dark:bg-slate-900/20">
        <code className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-500 font-mono">{`{${field.key}}`}</code>
        <input
          value={field.key}
          onChange={e => onPatch({ key: e.target.value })}
          disabled={disabled || keyLocked}
          title={keyLocked ? 'Key dikunci karena sudah dipakai laporan. Label tetap bebas diganti.' : undefined}
          placeholder="key"
          className="disabled:opacity-60 w-[160px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-1.5 font-mono text-xs focus:border-blue-500 focus:outline-none transition"
        />
        <button type="button" onClick={onRekey} disabled={disabled || keyLocked} title="Regenerasi key dari label"
          className="disabled:opacity-40 rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:text-blue-500 transition">
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <div className="w-[215px]" title="Kolom ini dipakai sebagai data umum di daftar Rekap, peta, dan folder Drive">
          <Dropdown
            value={field.role || ''}
            onChange={v => onPatch({ role: (v || undefined) as FormatField['role'] })}
            options={[{ value: '', label: autoRole ? `${autoRole} (otomatis)` : 'Tanpa peran' }, ...ROLES]}
            disabled={disabled}
          />
        </div>
        {showAliases && <input
          key={(field.aliases || []).join('|')}
          defaultValue={(field.aliases || []).join(', ')}
          onBlur={e => onPatch({ aliases: splitFormatList(e.target.value) })}
          disabled={disabled}
          placeholder="Nama lain di template, pisahkan koma"
          title="Hanya dipakai bila template memakai label tanpa token {key}"
          className="min-w-[180px] flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none transition"
        />}
      </div>

      {/* Opsi (selalu tampil untuk tipe pilihan) */}
      {typeMeta.needsOptions && (
        <div className="border-t border-slate-100 dark:border-slate-800 px-3 py-3 sm:px-4 bg-slate-50/60 dark:bg-slate-900/30">
          <label className="block">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {field.type === 'table' ? 'Nama kolom tabel (satu per baris, minimal 1)' : 'Opsi pilihan (satu per baris, minimal 1)'}
            </span>
            <textarea
              rows={Math.min(10, Math.max(3, (field.options || []).length + 1))}
              value={(field.options || []).join('\n')}
              onChange={e => onPatch({ options: e.target.value.split('\n') })}
              onBlur={e => onPatch({ options: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })}
              disabled={disabled}
              placeholder={field.type === 'table' ? 'Contoh:\nNama barang\nJumlah\nKondisi' : 'Contoh:\nBaik\nCukup\nPerlu perbaikan'}
              className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-2.5 py-2 text-xs custom-scrollbar focus:border-blue-500 focus:outline-none transition resize-y"
            />
            <p className="mt-0.5 text-[10px] text-slate-400">
              Untuk tipe {typeLbl}: {field.type === 'select' ? 'petugas memilih satu dari dropdown' : field.type === 'radio' ? 'petugas memilih satu dari tombol pilihan' : 'petugas mencentang beberapa pilihan sekaligus'}. Tambah/hapus opsi dengan mengedit baris.
            </p>
          </label>
        </div>
      )}

    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Halaman utama                                                               */
/* -------------------------------------------------------------------------- */

const FORMAT_SEL_KEY = 'sadewa-admin:format:sub';

export default function FormatParser() {
  const { token } = useAuth();
  const dialog = useDialog();
  const [sp, setSp] = useSearchParams();

  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [sel, setSel] = useState(() => sp.get('sub') || sp.get('subcategory') || sessionStorage.getItem(FORMAT_SEL_KEY) || '');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [usage, setUsage] = useState<FormatUsage | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [samples, setSamples] = useState<SampleMap>({});
  const importRef = useRef<HTMLInputElement>(null);

  /* Tab panel kanan: preview | template */
  type RightTab = 'preview' | 'template';
  const [rightTab, setRightTab] = useState<RightTab>('preview');
  const waTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const insertTemplateToken = (token: string) => {
    const el = waTextareaRef.current;
    if (!el) {
      setMainTemplate(waTemplate + token);
      return;
    }
    const start = el.selectionStart ?? waTemplate.length;
    const end = el.selectionEnd ?? waTemplate.length;
    const next = waTemplate.slice(0, start) + token + waTemplate.slice(end);
    const scrollTop = el.scrollTop;
    setMainTemplate(next);
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
      el.scrollTop = scrollTop;
    });
  };

  const [fields, setFields] = useState<FormatField[]>([]);
  const [waTemplate, setWaTemplate] = useState('');
  const [headerFooter, setHeaderFooter] = useState<{ header: string; footer: string }>({ header: '', footer: '' });
  const sub = useMemo(() => subs.find(s => s.id === sel) || null, [subs, sel]);
  const [savedFields, setSavedFields] = useState<FormatField[]>([]);
  const lockedIds = useMemo(() => new Set(usage?.reports ? savedFields.map(f => String(f.id)) : []), [usage, savedFields]);

  const fetchUsage = (id: string) => api<FormatUsage>(`/api/admin/subcategories/${id}/format-usage`, { headers: authHeaders(token), fresh: true } as any);
  useEffect(() => {
    let alive = true;
    setUsage(null);
    if (sel) fetchUsage(sel).then(u => { if (alive) setUsage(u); }).catch(() => { /* dicek ulang saat menyimpan */ });
    return () => { alive = false; };
  }, [sel, subs]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------------------------- load */

  const load = async (firstLoad = false) => {
    if (firstLoad) setLoading(true); else setRefreshing(true);
    setErr(''); setMsg('');
    try {
      const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>(
        '/api/admin/categories', { headers: authHeaders(token), fresh: true } as any,
      );
      setCats(r.categories || []);
      setSubs(r.subcategories || []);
      setSel(prev =>
        (prev && (r.subcategories || []).some(s => s.id === prev))
          ? prev
          : (r.subcategories || []).find(s => s.active !== false)?.id || '',
      );
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat kategori/format.');
    } finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => { void load(true); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      if (sel) sessionStorage.setItem(FORMAT_SEL_KEY, sel); else sessionStorage.removeItem(FORMAT_SEL_KEY);
    } catch {}
    const next = new URLSearchParams(sp);
    if (sel) next.set('sub', sel); else next.delete('sub');
    next.delete('subcategory');
    if (next.toString() !== sp.toString()) setSp(next, { replace: true });
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------------------------- hydrate dari sub terpilih */

  useEffect(() => {
    if (!sub) {
      setFields([]); setSavedFields([]); setWaTemplate('');
      setHeaderFooter({ header: '', footer: '' }); setSamples({}); return;
    }
    const f: FormatField[] = Array.isArray(sub.format?.fields)
      ? sub.format.fields.map((x, i) => ({ ...x, id: x?.id || `fld_${i}_${String(x?.key || 'k')}`, aliases: Array.isArray(x.aliases) ? x.aliases : [] }))
      : [];
    setFields(f);
    setSavedFields(f);
    const rawTpl = String((sub.format as any)?.whatsappTemplate || sub.format?.template || '');
    const h = String((sub.format as any)?.whatsappHeader || '').trim();
    const ftr = String((sub.format as any)?.whatsappFooter || '').trim();
    const tpl = (h || ftr) ? [h, rawTpl.trim(), ftr].filter(Boolean).join('\n\n') : rawTpl;
    setWaTemplate(tpl);
    setHeaderFooter({ header: '', footer: '' });
    setMsg('');
    setSamples(Object.fromEntries(f.map(x => [x.key, defaultSample(x)])));
  }, [sel, subs]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------------------------------------- groups dropdown */

  const groups = useMemo(() => cats.map(c => ({
    label: c.name,
    options: subs
      .filter(s => s.categoryId === c.id)
      .map(s => ({ value: s.id, label: `${s.name}${s.active === false ? ' (nonaktif)' : ''}` })),
  })).filter(g => g.options.length), [cats, subs]);

  /* ---------------------------------------------------------------- validasi */


  /* ---------------------------------------------------------------- operasi kolom */

  const addField = (type: FormatFieldType) => {
    setFields(prev => [...prev, createField(type, prev.map(f => f.key), prev.length + 1)]);
    setPaletteOpen(false);
    setRightTab('preview');
  };

  // Satu peran hanya dipegang satu kolom, jadi pilihan baru melepas pemegang lama.
  const patchField = (i: number, patch: Partial<FormatField>) =>
    setFields(prev => prev.map((f, idx) => (idx === i ? { ...f, ...patch } : patch.role && f.role === patch.role ? { ...f, role: undefined } : f)));

  const removeField = (i: number) => setFields(prev => prev.filter((_, idx) => idx !== i));

  const duplicateField = (i: number) => {
    setFields(prev => {
      const src = prev[i];
      const copy: FormatField = {
        ...src,
        id: `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        key: uniqueKey(`${src.label}_salinan`, prev.map(f => f.key)),
        label: `${src.label} (salinan)`,
        role: undefined,
      };
      const next = [...prev];
      next.splice(i + 1, 0, copy);
      return next;
    });
  };

  const moveField = (i: number, dir: -1 | 1) => {
    setFields(prev => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      const [it] = next.splice(i, 1);
      next.splice(j, 0, it);
      return next;
    });
  };

  const rekeyField = (i: number) => {
    const f = fields[i];
    if (!f) return;
    patchField(i, { key: uniqueKey(f.label, fields.filter((_, idx) => idx !== i).map(x => x.key)) });
  };

  /* Auto-petakan template dari kolom saat template masih kosong */
  useEffect(() => {
    if (!sub) return;
    if (waTemplate.trim()) return;
    if (!fields.length) return;
    setMainTemplate(defaultWaTemplate(fields, sub?.name || 'Laporan'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub?.id, fields.length]);

  /* ---------------------------------------------------------------- operasi template */

  const setMainTemplate = (v: string) => { setWaTemplate(v); };

  const buildTemplate = () => {
    const t = defaultWaTemplate(fields, sub?.name || 'Laporan');
    setMainTemplate(t);
    setMsg('Template disusun dari kolom form (token {key}).');
    setRightTab('template');
  };

  /* ---------------------------------------------------------------- ekspor / impor */

  const exportJson = () => {
    if (!sub) return;
    const payload = {
      schema: 'sadewa-format',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      subcategoryId: sub.id,
      categoryId: sub.categoryId,
      name: sub.name,
      slug: sub.slug,
      format: {
        template: waTemplate,
        whatsappTemplate: waTemplate,
        whatsappHeader: headerFooter.header || '',
        whatsappFooter: headerFooter.footer || '',
        fields: fields.map(f => serializeFormatField(f)),
        version: Number((sub.format as any)?.version) || 1,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `format-${(sub.slug || sub.id).replace(/[^a-z0-9-]+/gi, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importJson = async (file: File) => {
    setErr(''); setMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { fields: nextFields, template: tpl } = parseFormatImport(parsed);

      setFields(nextFields);
      setWaTemplate(tpl);
      setHeaderFooter({ header: '', footer: '' });
      setSamples(Object.fromEntries(nextFields.map(f => [f.key, defaultSample(f)])));
      setRightTab('preview');
      const message = `Format diimpor dari ${file.name} — ${nextFields.length} kolom dimuat. Periksa lalu tekan Simpan Format untuk menerapkan.`;
      setMsg(message);
      dialog.toast(`Format dimuat dari berkas — ${nextFields.length} kolom.`, 'success');
    } catch (e: any) {
      const message = e?.message || 'Gagal membaca berkas JSON.';
      setErr(message);
      dialog.toast(message, 'danger');
    }
  };

  /* ---------------------------------------------------------------- simpan */

  const validation = useMemo(() => validateFormat(fields, waTemplate, waTemplate), [fields, waTemplate]);

  const diff = useMemo(() => diffFields(savedFields, fields), [savedFields, fields]);

  /** Perubahan kolom pada format yang sudah punya laporan harus dikonfirmasi beserta pilihan tabnya. */
  const requestSave = async () => {
    if (!sub) return;
    if (!validation.ok) {
      dialog.toast(validation.errors[0], 'warning');
      return;
    }
    if (diff.lines.length) {
      setSaving(true);
      try {
        const latest = await fetchUsage(sub.id);
        setUsage(latest);
        if (latest.reports) { setConfirming(true); return; }
      } catch (e: any) {
        dialog.toast(e?.message || 'Gagal memeriksa laporan yang memakai format ini.', 'danger');
        return;
      } finally { setSaving(false); }
    }
    await save(false);
  };

  const save = async (newSheet: boolean) => {
    if (!sub) return;
    setConfirming(false);
    setSaving(true); setErr(''); setMsg('');
    try {
      const saved = await api<{ version: number; reportSheet: string }>(`/api/admin/subcategories/${sub.id}`, {
        method: 'PUT',
        headers: authHeaders(token),
        body: JSON.stringify({
          newSheet,
          format: {
            template: waTemplate,
            fields: fields.map(f => serializeFormatField(f)),
            whatsappTemplate: waTemplate,
            whatsappHeader: '',
            whatsappFooter: '',
            // Versi yang sedang diedit; server menolak bila admin lain sudah menyimpan versi yang lebih baru.
            version: sub.format?.version || 1,
          },
        }),
      });
      dialog.toast(`Format tersimpan (versi ${saved.version}). Laporan berikutnya masuk ke tab ${saved.reportSheet}.`, 'success');
      await load(false);
    } catch (e: any) {
      setErr(e?.message || 'Gagal menyimpan format.');
      dialog.toast(e?.message || 'Gagal menyimpan format.', 'danger');
    } finally { setSaving(false); }
  };

  /* ---------------------------------------------------------------- render skeleton */

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-72 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1].map(i => (
            <div key={i} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
              {[0, 1, 2].map(j => <div key={j} className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse" />)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- render */

  return (
    <div className="space-y-5">
      {/* ---- Header ---- */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-800 dark:text-white">Format &amp; Parser Laporan</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void load(false)} disabled={refreshing} aria-label="Muat ulang" title="Muat ulang"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          </button>
          <button type="button" onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            <Upload className="h-4 w-4" />Impor JSON
          </button>
          <button type="button" onClick={exportJson} disabled={!sub}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50">
            <Download className="h-4 w-4" />Ekspor JSON
          </button>
          <button type="button" onClick={() => void requestSave()} disabled={saving || !sub}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Menyimpan…' : 'Simpan Format'}
          </button>
          <input ref={importRef} type="file" accept="application/json,.json" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ''; }} />
        </div>
      </div>

      {/* ---- Pemilih subkategori ---- */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3.5 shadow-sm">
        <div className="block w-full sm:w-auto sm:min-w-[320px]">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Subkategori (format laporan)</span>
          <div className="mt-1">
            <Dropdown value={sel} onChange={setSel} placeholder="Pilih subkategori…" groups={groups} disabled={!groups.length} />
          </div>
        </div>
        {sub ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1 font-semibold text-slate-600 dark:text-slate-300">slug: {sub.slug || '-'}</span>
            <span className={cn('rounded-lg px-2 py-1 font-semibold', fields.length ? 'bg-blue-500/10 text-blue-600 dark:text-blue-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500')}>
              {fields.length} kolom
            </span>
            <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1 font-semibold text-slate-600 dark:text-slate-300">
              versi {sub.format?.version || 1}{usage ? ` · ${usage.reports} laporan` : ''}
            </span>
            <span className={cn('rounded-lg px-2 py-1 font-semibold', (sub.format as any)?.whatsappTemplate ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500')}>
              {(sub.format as any)?.whatsappTemplate ? '✓ Template WA' : 'Tanpa template WA'}
            </span>
            <span className={cn('rounded-lg px-2 py-1 font-semibold', sub.active === false ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')}>
              {sub.active === false ? 'nonaktif' : 'aktif'}
            </span>
          </div>
        ) : (
          <p className="text-sm text-slate-500">Belum ada subkategori — buat dulu di menu <b>Kategori &amp; Folder</b>.</p>
        )}
      </div>

      {err ? (
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300 flex items-center gap-2">
          <span className="flex-1">{err}</span>
          <button type="button" onClick={() => setErr('')}><X className="h-4 w-4" /></button>
        </div>
      ) : null}
      {msg ? (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{msg}</div>
      ) : null}

      {confirming && usage ? <SaveFormatModal usage={usage} diff={diff} onCancel={() => setConfirming(false)} onSave={newSheet => void save(newSheet)} /> : null}

      {sub && (
        <div className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
          {/* ==================== KOLOM BUILDER ==================== */}
          <div className="space-y-4 min-w-0">
            {/* Daftar kolom */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                  <LayoutList className="h-4 w-4 text-blue-500" />
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Kolom Laporan ({fields.length})</h3>
                </div>
                <button type="button" onClick={() => setPaletteOpen(v => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-500 transition">
                  <Plus className="h-4 w-4" />Tambah Kolom
                </button>
              </div>

              {/* Palet tipe kolom */}
              {paletteOpen && (
                <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 p-3 sm:grid-cols-3">
                  <p className="col-span-full text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 px-1">Pilih tipe kontrol kolom:</p>
                  {FIELD_TYPE_META.map(m => {
                    const TIcon = m.icon;
                    return (
                      <button key={m.type} type="button" onClick={() => addField(m.type)} title={m.hint}
                        className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-left transition hover:border-blue-400 hover:shadow-sm">
                        <TIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
                        <span className="min-w-0">
                          <span className="block text-xs font-bold text-slate-700 dark:text-slate-200">{m.label}</span>
                          <span className="block text-[10px] leading-snug text-slate-500">{m.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setPaletteOpen(false)}
                    className="col-span-full mt-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                    <X className="h-3.5 w-3.5" />Tutup
                  </button>
                </div>
              )}

              {/* Kartu-kartu kolom */}
              <div className="space-y-3">
                {fields.map((f, i) => (
                  <FieldCard
                    key={f.id || `fld-${i}`}
                    field={f}
                    index={i + 1}
                    onPatch={patch => patchField(i, patch)}
                    onRemove={() => removeField(i)}
                    onDuplicate={() => duplicateField(i)}
                    onMoveUp={() => moveField(i, -1)}
                    onMoveDown={() => moveField(i, 1)}
                    onRekey={() => rekeyField(i)}
                    showAliases={Boolean(waTemplate.trim()) && !/\{\s*[\w.-]+\s*\}/.test(waTemplate)}
                    autoRole={ROLES.find(r => !f.role && roleField(fields, r.value) === f)?.label}
                    isFirst={i === 0}
                    isLast={i === fields.length - 1}
                    keyLocked={lockedIds.has(String(f.id))}
                  />
                ))}
                {!fields.length && (
                  <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-10 text-center text-sm text-slate-500">
                    <Sparkles className="mx-auto mb-3 h-7 w-7 text-slate-300 dark:text-slate-600" />
                    <p className="font-semibold">Belum ada kolom</p>
                    <p className="mt-1 max-w-xs mx-auto">Klik <b>Tambah Kolom</b> untuk menambahkan kolom pertama.</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ==================== PANEL KANAN ==================== */}
          <div className="space-y-4 min-w-0">
            {/* Tab selector */}
            <div className="flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              {([
                { key: 'preview', label: 'Pratinjau Form', icon: LayoutList },
                { key: 'template', label: 'Template Pesan', icon: WhatsAppIcon as any },
              ] as const).map(t => {
                const TIcon = t.icon;
                return (
                  <button key={t.key} type="button" onClick={() => setRightTab(t.key)}
                    className={cn('flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition', rightTab === t.key ? 'bg-blue-600 text-white' : 'bg-white dark:bg-[#0F172A] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800')}>
                    <TIcon className="h-3.5 w-3.5" />{t.label}
                  </button>
                );
              })}
            </div>

            {/* Pratinjau form */}
            {rightTab === 'preview' && (
              <FormPreview
                fields={fields}
                samples={samples}
                onSampleChange={(key, value) => setSamples(p => ({ ...p, [key]: value }))}
                waTemplate={waTemplate}
                subName={sub?.name}
                catName={cats.find(c => c.id === sub?.categoryId)?.name}
                showCompleteness={false}
              />
            )}

            {/* Template pesan (WA/teks) */}
            {rightTab === 'template' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 sm:p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                      <WhatsAppIcon className="h-4 w-4 text-emerald-500" />Template Pesan (WhatsApp)
                    </span>
                    <button type="button" onClick={buildTemplate}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/20 transition">
                      <Sparkles className="h-3.5 w-3.5" />Susun dari kolom
                    </button>
                  </div>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {fields.map(f => (
                      <button key={`tok-${f.key}`} type="button" onClick={() => insertTemplateToken(`{${f.key}}`)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-slate-500 hover:border-emerald-400 hover:text-emerald-600 transition">
                        {`{${f.key}}`}
                      </button>
                    ))}
                    {(['reportId', 'jumlahFoto', 'folderUrl', 'tanggalSubmit'] as const).map(k => (
                      <button key={k} type="button" onClick={() => insertTemplateToken(`{${k}}`)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 font-mono text-[11px] text-violet-500 hover:border-violet-400 hover:bg-violet-500/5 transition">
                        {`{${k}}`}
                      </button>
                    ))}
                  </div>
                  <textarea
                    ref={waTextareaRef}
                    value={waTemplate}
                    onChange={e => setMainTemplate(e.target.value)}
                    rows={14}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 px-3 py-2.5 font-mono text-xs custom-scrollbar focus:border-blue-500 focus:outline-none transition"
                    placeholder={'*JUDUL LAPORAN*\n\n*Label kolom:* {key_kolom}'}
                  />
                  {validation.warnings.map(w => (
                    <p key={w} className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">{w}</p>
                  ))}

                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
