import { clsx, type ClassValue } from 'clsx';

/**
 * Utility gabungkan class Tailwind — wrapper clsx untuk SADEWA Admin.
 * Dipakai di seluruh komponen untuk conditional className yang bersih.
 */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
