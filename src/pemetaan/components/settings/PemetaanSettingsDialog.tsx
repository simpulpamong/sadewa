'use client';

/**
 * Dialog pengaturan Pemetaan Kerawanan.
 * Seluruh pengaturan cetak peta HD, kop, penandatangan, elemen kartografis,
 * serta data & cadangan dikelola di sini.
 */

import {
  CheckCircle2, Database, FileImage, FolderDown, Info, Layers,
  Map as MapIcon, MapPinned, PenLine, Printer, RefreshCw, RotateCcw,
  Save, Trash2, Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useDialog } from '@/components/ui';
import {
  Dropdown, Modal, Segmented, Switch, TextArea, TextInput,
} from '@/pemetaan/components/ui';
import { DPI_OPTIONS, effectiveDpiFor, mmToPx, PAPERS, resolvePaper } from '@/pemetaan/lib/paper';
import { BASE_LAYERS, baseLayerOption, defaultPrintConfig } from '@/pemetaan/lib/defaults';
import { idbQuota } from '@/pemetaan/lib/idb';
import { HEADER_TITLE, useApp } from '@/pemetaan/lib/store';
import type { Orientation, PrintConfig } from '@/pemetaan/lib/types';
import { slugify } from '@/pemetaan/lib/geo';
import { cn } from '@/lib/cn';

function SettingsCard({
  title, desc, icon, children, className,
}: {
  title: string;
  desc?: string;
  icon?: React.ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A]', className)}>
      <div className="flex items-start gap-2.5 border-b border-slate-100 px-4 py-3.5 dark:border-slate-800 sm:px-5">
        {icon ? <span className="mt-0.5 shrink-0 text-blue-500 dark:text-blue-400">{icon}</span> : null}
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">{title}</h3>
          {desc ? <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{desc}</p> : null}
        </div>
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function Field({
  label, hint, children, className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('block min-w-0', className)}>
      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint ? <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">{hint}</span> : null}
    </label>
  );
}

function PaperChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
        active
          ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
          : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300 dark:hover:border-blue-600 dark:hover:text-blue-300',
      )}
    >
      {label}
    </button>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-2.5 py-0.5 dark:border-slate-800 dark:bg-slate-900/30">
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function SheetPreview({ config }: { config: PrintConfig }) {
  const app = useApp();
  const resolved = resolvePaper(config.paperId, config.orientation, config.customWidthMm, config.customHeightMm);
  const category = app.activeCategory;
  const mapModeLabel = config.mapMode === 'desa'
    ? (config.extentMode === 'kecamatan' ? 'Peta Desa (Kecamatan)' : 'Peta Desa/Kelurahan')
    : 'Peta Kecamatan';
  const title = config.header.title.trim() || 'JUDUL PETA';
  const swatches = category?.palette ?? ['#2e9e5b', '#a3d34a', '#f2c744', '#ef7c3b', '#d7263d'];

  return (
    <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-slate-100/70 p-4 dark:border-slate-800 dark:bg-slate-900/40 sm:p-5">
      <div
        className={cn(
          'relative flex w-full flex-col overflow-hidden rounded-md border border-slate-300 bg-white text-slate-900 shadow-[0_10px_30px_rgba(15,23,42,0.18)]',
          config.orientation === 'portrait' ? 'max-w-[205px]' : 'max-w-[340px]',
        )}
        style={{ aspectRatio: `${resolved.width} / ${resolved.height}` }}
      >
        {config.showHeader ? (
          <div className="flex items-center gap-2 border-b border-slate-800 px-2 py-1.5 text-center">
            {config.header.logo ? (
              <img src={config.header.logo} alt="" className="h-5 w-5 shrink-0 object-contain" />
            ) : (
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-sm bg-slate-200 text-[7px] font-black text-slate-500">LOGO</span>
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[7px] font-extrabold uppercase tracking-wide">{config.header.agencyLine1 || 'INSTANSI'}</div>
              <div className="truncate text-[7px] font-bold uppercase">{config.header.agencyLine2 || 'SATUAN POLISI PAMONG PRAJA'}</div>
            </div>
            <span className="h-5 w-5 shrink-0 rounded-sm bg-slate-200" />
          </div>
        ) : null}

        <div className="min-h-0 flex-1 p-1.5">
          <div className="flex h-full flex-col gap-1">
            <div className="text-center leading-tight">
              <div className="truncate text-[7.5px] font-extrabold uppercase tracking-wide">{title}</div>
              {config.header.subtitle ? <div className="truncate text-[5.5px] text-slate-500">{config.header.subtitle}</div> : null}
            </div>
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-[3px] border border-slate-300 bg-gradient-to-br from-emerald-50 via-amber-50 to-rose-50">
              <div className="absolute inset-0 opacity-60" style={{ backgroundImage: 'radial-gradient(circle at 25% 35%, rgba(16,185,129,.35) 0 16%, transparent 17%), radial-gradient(circle at 62% 28%, rgba(245,158,11,.35) 0 18%, transparent 19%), radial-gradient(circle at 45% 70%, rgba(239,68,68,.28) 0 20%, transparent 21%)' }} />
              <span className="absolute left-1 top-1 rounded-[2px] bg-white/85 px-1 py-0.5 text-[5px] font-bold text-slate-600 shadow-sm">{mapModeLabel}</span>
              {config.showLegend ? (
                <div className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-[2px] bg-white/90 px-1 py-0.5 shadow-sm">
                  {swatches.map((color, index) => <span key={index} className="h-1.5 w-2 rounded-[1px]" style={{ background: color }} />)}
                </div>
              ) : null}
              {config.showNorthArrow ? <span className="absolute right-1 top-1 text-[7px] font-black leading-none text-slate-700">N↑</span> : null}
              {config.showScaleBar ? <span className="absolute bottom-1 right-1 h-[3px] w-8 rounded-full bg-slate-700" /> : null}
            </div>
            {config.showTimestamp || config.showFooterNote ? (
              <div className="flex items-center justify-between gap-1 text-[5px] leading-tight text-slate-500">
                <span className="truncate">{config.showFooterNote ? (config.footnote || 'Catatan kaki') : ''}</span>
                {config.showTimestamp ? <span className="shrink-0">Tgl cetak</span> : null}
              </div>
            ) : null}
            {config.showSignature ? (
              <div className="self-end text-center text-[5px] leading-tight">
                <div>{config.signer.tempat || 'Tempat'},</div>
                <div className="font-semibold">{config.signer.jabatan || 'Jabatan'}</div>
                <div className="my-0.5 h-2.5 w-14" />
                <div className="border-t border-slate-400 px-1 font-semibold">{config.signer.nama || 'Nama Penandatangan'}</div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PemetaanSettingsDialog({
  open,
  onClose,
  onOpenPrint,
}: {
  open: boolean;
  onClose: () => void;
  onOpenPrint: () => void;
}) {
  const app = useApp();
  const dialog = useDialog();
  const fileRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [includeGeo, setIncludeGeo] = useState(true);
  const [quota, setQuota] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const config = app.print;
  const defaultConfig = useMemo(() => defaultPrintConfig(HEADER_TITLE), []);

  const resolved = resolvePaper(config.paperId, config.orientation, config.customWidthMm, config.customHeightMm);
  const effDpi = effectiveDpiFor({ paperWidth: resolved.width, paperHeight: resolved.height }, config.dpi);
  const pxW = Math.round(mmToPx(resolved.width) * (effDpi / 96));
  const pxH = Math.round(mmToPx(resolved.height) * (effDpi / 96));
  const selectedDistrict = app.kecamatanList.find((feature) => feature.properties.code === config.selectedKecamatanCode);
  const basemap = baseLayerOption(app.view.baseLayer);
  const extentLabel = config.mapMode === 'kecamatan'
    ? 'Seluruh kecamatan'
    : config.extentMode === 'kecamatan'
      ? `Desa di Kec. ${selectedDistrict?.properties.name ?? '—'}`
      : 'Seluruh desa/kelurahan';
  const activeElements = [
    config.showHeader ? 'Kop' : null,
    config.showLegend ? 'Legenda' : null,
    config.showScaleBar ? 'Skala' : null,
    config.showNorthArrow ? 'Arah utara' : null,
    config.showLabels ? 'Label' : null,
    config.showTimestamp ? 'Tanggal' : null,
    config.showSignature ? 'TTD' : null,
    config.showFooterNote ? 'Catatan' : null,
  ].filter(Boolean) as string[];

  const refreshQuota = async () => {
    const est = await idbQuota();
    if (est) setQuota(`${(est.usage / 1024 / 1024).toFixed(1)} MB terpakai dari ${(est.quota / 1024 / 1024).toFixed(0)} MB`);
  };

  useEffect(() => {
    void refreshQuota();
  }, []);

  const update = (patch: Partial<PrintConfig>) => app.updatePrint(patch);
  const updateHeader = (patch: Partial<PrintConfig['header']>) => app.updateHeader(patch);
  const updateSigner = (patch: Partial<PrintConfig['signer']>) => app.updateSigner(patch);

  const handleLogoFile = (file: File) => {
    if (file.size > 2.2 * 1024 * 1024) {
      app.toast({ type: 'error', title: 'Logo terlalu besar', description: 'Maksimum ~2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => updateHeader({ logo: String(reader.result) });
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    try {
      await app.savePrintNow();
      app.toast({ type: 'success', title: 'Pengaturan pemetaan tersimpan.', description: 'Pengaturan dipakai saat mencetak Peta HD.' });
    } finally {
      setSaving(false);
    }
  };

  const resetPrint = async () => {
    const ok = await dialog.confirm({
      title: 'Kembalikan Pengaturan Bawaan',
      message: 'Seluruh pengaturan cetak peta (kertas, kop, elemen kartografis, dan penandatangan) akan dikembalikan ke bawaan.',
      confirmLabel: 'Kembalikan',
      cancelLabel: 'Batal',
      tone: 'warning',
    });
    if (!ok) return;
    const next: PrintConfig = { ...defaultConfig, header: { ...defaultConfig.header, logo: null } };
    app.updatePrint(next);
    await app.savePrintNow(next);
    app.toast({ type: 'info', title: 'Pengaturan pemetaan dikembalikan ke bawaan.' });
  };

  const exportBackup = () => {
    const backup = app.buildBackup(includeGeo);
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `backup-pemetaan-${slugify(new Date().toISOString().slice(0, 10))}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    app.toast({
      type: 'success',
      title: 'Backup pemetaan diunduh.',
      description: includeGeo ? 'Termasuk cache geometri wilayah.' : 'Data saja (tanpa geometri).',
    });
  };

  const importBackup = async (file: File) => {
    try {
      const result = await app.importBackup(await file.text());
      if (!result.ok) {
        app.toast({ type: 'error', title: 'Pemulihan backup gagal.', description: result.message });
        return;
      }
      await refreshQuota();
    } catch (error) {
      app.toast({
        type: 'error',
        title: 'Pemulihan backup gagal.',
        description: error instanceof Error ? error.message : 'Berkas backup tidak dapat dibaca.',
      });
    }
  };

  const clearGeo = async () => {
    const ok = await dialog.confirm({
      title: 'Bersihkan Cache Geometri',
      message: 'Cache geometri wilayah di perangkat ini akan dihapus lalu dimuat ulang dari server.',
      confirmLabel: 'Bersihkan',
      cancelLabel: 'Batal',
      tone: 'warning',
    });
    if (!ok) return;
    await app.clearGeoCache();
    await refreshQuota();
  };

  const resetAll = async () => {
    const ok = await dialog.confirm({
      title: 'Reset Seluruh Data Pemetaan',
      message: 'Semua kategori, skor, dan pengaturan pemetaan di perangkat ini akan dikembalikan ke bawaan. Tindakan ini tidak dapat dibatalkan.',
      confirmLabel: 'Reset Semua',
      cancelLabel: 'Batal',
      tone: 'danger',
    });
    if (!ok) return;
    app.selectRegion(null);
    await app.resetAll();
    await refreshQuota();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pengaturan Pemetaan Kerawanan"
      description="Atur kertas, kop, elemen peta, penandatangan, dan cadangan data. Pengaturan dipakai saat cetak Peta HD."
      width="max-w-6xl"
    >
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)] xl:items-start">
      <div className="min-w-0 space-y-5">
        <SettingsCard
          title="Ukuran Kertas & Kualitas Cetak"
          desc="Ukuran kertas, orientasi, dan resolusi keluaran peta HD."
          icon={<Printer className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Ukuran Kertas</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {PAPERS.map((paper) => (
                  <PaperChip key={paper.id} active={config.paperId === paper.id} label={paper.label} onClick={() => update({ paperId: paper.id })} />
                ))}
                <PaperChip active={config.paperId === 'custom'} label="Kustom" onClick={() => update({ paperId: 'custom' })} />
              </div>
            </div>

            {config.paperId === 'custom' ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Lebar (mm)" hint="Contoh: 3000 untuk spanduk 3 m">
                  <TextInput
                    type="number"
                    min={50}
                    max={6000}
                    value={config.customWidthMm}
                    onChange={(event) => update({ customWidthMm: Number(event.target.value) })}
                  />
                </Field>
                <Field label="Tinggi (mm)">
                  <TextInput
                    type="number"
                    min={50}
                    max={6000}
                    value={config.customHeightMm}
                    onChange={(event) => update({ customHeightMm: Number(event.target.value) })}
                  />
                </Field>
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Orientasi">
                <Segmented<Orientation>
                  value={config.orientation}
                  onChange={(orientation) => update({ orientation })}
                  options={[
                    { value: 'portrait', label: 'Potret' },
                    { value: 'landscape', label: 'Lanskap' },
                  ]}
                />
              </Field>
              <Field label="Kualitas (DPI)">
                <Dropdown
                  value={String(config.dpi)}
                  ariaLabel="Kualitas cetak DPI"
                  onChange={(value) => update({ dpi: Number(value) })}
                  options={DPI_OPTIONS.map((dpi) => ({ value: String(dpi), label: `${dpi} DPI` }))}
                />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-900/40 dark:text-slate-400">
              <span><span className="font-semibold text-slate-700 dark:text-slate-200">{resolved.label}</span> · {resolved.width}×{resolved.height} mm</span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span>Hasil: <span className="font-semibold text-slate-700 dark:text-slate-200">{pxW}×{pxH} px</span> ({effDpi} DPI efektif)</span>
              {effDpi < config.dpi ? (
                <span className="w-full text-amber-600 dark:text-amber-400">DPI diturunkan otomatis mengikuti batas aman canvas browser.</span>
              ) : null}
            </div>
          </div>
        </SettingsCard>

        <SettingsCard
          title="Wilayah & Cakupan Peta"
          desc="Cakupan wilayah yang digambar pada lembar cetak."
          icon={<MapIcon className="h-4 w-4" />}
        >
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Tingkat Wilayah">
                <Segmented
                  value={config.mapMode}
                  onChange={(mapMode) => update({
                    mapMode,
                    ...(mapMode === 'kecamatan' ? { extentMode: 'kabupaten' as const } : {}),
                  })}
                  options={[
                    { value: 'kecamatan', label: `Peta Kecamatan (${app.kecamatanList.length || 21})` },
                    { value: 'desa', label: 'Peta Desa/Kelurahan' },
                  ]}
                />
              </Field>
              <Field label="Basemap Peta" hint="Dipakai pada tampilan peta dan latar lembar cetak.">
                <Dropdown
                  value={app.view.baseLayer}
                  ariaLabel="Basemap peta"
                  onChange={(value) => app.updateView({ baseLayer: value as never })}
                  options={BASE_LAYERS.map((layer) => ({ value: layer.id, label: layer.label }))}
                />
              </Field>
            </div>
            {config.mapMode === 'desa' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Cakupan Wilayah">
                  <Segmented
                    value={config.extentMode}
                    onChange={(extentMode) => update({
                      extentMode,
                      ...(extentMode === 'kecamatan' && !config.selectedKecamatanCode && app.kecamatanList[0]
                        ? { selectedKecamatanCode: app.kecamatanList[0].properties.code }
                        : {}),
                    })}
                    options={[
                      { value: 'kabupaten', label: 'Seluruh Kabupaten' },
                      { value: 'kecamatan', label: 'Kecamatan Tertentu' },
                    ]}
                  />
                </Field>
                {config.extentMode === 'kecamatan' ? (
                  <Field label="Pilih Kecamatan">
                    <Dropdown
                      value={selectedDistrict?.properties.code ?? ''}
                      ariaLabel="Pilih kecamatan untuk peta cetak desa"
                      onChange={(selectedKecamatanCode) => update({ selectedKecamatanCode })}
                      options={[
                        { value: '', label: 'Pilih kecamatan' },
                        ...app.kecamatanList.map((district) => ({
                          value: district.properties.code,
                          label: `Kec. ${district.properties.name}`,
                        })),
                      ]}
                    />
                  </Field>
                ) : null}
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {config.mapMode === 'kecamatan'
                ? 'Menampilkan seluruh wilayah kecamatan di Kabupaten Ponorogo.'
                : config.extentMode === 'kecamatan'
                  ? 'Menampilkan desa/kelurahan beserta batas kecamatan terpilih.'
                  : 'Menampilkan seluruh desa/kelurahan se-Kabupaten Ponorogo.'}{' '}
              Cakupan peta otomatis menyesuaikan batas wilayah.
            </p>
            <ToggleRow
              label="Gunakan geometri resolusi penuh (lebih detail untuk A0/spanduk)"
              checked={config.preferFullGeometry}
              onChange={(preferFullGeometry) => update({ preferFullGeometry })}
            />
          </div>
        </SettingsCard>

        <SettingsCard
          title="Kop & Identitas Peta"
          desc="Instansi, judul, logo, dan catatan kaki pada lembar peta."
          icon={<FileImage className="h-4 w-4" />}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Instansi Baris 1">
              <TextInput value={config.header.agencyLine1} onChange={(event) => updateHeader({ agencyLine1: event.target.value })} />
            </Field>
            <Field label="Instansi Baris 2">
              <TextInput value={config.header.agencyLine2} onChange={(event) => updateHeader({ agencyLine2: event.target.value })} />
            </Field>
            <Field label="Judul Peta" className="sm:col-span-2">
              <TextInput value={config.header.title} onChange={(event) => updateHeader({ title: event.target.value })} />
            </Field>
            <Field label="Subjudul (opsional)" className="sm:col-span-2">
              <TextInput value={config.header.subtitle} onChange={(event) => updateHeader({ subtitle: event.target.value })} />
            </Field>
            <Field label="Logo Instansi (PNG/JPG)" className="sm:col-span-2" hint="Ukuran berkas maksimum ~2 MB.">
              <div className="flex flex-wrap items-center gap-3">
                {config.header.logo ? (
                  <>
                    <img src={config.header.logo} alt="Logo instansi" className="h-12 w-12 rounded-lg border border-slate-200 bg-white object-contain p-0.5 dark:border-slate-700" />
                    <button
                      type="button"
                      onClick={() => updateHeader({ logo: null })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 dark:border-slate-700 dark:hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Hapus logo
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs font-semibold text-slate-500 transition hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Upload className="h-3.5 w-3.5" /> Unggah logo…
                  </button>
                )}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) handleLogoFile(file);
                    event.target.value = '';
                  }}
                />
              </div>
            </Field>
            <Field label="Catatan Kaki" className="sm:col-span-2">
              <TextArea
                className="min-h-[72px] text-xs"
                value={config.footnote}
                onChange={(event) => update({ footnote: event.target.value })}
              />
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard
          title="Penandatangan"
          desc="Blok tanda tangan pada bagian kanan bawah lembar peta."
          icon={<PenLine className="h-4 w-4" />}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tempat Ditetapkan">
              <TextInput value={config.signer.tempat} onChange={(event) => updateSigner({ tempat: event.target.value })} placeholder="Contoh: Ponorogo" />
            </Field>
            <Field label="Jabatan">
              <TextInput value={config.signer.jabatan} onChange={(event) => updateSigner({ jabatan: event.target.value })} placeholder="Contoh: Kepala Satuan Polisi Pamong Praja" />
            </Field>
            <Field label="Nama Pejabat">
              <TextInput value={config.signer.nama} onChange={(event) => updateSigner({ nama: event.target.value })} placeholder="Nama penandatangan (opsional)" />
            </Field>
            <Field label="NIP">
              <TextInput value={config.signer.nip} onChange={(event) => updateSigner({ nip: event.target.value })} placeholder="Nomor Induk Pegawai (opsional)" />
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard
          title="Elemen Kartografis"
          desc="Pilih elemen yang ditampilkan pada lembar cetak."
          icon={<Layers className="h-4 w-4" />}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <ToggleRow label="Kop surat" checked={config.showHeader} onChange={(showHeader) => update({ showHeader })} />
            <ToggleRow label="Legenda" checked={config.showLegend} onChange={(showLegend) => update({ showLegend })} />
            <ToggleRow label="Batang skala" checked={config.showScaleBar} onChange={(showScaleBar) => update({ showScaleBar })} />
            <ToggleRow label="Panah utara" checked={config.showNorthArrow} onChange={(showNorthArrow) => update({ showNorthArrow })} />
            <ToggleRow
              label={config.mapMode === 'desa' ? 'Label desa/kelurahan' : 'Label kecamatan'}
              checked={config.showLabels}
              onChange={(showLabels) => update({ showLabels })}
            />
            <ToggleRow label="Tanggal cetak" checked={config.showTimestamp} onChange={(showTimestamp) => update({ showTimestamp })} />
            <ToggleRow label="Blok tanda tangan" checked={config.showSignature} onChange={(showSignature) => update({ showSignature })} />
            <ToggleRow label="Catatan kaki" checked={config.showFooterNote} onChange={(showFooterNote) => update({ showFooterNote })} />
          </div>
        </SettingsCard>

        <SettingsCard
          title="Data & Cadangan Pemetaan"
          desc="Backup kategori, skor, pengaturan, dan cache geometri wilayah."
          icon={<Database className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <ToggleRow
              label="Sertakan cache geometri wilayah dalam berkas backup"
              checked={includeGeo}
              onChange={setIncludeGeo}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={exportBackup} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                <FolderDown className="h-3.5 w-3.5" /> Unduh Backup
              </button>
              <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                <Upload className="h-3.5 w-3.5" /> Pulihkan Backup
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importBackup(file);
                  event.target.value = '';
                }}
              />
              <button type="button" onClick={() => void app.reloadGeo(false)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                <RefreshCw className="h-3.5 w-3.5" /> Muat Ulang Wilayah
              </button>
              <button type="button" onClick={() => void clearGeo()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
                <Trash2 className="h-3.5 w-3.5" /> Bersihkan Cache Geometri
              </button>
            </div>
            {quota ? <p className="text-[11px] text-slate-400">Penyimpanan lokal: {quota}</p> : null}
            <div className="flex flex-col gap-2 rounded-xl border border-rose-200/80 bg-rose-50/70 px-3.5 py-3 dark:border-rose-900/40 dark:bg-rose-500/10 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="text-xs font-bold text-rose-700 dark:text-rose-300">Reset data lokal pemetaan</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-rose-600/90 dark:text-rose-300/80">Kategori kustom, skor, dan pengaturan di perangkat ini dikembalikan ke bawaan.</div>
              </div>
              <button type="button" onClick={() => void resetAll()} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500">
                <RotateCcw className="h-3.5 w-3.5" /> Reset ke Bawaan
              </button>
            </div>
          </div>
        </SettingsCard>
      </div>

      <aside className="min-w-0 space-y-5 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto xl:pb-1 xl:pr-0.5 custom-scrollbar">
        <SettingsCard
          title="Pratinjau Tata Letak"
          desc="Ringkasan visual lembar cetak sesuai pengaturan aktif."
          icon={<MapPinned className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <SheetPreview config={config} />
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Kategori Peta</dt>
                <dd className="mt-0.5 truncate font-semibold text-slate-800 dark:text-slate-100">{app.activeCategory?.name ?? 'Pilih kategori'}</dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Basemap</dt>
                <dd className="mt-0.5 truncate font-semibold text-slate-800 dark:text-slate-100">{basemap.label}</dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Kertas</dt>
                <dd className="mt-0.5 truncate font-semibold text-slate-800 dark:text-slate-100">{resolved.label} · {config.orientation === 'portrait' ? 'Potret' : 'Lanskap'}</dd>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Resolusi</dt>
                <dd className="mt-0.5 truncate font-semibold text-slate-800 dark:text-slate-100">{config.dpi} DPI ({effDpi} efektif)</dd>
              </div>
              <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Cakupan Cetak</dt>
                <dd className="mt-0.5 truncate font-semibold text-slate-800 dark:text-slate-100">{extentLabel}</dd>
              </div>
              <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-900/30">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Elemen Aktif</dt>
                <dd className="mt-1 flex flex-wrap gap-1">
                  {activeElements.length ? activeElements.map((item) => (
                    <span key={item} className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">{item}</span>
                  )) : <span className="text-[11px] text-slate-400">Semua elemen dimatikan</span>}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:opacity-60"
              >
                <Save className="h-4 w-4" /> {saving ? 'Menyimpan…' : 'Simpan Pengaturan'}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => { onClose(); onOpenPrint(); }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Printer className="h-3.5 w-3.5" /> Buka & Cetak
                </button>
                <button
                  type="button"
                  onClick={() => void resetPrint()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Bawaan
                </button>
              </div>
              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Perubahan tersimpan otomatis di perangkat ini dan langsung dipakai saat mencetak Peta HD dari menu Pemetaan Kerawanan.
              </p>
            </div>
          </div>
        </SettingsCard>

        <div className="flex items-start gap-2.5 rounded-2xl border border-blue-200/80 bg-blue-50/70 px-4 py-3 text-xs leading-relaxed text-blue-800 dark:border-blue-900/40 dark:bg-blue-500/10 dark:text-blue-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 opacity-70" />
          <span>Ingin mencetak? Buka menu <b>Pemetaan Kerawanan</b> lalu pilih <b>Cetak Peta HD</b>. Pengaturan di tab ini dipakai untuk seluruh ekspor PDF (unduh, cetak langsung, dan PDF vektor).</span>
        </div>
      </aside>
    </div>
    </Modal>
  );
}
