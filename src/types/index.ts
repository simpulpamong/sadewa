import type { FieldRole, FieldType } from '../engine/fieldCodec';

export type Role = 'superadmin' | 'admin';

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  /** Parent category IDs this admin can access. Empty/omitted for superadmin = all. */
  categoryScopes: string[];
  active: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface SessionUser extends AdminUser {
  token?: string;
}

export interface SheetDriveConfig {
  /** Google Spreadsheet ID override (empty = use global/env) */
  spreadsheetId?: string;
  /** Google Drive root folder ID override */
  driveRootFolderId?: string;
  /** Sheet/tab names per kind */
  reportSheet?: string;
  photoSheet?: string;
  narrativeSheet?: string;
  /** Drive folder name for this scope */
  driveFolder?: string;
}

export interface ReportCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  /** (Legacy) tidak dipakai; logo kategori otomatis (Damkar/Satpol). */
  image?: string;
  order: number;
  active: boolean;
  config: SheetDriveConfig;
  createdAt?: number;
  updatedAt?: number;
}

export type FormatFieldType = FieldType;

export interface FormatField {
  /** ID lokal stabil untuk rendering UI (tidak dipakai parser). */
  id?: string;
  key: string;
  label: string;
  /** Nama lain kolom ini pada template yang tidak memakai token `{key}`. */
  aliases: string[];
  required?: boolean;
  /** Input control used in the structured report form. */
  type?: FormatFieldType;
  /** Peran kolom di daftar Rekap, peta, dan folder Drive. */
  role?: FieldRole;
  placeholder?: string;
  /** Pilihan untuk `select`, `radio`, `checklist`; nama kolom untuk `table`. */
  options?: string[];
  /** Teks bantuan singkat di bawah kontrol (seperti description Google Form). */
  helper?: string;
}

export interface FormatConfig {
  /** Template teks laporan. */
  template: string;
  /** Kolom laporan sesuai urutan tampil. */
  fields: FormatField[];
  /**
   * Template pesan WhatsApp per format. Token `{key}` diisi dari nilai kolom
   * yang diisi petugas, plus token meta (`{reportId}`, `{jumlahFoto}`,
   * `{folderUrl}`, `{tanggalSubmit}`).
   */
  whatsappTemplate?: string;
  /** Wrapper lawas; tetap dipakai bila `whatsappTemplate` kosong. */
  whatsappHeader?: string;
  whatsappFooter?: string;
  version?: number;
}

export interface ReportSubcategory {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  /** Ikon subkategori (React icon id dari daftar KATEGORI, mis. `kebakaran`). */
  image?: string;
  order: number;
  active: boolean;
  format: FormatConfig;
  config: SheetDriveConfig;
  createdAt?: number;
  updatedAt?: number;
}
