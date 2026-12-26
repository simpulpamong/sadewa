/**
 * DialogProvider — confirm dialog, alert dialog, dan toast notifikasi
 * untuk SADEWA Admin. Dipakai via hook `useDialog()`.
 *
 * - Confirm: tampilkan pertanyaan ya/tidak, kembalikan Promise<boolean>
 * - Alert: tampilkan informasi/sukses/gagal, kembalikan Promise<void>
 * - Toast: notifikasi kanan atas (auto-dismiss 3.6–5.2 detik)
 * - domToast: toast tanpa React (untuk error non-komponen)
 */
import React, {
  createContext, useCallback, useContext, useEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, XCircle, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Modal } from './Modal';

export type DialogTone = 'info' | 'success' | 'warning' | 'danger';

interface ConfirmOpts { title?: string; message: React.ReactNode; confirmLabel?: string; cancelLabel?: string; tone?: DialogTone }
interface AlertOpts { title?: string; message: React.ReactNode; okLabel?: string; tone?: DialogTone }
interface ToastItem { id: number; message: string; tone: DialogTone }

export interface DialogApi {
  confirm: (opts: ConfirmOpts) => Promise<boolean>;
  alert: (opts: AlertOpts) => Promise<void>;
  toast: (message: string, tone?: DialogTone) => void;
}

const Ctx = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDialog() harus dipakai di dalam <DialogProvider>.');
  return v;
}

let _toastId = 1;

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [confirmState, setConfirmState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [alertState, setAlertState] = useState<(AlertOpts & { resolve: () => void }) | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: number) => {
    setToasts(t => t.filter(x => x.id !== id));
    const tm = timers.current.get(id);
    if (tm) clearTimeout(tm);
    timers.current.delete(id);
  }, []);

  const toast = useCallback((message: string, tone: DialogTone = 'info') => {
    const id = _toastId++;
    setToasts(t => [...t.slice(-4), { id, message, tone }]);
    timers.current.set(id, setTimeout(() => removeToast(id), tone === 'danger' ? 5200 : 3600));
  }, [removeToast]);

  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);

  const confirm = useCallback((opts: ConfirmOpts) =>
    new Promise<boolean>(resolve => setConfirmState({ ...opts, resolve })), []);

  const alertFn = useCallback((opts: AlertOpts) =>
    new Promise<void>(resolve => setAlertState({ ...opts, resolve })), []);

  const toneIcon = (tone: DialogTone) => {
    switch (tone) {
      case 'success': return <CheckCircle2 className="w-4 h-4 text-emerald-500" />;
      case 'warning': return <AlertTriangle className="w-4 h-4 text-amber-500" />;
      case 'danger': return <XCircle className="w-4 h-4 text-rose-500" />;
      default: return <Info className="w-4 h-4 text-blue-500" />;
    }
  };

  const toneBtn = (tone?: DialogTone) => {
    switch (tone) {
      case 'danger': return 'bg-rose-600 hover:bg-rose-500';
      case 'warning': return 'bg-amber-600 hover:bg-amber-500';
      case 'success': return 'bg-emerald-600 hover:bg-emerald-500';
      default: return 'bg-blue-600 hover:bg-blue-500';
    }
  };

  const toastStyles: Record<DialogTone, string> = {
    success: 'bg-emerald-50/95 dark:bg-emerald-950/80 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200',
    danger: 'bg-rose-50/95 dark:bg-rose-950/80 border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-200',
    warning: 'bg-amber-50/95 dark:bg-amber-950/80 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200',
    info: 'bg-white/95 dark:bg-slate-900/90 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200',
  };

  return (
    <Ctx.Provider value={{ confirm, alert: alertFn, toast }}>
      {children}

      {/* Confirm dialog */}
      <Modal
        open={!!confirmState}
        onClose={() => { confirmState?.resolve(false); setConfirmState(null); }}
        title={confirmState?.title || 'Konfirmasi'}
        icon={toneIcon(confirmState?.tone || 'warning')}
        size="sm"
        footer={
          <>
            <button type="button"
              onClick={() => { confirmState?.resolve(false); setConfirmState(null); }}
              className="rounded-xl border border-[var(--app-border)] px-4 py-2 text-sm font-semibold hover:bg-[var(--app-accent)] transition">
              {confirmState?.cancelLabel || 'Batal'}
            </button>
            <button type="button"
              onClick={() => { confirmState?.resolve(true); setConfirmState(null); }}
              className={cn('rounded-xl text-white px-4 py-2 text-sm font-semibold transition', toneBtn(confirmState?.tone))}>
              {confirmState?.confirmLabel || 'Lanjutkan'}
            </button>
          </>
        }
      >
        <div className="text-sm text-[var(--app-fg)] leading-relaxed">{confirmState?.message}</div>
      </Modal>

      {/* Alert dialog */}
      <Modal
        open={!!alertState}
        onClose={() => { alertState?.resolve(); setAlertState(null); }}
        title={alertState?.title || 'Informasi'}
        icon={toneIcon(alertState?.tone || 'info')}
        size="sm"
        footer={
          <button type="button"
            onClick={() => { alertState?.resolve(); setAlertState(null); }}
            className={cn('rounded-xl text-white px-4 py-2 text-sm font-semibold transition', toneBtn(alertState?.tone))}>
            {alertState?.okLabel || 'OK'}
          </button>
        }
      >
        <div className="text-sm text-[var(--app-fg)] leading-relaxed">{alertState?.message}</div>
      </Modal>

      {/* Toast notifikasi */}
      {typeof document !== 'undefined' && createPortal(
        <div
          aria-live="polite"
          aria-atomic="false"
          className="fixed z-[12500] top-4 right-4 flex flex-col gap-2 w-[min(92vw,360px)] pointer-events-none"
        >
          {toasts.map(t => (
            <div
              key={t.id}
              role="status"
              className={cn(
                'pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-3.5 py-3',
                'shadow-lg shadow-slate-900/10 dark:shadow-black/30 backdrop-blur-sm',
                toastStyles[t.tone],
              )}
            >
              <span className="shrink-0 mt-0.5">{toneIcon(t.tone)}</span>
              <span className="text-sm font-medium flex-1 min-w-0 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => removeToast(t.id)}
                className="shrink-0 opacity-50 hover:opacity-100 transition"
                aria-label="Tutup notifikasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}


