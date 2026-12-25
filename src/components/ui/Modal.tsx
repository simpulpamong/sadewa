/**
 * Komponen Modal universal SADEWA Admin.
 * - Portal ke document.body
 * - Scroll-lock body saat terbuka
 * - Tutup dengan Esc / klik overlay
 * - 5 ukuran: sm | md | lg | xl | full
 * - Header opsional dengan ikon + judul
 * - Footer opsional (default: tombol Tutup)
 * - Animasi masuk/keluar
 */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

/* ---------- scroll lock ---------- */
let lockCount = 0;
let prevOverflow = '';
function lock() {
  if (lockCount++ === 0) {
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}
function unlock() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) document.body.style.overflow = prevOverflow;
}

const SIZES = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  full: 'max-w-6xl',
} as const;

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  icon?: React.ReactNode;
  size?: keyof typeof SIZES;
  children: React.ReactNode;
  footer?: React.ReactNode;
  hideClose?: boolean;
  hideFooter?: boolean;
  className?: string;
}

export function Modal({
  open,
  onClose,
  title,
  icon,
  size = 'md',
  children,
  footer,
  hideClose,
  hideFooter,
  className,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
    };
    document.addEventListener('keydown', onKey, true);
    lock();
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      unlock();
    };
  }, [open]);

  if (!open) return null;

  const node = (
    <div
      className="modal-overlay-enter fixed inset-0 z-[11000] flex items-center justify-center p-3 sm:p-4 md:p-6 bg-slate-950/70"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      aria-modal="true"
      aria-label={typeof title === 'string' ? title : 'Dialog'}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        className={cn(
          'modal-panel-enter w-full max-w-[calc(100vw-1rem)] sm:max-w-none rounded-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] md:max-h-[calc(100dvh-3rem)] flex flex-col',
          'bg-[var(--app-card)] border border-[var(--app-border)] shadow-2xl overflow-hidden outline-none',
          SIZES[size],
          className,
        )}
      >
        {/* Header */}
        {title && (
          <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--app-border)] bg-[var(--app-card)] ws-hd">
            <h2 className="text-[15px] font-semibold flex items-center gap-2 min-w-0 text-[var(--app-fg)]">
              {icon}
              <span className="truncate">{title}</span>
            </h2>
            {!hideClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-[var(--app-muted-fg)] hover:text-[var(--app-fg)] hover:bg-[var(--app-accent)] transition"
                aria-label="Tutup dialog"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-5 py-4">
          {children}
        </div>

        {/* Footer */}
        {!hideFooter && (
          <div className="shrink-0 flex items-center justify-end gap-2.5 flex-wrap px-5 py-3 border-t border-[var(--app-border)] bg-[var(--app-head)]">
            {footer ?? (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[var(--app-border)] px-4 py-2 text-sm font-semibold text-[var(--app-fg)] hover:bg-[var(--app-accent)] transition"
              >
                Tutup
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

export default Modal;
