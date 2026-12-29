/** Simpan subkategori dengan riwayat format: versi lama diarsipkan sebelum diganti. */
import { archiveEntry, baseSheetName, FORMATS, loadVersions, nextSheetName, reportSheetOf, versionNumber } from '../engine/server/formatHistory';
import { loadDynamicConfig } from '../engine/server/dynamicConfig';
import { getFirestore } from '../engine/server/firebase';
import { ApiError } from '../engine/server/http';
import { clean, COLLECTION } from '../engine/server/reportStore';

const SUBCATEGORIES = 'report_subcategories';

/** Bandingkan isi format tanpa nomor versi dan tanpa bergantung pada urutan properti. */
function sameFormat(a: any, b: any): boolean {
  const canonical = (value: any): any => {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort()
      .filter(key => !['version', 'stopLabels'].includes(key) && value[key] !== undefined && value[key] !== '' && value[key] !== null && !(Array.isArray(value[key]) && !value[key].length && key !== 'fields'))
      .map(key => [key, canonical(value[key])]));
  };
  return JSON.stringify(canonical(a || {})) === JSON.stringify(canonical(b || {}));
}

const reportCount = async (id: string): Promise<number> =>
  Number((await getFirestore().collection(COLLECTION).where('subcategoryId', '==', id).count().get()).data().count) || 0;

/** Nama tab yang sudah dipakai di spreadsheet mana pun, agar tab baru tidak menimpa tab lain. */
async function takenSheetNames(id: string): Promise<string[]> {
  const [versions, subs] = await Promise.all([loadVersions(id), getFirestore().collection(SUBCATEGORIES).get()]);
  return [...versions.map(v => v.reportSheet), ...subs.docs.map((d: any) => reportSheetOf(d.data()))];
}

/** Dampak mengganti format: jumlah laporan yang memakainya dan nama tab yang akan dibuat. */
export async function formatUsage(id: string) {
  const snap = await getFirestore().collection(SUBCATEGORIES).doc(id).get();
  if (!snap.exists) throw new ApiError('Subkategori tidak ditemukan.', 404, 'not_found');
  const source = snap.data() as any;
  const [count, taken] = await Promise.all([reportCount(id), takenSheetNames(id)]);
  const reportSheet = reportSheetOf(source);
  return { reports: count, version: versionNumber(source.format), reportSheet, nextSheet: nextSheetName(baseSheetName(reportSheet), taken) };
}

interface SaveOptions { newSheet?: boolean; baseVersion?: number }

export async function saveSubcategory(id: string, payload: Record<string, any>, { newSheet, baseVersion }: SaveOptions) {
  const db = getFirestore();
  const ref = db.collection(SUBCATEGORIES).doc(id);
  const taken = newSheet ? await takenSheetNames(id) : [];
  const saved = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ApiError('Subkategori tidak ditemukan.', 404, 'not_found');
    const existing = snap.data() as any;
    const patch = { ...payload };
    if (patch.config) patch.config = { ...(existing.config || {}), ...patch.config };

    const current = versionNumber(existing.format);
    const changed = Boolean(patch.format) && !sameFormat(patch.format, existing.format);
    if (!changed) {
      delete patch.format;
      tx.update(ref, patch);
      return { version: current, reportSheet: reportSheetOf({ ...existing, ...patch }) };
    }
    if (baseVersion && baseVersion < current) {
      throw new ApiError('Format sudah diubah admin lain. Muat ulang halaman sebelum menyimpan.', 409, 'format_changed');
    }
    const archive = archiveEntry(id, existing);
    tx.set(db.collection(FORMATS).doc(archive.id), clean(archive.data));
    patch.format = { ...patch.format, version: current + 1 };
    if (newSheet) {
      patch.config = { ...(patch.config || existing.config || {}), reportSheet: nextSheetName(baseSheetName(reportSheetOf(existing)), taken) };
    }
    tx.update(ref, patch);
    return { version: current + 1, reportSheet: reportSheetOf({ ...existing, ...patch }) };
  });
  await loadDynamicConfig({ force: true });
  return saved;
}

/** Arsipkan format terakhir sebelum subkategori dihapus, karena laporannya masih ada. */
export async function deleteSubcategory(id: string) {
  const db = getFirestore();
  const ref = db.collection(SUBCATEGORIES).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return;
  const archive = archiveEntry(id, snap.data() as any);
  await db.collection(FORMATS).doc(archive.id).set(clean(archive.data));
  await ref.delete();
  await loadDynamicConfig({ force: true });
}
