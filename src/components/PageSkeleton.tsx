import React from 'react';
import { cn } from '@/lib/cn';

function Block({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-700/40', className)} aria-hidden="true" />;
}

/** Skeleton generik halaman — dipakai Suspense rute agar transisi tetap terasa cepat. */
export function PageSkeleton() {
  return (
    <div className="w-full space-y-5" role="status" aria-label="Memuat halaman">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="mb-3 flex items-start justify-between gap-2">
              <Block className="h-3 w-20" />
              <Block className="h-8 w-8 rounded-lg" />
            </div>
            <Block className="h-7 w-24" />
            <Block className="mt-2 h-3 w-28 rounded-md" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.15fr_.85fr]">
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
          {[0, 1, 2, 3].map((i) => <Block key={i} className="h-20" />)}
        </div>
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F172A]">
          {[0, 1].map((i) => <Block key={i} className="h-32" />)}
        </div>
      </div>
      <span className="sr-only">Memuat halaman…</span>
    </div>
  );
}
