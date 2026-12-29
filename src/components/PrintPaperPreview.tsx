import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Orientation, PaperSize } from '@/lib/cetak';

const MM_TO_PX = 96 / 25.4;

const PAPER_MM: Record<PaperSize, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  F4: { w: 215, h: 330 },
};

function paperPx(paper: PaperSize, orientation: Orientation) {
  const base = PAPER_MM[paper] || PAPER_MM.A4;
  const wMm = orientation === 'landscape' ? base.h : base.w;
  const hMm = orientation === 'landscape' ? base.w : base.h;
  return { w: Math.round(wMm * MM_TO_PX), h: Math.round(hMm * MM_TO_PX), wMm, hMm };
}

export function PrintPaperPreview({
  html,
  paper = 'A4',
  orientation = 'portrait',
  className = '',
  maxHeight,
}: {
  html: string;
  paper?: PaperSize;
  orientation?: Orientation;
  className?: string;
  /** Max visible height of the scaled preview area (px). */
  maxHeight?: number;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.5);
  const size = useMemo(() => paperPx(paper, orientation), [paper, orientation]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const avail = el.clientWidth;
      if (avail > 0) setScale(Math.min(1, avail / size.w));
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => { ro?.disconnect(); window.removeEventListener('resize', update); };
  }, [size.w]);

  const scaledW = Math.round(size.w * scale);
  const scaledH = Math.round(size.h * scale);
  const visibleH = maxHeight ? Math.min(scaledH, maxHeight) : scaledH;

  return (
    <div ref={wrapRef} className={`w-full overflow-hidden ${className}`}>
      <div
        className="mx-auto overflow-hidden rounded-sm bg-white shadow-[0_2px_16px_rgba(15,23,42,0.18)] ring-1 ring-slate-300/70 dark:ring-slate-600/60"
        style={{ width: scaledW, height: visibleH }}
      >
        <iframe
          title="Pratinjau dokumen cetak"
          srcDoc={html}
          className="block border-0 bg-white"
          style={{
            width: size.w,
            height: size.h,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          sandbox="allow-same-origin"
        />
      </div>
      <div className="mt-2 flex items-center justify-center gap-2 text-[10px] text-slate-400">
        <span>{paper} {orientation === 'landscape' ? 'Lanskap' : 'Potret'}</span>
        <span className="text-slate-300 dark:text-slate-600">•</span>
        <span>{size.wMm} × {size.hMm} mm</span>
        <span className="text-slate-300 dark:text-slate-600">•</span>
        <span>Skala {Math.round(scale * 100)}%</span>
      </div>
    </div>
  );
}
