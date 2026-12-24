/**
 * Legacy Google Sheets types/helpers.
 * Database utama laporan sekarang Firestore (sadewa_reports); foto tetap di Google Drive.
 * Modul ini dipertahankan untuk tipe PhotoLink yang dipakai alur upload/submit.
 */

export interface PhotoMeta {
  hasGps?: boolean;
  lat?: number | null;
  lng?: number | null;
  datetime?: string | null;
  address?: string | null;
  source?: string;
}

export interface PhotoLink {
  link: string;
  namaFile: string;
  source?: string;
  meta?: PhotoMeta | null;
  fileId?: string;
  folderId?: string;
  folderUrl?: string;
}
