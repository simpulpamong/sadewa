import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin, Navigation, Search, Trash2, Check } from 'lucide-react';
import { Modal } from './Modal';
import { cn } from '@/lib/cn';
import { reverseGeocode } from '@/features/input/lib/geocoding';
import type { GeoAddress } from '@/features/input/lib/types';

/* -------------------------------------------------------------------------- */
/* Pemuatan Leaflet sesuai permintaan (ringan, tanpa dependensi bundling)      */
/* -------------------------------------------------------------------------- */

const LEAFLET_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
const LEAFLET_JS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
const TILES = {
  osm: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap', max: 19 },
  sat: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Esri', max: 19 },
};

function ensureLeaflet(cb: () => void) {
  const w = window as any;
  if (w.L) { cb(); return; }
  if (w.__saLeafletLoading) return;
  w.__saLeafletLoading = true;
  if (!document.getElementById('sa-leaflet-css')) {
    const link = document.createElement('link');
    link.id = 'sa-leaflet-css'; link.rel = 'stylesheet'; link.href = LEAFLET_CSS;
    document.head.appendChild(link);
  }
  const script = document.createElement('script');
  script.src = LEAFLET_JS;
  script.onload = () => { w.__saLeafletLoading = false; cb(); };
  script.onerror = () => { w.__saLeafletLoading = false; };
  document.head.appendChild(script);
}

export interface PickedLocation {
  lat: number;
  lng: number;
  address?: string;
}

export interface LocationPickerProps {
  open: boolean;
  onClose: () => void;
  initial?: { lat?: number; lng?: number } | null;
  onPick: (loc: PickedLocation) => void;
  title?: string;
}

