/**
 * Komponen jam WIB real-time — identik dengan JADHUMAN.
 * Menampilkan: Hari, Tanggal | Jam WIB (update per detik).
 * Hanya tampil di layar xl ke atas agar topbar tidak penuh di mobile.
 */
import React, { useEffect, useState } from 'react';

function formatJam(d: Date): string {
  return d.toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatTanggal(d: Date): string {
  return d.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Jakarta',
  });
}

export function JamWib() {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="hidden xl:inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] px-3 text-xs whitespace-nowrap text-[var(--app-muted-fg)] shadow-sm transition-colors">
      <span className="font-medium">{formatTanggal(now)}</span>
      <span aria-hidden="true" className="h-3.5 w-px bg-[var(--app-border)]" />
      <span
        className="text-[0.9375rem] font-bold tabular-nums text-[var(--app-fg)]"
        aria-label={`Jam ${formatJam(now)} WIB`}
      >
        {formatJam(now)}
      </span>
      <span className="-ml-1 text-[10px] font-bold uppercase text-[var(--app-muted-fg)]">WIB</span>
    </div>
  );
}
