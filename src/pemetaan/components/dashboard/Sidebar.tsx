'use client';

/**
 * Panel kontrol Pemetaan — tabbed panel yang mendampingi peta agar peta selalu
 * terlihat. Berisi kontrol kategori/tampilan/statistik/aksi, penilaian wilayah,
 * dan rekap laporan per wilayah.
 */

import {
  BarChart3, Eraser, Layers, ListChecks, Map as MapIcon, Plus, Printer,
  Settings, Sparkles,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { Button, Dropdown, Segmented, Switch } from '@/pemetaan/components/ui';
import { CategoryIcon } from '@/pemetaan/components/categoryIcons';
import { useDialog } from '@/components/ui';
import { BASE_LAYERS } from '@/pemetaan/lib/defaults';
import { useApp } from '@/pemetaan/lib/store';
import { RISK_SCORES, type RiskCategory } from '@/pemetaan/lib/types';
import { cn } from '@/lib/cn';

type PanelTab = 'kontrol' | 'penilaian' | 'rekap';

function PanelSection({
  title, icon: Icon, action, children, className,
}: {
  title: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/30', className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {Icon ? <Icon size={13} className="shrink-0" /> : null}
          <span className="truncate">{title}</span>
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Sidebar({
  onOpenPrint,
  onOpenSettings,
  onOpenCategoryEditor,
  recap,
}: {
  onOpenPrint: () => void;
  onOpenSettings: () => void;
  onOpenCategoryEditor: (categoryId: string | null) => void;
  recap?: ReactNode;
}) {
  const app = useApp();
  const [tab, setTab] = useState<PanelTab>('kontrol');
  const activeCategory = app.activeCategory;

  const tabs: Array<{ id: PanelTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'kontrol', label: 'Kontrol', icon: Layers },
    { id: 'penilaian', label: 'Penilaian', icon: ListChecks },
    { id: 'rekap', label: 'Rekap', icon: BarChart3 },
  ];

  return (
    <aside className="flex max-h-[72vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A] lg:h-full lg:max-h-none">
      <div className="shrink-0 border-b border-slate-100 px-3 pb-3 pt-3.5 dark:border-slate-800">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-slate-100">
              <MapIcon className="h-4 w-4 text-blue-500" /> Panel Pemetaan
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {activeCategory ? `Kategori aktif: ${activeCategory.name}` : 'Pilih atau buat kategori peta.'}
            </p>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/60">
          {tabs.map(({ id, label, icon: Icon }) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-pressed={selected}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition',
                  selected
                    ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-700 dark:text-blue-200'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
                )}
              >
                <Icon size={13} /> {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 custom-scrollbar">
        {tab === 'kontrol' ? (
          <>
            <PanelSection
              title="Kategori Peta"
              icon={MapIcon}
              action={(
                <button
                  type="button"
                  onClick={() => onOpenCategoryEditor(null)}
                  className="flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 transition hover:bg-blue-100 dark:bg-blue-500/10 dark:text-blue-300 dark:hover:bg-blue-500/20"
                >
                  <Plus size={12} /> Baru
                </button>
              )}
            >
              <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-1 custom-scrollbar">
                {app.categories.map((category) => (
                  <CategoryRow
                    key={category.id}
                    category={category}
                    active={category.id === app.activeCategoryId}
                    onClick={() => app.setActiveCategory(category.id)}
                    onEdit={() => onOpenCategoryEditor(category.id)}
                  />
                ))}
                {!app.categories.length ? (
                  <p className="py-3 text-center text-xs text-slate-400">Belum ada kategori. Tambahkan kategori peta pertama.</p>
                ) : null}
              </div>
            </PanelSection>

            <MapSettings />
            <StatSection />
            <Actions
              onOpenPrint={onOpenPrint}
              onOpenSettings={onOpenSettings}
              onOpenCategoryEditor={onOpenCategoryEditor}
            />
          </>
        ) : null}

        {tab === 'penilaian' ? <AssessmentPanel /> : null}

        {tab === 'rekap' ? (
          recap ?? (
            <div className="rounded-xl border border-dashed border-slate-200 px-3 py-8 text-center text-xs text-slate-400 dark:border-slate-700">
              Belum ada data rekap wilayah.
            </div>
          )
        ) : null}
      </div>
    </aside>
  );
}

function Actions({
  onOpenPrint,
  onOpenSettings,
  onOpenCategoryEditor,
}: {
  onOpenPrint: () => void;
  onOpenSettings: () => void;
  onOpenCategoryEditor: (categoryId: string | null) => void;
}) {
  const app = useApp();
  const dialog = useDialog();
  const activeCategory = app.activeCategory;
  return (
    <PanelSection title="Aksi Cepat" icon={Sparkles}>
      <div className="flex flex-col gap-2">
        <Button size="sm" className="h-9 w-full" onClick={onOpenPrint}>
          <Printer size={14} /> Cetak Peta HD
        </Button>
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="outline" size="sm" className="h-9 w-full text-[11px]" onClick={() => onOpenCategoryEditor(null)}>
            <Plus size={13} /> Kategori
          </Button>
          <Button variant="soft" size="sm" className="h-9 w-full text-[11px]" disabled={!activeCategory}
            onClick={async () => {
              if (!activeCategory) return;
              const ok = await dialog.confirm({ title: 'Isi Contoh', message: 'Isi data contoh untuk kategori ini?', confirmLabel: 'Isi Contoh', cancelLabel: 'Batal', tone: 'warning' });
              if (ok) app.seedDemoScores(activeCategory.id);
            }}>
            <Sparkles size={13} /> Isi Contoh
          </Button>
          <Button variant="outline" size="sm" className="h-9 w-full text-[11px] hover:border-red-200 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-900/50 dark:hover:bg-red-500/10 dark:hover:text-red-300" disabled={!activeCategory}
            onClick={async () => {
              if (!activeCategory) return;
              const ok = await dialog.confirm({ title: 'Bersihkan', message: 'Hapus penilaian kategori ini?', confirmLabel: 'Bersihkan', cancelLabel: 'Batal', tone: 'danger' });
              if (ok) app.clearScoresForCategory(activeCategory.id);
            }}>
            <Eraser size={13} /> Bersihkan
          </Button>
          <Button variant="outline" size="sm" className="h-9 w-full text-[11px]" onClick={onOpenSettings}>
            <Settings size={13} /> Pengaturan
          </Button>
        </div>
      </div>
    </PanelSection>
  );
}

function MapSettings() {
  const app = useApp();
  return (
    <PanelSection title="Tampilan Peta" icon={Layers}>
      <div className="flex flex-col gap-2">
        <Segmented
          value={app.view.mode}
          onChange={(mode) => app.updateView({ mode })}
          options={[
            { value: 'kecamatan', label: 'Kecamatan' },
            { value: 'desa', label: 'Desa / Kelurahan' },
          ]}
        />
        {app.view.mode === 'desa' ? (
          <Dropdown
            value={app.view.selectedKecamatanCode ?? ''}
            ariaLabel="Fokus wilayah kecamatan"
            onChange={(value) => app.updateView({ selectedKecamatanCode: value || null })}
            options={[
              { value: '', label: 'Seluruh kabupaten' },
              ...app.kecamatanList.map((kec) => ({ value: kec.properties.code, label: `Kec. ${kec.properties.name}` })),
            ]}
          />
        ) : null}
        <Dropdown
          value={app.view.baseLayer}
          ariaLabel="Basemap"
          onChange={(value) => app.updateView({ baseLayer: value as never })}
          options={BASE_LAYERS.map((layer) => ({ value: layer.id, label: layer.label }))}
        />
        <Switch label="Tampilkan nama kecamatan" checked={app.view.labels} onChange={(labels) => app.updateView({ labels })} />
      </div>
    </PanelSection>
  );
}

function CategoryRow({ category, active, onClick, onEdit }: { category: RiskCategory; active: boolean; onClick: () => void; onEdit: () => void }) {
  return (
    <div
      className={[
        'flex cursor-pointer items-start gap-2.5 rounded-xl border px-2.5 py-2 transition',
        active ? 'border-blue-300 bg-blue-50/70 shadow-[inset_0_0_0_1px_rgba(37,99,235,0.18)] dark:border-blue-500/50 dark:bg-blue-500/10'
               : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/30 dark:hover:border-slate-600 dark:hover:bg-slate-800/50',
      ].join(' ')}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      }}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: `linear-gradient(135deg, ${category.palette[3]}, ${category.palette[4]})` }}>
        <CategoryIcon name={category.icon} size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{category.name}</p>
        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{category.description || '—'}</p>
      </div>
      <button
        type="button"
        onClick={(event) => { event.stopPropagation(); onEdit(); }}
        className="rounded-md p-1 text-slate-300 transition hover:bg-white hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
        title="Edit kategori"
        aria-label={`Edit kategori ${category.name}`}
      >
        <Settings size={13} />
      </button>
    </div>
  );
}

