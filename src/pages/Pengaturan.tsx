import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  UserRound, KeyRound, Save, Shield, CheckCircle2, AlertCircle, Eye, EyeOff, Printer, Download,
  Smartphone, Share, Link2, Loader2, XCircle, Pencil, FileSignature, PenLine, Building2, Maximize2, Info, MapPinned,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Dropdown, Modal, Switch, useDialog } from '@/components/ui';
import { useInstallPrompt } from '@/lib/useInstallPrompt';
import {
  DEFAULT_PRINT_SETTINGS, KOP_BUILTIN_LOGOS, mergePrintSettings, normalizeKopLogoValue,
  resolveKopLogoSrc, type PrintSettings, type TTDSettings, type TtdLayout,
} from '@/lib/printSettings';
import { buildBeritaAcara, buildRekap, type PrintOptions } from '@/lib/cetak';
import { PrintPreviewModal, type PrintDoc } from '@/components/PrintPreviewModal';
import { PrintPaperPreview } from '@/components/PrintPaperPreview';
import type { ReportCategory } from '@/types';
import { cn } from '@/lib/cn';
import { PemetaanSettingsPanel } from '@/pemetaan/components/settings/PemetaanSettingsPanel';

type Tab = 'profil' | 'cetak' | 'pemetaan';
type PreviewKind = 'beritaAcara' | 'rekap';

