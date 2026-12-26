/**
 * Komponen Switch / Toggle SADEWA Admin.
 * Mendukung label, description, dua ukuran (sm/md), dan aksesibilitas penuh.
 */
import React from 'react';
import { cn } from '@/lib/cn';

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  id?: string;
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
  className,
  size = 'md',
  id,
}: SwitchProps) {
  const sm = size === 'sm';

  return (
    <label
      htmlFor={id}
      className={cn(
        'inline-flex items-center gap-2.5 select-none',
        disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer',
        className,
      )}
    >
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        onKeyDown={e => {
          if ((e.key === ' ' || e.key === 'Enter') && !disabled) {
            e.preventDefault();
            onChange(!checked);
          }
        }}
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full border-2 transition-colors duration-200',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:ring-offset-1',
          sm ? 'h-5 w-9 border-transparent' : 'h-6 w-11 border-transparent',
          checked
            ? 'bg-blue-600 dark:bg-blue-500'
            : 'bg-slate-200 dark:bg-slate-700',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none inline-block rounded-full bg-white shadow-sm ring-0 transition-transform duration-200',
            sm ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]',
            checked
              ? sm ? 'translate-x-[18px]' : 'translate-x-[22px]'
              : 'translate-x-[2px]',
          )}
          style={!sm ? { height: 18, width: 18 } : undefined}
        />
      </button>
      {(label || description) ? (
        <span className="min-w-0">
          {label ? (
            <span className={cn(
              'block text-sm',
              description ? 'font-medium text-slate-700 dark:text-slate-200' : 'text-slate-600 dark:text-slate-300',
            )}>
              {label}
            </span>
          ) : null}
          {description ? (
            <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{description}</span>
          ) : null}
        </span>
      ) : null}
    </label>
  );
}
