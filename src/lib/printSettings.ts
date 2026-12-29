export type TtdLayout = 'kanan' | 'kanan-kiri';

export interface KopSettings {
  instansi1: string;
  instansi2: string;
  sub: string;
  alamat: string;
  telepon: string;
  email: string;
  website: string;
  logoLeftUrl: string;
  logoRightUrl: string;
  showLogo: boolean;
}

export interface TTDSettings {
  /** Susunan blok tanda tangan: hanya kanan, atau kanan & kiri. */
  layout: TtdLayout;
  kiriJabatan: string;
  kiriNama: string;
  kiriNip: string;
  kananKota: string;
  kananJabatan: string;
  kananNama: string;
  kananNip: string;
}

export interface PrintSettings {
  kop: KopSettings;
  tandaTangan: { beritaAcara: TTDSettings; rekap: TTDSettings };
  footer: string;
}

const DEFAULT_KOP: KopSettings = {
  instansi1: 'SATUAN POLISI PAMONG PRAJA',
  instansi2: 'KABUPATEN PONOROGO',
  sub: 'SADEWA — Sistem Aksi Digital Praja Wibawa',
  alamat: 'Jl. Aloon-Aloon Utara No.1, Ponorogo',
  telepon: '',
  email: '',
  website: '',
  logoLeftUrl: 'builtin:satpol',
  logoRightUrl: 'builtin:ponorogo',
  showLogo: true,
};

const DEFAULT_TTD: TTDSettings = {
  layout: 'kanan-kiri',
  kiriJabatan: 'Yang Melaporkan,',
  kiriNama: '',
  kiriNip: '',
  kananKota: 'Ponorogo,',
  kananJabatan: 'Kepala Satpol PP Kabupaten Ponorogo',
  kananNama: '',
  kananNip: '',
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  kop: DEFAULT_KOP,
  tandaTangan: {
    // Berita Acara selalu memakai blok tanda tangan sebelah kanan.
    beritaAcara: { ...DEFAULT_TTD, layout: 'kanan', kiriJabatan: '', kiriNama: '', kiriNip: '' },
    rekap: { ...DEFAULT_TTD, kiriJabatan: 'Dibuat oleh,' },
  },
  footer: 'Dicetak dari SADEWA Admin — Satpol PP Kabupaten Ponorogo',
};

function normalizeLayout(rawLayout: unknown, rawSign: any, fallback: TtdLayout): TtdLayout {
  if (rawLayout === 'kanan' || rawLayout === 'kanan-kiri') return rawLayout;
  const hasLeftKey = ['kiriJabatan', 'kiriNama', 'kiriNip'].some((k) => rawSign && Object.prototype.hasOwnProperty.call(rawSign, k));
  if (hasLeftKey) {
    const hasLeftValue = [rawSign?.kiriJabatan, rawSign?.kiriNama, rawSign?.kiriNip]
      .some((v) => String(v ?? '').trim().length > 0);
    return hasLeftValue ? 'kanan-kiri' : 'kanan';
  }
  return fallback;
}

function mergeTtd(partial: any, fallback: TTDSettings): TTDSettings {
  const raw = partial && typeof partial === 'object' ? partial : {};
  return {
    layout: normalizeLayout(raw.layout, raw, fallback.layout),
    kiriJabatan: String(raw.kiriJabatan ?? fallback.kiriJabatan),
    kiriNama: String(raw.kiriNama ?? fallback.kiriNama),
    kiriNip: String(raw.kiriNip ?? fallback.kiriNip),
    kananKota: String(raw.kananKota ?? fallback.kananKota),
    kananJabatan: String(raw.kananJabatan ?? fallback.kananJabatan),
    kananNama: String(raw.kananNama ?? fallback.kananNama),
    kananNip: String(raw.kananNip ?? fallback.kananNip),
  };
}

export function mergePrintSettings(partial?: Partial<PrintSettings> | null): PrintSettings {
  if (!partial) return {
    kop: { ...DEFAULT_PRINT_SETTINGS.kop },
    tandaTangan: {
      beritaAcara: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.beritaAcara },
      rekap: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.rekap },
    },
    footer: DEFAULT_PRINT_SETTINGS.footer,
  };
  const merged: PrintSettings = {
    kop: { ...DEFAULT_PRINT_SETTINGS.kop, ...(partial.kop || {}) },
    tandaTangan: {
      beritaAcara: mergeTtd(partial.tandaTangan?.beritaAcara, DEFAULT_PRINT_SETTINGS.tandaTangan.beritaAcara),
      rekap: mergeTtd(partial.tandaTangan?.rekap, DEFAULT_PRINT_SETTINGS.tandaTangan.rekap),
    },
    footer: partial.footer ?? DEFAULT_PRINT_SETTINGS.footer,
  };
  merged.kop.logoLeftUrl = normalizeKopLogoValue(merged.kop.logoLeftUrl);
  merged.kop.logoRightUrl = normalizeKopLogoValue(merged.kop.logoRightUrl);
  // Berita Acara hanya memiliki satu blok penandatangan di sisi kanan.
  merged.tandaTangan.beritaAcara = {
    ...merged.tandaTangan.beritaAcara,
    layout: 'kanan',
    kiriJabatan: '',
    kiriNama: '',
    kiriNip: '',
  };
  return merged;
}

export const KOP_BUILTIN_LOGOS: Array<{ value: string; label: string; src: string }> = [
  { value: 'builtin:satpol', label: 'Satpol PP', src: '/assets/satpol.webp' },
  { value: 'builtin:damkar', label: 'Damkar', src: '/assets/damkar.webp' },
  { value: 'builtin:linmas', label: 'Linmas', src: '/assets/linmas.webp' },
  { value: 'builtin:ponorogo', label: 'Kab. Ponorogo', src: '/assets/ponorogo.webp' },
  { value: '', label: 'Tidak ada / URL', src: '' },
];

/** Normalisasi nilai logo agar selalu string (bukan undefined). */
export function normalizeKopLogoValue(raw: string): string {
  const v = String(raw || '').trim();
  if (!v) return '';
  const low = v.toLowerCase();
  if (low === 'builtin:satpol' || low === 'builtin:damkar' || low === 'builtin:linmas' || low === 'builtin:ponorogo') return low;
  if (v.startsWith('http') || v.startsWith('data:') || v.startsWith('/assets/')) return v;
  return '';
}

/** Resolve src pratinjau untuk logo kop. */
export function resolveKopLogoSrc(value: string): string | null {
  const v = normalizeKopLogoValue(value);
  if (!v) return null;
  if (v === 'builtin:satpol') return '/assets/satpol.webp';
  if (v === 'builtin:damkar') return '/assets/damkar.webp';
  if (v === 'builtin:linmas') return '/assets/linmas.webp';
  if (v === 'builtin:ponorogo') return '/assets/ponorogo.webp';
  if (v.startsWith('http') || v.startsWith('data:') || v.startsWith('/assets/')) return v;
  return null;
}
