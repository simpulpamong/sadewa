'use client';

/**
 * PrintDialog — pusat ekspor peta HD.
 * Seluruh pengaturan cetak (kertas, DPI, cakupan, kop, elemen, penandatangan)
 * dikelola di menu Pengaturan › Pemetaan Kerawanan; dialog ini hanya
 * menjalankan ekspor memakai pengaturan tersimpan.
 */

import { Download, FileDown, Loader2, Printer, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { Button, Modal, ProgressBar } from '@/pemetaan/components/ui';
import { baseLayerOption } from '@/pemetaan/lib/defaults';
import { effectiveDpiFor, mmToPx, resolvePaper } from '@/pemetaan/lib/paper';
import {
  buildPdfBlob,
  buildSheetFileName,
  buildVectorPayload,
  downloadBlob,
  openPrintWindow,
  preloadLogo,
  prepareJob,
  renderSheetCanvas,
  type JobInput,
  type SheetJob,
} from '@/pemetaan/lib/print/renderSheet';
import { loadRegionJson, REGION_JSON, slugify, statsFor } from '@/pemetaan/lib/geo';
import { useApp } from '@/pemetaan/lib/store';
import { authHeaders, useAuth } from '@/context/AuthContext';
import type { PrintConfig, RegionFeature } from '@/pemetaan/lib/types';

export function PrintDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const { token } = useAuth();
  const navigate = useNavigate();
  const [progress, setProgress] = useState<{ frac: number; label: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setProgress(null);
      setDone(null);
    }
  }, [open]);

  const config = app.print;
  const selectedPrintDistrict = app.kecamatanList.find(
    (feature) => feature.properties.code === config.selectedKecamatanCode,
  );
  const printExtentMode: PrintConfig['extentMode'] =
    config.mapMode === 'desa' && config.extentMode === 'kecamatan' && selectedPrintDistrict
      ? 'kecamatan'
      : 'kabupaten';
  const selectedDistrictName = selectedPrintDistrict?.properties.name;
  const resolved = resolvePaper(config.paperId, config.orientation, config.customWidthMm, config.customHeightMm);
  const effDpi = effectiveDpiFor({ paperWidth: resolved.width, paperHeight: resolved.height }, config.dpi);
  const pxW = Math.round(mmToPx(resolved.width) * (effDpi / 96));
  const pxH = Math.round(mmToPx(resolved.height) * (effDpi / 96));
  const effectiveHeaderTitle = printExtentMode === 'kecamatan' && selectedDistrictName
    ? `PETA KERAWANAN WILAYAH KECAMATAN ${selectedDistrictName.toLocaleUpperCase('id-ID')}`
    : config.header.title;
  const extentLabel = config.mapMode === 'kecamatan'
    ? 'Seluruh kecamatan'
    : printExtentMode === 'kecamatan'
      ? `Desa di Kec. ${selectedDistrictName ?? '—'}`
      : 'Seluruh desa/kelurahan';
  const activeElements = [
    config.showHeader ? 'Kop' : null,
    config.showLegend ? 'Legenda' : null,
    config.showScaleBar ? 'Skala' : null,
    config.showNorthArrow ? 'Arah utara' : null,
    config.showLabels ? 'Label' : null,
    config.showTimestamp ? 'Tanggal' : null,
    config.showSignature ? 'Tanda tangan' : null,
    config.showFooterNote ? 'Catatan kaki' : null,
  ].filter(Boolean) as string[];

  /* ------------------------------------------------------------------ job */

  const buildJob = async (): Promise<SheetJob> => {
    const activeCategory = app.activeCategory;
    let districts: RegionFeature[] = [];
    let villages: RegionFeature[] = [];
    let boundary: RegionFeature | null = null;

    if (app.geo.kecamatan) districts = app.geo.kecamatan.features as RegionFeature[];
    if (app.geo.kelurahan) villages = app.geo.kelurahan.features as RegionFeature[];
    if (app.geo.kabupaten?.features.length) boundary = app.geo.kabupaten.features[0] as RegionFeature;

    /* geometri resolusi penuh opsional (dipakai untuk cetak sangat besar) */
    if (config.preferFullGeometry) {
      try {
        app.toast({ type: 'info', title: 'Memuat geometri resolusi penuh…', description: 'Perbaikan detail batas untuk ukuran A0/banner. Hanya sekali, lalu tersimpan lokal.' });
        const [kecFull, kelFull] = await Promise.all([
          loadRegionJson(REGION_JSON.kecamatanFull),
          loadRegionJson(REGION_JSON.kelurahanFull),
        ]);
        districts = kecFull.features as RegionFeature[];
        villages = kelFull.features as RegionFeature[];
      } catch {
        app.toast({ type: 'warning', title: 'Geometri penuh tidak tersedia, memakai standar.' });
      }
    }

    const selectedDistrictCode = printExtentMode === 'kecamatan' ? config.selectedKecamatanCode : null;
    const selectedDistrict = selectedDistrictCode
      ? districts.find((feature) => feature.properties.code === selectedDistrictCode) ?? null
      : null;

    /* Cetak kecamatan hanya mencakup desa dan batas kecamatan yang dipilih. */
    const features = config.mapMode === 'desa'
      ? printExtentMode === 'kecamatan' && selectedDistrictCode
        ? villages.filter((f) => f.properties.districtCode === selectedDistrictCode)
        : villages
      : districts;
    const printDistricts = printExtentMode === 'kecamatan'
      ? selectedDistrict
        ? [selectedDistrict]
        : []
      : districts;
    const printBoundary = printExtentMode === 'kabupaten' ? boundary : null;
    const printConfig = {
      ...config,
      extentMode: printExtentMode,
      header: {
        ...config.header,
        title: printExtentMode === 'kecamatan' && selectedDistrict
          ? `PETA KERAWANAN WILAYAH KECAMATAN ${selectedDistrict.properties.name.toLocaleUpperCase('id-ID')}`
          : config.header.title,
      },
    };

    const stats = activeCategory
      ? statsFor(activeCategory, app.scores, features)
      : { total: 0, scored: 0, noData: 0, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, average: null };

    let basemapUrl: string | null = null;
    let basemapAttribution: string | undefined;
    try {
      const selectedLayer = baseLayerOption(app.view.baseLayer);
      if (!selectedLayer.url) throw new Error('URL tile basemap belum tersedia.');
      basemapUrl = selectedLayer.url;
      basemapAttribution = selectedLayer.attribution;
    } catch {
      app.toast({
        type: 'warning',
        title: `Basemap ${baseLayerOption(app.view.baseLayer).label} tidak tersedia untuk ekspor`,
        description: 'PDF tetap dibuat dari geometri GeoJSON dan warna kategori.',
      });
    }

    const jobInput: JobInput = {
      config: printConfig,
      category: activeCategory,
      features,
      districts: printDistricts,
      boundary: printBoundary,
      scores: app.scores,
      stats,
      bounds: null,
      basemap: app.view.baseLayer,
      basemapUrl,
      basemapAttribution,
    };

    await preloadLogo(config.header.logo ?? null);
    return prepareJob(jobInput);
  };

  const flash = (frac: number, label: string) => setProgress({ frac, label });

  /* --------------------------------------------------------------- export */

  const exportClientPdf = async (mode: 'download' | 'print') => {
    try {
      setProgress({ frac: 0.04, label: 'Menyiapkan data…' });
      const job = await buildJob();
      const result = await renderSheetCanvas(job, flash);
      setProgress({ frac: 0.95, label: 'Menulis PDF…' });
      await new Promise((r) => setTimeout(r, 30));
      const blob = buildPdfBlob(job, result.canvas);
      if (mode === 'download') {
        downloadBlob(blob, buildSheetFileName(job));
        setDone(`PDF tersimpan — ${result.dpi} DPI, ${result.canvas.width}×${result.canvas.height} px, ${result.tileCount} tile.`);
      } else {
        openPrintWindow(blob, buildSheetFileName(job));
        setDone('PDF dibuka di tab baru untuk dicetak.');
      }
      app.toast({
        type: 'success',
        title: mode === 'download' ? 'PDF HD berhasil dibuat.' : 'Siap dicetak.',
        description: `${result.dpi} DPI · ${result.canvas.width}×${result.canvas.height} px`,
      });
      setProgress(null);
    } catch (err) {
      setProgress(null);
      app.toast({
        type: 'error',
        title: 'Cetak PDF gagal.',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const exportServerVector = async () => {
    try {
      setProgress({ frac: 0.1, label: 'Membangun payload vektor…' });
      const job = await buildJob();
      const payload = buildVectorPayload(job);
      setProgress({ frac: 0.5, label: 'Merender PDF vektor di server…' });
      const res = await fetch('/api/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
        throw new Error(detail.detail || detail.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      downloadBlob(blob, `peta-vektor-${slugify(config.header.title)}-${resolved.width}x${resolved.height}mm.pdf`);
      setDone('PDF vektor murni berhasil dirender di server.');
      app.toast({ type: 'success', title: 'PDF vektor berhasil dibuat.', description: 'Teks & garis 100% vektor — tajam di ukuran apa pun.' });
      setProgress(null);
    } catch (err) {
      setProgress(null);
      app.toast({
        type: 'error',
        title: 'Generasi PDF Vektor Server gagal.',
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const busy = progress !== null;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Cetak Peta HD"
      description="Ekspor peta memakai pengaturan cetak yang tersimpan."
      width="max-w-xl"
    >
      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Pengaturan Aktif</div>
              <div className="mt-0.5 truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{effectiveHeaderTitle || 'Peta Kerawanan Wilayah'}</div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => { onClose(); navigate('/pengaturan/pemetaan'); }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300"
            >
              <Settings size={12} /> Ubah di Pengaturan
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/30">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Kertas</dt>
              <dd className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">{resolved.label} · {config.orientation === 'portrait' ? 'Potret' : 'Lanskap'}</dd>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/30">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Resolusi</dt>
              <dd className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">{effDpi} DPI · {pxW}×{pxH} px</dd>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/30">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Cakupan</dt>
              <dd className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">{extentLabel}</dd>
            </div>
            <div className="col-span-2 rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900/30 sm:col-span-3">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Elemen & Kategori</dt>
              <dd className="mt-1 flex flex-wrap gap-1">
                <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">{app.activeCategory?.name ?? 'Tanpa kategori'}</span>
                {activeElements.length ? activeElements.map((item) => (
                  <span key={item} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{item}</span>
                )) : <span className="text-[10px] text-slate-400">Semua elemen dimatikan</span>}
              </dd>
            </div>
          </dl>
          {effDpi < config.dpi ? (
            <p className="mt-2 text-[10.5px] text-amber-600 dark:text-amber-400">
              DPI diturunkan otomatis dari {config.dpi} ke {effDpi} mengikuti batas aman canvas browser.
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/40">
          {progress ? (
            <div className="mb-3">
              <div className="mb-1.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <Loader2 size={13} className="animate-spin text-blue-600" />
                {progress.label}
              </div>
              <ProgressBar value={progress.frac * 100} />
            </div>
          ) : null}
          {done ? <p className="mb-3 text-xs font-medium text-emerald-600 dark:text-emerald-400">{done}</p> : null}

          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => exportClientPdf('download')}>
              <Download size={15} /> Unduh PDF HD
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => exportClientPdf('print')}>
              <Printer size={15} /> Cetak langsung
            </Button>
            <Button variant="soft" disabled={busy} onClick={exportServerVector}>
              <FileDown size={15} /> Peta Vektor (Server)
            </Button>
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-slate-400">
            “Unduh PDF HD” & “Cetak langsung” dirender di perangkat (berfungsi luring penuh).
            “Peta Vektor (Server)” menghasilkan PDF vektor murni via API — teks dan garis tidak
            pernah rasterisasi, ideal untuk percetakan skala besar A0/banner.
          </p>
        </div>
      </div>
    </Modal>
  );
}