const PREVIEW_FIELDS = [
  { key: 'tanggal', label: 'Hari / Tanggal', type: 'date' },
  { key: 'waktu', label: 'Waktu Kejadian', type: 'time' },
  { key: 'lokasi', label: 'Lokasi Kejadian', type: 'location' },
  { key: 'pelapor', label: 'Pelapor / Petugas', type: 'text' },
  { key: 'kronologi', label: 'Kronologi', type: 'multiline' },
  { key: 'tindakan', label: 'Tindakan / Penanganan', type: 'multiline' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
];

function samplePhotoDataUri(title: string, from: string, to: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="960" height="640" fill="url(#g)"/><rect x="38" y="38" width="884" height="564" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="4" stroke-dasharray="14 10"/><text x="480" y="330" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="54" font-weight="700" fill="#ffffff">${title}</text><text x="480" y="392" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="28" fill="rgba(255,255,255,.85)">Pratinjau Dokumentasi</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const PREVIEW_ITEMS = [
  {
    id: 'preview-1',
    reportId: 'SR-2026-0001',
    waktuSubmit: '15 Desember 2026, 09.15 WIB',
    tanggal: '15 Desember 2026',
    lokasi: 'Jl. Aloon-Aloon Utara No. 1, Ponorogo',
    pelapor: 'Budi Santoso',
    status: 'TERSIMPAN',
    jumlahFoto: 2,
    lat: -7.8651,
    lng: 111.4621,
    categoryName: 'Damkar',
    subName: 'Kebakaran',
    dynamicValues: {
      tanggal: '15 Desember 2026',
      waktu: '09.15 WIB',
      lokasi: 'Jl. Aloon-Aloon Utara No. 1, Ponorogo',
      pelapor: 'Budi Santoso',
      kronologi: 'Laporan kejadian untuk contoh pratinjau dokumen.',
      tindakan: 'Petugas melakukan pengecekan dan penanganan di lokasi.',
      keterangan: 'Kondisi lapangan aman dan terkendali.',
    },
    photos: [
      { previewSrc: samplePhotoDataUri('FOTO LAPANGAN 1', '#0f766e', '#0f172a'), namaFile: 'DSC_0012.jpg', meta: { datetime: '15 Des 2026 · 09.10 WIB' } },
      { previewSrc: samplePhotoDataUri('FOTO LAPANGAN 2', '#1d4ed8', '#0f172a'), namaFile: 'DSC_0015.jpg', meta: { datetime: '15 Des 2026 · 09.18 WIB' } },
    ],
  },
  {
    id: 'preview-2',
    reportId: 'SR-2026-0002',
    waktuSubmit: '16 Desember 2026, 13.40 WIB',
    tanggal: '16 Desember 2026',
    lokasi: 'Kelurahan Keniten, Ponorogo',
    pelapor: 'Siti Aminah',
    status: 'TERSIMPAN',
    jumlahFoto: 1,
    lat: -7.8712,
    lng: 111.4688,
    categoryName: 'Damkar',
    subName: 'Non-Kebakaran',
    dynamicValues: {
      tanggal: '16 Desember 2026',
      waktu: '13.40 WIB',
      lokasi: 'Kelurahan Keniten, Ponorogo',
      pelapor: 'Siti Aminah',
      kronologi: 'Laporan kejadian untuk contoh pratinjau dokumen.',
      tindakan: 'Petugas melakukan pengecekan dan penanganan di lokasi.',
      keterangan: 'Tidak ada kendala.',
    },
    photos: [
      { previewSrc: samplePhotoDataUri('FOTO LAPANGAN', '#7c3aed', '#0f172a'), namaFile: 'DSC_0021.jpg', meta: { datetime: '16 Des 2026 · 13.35 WIB' } },
    ],
  },
];

function buildPreviewDoc(
  kind: PreviewKind,
  settings: PrintSettings,
  scope: { categoryName?: string },
  opt?: PrintOptions,
): PrintDoc {
  if (kind === 'beritaAcara') {
    return buildBeritaAcara(PREVIEW_ITEMS[0], {
      catName: scope.categoryName || 'Kategori Laporan',
      subName: 'Contoh Subkategori',
      fields: PREVIEW_FIELDS,
      getValue: (it: any, key: string) => String(it?.dynamicValues?.[key] ?? it?.[key] ?? ''),
      date: '15 Desember 2026',
    }, settings, { paper: 'A4', orientation: 'portrait', ...(opt || {}) });
  }
  return buildRekap(PREVIEW_ITEMS, {
    catName: scope.categoryName || 'Semua kategori',
    subName: 'Semua subkategori',
    start: '2026-12-01',
    end: '2026-12-29',
    scope: scope.categoryName ? `Kategori ${scope.categoryName}` : 'Global — seluruh kategori',
    showCategory: !scope.categoryName,
    fields: [
      { key: 'tanggal', label: 'Tanggal' },
      { key: 'lokasi', label: 'Lokasi' },
      { key: 'pelapor', label: 'Pelapor / Petugas' },
    ],
    getValue: (it: any, key: string) => String(it?.dynamicValues?.[key] ?? it?.[key] ?? ''),
    catNameFor: (it: any) => String(it?.categoryName || scope.categoryName || 'Kategori Laporan'),
    subNameFor: (it: any) => String(it?.subName || 'Subkategori Laporan'),
  }, settings, { paper: 'A4', orientation: 'landscape', ...(opt || {}) });
}

function Card({ children, className='' }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm', className)}>{children}</div>;
}
function CardHead({ title, desc }: { title: string; desc?: string }) {
  return <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 ws-hd rounded-t-[15px]"><div className="font-bold text-slate-800 dark:text-slate-100">{title}</div>{desc && <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">{desc}</div>}</div>;
}
function Notice({ ok, text }: { ok: boolean; text: string }) {
  if (!text) return null;
  return <div className={cn('rounded-xl border px-4 py-3 text-sm flex items-start gap-2', ok ? 'border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300')}>{ok?<CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0"/>:<AlertCircle className="w-4 h-4 mt-0.5 shrink-0"/>}<span>{text}</span></div>;
}
function InfoNote({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/40 bg-blue-50/70 dark:bg-blue-500/10 px-3.5 py-3 text-xs leading-relaxed text-blue-800 dark:text-blue-200 flex items-start gap-2"><Info className="w-4 h-4 mt-0.5 shrink-0 opacity-70" /><span>{children}</span></div>;
}
function Inp({ label, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block min-w-0"><span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{label}</span><input {...rest} className={cn('mt-1.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition disabled:opacity-60', rest.className)} /></label>;
}

function SignSettingsCard({ title, desc, value, onChange, fixedRightOnly = false }: {
  title: string;
  desc: string;
  value: TTDSettings;
  onChange: <K extends keyof TTDSettings>(key: K, val: TTDSettings[K]) => void;
  /** Berita Acara selalu satu penandatangan di sisi kanan. */
  fixedRightOnly?: boolean;
}) {
  const both = !fixedRightOnly && value.layout === 'kanan-kiri';
  const layouts: Array<{ value: TtdLayout; label: string }> = [
    { value: 'kanan', label: 'Kanan saja' },
    { value: 'kanan-kiri', label: 'Kanan & Kiri' },
  ];
  return (
    <Card>
      <CardHead title={title} desc={desc} />
      <div className="p-4 sm:p-5 space-y-4">
        {!fixedRightOnly && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Susunan Blok Tanda Tangan</div>
            <div className="mt-1.5 inline-flex w-full sm:w-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-1 gap-1">
              {layouts.map((opt) => (
                <button key={opt.value} type="button" onClick={() => onChange('layout', opt.value)}
                  className={cn(
                    'flex-1 sm:flex-none rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                    value.layout === opt.value
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800',
                  )}>
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">Pilih “Kanan saja” bila hanya satu penandatangan, atau “Kanan & Kiri” bila ada dua pihak.</p>
          </div>
        )}

        <div className={cn('grid gap-4', both && 'sm:grid-cols-2')}>
          {both && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/20 p-3.5 sm:p-4 space-y-3 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500"><PenLine className="w-3.5 h-3.5" />Penandatangan Kiri</div>
              <Inp label="Jabatan / Label" value={value.kiriJabatan} onChange={e => onChange('kiriJabatan', e.target.value)} placeholder="Contoh: Yang Melaporkan," />
              <Inp label="Nama" value={value.kiriNama} onChange={e => onChange('kiriNama', e.target.value)} placeholder="Nama penandatangan (opsional)" />
              <Inp label="NIP" value={value.kiriNip} onChange={e => onChange('kiriNip', e.target.value)} placeholder="Nomor Induk Pegawai (opsional)" />
            </div>
          )}
          <div className={cn('rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/20 p-3.5 sm:p-4 space-y-3 min-w-0', !both && 'sm:max-w-md')}>
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500"><PenLine className="w-3.5 h-3.5" />{fixedRightOnly ? 'Penandatangan' : 'Penandatangan Kanan'}</div>
            <Inp label="Kota" value={value.kananKota} onChange={e => onChange('kananKota', e.target.value)} placeholder="Contoh: Ponorogo," />
            <Inp label="Jabatan" value={value.kananJabatan} onChange={e => onChange('kananJabatan', e.target.value)} placeholder="Contoh: Kepala Dinas..." />
            <Inp label="Nama" value={value.kananNama} onChange={e => onChange('kananNama', e.target.value)} placeholder="Nama pejabat/petugas (opsional)" />
            <Inp label="NIP" value={value.kananNip} onChange={e => onChange('kananNip', e.target.value)} placeholder="Nomor Induk Pegawai (opsional)" />
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function Pengaturan() {
  const { user, token, isSuper, refresh } = useAuth();
  const dialog = useDialog();
  const pwa = useInstallPrompt();
  const navigate = useNavigate();
  const params = useParams();
  const rawTab = String(params.tab || sessionStorage.getItem('sadewa-admin:pengaturan:tab') || 'profil');
  const tab: Tab = (rawTab === 'cetak' || rawTab === 'profil' || rawTab === 'pemetaan') ? (rawTab as Tab) : 'profil';
  const setTab = (next: Tab) => {
    try { sessionStorage.setItem('sadewa-admin:pengaturan:tab', next); } catch {}
    navigate(next === 'profil' ? '/pengaturan/profil' : `/pengaturan/${next}`, { replace: true });
  };
  const [displayName, setDisplayName] = useState((user as any)?.displayName || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ok:boolean;text:string}|null>(null);

  // password
  const [pwOpen, setPwOpen] = useState(false);
  const [cur, setCur] = useState(''); const [npw, setNpw] = useState(''); const [rep, setRep] = useState('');
  const [show, setShow] = useState({c:false,n:false,r:false});
  const [pmsg, setPmsg] = useState<{ok:boolean;text:string}|null>(null);
  const [pbusy, setPbusy] = useState(false);

  // edit profil modal
  const [profileOpen, setProfileOpen] = useState(false);

  // cetak
  const [ps, setPs] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [cmsg, setCmsg] = useState<{ok:boolean;text:string}|null>(null);
  const [cbusy, setCbusy] = useState(false);
  const [printLoading, setPrintLoading] = useState(true);
  const [printLoadError, setPrintLoadError] = useState('');
  const [printRetry, setPrintRetry] = useState(0);
  const [printCats, setPrintCats] = useState<ReportCategory[]>([]);
  const [printCatsLoading, setPrintCatsLoading] = useState(true);
  const [printScope, setPrintScope] = useState('');
  const [printInherited, setPrintInherited] = useState(false);
  const [previewKind, setPreviewKind] = useState<PreviewKind>('beritaAcara');
  const [previewFull, setPreviewFull] = useState(false);

  useEffect(()=>{ setDisplayName((user as any)?.displayName || user?.username || ''); }, [user]);

  useEffect(() => {
    let active = true;
    setPrintCatsLoading(true);
    (async () => {
      try {
        const r = await api<{ success: true; categories: ReportCategory[] }>('/api/admin/categories', { headers: authHeaders(token), fresh: true } as any);
        if (!active) return;
        const list = r.categories || [];
        setPrintCats(list);
        if (!isSuper) {
          setPrintScope(prev => (prev && list.some(c => c.id === prev)) ? prev : (list[0]?.id || ''));
        }
      } catch {
        if (active) setPrintCats([]);
      } finally {
        if (active) setPrintCatsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token, isSuper]);

  useEffect(() => {
    let active = true;
    if (!isSuper && printCatsLoading) return;
    if (!isSuper && !printScope) {
      setPrintLoading(false);
      setPrintInherited(false);
      setPs(mergePrintSettings(DEFAULT_PRINT_SETTINGS));
      return;
    }
    setPrintLoading(true);
    setPrintLoadError('');
    (async()=>{
      try {
        const qs = printScope ? `?categoryId=${encodeURIComponent(printScope)}` : '';
        const r = await api<any>(`/api/admin/print-settings${qs}`, { headers: authHeaders(token), fresh: true });
        if (!r?.settings) throw new Error('Data pengaturan cetak tidak ditemukan.');
        if (active) {
          setPs(mergePrintSettings(r.settings));
          setPrintInherited(Boolean(r.inherited));
        }
      } catch (e: any) {
        if (active) {
          setPrintLoadError(e.message || 'Gagal memuat pengaturan cetak.');
          setPrintInherited(false);
        }
      } finally {
        if (active) setPrintLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token, printRetry, printScope, isSuper, printCatsLoading]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      await api('/api/auth/me', { method:'PUT', headers: authHeaders(token), body: JSON.stringify({ displayName }) });
      try { await refresh(); } catch {}
      setMsg({ok:true,text:'Profil berhasil diperbarui.'}); dialog.toast('Profil diperbarui.', 'success');
      setProfileOpen(false);
    } catch(e:any){ setMsg({ok:false,text:e.message||'Gagal memperbarui profil.'}); }
    finally { setBusy(false); }
  };

  const openProfileEdit = () => { setMsg(null); setDisplayName((user as any)?.displayName || user?.username || ''); setProfileOpen(true); };
  const openPw = () => { setPmsg(null); setCur(''); setNpw(''); setRep(''); setShow({c:false,n:false,r:false}); setPwOpen(true); };
  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault(); setPmsg(null);
    if (!cur || !npw) return setPmsg({ok:false,text:'Password saat ini dan password baru wajib diisi.'});
    if (npw.length < 8) return setPmsg({ok:false,text:'Password baru minimal 8 karakter dan memuat huruf serta angka.'});
    if (!/[A-Za-z]/.test(npw) || !/[0-9]/.test(npw)) return setPmsg({ok:false,text:'Password baru minimal 8 karakter dan memuat huruf serta angka.'});
    if (npw !== rep) return setPmsg({ok:false,text:'Konfirmasi password tidak cocok.'});
    if (cur === npw) return setPmsg({ok:false,text:'Password baru harus berbeda dari password lama.'});
    setPbusy(true);
    try {
      await api('/api/auth/change-password', { method:'POST', headers: authHeaders(token), body: JSON.stringify({ currentPassword: cur, newPassword: npw }) });
      dialog.toast('Password diperbarui.', 'success');
      setCur(''); setNpw(''); setRep(''); setPwOpen(false);
    } catch(e:any){ setPmsg({ok:false,text:e.message||'Gagal mengubah password.'}); }
    finally { setPbusy(false); }
  };

  const applyLogo = (side: 'left'|'right', raw: string) => {
    const value = normalizeKopLogoValue(raw);
    setPs(p => ({ ...p, kop: { ...p.kop, [side === 'left' ? 'logoLeftUrl' : 'logoRightUrl']: value } }));
  };

  const canEditScope = printScope ? (isSuper || Boolean(user?.categoryScopes?.includes(printScope))) : isSuper;
  const selectedScopeName = printScope ? (printCats.find(c => c.id === printScope)?.name || 'Kategori') : 'Global';

  const savePrint = async (e: React.FormEvent) => {
    e.preventDefault(); setCmsg(null);
    if (!canEditScope) {
      setCmsg({ ok:false, text: printScope ? 'Akun Anda tidak memiliki akses untuk mengubah pengaturan kategori ini.' : 'Pengaturan global hanya dapat diubah oleh superadmin.' });
      return;
    }
    if (printLoading) { setCmsg({ok:false,text:'Tunggu hingga pengaturan selesai dimuat.'}); return; }
    if (printLoadError) { setCmsg({ok:false,text:'Pengaturan belum berhasil dimuat dari server. Tekan "Muat ulang pengaturan", lalu simpan lagi.'}); return; }
    setCbusy(true);
    try {
      const snapshot = mergePrintSettings(ps);
      const qs = printScope ? `?categoryId=${encodeURIComponent(printScope)}` : '';
      const r = await api<any>(`/api/admin/print-settings${qs}`, { method:'PUT', headers: authHeaders(token), body: JSON.stringify(snapshot) });
      let final: PrintSettings = mergePrintSettings(r?.settings || snapshot);
      let inherited = false;
      try {
        const verified = await api<any>(`/api/admin/print-settings${qs}`, { headers: authHeaders(token), fresh: true });
        if (verified?.settings) {
          const fromServer = mergePrintSettings(verified.settings);
          final = {
            ...fromServer,
            kop: {
              ...fromServer.kop,
              logoLeftUrl: fromServer.kop.logoLeftUrl || snapshot.kop.logoLeftUrl,
              logoRightUrl: fromServer.kop.logoRightUrl || snapshot.kop.logoRightUrl,
            },
          };
          inherited = Boolean(verified.inherited);
        } else if (r?.settings) {
          final = {
            ...final,
            kop: {
              ...final.kop,
              logoLeftUrl: final.kop.logoLeftUrl || snapshot.kop.logoLeftUrl,
              logoRightUrl: final.kop.logoRightUrl || snapshot.kop.logoRightUrl,
            },
          };
        }
      } catch { /* verifikasi opsional — tetap pakai data respons/snapshot */ }
      setPs(final);
      setPrintInherited(inherited);
      const text = printScope
        ? `Pengaturan kop & surat kategori ${selectedScopeName} berhasil disimpan.`
        : 'Pengaturan kop & surat global berhasil disimpan.';
      setCmsg({ok:true,text: text + ' Pengaturan dipakai saat cetak Rekap dan Berita Acara.'});
      dialog.toast(text, 'success');
    } catch(e:any){
      const msg = e?.status === 403 ? 'Gagal menyimpan: akses ditolak untuk cakupan pengaturan ini.' : (e?.message || 'Gagal menyimpan pengaturan cetak. Pastikan API admin aktif dan dapat diakses.');
      setCmsg({ok:false,text: msg});
    }
    finally { setCbusy(false); }
  };

  const setKop = (k: keyof PrintSettings['kop'], v: any) => setPs(p => ({ ...p, kop: { ...p.kop, [k]: v } }));
  const setSign = <K extends keyof TTDSettings>(kind: 'beritaAcara'|'rekap', k: K, v: TTDSettings[K]) => setPs(p => {
    const nextSign = { ...p.tandaTangan[kind], [k]: v } as TTDSettings;
    return { ...p, tandaTangan: { ...p.tandaTangan, [kind]: nextSign } };
  });

  const scopeOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    if (isSuper) opts.push({ value: '', label: 'Global — Rekap gabungan semua kategori' });
    for (const c of printCats) opts.push({ value: c.id, label: c.name });
    return opts;
  }, [isSuper, printCats]);

  const previewScope = useMemo(() => {
    const cat = printCats.find(c => c.id === printScope);
    return { categoryName: cat?.name };
  }, [printCats, printScope]);

  const previewDoc = useMemo(() => buildPreviewDoc(previewKind, ps, previewScope), [previewKind, ps, previewScope]);

  const tabs: {id:Tab; label:string; icon:any}[] = [
    { id:'profil', label:'Profil & Akun', icon: UserRound },
    { id:'cetak', label:'Format Cetak & Surat', icon: Printer },
    { id:'pemetaan', label:'Pemetaan Kerawanan', icon: MapPinned },
  ];

  const roleLabel = isSuper ? 'Superadmin' : `Admin${(user?.categoryScopes || []).length ? ` · ${(user?.categoryScopes || []).length} kategori` : ''}`;
  const fieldsetDisabled = printLoading || !!printLoadError || cbusy || !canEditScope;

  return (
    <div className="space-y-5">


      {pwa.show ? (
        <Card className="overflow-hidden">
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-11 h-11 rounded-2xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-slate-800 dark:text-slate-100 text-sm">Pasang SADEWA Admin</div>
              {pwa.isiOS && !pwa.canPrompt ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Di iPhone/iPad: ketuk <Share className="inline w-3 h-3 -translate-y-px" /> <b>Bagikan</b>, lalu pilih <b>Tambah ke Layar Utama</b>.
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Akses cepat dari layar utama sebagai aplikasi. Ringan dan siap dipakai saat sinyal lemah.
                </div>
              )}
            </div>
            {pwa.canPrompt ? (
              <button type="button" onClick={() => void pwa.install()} disabled={pwa.installing}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-semibold px-4 py-2.5 text-sm shadow-sm shrink-0">
                <Download className="w-4 h-4" />{pwa.installing ? 'Memasang…' : 'Pasang Aplikasi'}
              </button>
            ) : null}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {tabs.map((t, idx)=>{ const I=t.icon; const on=tab===t.id; const lastOdd = idx === tabs.length - 1 && tabs.length % 2 === 1; return (
          <button key={t.id} onClick={()=>{ setTab(t.id); }} className={cn('inline-flex w-full sm:w-auto items-center justify-center sm:justify-start gap-2 px-3 sm:px-4 py-2.5 rounded-xl text-[13px] sm:text-sm font-semibold border transition-all text-center', lastOdd && 'col-span-2 sm:col-span-1', on?'bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-600/20':'bg-white dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60')}>
            <I className="w-4 h-4 shrink-0"/><span className="truncate">{t.label}</span>
          </button>
        );})}
      </div>

      {tab === 'profil' && (
        <div className="grid lg:grid-cols-[1.15fr,.85fr] gap-5">
          <Card className="overflow-hidden">
            <CardHead title="Profil Saya" desc="Informasi identitas akun yang digunakan pada sesi admin." />
            <div className="p-5 sm:p-6 space-y-5">
              {msg && <Notice ok={msg.ok} text={msg.text} />}

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className={cn('w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 text-xl font-extrabold text-white shadow-sm', isSuper ? 'bg-gradient-to-br from-violet-500 to-indigo-600' : 'bg-gradient-to-br from-blue-500 to-blue-700')}>
                  {((user as any)?.displayName || user?.username || 'A').trim().split(/\s+/).slice(0,2).map((s:string)=>s[0]?.toUpperCase()||'').join('') || 'A'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-lg font-extrabold text-slate-800 dark:text-slate-100 truncate">{(user as any)?.displayName || user?.username || '-'}</div>
                  <div className="text-sm text-slate-500 truncate">@{user?.username || '-'}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide', isSuper ? 'bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300')}>
                      <Shield className="w-3 h-3" />{isSuper ? 'Superadmin' : 'Admin'}
                    </span>
                    <span className="text-xs text-slate-500">{roleLabel}</span>
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/30 p-4">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Nama Lengkap / Tampilan</div>
                  <div className="mt-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">{(user as any)?.displayName || '-'}</div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/30 p-4">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Username</div>
                  <div className="mt-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">@{user?.username || '-'}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button type="button" onClick={openProfileEdit} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold px-4 py-2.5 text-sm shadow-sm transition">
                  <Pencil className="w-4 h-4" />Edit Profil
                </button>
                <button type="button" onClick={openPw} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 transition">
                  <KeyRound className="w-4 h-4 text-slate-500" />Ubah Password
                </button>
              </div>
            </div>
          </Card>


        </div>
      )}

      {tab === 'cetak' && (
        <form onSubmit={savePrint} className="space-y-5">
          {cmsg && <Notice ok={cmsg.ok} text={cmsg.text} />}
          {printLoading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin"/>Memuat pengaturan kop & surat dari server…</div>}
          {printLoadError && <div className="space-y-2"><Notice ok={false} text={`Gagal memuat pengaturan kop & surat dari server: ${printLoadError}. Periksa koneksi/API dan coba muat ulang.`} /><button type="button" onClick={()=>{ setPrintLoadError(''); setPrintRetry(n=>n+1); }} className="text-sm font-semibold text-blue-600 hover:text-blue-500">Muat ulang pengaturan</button></div>}

          <Card>
            <CardHead
              title="Cakupan Pengaturan Surat"
              desc={isSuper
                ? 'Superadmin dapat mengatur pengaturan global (untuk rekap gabungan) sekaligus pengaturan khusus tiap kategori.'
                : 'Anda dapat mengatur kop & surat untuk kategori yang menjadi cakupan akun Anda.'}
            />
            <div className="p-4 sm:p-5 space-y-3">
              {printCatsLoading ? (
                <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin"/>Memuat daftar kategori…</div>
              ) : (
                <>
                  {(isSuper || printCats.length > 1) ? (
                    <label className="block max-w-xl">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{isSuper ? 'Terapkan pengaturan untuk' : 'Kategori yang diatur'}</span>
                      <div className="mt-1.5">
                        <Dropdown value={printScope} onChange={(v) => { setCmsg(null); setPrintScope(v); }} options={scopeOptions} />
                      </div>
                    </label>
                  ) : printCats.length === 1 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Kategori yang diatur</span>
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-2.5 py-1.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                        <Building2 className="w-3.5 h-3.5" />{printCats[0].name}
                      </span>
                    </div>
                  ) : (
                    <Notice ok={false} text="Akun ini belum memiliki kategori yang bisa diatur. Hubungi Superadmin untuk mengatur cakupan kategori akun Anda." />
                  )}
                  {printScope && printInherited && !printLoading && !printLoadError && !printCatsLoading && (
                    <InfoNote>
                      Belum ada pengaturan khusus untuk kategori <b>{selectedScopeName}</b>. Saat ini kategori tersebut memakai pengaturan global sebagai bawaan. Setelah disimpan, kategori ini akan memiliki pengaturan kop & surat sendiri.
                    </InfoNote>
                  )}
                  {!printScope && isSuper && (
                    <InfoNote>Pengaturan global dipakai untuk cetak Rekap gabungan semua kategori (tanpa filter kategori).</InfoNote>
                  )}
                </>
              )}
            </div>
          </Card>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.95fr)] xl:items-start">
            <fieldset disabled={fieldsetDisabled} className={cn('min-w-0 space-y-5 border-0 p-0 m-0', fieldsetDisabled && 'opacity-80')}>
              <Card>
                <CardHead title="Kop Surat / Laporan" desc="Identitas instansi dan logo pada bagian atas dokumen cetak." />
                <div className="p-4 sm:p-5 grid sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 grid sm:grid-cols-2 gap-4">
                    <KopLogo side="left" label="Logo Kiri" value={ps.kop.logoLeftUrl || ''} canEdit={canEditScope} onChange={v=>applyLogo('left', v)} />
                    <KopLogo side="right" label="Logo Kanan" value={ps.kop.logoRightUrl || ''} canEdit={canEditScope} onChange={v=>applyLogo('right', v)} />
                  </div>
                  <div className="sm:col-span-2"><Switch checked={ps.kop.showLogo} onChange={v=>setKop('showLogo', v)} label="Gunakan logo Satpol PP bawaan jika logo kiri kosong" size="sm" /></div>
                  <Inp label="Instansi Baris 1" value={ps.kop.instansi1} onChange={e=>setKop('instansi1', e.target.value)} />
                  <Inp label="Instansi Baris 2" value={ps.kop.instansi2} onChange={e=>setKop('instansi2', e.target.value)} />
                  <div className="sm:col-span-2"><Inp label="Subjudul / Sistem" value={ps.kop.sub} onChange={e=>setKop('sub', e.target.value)} /></div>
                  <div className="sm:col-span-2"><Inp label="Alamat" value={ps.kop.alamat} onChange={e=>setKop('alamat', e.target.value)} placeholder="Opsional" /></div>
                  <Inp label="Telepon" value={ps.kop.telepon} onChange={e=>setKop('telepon', e.target.value)} placeholder="Opsional" />
                  <Inp label="Email" value={ps.kop.email} onChange={e=>setKop('email', e.target.value)} placeholder="Opsional" />
                  <div className="sm:col-span-2"><Inp label="Website" value={ps.kop.website} onChange={e=>setKop('website', e.target.value)} placeholder="Opsional" /></div>
                </div>
              </Card>

              <SignSettingsCard
                title="Tanda Tangan — Berita Acara"
                desc="Blok penandatangan Berita Acara di sisi kanan, lengkap dengan NIP."
                value={ps.tandaTangan.beritaAcara}
                onChange={(k, v) => setSign('beritaAcara', k, v)}
                fixedRightOnly
              />

              <SignSettingsCard
                title="Tanda Tangan — Rekap"
                desc="Blok penandatangan rekapitulasi laporan."
                value={ps.tandaTangan.rekap}
                onChange={(k, v) => setSign('rekap', k, v)}
              />

              <Card>
                <CardHead title="Footer Dokumen" desc="Teks kecil di bagian bawah setiap dokumen cetak." />
                <div className="p-4 sm:p-5"><Inp label="Teks Footer" value={ps.footer} onChange={e=>setPs(p=>({...p, footer:e.target.value}))} placeholder="Contoh: Dicetak dari SADEWA Admin" /></div>
              </Card>
            </fieldset>

            <div className="order-first xl:order-none xl:sticky xl:top-4 min-w-0">
              <Card className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 px-4 py-3 ws-hd">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2"><FileSignature className="w-4 h-4 text-blue-500" />Pratinjau Langsung</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Mengikuti isian Anda secara real-time.</div>
                  </div>
                  <button type="button" onClick={()=>setPreviewFull(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                    <Maximize2 className="w-3.5 h-3.5" />Perbesar
                  </button>
                </div>
                <div className="p-3 sm:p-4 space-y-3">
                  <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-1 gap-1">
                    {([{ v: 'beritaAcara' as PreviewKind, label: 'Berita Acara' }, { v: 'rekap' as PreviewKind, label: 'Rekap' }]).map((opt) => (
                      <button key={opt.v} type="button" onClick={()=>setPreviewKind(opt.v)}
                        className={cn(
                          'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                          previewKind === opt.v ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800',
                        )}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900/40 overflow-auto p-3 sm:p-4">
                    <PrintPaperPreview
                      html={previewDoc.html}
                      paper="A4"
                      orientation={previewKind === 'rekap' ? 'landscape' : 'portrait'}
                      maxHeight={560}
                    />
                    {printLoading && (
                      <div className="absolute inset-0 grid place-items-center bg-white/80 dark:bg-slate-950/70">
                        <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Memuat pratinjau…</span>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-500">Pratinjau menampilkan rasio kertas nyata (A4) yang diperkecil. Font, margin, dan tabel mengikuti hasil cetak.</p>
                </div>
              </Card>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {!canEditScope && <span className="text-xs text-amber-600 dark:text-amber-400 mr-auto">Simpan dinonaktifkan untuk cakupan ini.</span>}
            <button disabled={cbusy || printLoading || !!printLoadError || !canEditScope || (!isSuper && printCatsLoading)} type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold px-4 py-2.5 text-sm shadow-sm">
              <Save className="w-4 h-4"/>{cbusy ? 'Menyimpan…' : (printScope ? `Simpan Pengaturan ${selectedScopeName}` : 'Simpan Pengaturan Global')}
            </button>
          </div>
        </form>
      )}

      {tab === 'pemetaan' && <PemetaanSettingsPanel />}

      <Modal open={profileOpen} onClose={() => !busy && setProfileOpen(false)} title="Edit Profil" icon={<Pencil className="w-4 h-4 text-blue-400" />} size="md"
        footer={<>
          <button type="button" onClick={() => setProfileOpen(false)} disabled={busy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
          <button type="submit" form="profile-form" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-semibold px-4 py-2 text-sm shadow-sm"><Save className="w-4 h-4" />{busy ? 'Menyimpan…' : 'Simpan Profil'}</button>
        </>}>
        <form id="profile-form" onSubmit={saveProfile} className="space-y-4">
          {msg && <Notice ok={msg.ok} text={msg.text} />}
          <Inp label="Nama Lengkap / Tampilan" value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Nama yang ditampilkan" />
          <Inp label="Username" value={user?.username || ''} disabled className="opacity-70 cursor-not-allowed" />
          <p className="text-[11px] text-slate-500">Username tidak dapat diubah dari halaman ini.</p>
        </form>
      </Modal>

      <Modal open={pwOpen} onClose={()=>!pbusy && setPwOpen(false)} title="Ubah Password" icon={<KeyRound className="w-4 h-4 text-blue-400"/>} size="sm"
        footer={<><button type="button" onClick={()=>setPwOpen(false)} disabled={pbusy} className="rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button><button type="submit" form="pw-form" disabled={pbusy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-semibold px-4 py-2 text-sm"><KeyRound className="w-4 h-4"/>{pbusy?'Memproses…':'Simpan Password'}</button></>}>
        <form id="pw-form" onSubmit={changePassword} className="space-y-4">
          {pmsg && <Notice ok={pmsg.ok} text={pmsg.text} />}
          <Pw label="Password Saat Ini" value={cur} onChange={setCur} show={show.c} toggle={()=>setShow(s=>({...s,c:!s.c}))} autoComplete="current-password" />
          <Pw label="Password Baru" value={npw} onChange={setNpw} show={show.n} toggle={()=>setShow(s=>({...s,n:!s.n}))} autoComplete="new-password" placeholder="Min. 6 karakter" />
          <Pw label="Konfirmasi Password Baru" value={rep} onChange={setRep} show={show.r} toggle={()=>setShow(s=>({...s,r:!s.r}))} autoComplete="new-password" />
        </form>
      </Modal>

      <PrintPreviewModal
        open={previewFull}
        onClose={() => setPreviewFull(false)}
        build={(opt) => buildPreviewDoc(previewKind, ps, previewScope, opt)}
        defaultOrientation={previewKind === 'rekap' ? 'landscape' : 'portrait'}
      />
    </div>
  );
}

function Pw({ label, value, onChange, show, toggle, placeholder, autoComplete }: { label:string; value:string; onChange:(v:string)=>void; show:boolean; toggle:()=>void; placeholder?:string; autoComplete?:string }) {
  return <label className="block"><span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{label}</span>
    <div className="mt-1.5 relative">
      <input type={show?'text':'password'} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete}
        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] pl-3.5 pr-10 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition" />
      <button type="button" onClick={toggle} tabIndex={-1} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">{show?<Eye className="w-4 h-4"/>:<EyeOff className="w-4 h-4"/>}</button>
    </div></label>;
}

function KopLogo({ label, value, canEdit, onChange }: { side?: 'left' | 'right'; label: string; value: string; canEdit: boolean; onChange: (v:string)=>void }) {
  const norm = normalizeKopLogoValue(value);
  const previewSrc = resolveKopLogoSrc(norm);
  const [imgErr, setImgErr] = useState(false);
  const isCustomLink = !!norm && !/^logo[123]$/.test(norm);
  const [linkDraft, setLinkDraft] = useState(isCustomLink ? norm : '');

  // Reset imgErr setiap kali src berubah (termasuk saat re-render setelah save)
  const prevSrcRef = useRef(previewSrc);
  if (prevSrcRef.current !== previewSrc) { prevSrcRef.current = previewSrc; setImgErr(false); }

  useEffect(() => {
    const n = normalizeKopLogoValue(value);
    setLinkDraft(n && !/^logo[123]$/.test(n) ? n : '');
  }, [value]);

  const applyLink = () => {
    const v = normalizeKopLogoValue(linkDraft);
    if (linkDraft.trim() && !v) { /* nilai tidak valid, jangan simpan */ return; }
    onChange(v);
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-900/20 p-3 space-y-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{label}</span>
        {norm ? <button type="button" onClick={()=>onChange('')} disabled={!canEdit} className="text-[11px] font-semibold text-rose-500 hover:text-rose-400 disabled:opacity-40 inline-flex items-center gap-1"><XCircle className="w-3.5 h-3.5"/>Hapus</button> : null}
      </div>
      <div className="flex items-start gap-3">
        <div className="h-14 w-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center overflow-hidden shrink-0">
          {previewSrc && !imgErr ? (
            <img key={previewSrc} src={previewSrc} alt={label} className="h-full w-full object-contain p-0.5" onError={() => setImgErr(true)} />
          ) : (
            <span className="text-[10px] text-slate-400 text-center leading-tight px-1">{norm ? (imgErr ? 'Gagal muat' : 'Tautan') : 'Kosong'}</span>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {KOP_BUILTIN_LOGOS.map(p => {
              const active = norm === p.value;
              return (
                <button key={p.value} type="button" disabled={!canEdit} onClick={()=>onChange(p.value)} title={p.label}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${active ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 ring-1 ring-blue-500' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 disabled:opacity-50'}`}>
                  {p.src ? <img src={p.src} alt="" className="w-4 h-4 object-contain"/> : null}{p.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input value={linkDraft} onChange={e=>setLinkDraft(e.target.value)} onBlur={applyLink} onKeyDown={e=>{ if (e.key === 'Enter') { e.preventDefault(); applyLink(); } }} disabled={!canEdit}
                placeholder="https://… (tautan gambar, opsional)" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] pl-8 pr-2.5 py-2 text-xs text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-60" />
            </div>
            <button type="button" onClick={applyLink} disabled={!canEdit} className="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50">Pakai Link</button>
          </div>
        </div>
      </div>
    </div>
  );
}
