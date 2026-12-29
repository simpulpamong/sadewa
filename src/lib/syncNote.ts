/** Hasil sampingan aksi laporan: data tetap tersimpan walau Sheet atau Drive sedang bermasalah. */
export interface SideEffects {
  sheet?: { state?: 'ok' | 'failed'; ok?: boolean; error?: string | null; message?: string };
  drive?: { ok: boolean; failed: string[] };
}

/** Catatan untuk admin bila ada yang belum ikut berubah; kosong bila semuanya selaras. */
export function syncNote({ sheet, drive }: SideEffects): string {
  const notes: string[] = [];
  if (sheet?.state === 'failed' || sheet?.ok === false) notes.push(`Spreadsheet belum ikut berubah (${sheet.error || sheet.message || 'gagal'}).`);
  if (drive && !drive.ok) notes.push(`${drive.failed.length} berkas Drive belum ikut berubah.`);
  return notes.join(' ');
}
