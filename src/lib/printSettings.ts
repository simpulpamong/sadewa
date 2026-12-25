export type PaperSize = 'A4' | 'F4' | 'A3' | 'A2' | 'A1' | 'A0' | 'custom';
export type Orientation = 'portrait' | 'landscape';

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
  kiriJabatan: string;
  kiriNama: string;
  kananKota: string;
  kananJabatan: string;
  kananNama: string;
}

export interface PrintSettings {
  kop: KopSettings;
  tandaTangan: { beritaAcara: TTDSettings; rekap: TTDSettings };
  footer: string;
}

export const DEFAULT_KOP: KopSettings = {
  instansi1: 'SATUAN POLISI PAMONG PRAJA',
  instansi2: 'KABUPATEN PONOROGO',
  sub: 'SADEWA — Sistem Aksi dan Evaluasi Praja Wibawa',
  alamat: 'Jl. Aloon-Aloon Utara No.1, Ponorogo',
  telepon: '',
  email: '',
  website: '',
  logoLeftUrl: 'builtin:satpol',
  logoRightUrl: 'builtin:ponorogo',
  showLogo: true,
};

const DEFAULT_TTD: TTDSettings = {
  kiriJabatan: 'Yang Melaporkan,',
  kiriNama: '',
  kananKota: 'Ponorogo,',
  kananJabatan: 'Kepala Satpol PP Kabupaten Ponorogo',
  kananNama: '',
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  kop: DEFAULT_KOP,
  tandaTangan: { beritaAcara: { ...DEFAULT_TTD }, rekap: { ...DEFAULT_TTD, kiriJabatan: 'Dibuat oleh,' } },
  footer: 'Dicetak dari SADEWA Admin — Satpol PP Kabupaten Ponorogo',
};

export function mergePrintSettings(partial?: Partial<PrintSettings> | null): PrintSettings {
  if (!partial) return { ...DEFAULT_PRINT_SETTINGS };
  const merged = {
    kop: { ...DEFAULT_PRINT_SETTINGS.kop, ...(partial.kop || {}) },
    tandaTangan: {
      beritaAcara: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.beritaAcara, ...(partial.tandaTangan?.beritaAcara || {}) },
      rekap: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.rekap, ...(partial.tandaTangan?.rekap || {}) },
    },
    footer: partial.footer ?? DEFAULT_PRINT_SETTINGS.footer,
  };
  merged.kop.logoLeftUrl = normalizeKopLogoValue(merged.kop.logoLeftUrl);
  merged.kop.logoRightUrl = normalizeKopLogoValue(merged.kop.logoRightUrl);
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
  if (low === 'logo1' || v === '/assets/satpol.webp') return 'builtin:satpol';
  if (low === 'logo2' || v === '/assets/damkar.webp') return 'builtin:damkar';
  if (low === 'logo4' || v === '/assets/linmas.webp') return 'builtin:linmas';
  if (low === 'logo3' || v === '/assets/ponorogo.webp') return 'builtin:ponorogo';
  if (v.startsWith('builtin:') || v.startsWith('http') || v.startsWith('data:') || v.startsWith('/assets/')) return v;
  return v;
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
