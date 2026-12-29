'use client';

/**
 * Dashboard Pemetaan — peta selalu terlihat sebagai fokus utama, dengan panel
 * kontrol bertab di samping (desktop) atau di bawah peta (mobile).
 * Pengaturan cetak dibuka dari modal Pengaturan di menu ini.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { CategoryDialog } from './CategoryDialog';
import { PrintDialog } from './PrintDialog';
import { PemetaanSettingsDialog } from '@/pemetaan/components/settings/PemetaanSettingsDialog';
import { RegionInspector } from './RegionInspector';
import { Sidebar } from './Sidebar';
import { MapClient } from '@/pemetaan/components/map/MapClient';
import { useApp } from '@/pemetaan/lib/store';
import { RISK_SCORES } from '@/pemetaan/lib/types';
import type { ReportPoint } from '@/pemetaan/components/map/MapCanvas';

export function Dashboard({
  reportPoints = [],
  loading = false,
  header,
  recap,
}: {
  reportPoints?: ReportPoint[];
  loading?: boolean;
  header?: ReactNode;
  recap?: ReactNode;
}) {
  const app = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [printOpen, setPrintOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [categoryEditingId, setCategoryEditingId] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('print') !== '1') return;
    setPrintOpen(true);
    params.delete('print');
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [location.pathname, location.search, navigate]);

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-148px)] lg:min-h-[600px]">
      {header}

      {!app.ready ? (
        <SplashScreen />
      ) : (
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px]">
          {/* Peta — selalu tampil seperti menu Peta Laporan */}
          <div className="relative h-[56vh] min-h-[360px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:h-auto lg:min-h-0">
            <MapClient reportPoints={reportPoints} />
            <RegionInspector />
            <MapLegend />
            {loading ? (
              <div className="pointer-events-none absolute left-3 top-3 z-[600] rounded-md border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200">
                Memuat titik laporan…
              </div>
            ) : null}
          </div>

          <Sidebar
            recap={recap}
            onOpenPrint={() => setPrintOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenCategoryEditor={(id) => {
              setCategoryEditingId(id);
              setCategoryOpen(true);
            }}
          />
        </div>
      )}

      <PrintDialog open={printOpen} onClose={() => setPrintOpen(false)} onOpenSettings={() => { setPrintOpen(false); setSettingsOpen(true); }} />
      <PemetaanSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} onOpenPrint={() => setPrintOpen(true)} />
      <CategoryDialog open={categoryOpen} onClose={() => setCategoryOpen(false)} editingId={categoryEditingId} />
    </div>
  );
}

function MapLegend() {
  const app = useApp();
  const category = app.activeCategory;
  if (!category) return null;
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-[500] max-w-[calc(100%-24px)] rounded-xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/90">
      <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <span className="h-2 w-2 rounded-full" style={{ background: category.palette[2] }} />
        <span className="truncate">{category.name}</span>
      </div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-1">
        {RISK_SCORES.map((score) => (
          <span key={score} className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600 dark:text-slate-300">
            <span className="h-2.5 w-2.5 rounded-[3px] border border-black/10" style={{ background: category.palette[score - 1] }} />
            {category.bands[score - 1]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-600 dark:text-slate-300">
          <span className="h-2.5 w-2.5 rounded-[3px] border border-slate-300 dark:border-slate-600" style={{ background: category.noDataColor }} />
          Belum data
        </span>
      </div>
    </div>
  );
}

function SplashScreen() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="relative flex h-[56vh] min-h-[360px] w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A] lg:h-auto lg:min-h-0">
        <div className="absolute inset-0 bg-[linear-gradient(110deg,transparent,rgba(148,163,184,0.08),transparent)] bg-[length:200%_100%] animate-[pulse_1.8s_ease-in-out_infinite]" />
        <div className="relative flex flex-col items-center text-center">
          <div className="relative flex h-16 w-16 items-center justify-center">
            <div aria-hidden="true" className="absolute inset-0 animate-spin rounded-full border-[3px] border-slate-200 border-t-blue-600 dark:border-slate-700" />
            <span className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-blue-700 shadow-sm"><img src="/assets/sadewa.svg" alt="SADEWA" className="h-6 w-6 object-contain" /></span>
          </div>
          <p className="mt-4 text-sm font-bold tracking-tight text-slate-800 dark:text-slate-100">Memuat Pemetaan…</p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Menyiapkan peta dan data wilayah</p>
        </div>
      </div>
      <div className="flex max-h-[72vh] min-h-[320px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A] lg:h-full lg:max-h-none">
        <div className="border-b border-slate-100 px-3 pb-3 pt-3.5 dark:border-slate-800">
          <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
          <div className="mt-2 h-3 w-48 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/60">
            {[0,1,2].map((i) => <div key={i} className="h-8 animate-pulse rounded-lg bg-white/70 dark:bg-slate-700/60" />)}
          </div>
        </div>
        <div className="space-y-3 p-3">
          {[120, 88, 160, 72].map((h, i) => (
            <div key={i} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/30">
              <div className="mb-2 h-3 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
              <div className="animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" style={{ height: h }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
