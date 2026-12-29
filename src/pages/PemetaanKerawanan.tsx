/**
 * Halaman Pemetaan Kerawanan / Rekap Wilayah — terintegrasi SADEWA.
 * Peta selalu tampil sebagai fokus utama (seperti menu Peta), dengan panel
 * kontrol, penilaian, dan rekap wilayah di samping/bawah peta.
 */
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Filter, RefreshCw, AlertCircle, MapPinned, BarChart3 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Dropdown, DateRangePicker } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ReportCategory, ReportSubcategory } from '@/types';

const PemetaanDashboard = lazy(() =>
  import('@/pemetaan/components/dashboard/Dashboard').then(m => ({ default: m.Dashboard })),
);

type RekapItem = any;

function inRange(it: any, range: { start: string; end: string }): boolean {
  if (!range.start && !range.end) return true;
  const raw = it.waktuSubmit || it.tanggal || (typeof it.createdAt === 'number' ? new Date(it.createdAt).toISOString() : (it.createdAt as string) || '');
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return true;
  const d = new Date(ms);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (range.start && day < range.start) return false;
  if (range.end && day > range.end) return false;
  return true;
}

function pickField(it: any, patterns: RegExp[]): string {
  const dv = it?.dynamicValues || it?.parsed?.dynamic || it?.dynamic || {};
  const sources = [dv, it?.parsed || {}, it || {}];
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined || v === null) continue;
      const val = Array.isArray(v) ? v.join(', ') : String(v).trim();
      if (!val) continue;
      if (patterns.some((re) => re.test(k.toLowerCase()))) return val;
    }
  }
  return '';
}

function normName(v: string) {
  return String(v || '').replace(/\s+/g, ' ').trim();
}

type RegionFeature = { name: string; districtName?: string; polygons: number[][][][] }; // MultiPolygon coords

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  // ray casting
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}
function pointInPolygonCoords(lng: number, lat: number, poly: number[][][]): boolean {
  if (!poly.length) return false;
  if (!pointInRing(lng, lat, poly[0])) return false; // outside outer ring
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(lng, lat, poly[i])) return false; // in hole
  }
  return true;
}
function pointInFeature(lng: number, lat: number, f: RegionFeature): boolean {
  for (const poly of f.polygons) {
    if (pointInPolygonCoords(lng, lat, poly)) return true;
  }
  return false;
}
function toRegionFeatures(geo: any): RegionFeature[] {
  const feats = Array.isArray(geo?.features) ? geo.features : [];
  return feats.map((f: any) => {
    const g = f?.geometry;
    const props = f?.properties || {};
    let polygons: number[][][][] = [];
    if (g?.type === 'Polygon') polygons = [g.coordinates || []];
    else if (g?.type === 'MultiPolygon') polygons = g.coordinates || [];
    return {
      name: String(props.name || props.NAMOBJ || props.WADMKC || props.WADMKD || '').trim(),
      districtName: String(props.districtName || props.WADMKC || '').trim() || undefined,
      polygons,
    } as RegionFeature;
  }).filter((f: RegionFeature) => f.name && f.polygons.length);
}

function useRegionGeo() {
  const [kecamatan, setKecamatan] = useState<RegionFeature[]>([]);
  const [kelurahan, setKelurahan] = useState<RegionFeature[]>([]);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [kecRes, kelRes] = await Promise.all([
          fetch('/data/regions-kecamatan-full.geojson').then(r => r.ok ? r.json() : null).catch(() => null),
          fetch('/data/regions-kelurahan-full.geojson').then(r => r.ok ? r.json() : null).catch(() => null),
        ]);
        if (!alive) return;
        if (kecRes) setKecamatan(toRegionFeatures(kecRes));
        if (kelRes) setKelurahan(toRegionFeatures(kelRes));
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, []);
  return { kecamatan, kelurahan };
}

function resolveWilayah(it: any, kecFeatures: RegionFeature[], kelFeatures: RegionFeature[]) {
  const lat = Number(it?.lat ?? it?.latitude);
  const lng = Number(it?.lng ?? it?.longitude);
  let kecamatan = '';
  let desa = '';

  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    // Prefer kelurahan match because it gives both desa and kecamatan (districtName)
    const kel = kelFeatures.find(f => pointInFeature(lng, lat, f));
    if (kel) {
      desa = kel.name;
      kecamatan = kel.districtName || '';
    }
    if (!kecamatan) {
      const kec = kecFeatures.find(f => pointInFeature(lng, lat, f));
      if (kec) kecamatan = kec.name;
    }
  }

  // fallback to explicit fields if coords didn't resolve
  if (!kecamatan) kecamatan = normName(pickField(it, [/^kecamatan$/, /^kec$/, /kecamatan/i]));
  if (!desa) desa = normName(pickField(it, [/^desa$/, /^kelurahan$/, /^kel$/, /^desa_kelurahan$/, /desa|kelurahan/i]));

  return {
    kecamatan: kecamatan || 'Tidak diketahui',
    desa: desa || '—',
  };
}