function AssessmentPanel() {
  const app = useApp();
  const [mode, setMode] = useState<'kecamatan' | 'desa'>('kecamatan');
  const [districtCode, setDistrictCode] = useState(app.view.selectedKecamatanCode ?? '');
  const districts = app.kecamatanList;
  const villages = app.geo.kelurahan?.features.filter((feature) => feature.properties.districtCode === districtCode) ?? [];
  const features = mode === 'kecamatan' ? districts : villages;

  useEffect(() => {
    if (!districtCode && districts.length) setDistrictCode(districts[0].properties.code);
  }, [districtCode, districts]);

  return (
    <PanelSection title="Penilaian Wilayah" icon={ListChecks}>
      <div className="flex flex-col gap-2.5">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'kecamatan', label: `Kecamatan (${districts.length || 21})` },
            { value: 'desa', label: 'Desa/Kelurahan' },
          ]}
          size="sm"
        />
        {mode === 'desa' ? (
          <Dropdown
            value={districtCode}
            ariaLabel="Pilih kecamatan untuk penilaian desa"
            onChange={setDistrictCode}
            options={[{ value: '', label: 'Pilih kecamatan' }, ...districts.map((district) => ({ value: district.properties.code, label: `Kec. ${district.properties.name}` }))]}
          />
        ) : null}
        {!app.activeCategory ? (
          <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2 text-[11px] text-slate-500 dark:border-slate-700">
            Pilih kategori peta terlebih dahulu untuk mulai menilai wilayah.
          </p>
        ) : null}
        <div className="flex max-h-[340px] flex-col gap-1 overflow-y-auto pr-1 custom-scrollbar">
          {features.map((feature) => <VillageScoreRow key={feature.properties.id} feature={feature} />)}
          {!features.length ? (
            <p className="py-3 text-center text-xs text-slate-400">
              {mode === 'desa' ? 'Pilih kecamatan untuk menilai desa/kelurahan.' : 'Data kecamatan sedang dimuat.'}
            </p>
          ) : null}
        </div>
      </div>
    </PanelSection>
  );
}