/** Modal peta Leaflet untuk memilih koordinat + reverse geocoding alamat. */
export function LocationPicker({ open, onClose, initial, onPick, title = 'Pilih Titik Lokasi' }: LocationPickerProps) {
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');
  const [basemap, setBasemap] = useState<'osm' | 'sat'>('osm');
  const [addr, setAddr] = useState<GeoAddress | null>(null);
  const [resolving, setResolving] = useState(false);
  const [mapErr, setMapErr] = useState('');
  const [ready, setReady] = useState(false);

  const mapHostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const tileRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const resolveTimer = useRef<number | null>(null);

  const coords = useMemo(() => {
    const lat = Number(String(latText || '').replace(',', '.'));
    const lng = Number(String(lngText || '').replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
  }, [latText, lngText]);

  useEffect(() => {
    if (!open) return;
    setMapErr('');
    const lat = Number.isFinite(Number(initial?.lat)) ? Number(initial?.lat) : -7.8695;
    const lng = Number.isFinite(Number(initial?.lng)) ? Number(initial?.lng) : 111.462;
    setLatText(lat.toFixed(6));
    setLngText(lng.toFixed(6));
    setReady(false);
    setAddr(null);
  }, [open, initial?.lat, initial?.lng]);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    ensureLeaflet(() => {
      const L = (window as any).L;
      const host = mapHostRef.current;
      if (!L || !host || disposed) return;
      try {
        if (mapRef.current) { try { mapRef.current.remove(); } catch {} }
        const center: [number, number] = [Number(initial?.lat) || -7.8695, Number(initial?.lng) || 111.462];
        const map = L.map(host, { center, zoom: 15, zoomControl: true, attributionControl: true });
        mapRef.current = map;
        tileRef.current = L.tileLayer(TILES.osm.url, { attribution: TILES.osm.attr, maxZoom: TILES.osm.max }).addTo(map);
        markerRef.current = L.marker(center, { draggable: true }).addTo(map);
        const syncFromMarker = () => {
          const p = markerRef.current.getLatLng();
          setLatText(Number(p.lat).toFixed(6));
          setLngText(Number(p.lng).toFixed(6));
        };
        markerRef.current.on('dragend', syncFromMarker);
        map.on('click', (e: any) => {
          markerRef.current.setLatLng(e.latlng);
          syncFromMarker();
        });
        setTimeout(() => { map.invalidateSize(); setReady(true); }, 90);
      } catch (e: any) {
        setMapErr(e?.message || 'Peta gagal dimuat.');
      }
    });
    return () => {
      disposed = true;
      if (mapRef.current) { try { mapRef.current.remove(); } catch {} mapRef.current = null; markerRef.current = null; tileRef.current = null; }
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reverse geocoding (debounce) setiap koordinat berubah.
  useEffect(() => {
    if (!open || !coords) { setAddr(null); setResolving(false); return; }
    setResolving(true);
    if (resolveTimer.current) window.clearTimeout(resolveTimer.current);
    resolveTimer.current = window.setTimeout(async () => {
      try {
        const a = await reverseGeocode(coords.lat, coords.lng);
        if (a) setAddr(a);
      } catch { setAddr(null); }
      finally { setResolving(false); }
    }, 550);
    return () => { if (resolveTimer.current) window.clearTimeout(resolveTimer.current); };
  }, [open, coords?.lat, coords?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyCoordsToMap = useCallback(() => {
    const map = mapRef.current;
    if (!coords || !map) return;
    try {
      markerRef.current?.setLatLng([coords.lat, coords.lng]);
      map.setView([coords.lat, coords.lng], Math.max(map.getZoom?.() || 15, 15), { animate: true });
    } catch {}
  }, [coords]);

  const setBasemapLayer = (id: 'osm' | 'sat') => {
    const L = (window as any).L;
    const map = mapRef.current;
    if (!L || !map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const t = TILES[id];
    tileRef.current = L.tileLayer(t.url, { attribution: t.attr, maxZoom: t.max }).addTo(map);
    setBasemap(id);
  };

  const locateMe = () => {
    if (!navigator.geolocation) return setMapErr('Perangkat tidak mendukung geolokasi.');
    setResolving(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLatText(p.coords.latitude.toFixed(6));
        setLngText(p.coords.longitude.toFixed(6));
        setResolving(false);
        setTimeout(applyCoordsToMap, 60);
      },
      (e) => { setResolving(false); setMapErr(e?.message || 'Gagal membaca lokasi perangkat.'); },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
    );
  };

  const reset = () => { setLatText(''); setLngText(''); setAddr(null); };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      icon={<MapPin className="h-4 w-4 text-sky-500" />}
      size="lg"
      footer={
        <>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            <Trash2 className="h-4 w-4" />Kosongkan
          </button>
          <button
            type="button"
            disabled={!coords}
            onClick={() => { if (coords) { onPick({ lat: coords.lat, lng: coords.lng, address: addr?.full || '' }); onClose(); } }}
            className={cn('inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500', !coords && 'opacity-50 cursor-not-allowed')}
          >
            <Check className="h-4 w-4" />Gunakan Titik Ini
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="relative h-[46vh] min-h-[320px] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900">
          <div ref={mapHostRef} className="absolute inset-0" />
          {!ready && !mapErr && (
            <div className="absolute inset-0 grid place-items-center text-sm text-slate-500">
              <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Menyiapkan peta…</span>
            </div>
          )}
          {mapErr && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-rose-500">
              <span>{mapErr} Periksa koneksi lalu buka ulang pemilih lokasi.</span>
            </div>
          )}
          <div className="absolute right-2.5 top-2.5 z-[500] flex items-center gap-1.5">
            <button type="button" onClick={() => setBasemapLayer('osm')} className={cn('rounded-lg border px-2.5 py-1.5 text-[11px] font-bold shadow-md backdrop-blur-sm transition', basemap === 'osm' ? 'border-sky-500 bg-sky-600 text-white' : 'border-slate-200 bg-white/90 dark:border-slate-700 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200')}>Peta</button>
            <button type="button" onClick={() => setBasemapLayer('sat')} className={cn('rounded-lg border px-2.5 py-1.5 text-[11px] font-bold shadow-md backdrop-blur-sm transition', basemap === 'sat' ? 'border-sky-500 bg-sky-600 text-white' : 'border-slate-200 bg-white/90 dark:border-slate-700 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200')}>Satelit</button>
          </div>
          <div className="absolute left-2.5 top-2.5 z-[500]">
            <button type="button" onClick={locateMe} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-md backdrop-blur-sm transition hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200">
              <Navigation className="h-3.5 w-3.5 text-sky-500" />Lokasi Saya
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="block">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Latitude</span>
            <input
              value={latText}
              onChange={(e) => setLatText(e.target.value)}
              onBlur={applyCoordsToMap}
              inputMode="decimal"
              placeholder="-7.865900"
              className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2.5 font-mono text-sm focus:border-blue-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Longitude</span>
            <input
              value={lngText}
              onChange={(e) => setLngText(e.target.value)}
              onBlur={applyCoordsToMap}
              inputMode="decimal"
              placeholder="111.464900"
              className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2.5 font-mono text-sm focus:border-blue-500 focus:outline-none"
            />
          </label>
          <button type="button" onClick={applyCoordsToMap} className="mt-5 inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            <Search className="h-4 w-4" />Pusatkan
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Alamat hasil reverse geocoding</span>
            {resolving ? <span className="inline-flex items-center gap-1 text-[11px] text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />mencocokkan…</span> : <Crosshair className="h-3.5 w-3.5 text-slate-400" />}
          </div>
          <p className={cn('mt-1 text-sm', addr?.full ? 'text-slate-700 dark:text-slate-200' : 'text-slate-400')}>
            {addr?.full || (coords ? `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)} — alamat belum terdeteksi (OSM).` : 'Belum ada koordinat valid.')}
          </p>
          {coords ? (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
              <MapPin className="h-3 w-3" />Koordinat dipakai untuk watermark foto & titik peta laporan.
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