function useRekapItems(token: string | null) {
  const [items, setItems] = useState<RekapItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const refresh = async () => {
    if (!token) return;
    setLoading(true); setErr('');
    try {
      const r = await api<{ success: true; items: any[] }>('/api/admin/rekap?limit=2000', { headers: authHeaders(token) });
      setItems(Array.isArray(r.items) ? r.items : []);
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat data laporan.');
      setItems([]);
    } finally { setLoading(false); }
  };

  useEffect(() => { void refresh(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return { items, loading, err, refresh };
}

function WilayahRecap({ items, kecFeatures, kelFeatures }: { items: RekapItem[]; kecFeatures: RegionFeature[]; kelFeatures: RegionFeature[] }) {
  const rows = useMemo(() => {
    const map = new Map<string, { kecamatan: string; desa: string; total: number }>();
    for (const it of items) {
      const wilayah = resolveWilayah(it, kecFeatures, kelFeatures);
      const kecamatan = wilayah.kecamatan || 'Tidak diketahui';
      const desa = wilayah.desa || '—';
      const key = `${kecamatan.toLowerCase()}||${desa.toLowerCase()}`;
      const cur = map.get(key) || { kecamatan, desa, total: 0 };
      cur.total += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.kecamatan.localeCompare(b.kecamatan) || a.desa.localeCompare(b.desa));
  }, [items, kecFeatures, kelFeatures]);

  const kecRows = useMemo(() => {
    const map = new Map<string, { kecamatan: string; total: number }>();
    for (const r of rows) {
      const k = r.kecamatan;
      const key = k.toLowerCase();
      const cur = map.get(key) || { kecamatan: k, total: 0 };
      cur.total += r.total;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.kecamatan.localeCompare(b.kecamatan));
  }, [rows]);

  return (
    <div className="flex flex-col gap-3">
      <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900/30">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <BarChart3 className="h-3.5 w-3.5 text-blue-500" /> Per Kecamatan
          </h4>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">{kecRows.length} wilayah</span>
        </div>
        <div className="max-h-52 overflow-y-auto custom-scrollbar">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-[1] bg-slate-50 text-left dark:bg-slate-900/90">
              <tr>
                <th className="w-9 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">No</th>
                <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Kecamatan</th>
                <th className="w-20 px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider text-slate-400">Laporan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {kecRows.length === 0 ? (
                <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">Belum ada data laporan.</td></tr>
              ) : kecRows.map((r, i) => (
                <tr key={r.kecamatan + i} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-3 py-2 tabular-nums text-slate-400">{i + 1}</td>
                  <td className="px-2 py-2 font-medium text-slate-700 dark:text-slate-200">{r.kecamatan}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-blue-600 dark:text-blue-400">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900/30">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <MapPinned className="h-3.5 w-3.5 text-emerald-500" /> Per Desa/Kelurahan
          </h4>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">{rows.length} wilayah</span>
        </div>
        <div className="max-h-72 overflow-y-auto custom-scrollbar">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-[1] bg-slate-50 text-left dark:bg-slate-900/90">
              <tr>
                <th className="w-9 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">No</th>
                <th className="px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Desa/Kelurahan</th>
                <th className="w-20 px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider text-slate-400">Jumlah</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.length === 0 ? (
                <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">Belum ada data laporan.</td></tr>
              ) : rows.map((r, i) => (
                <tr key={`${r.kecamatan}-${r.desa}-${i}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-3 py-2 tabular-nums text-slate-400">{i + 1}</td>
                  <td className="px-2 py-2">
                    <div className="font-medium text-slate-700 dark:text-slate-200">{r.desa}</div>
                    <div className="mt-0.5 text-[10px] text-slate-400">Kec. {r.kecamatan}</div>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function PemetaanContent() {
  const { token, isSuper, user } = useAuth();
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [catId, setCatId] = useState('');
  const [subId, setSubId] = useState('');
  const [range, setRange] = useState<{ start: string; end: string }>({ start: '', end: '' });

  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>(
          '/api/admin/categories', { headers: authHeaders(token) },
        );
        setCats(r.categories || []);
        setSubs(r.subcategories || []);
      } catch { /* ignore */ }
    })();
  }, [token]);

  const { items, loading, err, refresh } = useRekapItems(token);
  const { kecamatan: kecFeatures, kelurahan: kelFeatures } = useRegionGeo();
  const userScopes = useMemo(() => (user?.categoryScopes || []) as string[], [user?.categoryScopes]);

  const filtered = useMemo(() =>
    items.filter(it => {
      if (!isSuper && userScopes.length && !userScopes.includes(it.categoryId || '')) return false;
      if (catId && it.categoryId !== catId) return false;
      if (subId && it.subcategoryId !== subId) return false;
      if (!inRange(it, range)) return false;
      return true;
    }),
  [items, catId, subId, range, isSuper, userScopes]);

  const scopedCats = useMemo(
    () => (isSuper || !userScopes.length ? cats : cats.filter(c => userScopes.includes(c.id))),
    [cats, isSuper, userScopes],
  );
  const visibleSubs = useMemo(
    () => subs.filter(s => (!catId || s.categoryId === catId) && (isSuper || !userScopes.length || userScopes.includes(s.categoryId))),
    [subs, catId, isSuper, userScopes],
  );
  const catOpts = useMemo(
    () => [{ value: '', label: 'Semua kategori' }].concat(scopedCats.map(c => ({ value: c.id, label: c.name }))),
    [scopedCats],
  );
  const subOpts = useMemo(
    () => [{ value: '', label: 'Semua subkategori' }].concat(visibleSubs.map(s => ({ value: s.id, label: s.name }))),
    [visibleSubs],
  );
  const scopeNames = useMemo(
    () => userScopes.map(id => cats.find(c => c.id === id)?.name || id).filter(Boolean),
    [userScopes, cats],
  );

  const header = (
    <header className="shrink-0 space-y-2">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
        <Filter className="mb-1.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Kategori</span>
          <div className="mt-0.5 w-full sm:min-w-[160px]">
            <Dropdown value={catId} onChange={v => { setCatId(v); setSubId(''); }} options={catOpts} />
          </div>
        </div>
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Subkategori</span>
          <div className="mt-0.5 w-full sm:min-w-[180px]">
            <Dropdown value={subId} onChange={setSubId} options={subOpts} />
          </div>
        </div>
        <div className="block w-full sm:w-auto">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Rentang Tanggal</span>
          <div className="mt-0.5"><DateRangePicker start={range.start} end={range.end} onChange={setRange} /></div>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          title="Muat ulang data laporan"
          className="inline-flex min-h-[38px] items-center gap-1.5 self-end rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Muat
        </button>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {!isSuper ? (
            <span className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:border-blue-900/40 dark:bg-blue-500/10 dark:text-blue-300">
              Admin {scopeNames.join(', ') || '—'}
            </span>
          ) : null}
          <div className="text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200">{filtered.length}</span>{' '}
            <span className="text-slate-500">laporan</span>
          </div>
        </div>
      </div>
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />{err}
        </div>
      )}
    </header>
  );

  return (
    <Suspense fallback={
      <div className="flex flex-col gap-3 lg:h-[calc(100dvh-148px)] lg:min-h-[600px]" role="status" aria-live="polite" aria-busy="true">
        <div className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-end gap-3">
            {[160,180,220,96].map((w,i) => (
              <div key={i} className="space-y-1.5">
                <div className="h-2.5 w-14 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                <div className="h-[38px] animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" style={{ width: w }} />
              </div>
            ))}
          </div>
        </div>
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="relative flex h-[56vh] min-h-[360px] w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A] lg:h-auto lg:min-h-0">
            <div className="flex flex-col items-center text-center">
              <div className="relative flex h-14 w-14 items-center justify-center">
                <div aria-hidden="true" className="absolute inset-0 animate-spin rounded-full border-[3px] border-slate-200 border-t-blue-600 dark:border-slate-700" />
                <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-blue-700 shadow-sm"><img src="/assets/sadewa.svg" alt="SADEWA" className="h-5 w-5 object-contain" /></span>
              </div>
              <p className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-100">Memuat peta wilayah…</p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Menyiapkan peta dan panel pemetaan</p>
            </div>
          </div>
          <div className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="border-b border-slate-100 px-3 pb-3 pt-3.5 dark:border-slate-800">
              <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
              <div className="mt-2 h-3 w-44 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
              <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/60">
                {[0,1,2].map((i) => <div key={i} className="h-8 animate-pulse rounded-lg bg-white/70 dark:bg-slate-700/60" />)}
              </div>
            </div>
            <div className="space-y-3 p-3">
              {[96, 120, 72].map((h, i) => (
                <div key={i} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/30">
                  <div className="mb-2 h-3 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
                  <div className="animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" style={{ height: h }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    }>
      <PemetaanDashboard
        reportPoints={[]}
        loading={false}
        header={header}
        recap={<WilayahRecap items={filtered} kecFeatures={kecFeatures} kelFeatures={kelFeatures} />}
      />
    </Suspense>
  );
}

export default function PemetaanKerawanan() {
  return <PemetaanContent />;
}
