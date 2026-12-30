/**
 * Format & Parser — perancang formulir laporan bergaya Google Form.
 *
 * Fitur utama:
 *   - Tambah kolom dengan tipe beragam (teks, paragraf, angka, tanggal, jam,
 *     tanggal+jam, dropdown, radio, checklist, lokasi peta, foto, file)
 *   - Urutan drag (naik/turun), duplikat, hapus
 *   - Detail tiap kolom: key, nama lain di template
 *   - Pratinjau form langsung dengan kontrol nyata (FormPreview)
 *   - Template teks laporan & template WhatsApp berbasis token {key}
 *   - Rakit template dari kolom
 *   - Ekspor/Impor JSON
 *   - Validasi lengkap sebelum simpan
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Save, Plus, Trash2, Copy, ArrowUp, ArrowDown, Loader2, RefreshCw,
  Sparkles, Download, Upload, LayoutList, ChevronDown, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useSearchParams } from 'react-router-dom';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import { Dropdown, Switch, useDialog } from '@/components/ui';
import { FormPreview, MessagePreview, type SampleMap } from '@/components/form/FormPreview';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory, FormatField, FormatFieldType } from '@/types';
import {
  FIELD_TYPE_META,
  createField,
  defaultWaTemplate,
  metaOf,
  splitFormatList,
  uniqueKey,
  validateFormat,
  defaultOptions,
  parseFormatImport,
  serializeFormatField,
} from '@/features/format/lib/builder';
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
  /** Nama lain hanya berguna bila template memakai label tanpa token. */
  showAliases?: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** Key sudah dipakai laporan tersimpan, jadi tidak boleh diganti. */
  keyLocked?: boolean;
  disabled?: boolean;
}

const OPTION_HINT: Partial<Record<FormatFieldType, string>> = {
  select: 'Petugas memilih satu dari dropdown.',
  radio: 'Petugas memilih satu dari tombol pilihan.',
  checklist: 'Petugas bisa mencentang beberapa pilihan.',
  table: 'Petugas mengisi baris sebanyak yang diperlukan.',
};

const TYPE_OPTIONS = FIELD_TYPE_META.map(m => ({ value: m.type, label: m.label, icon: <m.icon className="h-4 w-4 shrink-0 opacity-70" /> }));

const INPUT = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60 transition';
const ICON_BUTTON = 'grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 disabled:pointer-events-none disabled:opacity-30 transition';

