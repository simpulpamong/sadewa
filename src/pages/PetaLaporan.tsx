import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MapPinned, Layers, Maximize2, Minimize2, Navigation, Crosshair, Plus, Minus,
  Info, RefreshCw, Filter, ExternalLink, FolderOpen, Calendar, User, MapPin as Pin, Route, 
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth, authHeaders } from '@/context/AuthContext';
import { cn } from '@/lib/cn';
import { DateRangePicker, Modal, Dropdown, ImageLightbox, type LightboxImage } from '@/components/ui';
import type { ReportCategory, ReportSubcategory } from '@/types';

declare const window: any;

const CENTER: [number, number] = [-7.8695, 111.462]; // Ponorogo
const ZOOM = 12;
const TILES: Record<string, { url: string; attr: string; label: string; maxZoom: number }> = {
  osm: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap', label: 'OSM', maxZoom: 19 },
  satellite: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Esri', label: 'Satelit', maxZoom: 19 },
  hybrid: { url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', attr: 'Google', label: 'Hybrid', maxZoom: 20 },
  google_sat: { url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', attr: 'Google', label: 'G.Sat', maxZoom: 20 },
};
const PALETTE_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#ef4444', '#8b5cf6', '#0891b2', '#e11d48', '#65a30d', '#ea580c', '#0ea5e9'];

function ensureLeaflet(cb: () => void) {
  if (window.L) { cb(); return; }
  if (window.__lfLoading) return;
  window.__lfLoading = true;
  if (!document.getElementById('leaflet-css-sa')) {
    const l = document.createElement('link'); l.id = 'leaflet-css-sa'; l.rel = 'stylesheet'; l.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(l);
  }
  const s = document.createElement('script');
  s.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
  s.onload = () => { window.__lfLoading = false; cb(); };
  s.onerror = () => { window.__lfLoading = false; };
  document.head.appendChild(s);
}
function esc(s: string) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

type Point = {
  id: string; lat: number; lng: number; reportId?: string; categoryId?: string; subcategoryId?: string;
  categoryName?: string; subcategoryName?: string; lokasi?: string; pelapor?: string; tanggal?: string;
  waktuSubmit?: string; jumlahFoto?: number; folderDrive?: string; alamatFoto?: string; waktuFoto?: string;
  googleMaps?: string; photos?: any[]; keterangan?: string; status?: string;
};

// Batas pakem wilayah Jawa Timur (termasuk Madura/Bawean). Titik di luar area ini tidak ditampilkan.
const EAST_JAVA_BOUNDS = { minLat: -8.95, maxLat: -4.85, minLng: 110.7, maxLng: 116.5 } as const;
function isInEastJava(lat: number, lng: number): boolean {
  return lat >= EAST_JAVA_BOUNDS.minLat && lat <= EAST_JAVA_BOUNDS.maxLat
    && lng >= EAST_JAVA_BOUNDS.minLng && lng <= EAST_JAVA_BOUNDS.maxLng;
}

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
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
  if (!pointInRing(lng, lat, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) if (pointInRing(lng, lat, poly[i])) return false;
  return true;
}
function pointInGeoJson(lng: number, lat: number, geo: any): boolean {
  const feats = Array.isArray(geo?.features) ? geo.features : [];
  for (const f of feats) {
    const g = f?.geometry;
    if (!g) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) {
      if (pointInPolygonCoords(lng, lat, poly as number[][][])) return true;
    }
  }
  return false;
}

function inRange(it: any, range: { start: string; end: string }): boolean {
  if (!range.start && !range.end) return true;
  const raw = it.waktuSubmit || it.tanggal || (it.createdAt?.toDate ? it.createdAt.toDate().toISOString() : '');
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return true;
  const d = new Date(ms);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (range.start && day < range.start) return false;
  if (range.end && day > range.end) return false;
  return true;
}

export default function PetaLaporan() {
  const { token, isSuper, user } = useAuth();
  const [cats, setCats] = useState<ReportCategory[]>([]);
  const [subs, setSubs] = useState<ReportSubcategory[]>([]);
  const [items, setItems] = useState<Point[]>([]);
  const [outsideCount, setOutsideCount] = useState(0);
  const [ponorogoGeo, setPonorogoGeo] = useState<any>(null);
  const [catId, setCatId] = useState('');
  const [subId, setSubId] = useState('');
  const [dateRange, setDateRange] = useState<{ start: string; end: string }>({ start: '', end: '' });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [selected, setSelected] = useState<Point | null>(null);
  const [lb, setLb] = useState<{ open: boolean; images: LightboxImage[]; index: number }>({ open: false, images: [], index: 0 });
  const mapRef = useRef<any>(null);
  const baseRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [base, setBase] = useState('osm');
  const [layerOpen, setLayerOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const wrapId = 'sa-map-wrap';
  const divId = 'sa-map-div';

  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ success: true; categories: ReportCategory[]; subcategories: ReportSubcategory[] }>('/api/admin/categories', { headers: authHeaders(token) });
        setCats(r.categories || []);
        setSubs(r.subcategories || []);
      } catch { /* ignore */ }
    })();
  }, [token]);

  useEffect(() => { if (!isSuper && cats.length === 1 && !catId) setCatId(cats[0].id); }, [cats, isSuper, catId]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true); setErr('');
    try {
      const q = new URLSearchParams({ limit: '1000' });
      if (catId) q.set('categoryId', catId);
      if (subId) q.set('subcategoryId', subId);
      const r = await api<{ success: true; items: any[] }>(`/api/admin/rekap?${q}`, { headers: authHeaders(token) });
      let outside = 0;
      const pts = (r.items || []).filter((it: any) => inRange(it, dateRange)).map((it: any): Point | null => {
        const lat = Number(it.lat ?? it.latitude); const lng = Number(it.lng ?? it.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (!isInEastJava(lat, lng)) { outside += 1; return null; }
        return {
          id: it.id, lat, lng, reportId: it.reportId, categoryId: it.categoryId, subcategoryId: it.subcategoryId,
          categoryName: it.categoryName || cats.find((c) => c.id === it.categoryId)?.name,
          subcategoryName: it.subcategoryName || subs.find((s) => s.id === it.subcategoryId)?.name,
          lokasi: it.lokasi, pelapor: it.pelapor, tanggal: it.tanggal, waktuSubmit: it.waktuSubmit,
          jumlahFoto: it.jumlahFoto, folderDrive: it.folderDrive, alamatFoto: it.alamatFoto, waktuFoto: it.waktuFoto,
          googleMaps: it.googleMaps, photos: it.photos, keterangan: it.keterangan, status: it.status,
        };
      }).filter(Boolean) as Point[];
      setItems(pts);
      setOutsideCount(outside);
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }, [catId, subId, token, cats, subs, dateRange]);
  useEffect(() => { void load(); }, [load]);

  const visibleSubs = subs.filter((s) => !catId || s.categoryId === catId);
  const colorFor = useCallback((p: Point) => {
    const key = p.subcategoryId || p.categoryId || '';
    const arr = subs.length ? subs : cats;
    const idx = Math.max(0, arr.findIndex((x: any) => x.id === key));
    return PALETTE_COLORS[idx % PALETTE_COLORS.length] || '#2563eb';
  }, [subs, cats]);

  useEffect(() => {
    ensureLeaflet(() => {
      const L = window.L; const el = document.getElementById(divId); if (!el) return;
      if (mapRef.current) { try { mapRef.current.remove(); } catch {} mapRef.current = null; }
      const map = L.map(divId, { center: CENTER, zoom: ZOOM, zoomControl: false });
      mapRef.current = map;
      baseRef.current = L.tileLayer(TILES.osm.url, { attribution: TILES.osm.attr, maxZoom: TILES.osm.maxZoom }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      setTimeout(() => { map.invalidateSize(); setReady(true); }, 80);
    });
    return () => { setReady(false); if (mapRef.current) { try { mapRef.current.remove(); } catch {} mapRef.current = null; } };
  }, []);

  // Batas kabupaten ringan (regions-kabupaten) menggantikan berkas geojson besar.
  useEffect(() => {
    const L = window.L; const map = mapRef.current;
    if (!ready || !L || !map) return;
    let alive = true;
    fetch('/data/regions-kabupaten.geojson').then((r) => (r.ok ? r.json() : null)).then((data) => {
      if (!alive || !data || !mapRef.current) return;
      setPonorogoGeo(data);
      try {
        L.geoJSON(data, {
          style: { color: '#0f172a', weight: 2.5, opacity: 0.9, fillColor: '#34d399', fillOpacity: 0.06 },
          interactive: false,
        }).addTo(mapRef.current);
      } catch {}
    }).catch(() => {});
    return () => { alive = false; };
  }, [ready]);

  useEffect(() => {
    const L = window.L; const map = mapRef.current; const group = layerRef.current;
    if (!L || !map || !group || !ready) return;
    group.clearLayers();
    items.forEach((p) => {
      const insidePonorogo = ponorogoGeo ? pointInGeoJson(p.lng, p.lat, ponorogoGeo) : true;
      const c = insidePonorogo ? colorFor(p) : '#f59e0b';
      const stroke = insidePonorogo ? '#fff' : '#92400e';
      const m = L.circleMarker([p.lat, p.lng], { radius: 9, color: stroke, weight: 2, fillColor: c, fillOpacity: 0.92 });
      m.on('mouseover', function (this: any) { this.setStyle({ radius: 11, weight: 3 }); });
      m.on('mouseout', function (this: any) { this.setStyle({ radius: 9, weight: 2 }); });
      m.on('click', () => { setSelected(p); try { map.panTo([p.lat, p.lng], { animate: true }); } catch {} });
      const areaBadge = insidePonorogo
        ? `<span style="display:inline-block;margin-bottom:6px;padding:2px 7px;border-radius:999px;background:#ecfdf5;color:#047857;font-size:10px;font-weight:700">Dalam wilayah Ponorogo</span>`
        : `<span style="display:inline-block;margin-bottom:6px;padding:2px 7px;border-radius:999px;background:#fffbeb;color:#b45309;font-size:10px;font-weight:700">Luar wilayah Ponorogo</span>`;
      const tip = `
        <div style="min-width:220px;max-width:280px;font-family:Inter,system-ui,sans-serif;line-height:1.35">
          <div style="font-weight:700;font-size:12px;color:#0f172a;margin-bottom:4px">${esc(p.reportId || 'Laporan')}</div>
          <div style="font-size:10px;color:#2563eb;font-weight:600;margin-bottom:4px">${esc(p.categoryName || p.categoryId || '-')} · ${esc(p.subcategoryName || p.subcategoryId || '-')}</div>
          ${areaBadge}
          <div style="font-size:11px;color:#334155"><b>Lokasi:</b> ${esc(p.lokasi || '-')}</div>
          <div style="font-size:11px;color:#334155"><b>Tanggal:</b> ${esc(p.tanggal || p.waktuSubmit || '-')}</div>
          <div style="font-size:11px;color:#334155"><b>Pelapor:</b> ${esc(p.pelapor || '-')}</div>
          <div style="font-size:11px;color:#334155"><b>Foto:</b> ${Number(p.jumlahFoto || 0)} foto</div>
        </div>`;
      m.bindTooltip(tip, { direction: 'top', offset: [0, -8], opacity: 1, className: 'sa-map-tooltip' });
      m.addTo(group);
    });
    if (items.length) { try { map.fitBounds(L.latLngBounds(items.map((p) => [p.lat, p.lng])), { padding: [30, 30], maxZoom: 16 }); } catch {} }
    else map.setView(CENTER, ZOOM);
  }, [items, ready, colorFor, ponorogoGeo]);

  const setBasemap = (id: string) => {
    const L = window.L, map = mapRef.current, t = TILES[id];
    if (!L || !map || !t) return;
    if (baseRef.current) map.removeLayer(baseRef.current);
    baseRef.current = L.tileLayer(t.url, { attribution: t.attr, maxZoom: t.maxZoom }).addTo(map);
    setBase(id); setLayerOpen(false);
  };
  const toggleFs = () => {
    const el = document.getElementById(wrapId); if (!el) return;
    if (!document.fullscreenElement) { el.requestFullscreen?.().then(() => setIsFs(true)).catch(() => {}); }
    else { document.exitFullscreen?.(); setIsFs(false); }
  };
  useEffect(() => {
    const h = () => { setIsFs(!!document.fullscreenElement); setTimeout(() => mapRef.current?.invalidateSize?.(), 120); };
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  useEffect(() => {
    const onR = () => setTimeout(() => mapRef.current?.invalidateSize?.(), 120);
    window.addEventListener('resize', onR);
    return () => window.removeEventListener('resize', onR);
  }, []);
  const locate = () => {
    const map = mapRef.current, L = window.L; if (!map || !L) return;
    map.locate({ setView: true, maxZoom: 16 });
    map.once('locationfound', (e: any) => { L.circleMarker(e.latlng, { radius: 7, color: '#2563eb', fillColor: '#3b82f6', fillOpacity: .9, weight: 2 }).addTo(map); });
  };

  const openPhotos = (p: Point, startIndex = 0) => {
    const imgs: LightboxImage[] = (Array.isArray(p.photos) ? p.photos : []).map((ph: any) => ({
      src: ph.fileId ? `https://drive.google.com/thumbnail?id=${ph.fileId}&sz=w1600` : (ph.link || ''),
      name: ph.namaFile,
      fileId: ph.fileId,
      link: ph.link || '',
    })).filter((x: LightboxImage) => x.src || x.fileId || x.link);
    if (imgs.length) setLb({ open: true, images: imgs, index: Math.min(Math.max(0, startIndex), imgs.length - 1) });
    else if (p.folderDrive) window.open(p.folderDrive, '_blank', 'noopener,noreferrer');
  };

  const legendSubs = (catId ? subs.filter((s) => s.categoryId === catId) : subs).slice(0, 12);

  const inPonorogoCount = ponorogoGeo ? items.filter((p) => pointInGeoJson(p.lng, p.lat, ponorogoGeo)).length : items.length;
  const outPonorogoCount = ponorogoGeo ? items.length - inPonorogoCount : 0;

  return (
    <div className="flex flex-col gap-3 h-[calc(100dvh-148px)] min-h-[520px]">
      {/* Filter */}
      <div className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-2 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
          <Filter className="mb-2 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <div className="block w-full sm:w-auto">
            <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Kategori</span>
            <div className="mt-0.5 w-full sm:min-w-[150px]">
              <Dropdown value={catId} onChange={(v) => { setCatId(v); setSubId(''); }} options={(isSuper ? [{ value: '', label: 'Semua' }] : []).concat(cats.map((c) => ({ value: c.id, label: c.name })))} />
            </div>
          </div>
          <div className="block w-full sm:w-auto">
            <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Subkategori</span>
            <div className="mt-0.5 w-full sm:min-w-[170px]">
              <Dropdown value={subId} onChange={setSubId} options={[{ value: '', label: 'Semua' }].concat(visibleSubs.map((s) => ({ value: s.id, label: s.name })))} />
            </div>
          </div>
          <div className="block w-full sm:w-auto">
            <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Rentang Tanggal</span>
            <div className="mt-0.5"><DateRangePicker start={dateRange.start} end={dateRange.end} onChange={setDateRange} /></div>
          </div>
          <div className="flex items-end gap-2 self-end">
            <button type="button" onClick={() => void load()} className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />Muat
            </button>
            <span className="inline-flex min-h-[38px] items-center rounded-lg bg-slate-100 px-2.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {items.length} titik
            </span>
          </div>
          <div className="flex min-h-[38px] flex-wrap items-center gap-1.5 self-end sm:ml-auto">
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-500/10 dark:text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />Dalam Ponorogo: {inPonorogoCount}
            </span>
            {outPonorogoCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700 dark:border-amber-900/40 dark:bg-amber-500/10 dark:text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-500" />Luar Ponorogo: {outPonorogoCount}
              </span>
            )}
            {outsideCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700 dark:border-rose-900/40 dark:bg-rose-500/10 dark:text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-500" />Luar Jawa Timur: {outsideCount}
              </span>
            )}
          </div>
        </div>
      </div>

      {!isSuper ? (
        <div className="shrink-0">
          <span className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:border-blue-900/40 dark:bg-blue-500/10 dark:text-blue-300">
            Admin {(user?.categoryScopes || []).map((id) => cats.find((c) => c.id === id)?.name || id).filter(Boolean).join(', ') || '—'}
          </span>
        </div>
      ) : null}
      {err ? <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-400 shrink-0">{err}</div> : null}

      {/* Peta */}
      <div id={wrapId} className={cn('relative flex-1 min-h-[320px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm dark:border-slate-800 dark:bg-slate-900', isFs ? 'h-screen min-h-screen' : '')}>
        <div id={divId} className="absolute inset-0" />
        {!ready ? <div className="absolute inset-0 grid place-items-center text-sm text-slate-500">Memuat peta…</div> : null}

        {/* Kontrol peta (rapi, vertikal) */}
        <div className="absolute left-[10px] top-[10px] z-[800] flex flex-col gap-1">
          <MapBtn title="Perbesar" onClick={() => mapRef.current?.zoomIn()}><Plus className="h-3.5 w-3.5" /></MapBtn>
          <MapBtn title="Perkecil" onClick={() => mapRef.current?.zoomOut()}><Minus className="h-3.5 w-3.5" /></MapBtn>
          <MapBtn title="Lokasi saya" onClick={locate} className="text-blue-600 dark:text-blue-400"><Navigation className="h-3.5 w-3.5" /></MapBtn>
          <MapBtn title="Reset ke Ponorogo" onClick={() => mapRef.current?.setView(CENTER, ZOOM)} className="text-amber-500"><Crosshair className="h-3.5 w-3.5" /></MapBtn>
        </div>

        <div className="absolute right-[10px] top-[10px] z-[800] flex items-center gap-1">
          <div className="relative">
            <MapBtn title="Layer peta" active={layerOpen} onClick={() => { setLayerOpen((v) => !v); }}><Layers className="h-3.5 w-3.5" /></MapBtn>
            {layerOpen ? (
              <div className="absolute right-0 top-[38px] min-w-[160px] rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800">
                <p className="px-3 pb-1 pt-1.5 text-[9px] font-extrabold uppercase tracking-widest text-slate-400">Gambar Peta / Basemap</p>
                {Object.entries(TILES).map(([id, t]) => (
                  <button key={id} type="button" onClick={() => setBasemap(id)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-[.72rem] font-semibold hover:bg-slate-50 dark:hover:bg-slate-700', base === id ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200')}>
                    <span className={cn('h-2 w-2 rounded-full', base === id ? 'bg-blue-500' : 'bg-slate-300 dark:bg-slate-600')} />{t.label}{base === id ? <span className="ml-auto text-blue-500">✓</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <MapBtn title={isFs ? 'Keluar fullscreen' : 'Fullscreen'} onClick={toggleFs}>{isFs ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}</MapBtn>
        </div>

        <div className="absolute bottom-[14px] left-[10px] z-[800] flex flex-col items-start gap-1.5">
          {legendOpen ? (
            <div className="max-h-[220px] min-w-[170px] overflow-y-auto rounded-xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur-sm custom-scrollbar dark:border-slate-700 dark:bg-slate-800/95">
              <p className="mb-1.5 text-[9px] font-extrabold uppercase tracking-widest text-slate-400">Area</p>
              <div className="mb-2 space-y-1">
                <div className="flex items-center gap-2 py-0.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Dalam wilayah Ponorogo</span>
                </div>
                <div className="flex items-center gap-2 py-0.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" />
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Luar Ponorogo (masih Jawa Timur)</span>
                </div>
                <div className="flex items-center gap-2 py-0.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500" />
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Luar Jawa Timur (tidak ditampilkan)</span>
                </div>
              </div>
              <p className="mb-1.5 text-[9px] font-extrabold uppercase tracking-widest text-slate-400">Legenda Subkategori</p>
              {legendSubs.map((s: any, i: number) => (
                <div key={s.id} className="flex items-center gap-2 py-0.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: PALETTE_COLORS[i % PALETTE_COLORS.length] }} />
                  <span className="truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">{s.name}</span>
                </div>
              ))}
              {!legendSubs.length ? cats.map((c: any, i: number) => (
                <div key={c.id} className="flex items-center gap-2 py-0.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: PALETTE_COLORS[i % PALETTE_COLORS.length] }} />
                  <span className="truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">{c.name}</span>
                </div>
              )) : null}
            </div>
          ) : null}
          <button type="button" onClick={() => setLegendOpen((v) => !v)} className={cn('flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold shadow-md backdrop-blur-sm', legendOpen ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 bg-white/90 text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200')}><Info className="h-3 w-3" />Legenda</button>
        </div>
      </div>

      {/* Detail titik */}
      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.reportId ? `Detail Laporan — ${selected.reportId}` : 'Detail Titik Laporan'}
        icon={<MapPinned className="h-4 w-4 text-blue-400" />}
        size="md"
        footer={selected ? (
          <div className="flex flex-wrap gap-2">
            <a href={selected.googleMaps || `https://www.google.com/maps?q=${selected.lat},${selected.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"><ExternalLink className="h-3.5 w-3.5" />Google Maps</a>
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${selected.lat},${selected.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><Route className="h-3.5 w-3.5" />Rute</a>
            {selected.folderDrive ? <a href={selected.folderDrive} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><FolderOpen className="h-3.5 w-3.5" />Drive</a> : null}
          </div>
        ) : undefined}
      >
        {selected ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200/60 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:border-blue-900/40 dark:bg-blue-500/10 dark:text-blue-300">{selected.categoryName || selected.categoryId || '-'} · {selected.subcategoryName || selected.subcategoryId || '-'}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/60 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-500/10 dark:text-emerald-300"><Pin className="h-3 w-3" />GPS</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <InfoRow icon={Pin} label="Lokasi" value={selected.lokasi} />
              <InfoRow icon={Calendar} label="Tanggal / Waktu" value={selected.tanggal || selected.waktuSubmit} />
              <InfoRow icon={User} label="Pelapor / Petugas" value={selected.pelapor} />
              <InfoRow icon={Navigation} label="Koordinat" value={`${selected.lat.toFixed(6)}, ${selected.lng.toFixed(6)}`} mono />
              <InfoRow icon={Pin} label="Area" value={ponorogoGeo ? (pointInGeoJson(selected.lng, selected.lat, ponorogoGeo) ? 'Dalam wilayah Ponorogo' : 'Luar wilayah Ponorogo (Jawa Timur)') : 'Memuat batas wilayah…'} />
            </div>

            {selected.alamatFoto ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/40">
                <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Alamat (resolusi foto)</span>
                <span className="text-slate-700 dark:text-slate-200 break-words">{selected.alamatFoto}</span>
              </div>
            ) : null}

            {/* Foto */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Foto ({Number(selected.jumlahFoto ?? (selected.photos?.length || 0))})</span>
                {selected.waktuFoto ? <span className="text-[10px] text-slate-400">Waktu foto: {selected.waktuFoto}</span> : null}
              </div>
              {Array.isArray(selected.photos) && selected.photos.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {selected.photos.slice(0, 6).map((ph: any, i: number) => {
                    const thumb = ph.fileId ? `https://drive.google.com/thumbnail?id=${ph.fileId}&sz=w400` : (ph.link || '');
                    return (
                      <button key={ph.fileId || ph.link || i} type="button" onClick={() => openPhotos(selected, i)}
                        className="group relative aspect-square overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                        {thumb ? (
                          <img src={thumb} alt={ph.namaFile || `Foto ${i + 1}`} className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]" loading="lazy"
                            onError={(e) => {
                              const img = e.currentTarget as HTMLImageElement;
                              const step = Number(img.dataset.fallback || '0');
                              const cands = ph.fileId ? [
                                `https://drive.google.com/thumbnail?id=${ph.fileId}&sz=w400`,
                                `https://lh3.googleusercontent.com/d/${ph.fileId}=w400`,
                                ph.link || '',
                              ].filter(Boolean) : [ph.link || ''].filter(Boolean);
                              const next = cands[step + 1];
                              if (next) { img.dataset.fallback = String(step + 1); img.src = next; }
                              else { img.style.display = 'none'; (img.nextElementSibling as HTMLElement | null)?.classList.remove('hidden'); }
                            }} />
                        ) : null}
                        <div className={thumb ? 'hidden absolute inset-0 grid place-items-center text-[10px] text-slate-400 p-2 text-center' : 'absolute inset-0 grid place-items-center text-[10px] text-slate-400 p-2 text-center'}>
                          <span>Preview tidak tersedia</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 px-3 py-4 text-center text-xs text-slate-400">
                  Tidak ada foto terlampir. {selected.folderDrive ? <button type="button" onClick={() => window.open(selected.folderDrive!, '_blank', 'noopener,noreferrer')} className="text-blue-500 font-semibold hover:underline">Buka Drive</button> : null}
                </div>
              )}
              {Array.isArray(selected.photos) && selected.photos.length > 6 ? (
                <button type="button" onClick={() => openPhotos(selected, 0)} className="mt-2 text-[11px] font-semibold text-blue-600 hover:underline">Lihat semua foto ({selected.photos.length})</button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <ImageLightbox
        open={lb.open}
        images={lb.images}
        index={lb.index}
        onClose={() => setLb(s => ({ ...s, open: false }))}
        onIndex={(i) => setLb(s => ({ ...s, index: i }))}
      />
    </div>
  );
}

function InfoRow({ icon: Icon, label, value, mono }: { icon: any; label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex min-w-0 gap-2.5 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/20">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800"><Icon className="h-3.5 w-3.5" /></span>
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
        <div className={cn('mt-0.5 break-words text-[13px] font-semibold text-slate-800 dark:text-slate-100', mono && 'font-mono text-[11px]')}>{value && String(value).trim() ? value : '-'}</div>
      </div>
    </div>
  );
}

function MapBtn({ children, onClick, title, active, className }: { children: React.ReactNode; onClick: () => void; title?: string; active?: boolean; className?: string }) {
  return (
    <button type="button" title={title} onClick={onClick} className={cn('grid h-8 w-8 place-items-center rounded-lg border shadow-sm backdrop-blur-sm transition-all', active ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 bg-white/95 text-slate-700 hover:border-blue-400 hover:bg-blue-600 hover:text-white dark:border-slate-700 dark:bg-slate-800/95 dark:text-slate-200', className)}>
      {children}
    </button>
  );
}
