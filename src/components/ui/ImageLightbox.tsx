/**
 * Lightbox foto — galeri full-screen dengan navigasi keyboard/swipe.
 * Mendukung foto dari Google Drive (via proxy uc?export=view) dan data URL.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, ChevronLeft, ChevronRight, Download, ExternalLink, ZoomIn, ZoomOut,
  Maximize2, AlertCircle, Loader2,
} from 'lucide-react';
import { cn } from '@/lib/cn';

export interface LightboxImage {
  src: string;
  name?: string;
  fileId?: string;
  link?: string;
  caption?: string;
}

interface LightboxProps {
  open: boolean;
  images: LightboxImage[];
  index: number;
  onClose: () => void;
  onIndex: (i: number) => void;
}

export function ImageLightbox({ open, images, index, onClose, onIndex }: LightboxProps) {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [srcIdx, setSrcIdx] = useState(0);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const current = images[index] || null;
  const canPrev = index > 0;
  const canNext = index < images.length - 1;

  const prev = useCallback(() => { if (canPrev) { setLoaded(false); setErrored(false); setZoomed(false); onIndex(index - 1); } }, [canPrev, index, onIndex]);
  const next = useCallback(() => { if (canNext) { setLoaded(false); setErrored(false); setZoomed(false); onIndex(index + 1); } }, [canNext, index, onIndex]);

  /* Reset state saat gambar berganti */
  useEffect(() => { setLoaded(false); setErrored(false); setZoomed(false); setSrcIdx(0); }, [index, open, current?.fileId, current?.src]);

  /* Keyboard */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
      if (e.key === '+' || e.key === '=') setZoomed(true);
      if (e.key === '-') setZoomed(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, prev, next, onClose]);

  if (!open || !current || typeof document === 'undefined') return null;

  /* Drive ID → URL (fallback candidates) */
  const srcCandidates = current.fileId
    ? [
        `https://drive.google.com/thumbnail?id=${current.fileId}&sz=w1600`,
        `https://lh3.googleusercontent.com/d/${current.fileId}=w1600`,
        `https://drive.usercontent.google.com/download?id=${current.fileId}&export=view&authuser=0`,
        `https://drive.google.com/uc?export=view&id=${current.fileId}`,
        current.src || '',
      ].filter((v, i, a) => Boolean(v) && a.indexOf(v) === i)
    : (current.src ? [current.src] : []);
  const imgSrc = srcCandidates[Math.min(srcIdx, Math.max(0, srcCandidates.length - 1))] || '';

  const download = () => {
    if (!imgSrc) return;
    const a = document.createElement('a');
    a.href = imgSrc;
    a.download = current.name || `foto-${index + 1}.jpg`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[12300] bg-black/92 flex flex-col"
      onClick={e => { if (e.target === e.currentTarget && !zoomed) onClose(); }}
      aria-modal="true"
      role="dialog"
      aria-label={`Foto ${index + 1} dari ${images.length}`}
    >
      {/* Toolbar atas */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-3 text-white">
        <div className="min-w-0">
          <div className="text-sm font-semibold truncate">
            {current.name || `Foto ${index + 1}`}
          </div>
          <div className="text-[11px] text-white/50">{index + 1} / {images.length}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => setZoomed(v => !v)} title={zoomed ? 'Perkecil (−)' : 'Perbesar (+)'}
            className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition">
            {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
          </button>
          {imgSrc && (
            <button type="button" onClick={download} title="Unduh foto"
              className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition">
              <Download className="h-4 w-4" />
            </button>
          )}
          {current.link && (
            <a href={current.link} target="_blank" rel="noopener noreferrer" title="Buka di Google Drive"
              className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition">
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <button type="button" onClick={onClose} title="Tutup (Esc)"
            className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition">
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Area gambar */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden min-h-0"
        onTouchStart={e => { touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
        onTouchEnd={e => {
          if (zoomed || !touchRef.current) return;
          const dx = e.changedTouches[0].clientX - touchRef.current.x;
          const dy = Math.abs(e.changedTouches[0].clientY - touchRef.current.y);
          touchRef.current = null;
          if (Math.abs(dx) > 48 && dy < 80) { dx < 0 ? next() : prev(); }
        }}
      >
        {/* Navigasi kiri */}
        <button type="button" onClick={prev} disabled={!canPrev}
          className="absolute left-2 z-10 grid h-10 w-10 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60 disabled:opacity-20 transition sm:left-4"
          aria-label="Foto sebelumnya">
          <ChevronLeft className="h-5 w-5" />
        </button>

        {/* Gambar */}
        <div className={cn('relative max-h-full max-w-full', zoomed ? 'overflow-auto' : 'flex items-center justify-center')}>
          {!loaded && !errored && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-white/60" />
            </div>
          )}
          {errored && (
            <div className="flex flex-col items-center gap-3 p-8 text-white/70">
              <AlertCircle className="h-10 w-10" />
              <p className="text-sm">Foto tidak dapat dimuat.</p>
              {current.link && (
                <a href={current.link} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 transition">
                  <ExternalLink className="h-3.5 w-3.5" />Buka di Drive
                </a>
              )}
            </div>
          )}
          {imgSrc && (
            <img
              ref={imgRef}
              key={imgSrc}
              src={imgSrc}
              alt={current.name || `Foto ${index + 1}`}
              onLoad={() => setLoaded(true)}
              onError={() => {
                if (srcIdx < srcCandidates.length - 1) { setLoaded(false); setSrcIdx(i => i + 1); }
                else { setLoaded(true); setErrored(true); }
              }}
              className={cn(
                'select-none rounded-lg bg-black/20 shadow-2xl transition-opacity duration-200',
                loaded ? 'opacity-100' : 'opacity-0',
                errored ? 'hidden' : '',
                zoomed
                  ? 'max-w-none cursor-zoom-out'
                  : 'max-h-[calc(100dvh-10rem)] max-w-[calc(100vw-5rem)] object-contain cursor-zoom-in',
              )}
              draggable={false}
              onClick={() => setZoomed(v => !v)}
            />
          )}
        </div>

        {/* Navigasi kanan */}
        <button type="button" onClick={next} disabled={!canNext}
          className="absolute right-2 z-10 grid h-10 w-10 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60 disabled:opacity-20 transition sm:right-4"
          aria-label="Foto berikutnya">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {/* Strip thumbnail bawah */}
      {images.length > 1 && (
        <div className="shrink-0 flex gap-2 overflow-x-auto px-4 py-3 custom-scrollbar">
          {images.map((img, i) => {
            const thumbSrc = img.src || (img.fileId
              ? `https://drive.google.com/thumbnail?id=${img.fileId}&sz=w80`
              : '');
            return (
              <button key={i} type="button" onClick={() => { setLoaded(false); setErrored(false); setZoomed(false); onIndex(i); }}
                className={cn(
                  'h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition-all bg-black/40',
                  i === index ? 'border-white opacity-100' : 'border-transparent opacity-50 hover:opacity-80',
                )}
                aria-label={`Lihat foto ${i + 1}`}
              >
                {thumbSrc ? (
                  <img src={thumbSrc} alt="" className="h-full w-full object-cover" loading="lazy" draggable={false} />
                ) : (
                  <div className="h-full w-full grid place-items-center text-[11px] text-white/40">{i + 1}</div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Caption */}
      {current.caption && (
        <div className="shrink-0 px-4 pb-3 text-center text-xs text-white/60">{current.caption}</div>
      )}

      {/* Hint keyboard */}
      <div className="shrink-0 pb-2 text-center text-[10px] text-white/30">
        ← → navigasi · Esc tutup · +/− zoom
      </div>
    </div>,
    document.body,
  );
}

export default ImageLightbox;