function FieldCard({
  field, index,
  onPatch, onRemove, onDuplicate, onMoveUp, onMoveDown, onRekey, showAliases,
  isFirst, isLast, keyLocked, disabled,
}: FieldCardProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const type = field.type || 'text';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm transition focus-within:border-blue-400 dark:focus-within:border-blue-500/60">
      <div className="space-y-3 p-3 sm:p-4">
        {/* Label dan jenis kolom */}
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold tabular-nums text-slate-500">{index}</span>
          <input
            value={field.label}
            onChange={e => onPatch({ label: e.target.value })}
            disabled={disabled}
            aria-label={`Label kolom ${index}`}
            placeholder="Label kolom (pertanyaan untuk petugas)"
            className={cn(INPUT, 'h-[42px] min-w-0 flex-1 text-sm font-semibold')}
          />
          <Dropdown
            className="w-full shrink-0 sm:w-48"
            value={type}
            onChange={v => onPatch({
              type: v as FormatFieldType,
              // Pilihan dan nama kolom tabel berbeda makna, jadi tidak dibawa saat berganti jenis.
              options: field.options?.length && metaOf(v).needsOptions && (v === 'table') === (type === 'table')
                ? field.options
                : defaultOptions(v),
            })}
            options={TYPE_OPTIONS}
            disabled={disabled}
          />
        </div>

        {/* Opsi (selalu tampil untuk tipe pilihan) */}
        {metaOf(type).needsOptions && (
          <label className="block sm:pl-10">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {type === 'table' ? 'Nama kolom tabel' : 'Pilihan'} <span className="font-normal text-slate-400">(satu per baris)</span>
            </span>
            <textarea
              rows={Math.min(10, Math.max(3, (field.options || []).length))}
              value={(field.options || []).join('\n')}
              onChange={e => onPatch({ options: e.target.value.split('\n') })}
              onBlur={e => onPatch({ options: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })}
              disabled={disabled}
              placeholder={type === 'table' ? 'Nama barang\nJumlah\nKondisi' : 'Baik\nCukup\nPerlu perbaikan'}
              className={cn(INPUT, 'mt-1.5 resize-y py-2 text-sm leading-relaxed custom-scrollbar')}
            />
            <span className="mt-1 block text-xs text-slate-500">{OPTION_HINT[type]}</span>
          </label>
        )}

        {detailOpen && (
          <div className="grid gap-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 p-3 sm:ml-10 sm:grid-cols-2">
            <label className="block min-w-0">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Key token</span>
              <span className="mt-1.5 flex gap-1.5">
                <input
                  value={field.key}
                  onChange={e => onPatch({ key: e.target.value })}
                  disabled={disabled || keyLocked}
                  placeholder="key"
                  className={cn(INPUT, 'h-9 min-w-0 font-mono text-xs')}
                />
                <button type="button" onClick={onRekey} disabled={disabled || keyLocked} title="Buat ulang key dari label" aria-label="Buat ulang key dari label" className={ICON_BUTTON}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </span>
              <span className="mt-1 block text-xs text-slate-500">
                {keyLocked ? 'Dikunci karena sudah dipakai laporan. Label tetap bebas diganti.' : `Dipakai di template sebagai {${field.key}}.`}
              </span>
            </label>
            {showAliases && (
              <label className="block min-w-0">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Nama lain di template</span>
                <input
                  key={(field.aliases || []).join('|')}
                  defaultValue={(field.aliases || []).join(', ')}
                  onBlur={e => onPatch({ aliases: splitFormatList(e.target.value) })}
                  disabled={disabled}
                  placeholder="Pisahkan dengan koma"
                  className={cn(INPUT, 'mt-1.5 h-9 text-xs')}
                />
                <span className="mt-1 block text-xs text-slate-500">Hanya dipakai bila template memakai label tanpa token.</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Bilah aksi */}
      <div className="flex items-center gap-1 border-t border-slate-100 dark:border-slate-800 px-3 py-1.5 sm:px-4">
        <button type="button" onClick={() => setDetailOpen(v => !v)} aria-expanded={detailOpen}
          className="-ml-1.5 inline-flex h-9 min-w-0 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 transition">
          Detail<ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', detailOpen && 'rotate-180')} />
        </button>
        <Switch
          className="ml-auto mr-1 sm:mr-2"
          checked={!!field.required}
          onChange={v => onPatch({ required: v })}
          label={<span className="text-xs">Wajib</span>}
          size="sm"
          disabled={disabled}
        />
        <button type="button" onClick={onMoveUp} disabled={isFirst || disabled} title="Naik" aria-label="Naikkan kolom" className={ICON_BUTTON}><ArrowUp className="h-4 w-4" /></button>
        <button type="button" onClick={onMoveDown} disabled={isLast || disabled} title="Turun" aria-label="Turunkan kolom" className={ICON_BUTTON}><ArrowDown className="h-4 w-4" /></button>
        <button type="button" onClick={onDuplicate} disabled={disabled} title="Duplikat kolom" aria-label="Duplikat kolom" className={ICON_BUTTON}><Copy className="h-4 w-4" /></button>
        <button type="button" onClick={onRemove} disabled={disabled} title="Hapus kolom" aria-label="Hapus kolom" className={cn(ICON_BUTTON, 'hover:bg-rose-500/10 hover:text-rose-500 dark:hover:bg-rose-500/10 dark:hover:text-rose-400')}><Trash2 className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Halaman utama                                                               */
/* -------------------------------------------------------------------------- */

/** Token data laporan yang tersedia di setiap template, di luar kolom buatan admin. */
const REPORT_TOKENS = [
  { key: 'reportId', title: 'ID laporan' },
  { key: 'jumlahFoto', title: 'Jumlah foto' },
  { key: 'folderUrl', title: 'Tautan folder Drive' },
  { key: 'tanggalSubmit', title: 'Waktu laporan dikirim' },
];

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

  /* ---------------------------------------------------------------- operasi kolom */

  const addField = (type: FormatFieldType) => {
    setFields(prev => [...prev, createField(type, prev.map(f => f.key), prev.length + 1)]);
    setPaletteOpen(false);
    setRightTab('preview');
  };

  const patchField = (i: number, patch: Partial<FormatField>) =>
    setFields(prev => prev.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));

  const removeField = (i: number) => setFields(prev => prev.filter((_, idx) => idx !== i));

  const duplicateField = (i: number) => {
    setFields(prev => {
      const src = prev[i];
      const copy: FormatField = {
        ...src,
        id: `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        key: uniqueKey(`${src.label}_salinan`, prev.map(f => f.key)),
        label: `${src.label} (salinan)`,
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
    <div className="space-y-4">
      <h2 className="sr-only">Format &amp; Parser Laporan</h2>
      {/* ---- Bilah atas ---- */}
      {/* Pembungkus sewarna kanvas menutup kartu yang lewat di belakang bilah saat digulir. */}
      <div className="z-20 bg-[var(--app-canvas)] xl:sticky xl:-top-6 xl:-mt-6 xl:pt-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-3 shadow-sm">
        <Dropdown className="w-full sm:w-72" value={sel} onChange={setSel} placeholder="Pilih subkategori…" groups={groups} disabled={!groups.length} />
        {sub ? (
          <p className="text-xs text-slate-500">
            {fields.length} kolom · versi {sub.format?.version || 1}{usage ? ` · ${usage.reports} laporan` : ''}
            {sub.active === false ? <span className="font-semibold text-amber-600 dark:text-amber-400"> · nonaktif</span> : null}
          </p>
        ) : (
          <p className="text-sm text-slate-500">Belum ada subkategori. Buat dulu di menu <b>Kategori &amp; Folder</b>.</p>
        )}
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <button type="button" onClick={() => void load(false)} disabled={refreshing} aria-label="Muat ulang" title="Muat ulang"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50">
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          </button>
          <button type="button" onClick={() => importRef.current?.click()} title="Impor format dari JSON"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50">
            <Upload className="h-4 w-4" />Impor
          </button>
          <button type="button" onClick={exportJson} disabled={!sub} title="Ekspor format ke JSON"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50">
            <Download className="h-4 w-4" />Ekspor
          </button>
          <button type="button" onClick={() => void requestSave()} disabled={saving || !sub}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-50 sm:flex-none">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Menyimpan…' : 'Simpan Format'}
          </button>
          <input ref={importRef} type="file" accept="application/json,.json" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ''; }} />
        </div>
      </div>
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
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]">
          {/* ==================== KOLOM BUILDER ==================== */}
          <div className="min-w-0 space-y-3">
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
                isFirst={i === 0}
                isLast={i === fields.length - 1}
                keyLocked={lockedIds.has(String(f.id))}
              />
            ))}

            {/* Palet jenis kolom; kolom baru masuk di urutan terakhir, tepat di atas tombol ini. */}
            {paletteOpen ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-3 shadow-sm sm:p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Pilih jenis kolom</p>
                  <button type="button" onClick={() => setPaletteOpen(false)} aria-label="Tutup" className={ICON_BUTTON}><X className="h-4 w-4" /></button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {FIELD_TYPE_META.map(m => (
                    <button key={m.type} type="button" onClick={() => addField(m.type)}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-left transition hover:border-blue-400 hover:bg-blue-500/5">
                      <m.icon className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">{m.label}</span>
                        <span className="block text-xs leading-snug text-slate-500">{m.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setPaletteOpen(true)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-4 text-sm font-semibold text-blue-600 dark:text-blue-400 transition hover:border-blue-400 hover:bg-blue-500/5">
                <Plus className="h-4 w-4" />{fields.length ? 'Tambah Kolom' : 'Tambah Kolom pertama'}
              </button>
            )}
          </div>

          {/* ==================== PANEL KANAN ==================== */}
          <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm xl:sticky xl:top-20 xl:flex xl:max-h-[calc(100dvh-13.5rem)] xl:flex-col">
            <div role="tablist" className="flex shrink-0 gap-1 border-b border-slate-100 dark:border-slate-800 p-2">
              {([
                { key: 'preview', label: 'Pratinjau Form', icon: LayoutList },
                { key: 'template', label: 'Template Pesan', icon: WhatsAppIcon as any },
              ] as const).map(t => {
                const TIcon = t.icon;
                return (
                  <button key={t.key} type="button" role="tab" aria-selected={rightTab === t.key} onClick={() => setRightTab(t.key)}
                    className={cn('inline-flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition', rightTab === t.key ? 'bg-blue-500/10 text-blue-600 dark:text-blue-300' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800')}>
                    <TIcon className="h-4 w-4" />{t.label}
                  </button>
                );
              })}
            </div>

            <div className="min-h-0 p-4 custom-scrollbar sm:p-5 xl:overflow-y-auto">
              {rightTab === 'preview' ? (
                <FormPreview
                  fields={fields}
                  samples={samples}
                  onSampleChange={(key, value) => setSamples(p => ({ ...p, [key]: value }))}
                />
              ) : (
                <div className="space-y-5">
                  <div>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-500">Klik token untuk menyisipkannya di posisi kursor.</p>
                      <button type="button" onClick={buildTemplate}
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
                        <Sparkles className="h-3.5 w-3.5" />Susun dari kolom
                      </button>
                    </div>
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {[...fields.map(f => ({ key: f.key, title: f.label })), ...REPORT_TOKENS].map(t => (
                        <button key={`tok-${t.key}`} type="button" title={t.title} onClick={() => insertTemplateToken(`{${t.key}}`)}
                          className="max-w-full truncate rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-1 font-mono text-[11px] text-slate-600 dark:text-slate-300 hover:bg-blue-500/10 hover:text-blue-600 dark:hover:text-blue-300 transition">
                          {`{${t.key}}`}
                        </button>
                      ))}
                    </div>
                    <textarea
                      ref={waTextareaRef}
                      value={waTemplate}
                      onChange={e => setMainTemplate(e.target.value)}
                      rows={14}
                      aria-label="Template pesan"
                      className={cn(INPUT, 'resize-y py-2.5 font-mono text-xs leading-relaxed custom-scrollbar')}
                      placeholder={'*JUDUL LAPORAN*\n\n*Label kolom:* {key_kolom}'}
                    />
                    {validation.warnings.map(w => (
                      <p key={w} className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">{w}</p>
                    ))}
                  </div>
                  <MessagePreview
                    fields={fields}
                    samples={samples}
                    waTemplate={waTemplate}
                    subName={sub?.name}
                    catName={cats.find(c => c.id === sub?.categoryId)?.name}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
