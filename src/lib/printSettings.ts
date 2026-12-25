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
  return {
    kop: { ...DEFAULT_PRINT_SETTINGS.kop, ...(partial.kop || {}) },
    tandaTangan: {
      beritaAcara: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.beritaAcara, ...(partial.tandaTangan?.beritaAcara || {}) },
      rekap: { ...DEFAULT_PRINT_SETTINGS.tandaTangan.rekap, ...(partial.tandaTangan?.rekap || {}) },
    },
    footer: partial.footer ?? DEFAULT_PRINT_SETTINGS.footer,
  };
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
  if (!raw) return '';
  if (raw.startsWith('builtin:') || raw.startsWith('http') || raw.startsWith('data:')) return raw;
  return raw;
}

/** Resolve src pratinjau untuk logo kop. */
export function resolveKopLogoSrc(value: string): string | null {
  if (!value) return null;
  if (value.startsWith('builtin:satpol')) return '/assets/satpol.webp';
  if (value.startsWith('builtin:damkar')) return '/assets/damkar.webp';
  if (value.startsWith('builtin:linmas')) return '/assets/linmas.webp';
  if (value.startsWith('builtin:ponorogo')) return '/assets/ponorogo.webp';
  if (value.startsWith('http') || value.startsWith('data:')) return value;
  return null;
}