function StatSection() {
  const app = useApp();
  const activeCategory = app.activeCategory;
  return (
    <PanelSection title={`Statistik${activeCategory ? ` · ${activeCategory.name}` : ''}`} icon={BarChart3}>
      <StatRows />
    </PanelSection>
  );
}

function StatRows() {
  const app = useApp();
  const activeCategory = app.activeCategory;
  const max = Math.max(1, ...RISK_SCORES.map((score) => app.stats.counts[score]));
  if (!activeCategory) return <p className="text-xs text-slate-400">Pilih kategori.</p>;
  return (
    <div className="flex flex-col gap-2">
      {RISK_SCORES.map((score) => {
        const count = app.stats.counts[score];
        return (
          <div key={score} className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-[4px] border border-slate-300 dark:border-slate-600" style={{ background: activeCategory.palette[score - 1] }} />
            <span className="w-20 shrink-0 truncate text-[11px] text-slate-600 dark:text-slate-300" title={activeCategory.bands[score - 1]}>{activeCategory.bands[score - 1]}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-full rounded-full transition-all" style={{ width: `${(count / max) * 100}%`, background: activeCategory.palette[score - 1] }} />
            </div>
            <span className="w-6 text-right text-[11px] font-semibold text-slate-700 dark:text-slate-200">{count}</span>
          </div>
        );
      })}
      <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg bg-white px-2 py-1.5 text-[11px] dark:bg-slate-900/40">
        <span className="h-3 w-3 rounded-[4px] border border-slate-300 dark:border-slate-600" style={{ background: activeCategory.noDataColor }} />
        <span className="text-slate-500 dark:text-slate-400">Belum data: <b className="text-slate-700 dark:text-slate-200">{app.stats.noData}</b></span>
        <span className="mx-1 h-3 w-px bg-slate-300 dark:bg-slate-700" />
        <span className="text-slate-500 dark:text-slate-400">Rata-rata: <b className="text-slate-700 dark:text-slate-200">{app.stats.average ?? '—'}</b></span>
      </div>
      <div className="text-[11px] text-slate-400">Wilayah dinilai: <span className="font-semibold text-slate-600 dark:text-slate-300">{app.stats.scored}/{app.stats.total}</span></div>
    </div>
  );
}

function VillageScoreRow({ feature }: { feature: import('@/pemetaan/lib/types').RegionFeature }) {
  const app = useApp();
  const activeCategory = app.activeCategory;
  const rec = activeCategory ? app.scores[`${activeCategory.id}::${feature.properties.id}`] : undefined;
  return (
    <div className="mb-1 flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900/30">
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-slate-700 dark:text-slate-200">{feature.properties.name}</span>
      <div className="flex gap-1">
        {RISK_SCORES.map((score) => {
          const active = rec?.score === score;
          return (
            <button
              key={score}
              type="button"
              title={`Skor ${score}`}
              aria-label={`Skor ${score} untuk ${feature.properties.name}`}
              disabled={!activeCategory}
              onClick={() => activeCategory && app.setScore(activeCategory.id, feature.properties.id, active ? null : score)}
              className={active ? 'h-5 w-5 rounded-full border-2 border-white ring-2 ring-slate-900/20 disabled:opacity-40' : 'h-5 w-5 rounded-full border border-slate-300 bg-white transition hover:scale-110 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800'}
              style={{ background: active ? activeCategory?.palette[score - 1] : undefined }}
            />
          );
        })}
      </div>
    </div>
  );
}
