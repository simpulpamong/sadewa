/** Overlay progres kirim laporan dan draft. Angkanya berasal dari byte yang benar-benar terkirim. */
import { createPortal } from 'react-dom';
import { Check, Loader2 } from 'lucide-react';
import { useLoadingState } from '@/engine/loadingStore';
import { cn } from '@/lib/cn';

export function TransferOverlay() {
  const state = useLoadingState();
  if (!state.show) return null;
  const percent = Math.floor(state.progress);
  return createPortal(
    <div className="fixed inset-0 z-[13000] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-busy="true" aria-label={state.title}>
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-[#0F172A]">
        <div className="flex items-end justify-between gap-4">
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-50">{state.title}</h3>
          <span className="text-2xl font-extrabold tabular-nums leading-none text-blue-600 dark:text-blue-400">{percent}%</span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={state.title}>
          {/* Tanpa transisi CSS: gerak halus sudah dihitung meter progres. */}
          <div className="h-full rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${state.progress}%` }} />
        </div>
        <p className="mt-2.5 min-h-[20px] text-[13px] tabular-nums text-slate-500 dark:text-slate-400" aria-live="polite">{state.sub}</p>
        <ol className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
          {state.steps.map((step, i) => {
            const done = i < state.step || state.progress >= 100;
            const active = i === state.step && !done;
            return (
              <li key={step.label} className={cn('flex items-center gap-3 text-sm', active ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400')}>
                <span className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-full', done ? 'bg-emerald-500 text-white' : active ? 'text-blue-600 dark:text-blue-400' : 'border border-slate-300 dark:border-slate-700')}>
                  {done ? <Check className="h-3 w-3" strokeWidth={3} /> : active ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                </span>
                {step.label}
              </li>
            );
          })}
        </ol>
        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">Jangan menutup halaman sampai proses selesai.</p>
      </div>
    </div>,
    document.body,
  );
}
