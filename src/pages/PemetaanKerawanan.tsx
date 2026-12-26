
/**
 * Halaman Pemetaan Kerawanan / Rekap Wilayah — terintegrasi SADEWA.
 * Menampilkan peta choropleth wilayah dan rekap jumlah laporan per wilayah
 * (kecamatan/desa) tanpa menampilkan titik lokasi laporan.
 */
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Filter, Layers, RefreshCw, AlertCircle, MapPinned, BarChart3 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { Dropdown, DateRangePicker } from '@/components/ui';
import { AppProvider as PemetaanProvider } from '@/pemetaan/lib/store';
import { ToastViewport } from '@/pemetaan/components/ui/ToastViewport';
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
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-500" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Rekap per Kecamatan</h3>
          </div>
          <span className="text-[11px] text-slate-500">{kecRows.length} kecamatan</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/40 text-left">
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-12">No</th>
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Kecamatan</th>
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-28 text-right">Jumlah Laporan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {kecRows.length === 0 ? (
                <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-400">Belum ada data laporan.</td></tr>
              ) : kecRows.map((r, i) => (
                <tr key={r.kecamatan + i} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20">
                  <td className="px-4 py-2.5 text-slate-500 tabular-nums">{i + 1}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">{r.kecamatan}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-blue-600 dark:text-blue-400 tabular-nums">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPinned className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Rekap per Desa/Kelurahan</h3>
          </div>
          <span className="text-[11px] text-slate-500">{rows.length} wilayah</span>
        </div>
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto custom-scrollbar">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-[1]">
              <tr className="bg-slate-50 dark:bg-slate-900/40 text-left">
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-12">No</th>
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Kecamatan</th>
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Desa/Kelurahan</th>
                <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 w-28 text-right">Jumlah</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-400">Belum ada data laporan.</td></tr>
              ) : rows.map((r, i) => (
                <tr key={`${r.kecamatan}-${r.desa}-${i}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20">
                  <td className="px-4 py-2.5 text-slate-500 tabular-nums">{i + 1}</td>
                  <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">{r.kecamatan}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-200">{r.desa}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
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

  const visibleSubs = subs.filter(s => !catId || s.categoryId === catId);
  const catOpts = useMemo(() => (isSuper ? [{ value: '', label: 'Semua kategori' }] : []).concat(cats.map(c => ({ value: c.id, label: c.name }))), [cats, isSuper]);
  const subOpts = useMemo(() => [{ value: '', label: 'Semua subkategori' }].concat(visibleSubs.map(s => ({ value: s.id, label: s.name }))), [visibleSubs]);

  return (
    <div className="space-y-4">

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-sm overflow-hidden">
        <div className="flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800">
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-500" />
            Filter Rekap Wilayah
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-300">
              {filtered.length} laporan
            </span>
          </span>
          <button type="button" onClick={() => void refresh()} disabled={loading}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition" title="Muat ulang">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
        </div>
        <div className="px-4 pb-3.5 pt-2.5">
          <div className="flex flex-wrap gap-x-3 gap-y-2 items-end">
            <Filter className="h-3.5 w-3.5 text-slate-400 mb-1.5 shrink-0" />
            <div className="block w-full sm:w-auto">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Kategori</span>
              <div className="mt-0.5 w-full sm:min-w-[160px]">
                <Dropdown value={catId} onChange={v => { setCatId(v); setSubId(''); }} options={catOpts} />
              </div>
            </div>
            <div className="block w-full sm:w-auto">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Subkategori</span>
              <div className="mt-0.5 w-full sm:min-w-[180px]">
                <Dropdown value={subId} onChange={setSubId} options={subOpts} />
              </div>
            </div>
            <div className="block w-full sm:w-auto">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Rentang Tanggal</span>
              <div className="mt-0.5"><DateRangePicker start={range.start} end={range.end} onChange={setRange} /></div>
            </div>
          </div>
          {!isSuper && userScopes.length > 0 && (
            <div className="mt-2">
              <span className="inline-flex items-center rounded-full border border-blue-200/80 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                Admin {userScopes.map(id => cats.find(c => c.id === id)?.name || id).filter(Boolean).join(', ')}
              </span>
            </div>
          )}
          {err && (
            <div className="mt-2 flex items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />{err}
            </div>
          )}
        </div>
      </div>

      <WilayahRecap items={filtered} kecFeatures={kecFeatures} kelFeatures={kelFeatures} />

      <Suspense fallback={<div className="flex h-[72vh] min-h-[440px] items-center justify-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-500">Memuat peta wilayah…</div>}>
        <PemetaanDashboard reportPoints={[]} loading={false} />
      </Suspense>
    </div>
  );
}

export default function PemetaanKerawanan() {
  const { token } = useAuth();
  return (
    <PemetaanProvider token={token}>
      <PemetaanContent />
      <ToastViewport />
    </PemetaanProvider>
  );
}
