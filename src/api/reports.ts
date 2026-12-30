/**
 * Kelola laporan tersimpan: daftar, edit, foto, Sampah, dan sinkron Sheet.
 *
 * Firestore selalu diubah lebih dulu karena menjadi sumber kebenaran. Sheet dan
 * Drive mengikuti, dan kegagalannya dilaporkan ke admin, bukan disembunyikan.
 */
import crypto from 'crypto';
import type express from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import type { FormatConfig } from '../engine/fieldCodec';
import { readAnswers, summarize } from '../engine/answers';
import { buildPhotoFileName, formatDateFolder, formatMonthFolder, parseIndonesianDate } from '../engine/reportMeta';
import { buildReportText } from '../engine/reportText';
import { setReportTrashed, setTrashed } from '../engine/server/driveOps';
import { loadDynamicConfig } from '../engine/server/dynamicConfig';
import { getFirestore } from '../engine/server/firebase';
import { uploadPhotoToDateFolder } from '../engine/server/googleDrive';
import { ApiError, assertImageDataUrl, checkRateLimit, ok, route, str } from '../engine/server/http';
import { COLLECTION, removeFromSheet, spreadsheetIdOf, syncToSheet } from '../engine/server/reportStore';
import { formatOfReport, loadVersions, sheetFieldsFor, type FormatVersion } from '../engine/server/formatHistory';
import { locate, normalizeMeta, type PhotoLink } from '../engine/server/submitCore';
import { inDateRange, reportMillis } from '../lib/reportTime';

type Report = Record<string, any> & { docId: string; createdAt?: unknown };
type Request = express.Request & { session?: any };

const MAX_PHOTOS = 20;
const MAX_PHOTO_CHARS = 4_000_000; // batas body Vercel 4,5 MB
const TRASH_DAYS = 7;
const PURGE_PER_REQUEST = 5;
const SYNC_CHUNK = 50;

const reports = () => getFirestore().collection(COLLECTION);
const photoKey = (photo: any) => String(photo?.fileId || photo?.link || '');
const canAccess = (req: Request, categoryId: string) =>
  req.session?.role === 'superadmin' || (req.session?.categoryScopes || []).includes(categoryId);

function assertAccess(req: Request, doc: Record<string, any>) {
  if (!canAccess(req, doc.categoryId)) throw new ApiError('Akses ditolak.', 403, 'forbidden');
}

async function getReport(req: Request): Promise<Report> {
  const snap = await reports().doc(String(req.params.id)).get();
  if (!snap.exists) throw new ApiError('Laporan tidak ditemukan.', 404, 'not_found');
  const doc: Report = { ...snap.data(), docId: snap.id };
  assertAccess(req, doc);
  return doc;
}

function assertEditable(doc: Record<string, any>) {
  if (doc.deleted) throw new ApiError('Laporan ada di Sampah. Pulihkan dulu sebelum mengubahnya.', 409, 'in_trash');
}

/** Ubah laporan dalam transaksi agar dua admin yang menyunting bersamaan tidak saling menimpa. */
async function updateReport(docId: string, change: (doc: Report) => Record<string, any>): Promise<Report> {
  await getFirestore().runTransaction(async tx => {
    const ref = reports().doc(docId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ApiError('Laporan tidak ditemukan.', 404, 'not_found');
    tx.update(ref, change({ ...snap.data(), docId }));
  });
  return { ...(await reports().doc(docId).get()).data(), docId };
}

/** Riwayat format tiap subkategori yang muncul di daftar, dibaca sekali per subkategori. */
async function versionsOf(docs: Record<string, any>[]): Promise<(doc: Record<string, any>) => FormatVersion[]> {
  const ids = [...new Set(docs.map(d => String(d.subcategoryId || '')))];
  const found = new Map(await Promise.all(ids.map(async id => [id, await loadVersions(id)] as const)));
  return doc => found.get(String(doc.subcategoryId || '')) || [];
}

/** Siapkan laporan untuk Sheet dengan kolom versi formatnya sendiri. */
async function forSheet(docs: Report[]) {
  const versions = await versionsOf(docs);
  return docs.map(doc => ({ doc, fields: sheetFieldsFor(doc, versions(doc), formatOfReport(doc, versions(doc)).format) }));
}

/* ── Daftar ────────────────────────────────────────────────────── */

interface Filter { categoryId?: string; subcategoryId?: string; start?: string; end?: string; trash?: boolean; limit: number }

function filterOf(source: any, limit: number): Filter {
  return {
    categoryId: str(source?.categoryId, 120), subcategoryId: str(source?.subcategoryId, 120),
    start: str(source?.start, 10), end: str(source?.end, 10),
    trash: ['1', 'true'].includes(String(source?.trash)), limit,
  };
}

async function findReports(req: Request, filter: Filter): Promise<Report[]> {
  if (filter.categoryId && !canAccess(req, filter.categoryId)) throw new ApiError('Tidak punya akses kategori ini.', 403, 'forbidden');
  const read = async (query: any, limit: number): Promise<Report[]> => (await query.limit(limit).get()).docs
    .map((d: any) => ({ ...d.data(), docId: d.id }))
    .filter((r: Report) => canAccess(req, r.categoryId) && Boolean(r.deleted) === Boolean(filter.trash)
      && (!filter.subcategoryId || r.subcategoryId === filter.subcategoryId) && inDateRange(r, filter.start, filter.end))
    .sort((a: Report, b: Report) => reportMillis(b) - reportMillis(a));

  // Satu filter kesetaraan cukup dengan indeks bawaan; sisanya disaring di memori tanpa indeks komposit.
  const { categoryId, subcategoryId, trash, limit } = filter;
  if (subcategoryId) return (await read(reports().where('subcategoryId', '==', subcategoryId), 5_000)).slice(0, limit);
  if (categoryId) return (await read(reports().where('categoryId', '==', categoryId), 5_000)).slice(0, limit);
  if (trash) return (await read(reports().where('deleted', '==', true), 5_000)).slice(0, limit);
  if (req.session?.role !== 'superadmin') {
    const scopes: string[] = (req.session?.categoryScopes || []).slice(0, 30);
    return scopes.length ? (await read(reports().where('categoryId', 'in', scopes), 5_000)).slice(0, limit) : [];
  }
  return (await read(reports().orderBy('createdAt', 'desc'), limit + 500)).slice(0, limit);
}

const toItem = ({ docId, submissionHash: _hidden, ...report }: Report) => ({ ...report, id: docId });

/* ── Edit isi ──────────────────────────────────────────────────── */

async function editReport(req: Request) {
  const current = await getReport(req);
  assertEditable(current);
  const versions = await loadVersions(String(current.subcategoryId || ''));
  const { format, version } = formatOfReport(current, versions);
  const incoming = req.body?.values;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new ApiError('Isian laporan tidak valid.', 400, 'invalid_values');
  const cleaned = (value: unknown) => (Array.isArray(value)
    ? value.slice(0, 100).map(item => str(item, 500)).filter(Boolean)
    : str(String(value ?? ''), 20_000));

  const saved = await updateReport(current.docId, doc => {
    assertEditable(doc);
    const input: Record<string, unknown> = { ...(doc.dynamicValues || doc.parsed?.dynamic || {}) };
    for (const field of format.fields) {
      if (Object.prototype.hasOwnProperty.call(incoming, field.key)) input[field.key] = cleaned(incoming[field.key]);
    }
    const meta = {
      reportId: doc.reportId || '', kategori: doc.categoryName || '', subkategori: doc.subcategoryName || '',
      jumlahFoto: String(doc.photos?.length ?? 0), folderUrl: doc.folderDrive || '', tanggalSubmit: doc.waktuSubmit || '',
    };
    const { values, missing } = readAnswers(format.fields, input);
    const summary = summarize(format.fields, values);
    // Format tanpa kolom berjenis lokasi atau tanggal: data umum lama dipertahankan selama masih sama dengan isiannya.
    for (const key of ['lokasi', 'tanggal'] as const) {
      if (!summary[key] && doc[key] && Object.values(values).includes(doc[key])) summary[key] = doc[key];
    }
    if (missing.length) throw new ApiError(`Data laporan belum lengkap: ${missing.map(m => m.label).join(', ')}.`, 400, 'incomplete_report');
    const patch: Record<string, any> = {
      ...summary,
      ...position(doc.photos || [], summary.lokasi, doc),
      rawText: buildReportText(format.fields, values, format, meta), dynamicValues: values,
      formatFields: format.fields.map(f => ({ key: f.key, label: f.label || f.key, type: f.type || 'text' })),
      formatVersion: version,
      updatedAt: Date.now(), updatedBy: req.session.username,
    };
    // Hasil tebakan parser lama sudah digantikan `dynamicValues`.
    if ('parsed' in doc) patch.parsed = FieldValue.delete();
    if ('pelapor' in doc) patch.pelapor = FieldValue.delete();
    return patch;
  });
  const sheet = await syncToSheet([{ doc: saved, fields: sheetFieldsFor(saved, versions, format) }]);
  return { sheet };
}

/** Titik laporan setelah foto atau isian berubah. GPS dari foto yang sudah diganti tidak dipertahankan. */
function position(photos: PhotoLink[], place: string, doc: Record<string, any>) {
  const fromPhoto = (doc.photos || []).some((p: any) => p?.meta?.hasGps);
  return locate(photos, place, fromPhoto ? undefined : { lat: doc.lat, lng: doc.lng, alamat: doc.alamatFoto });
}

/* ── Foto ──────────────────────────────────────────────────────── */

async function uploadFor(doc: Report, foto: any, index: number): Promise<{ photo: PhotoLink; folderUrl: string }> {
  const dataUrl = typeof foto?.data === 'string' ? foto.data : '';
  if (dataUrl.length > MAX_PHOTO_CHARS) throw new ApiError('Ukuran foto melebihi batas upload.', 413, 'payload_too_large');
  const { mime } = assertImageDataUrl(dataUrl);
  const { subcategories, categories } = await loadDynamicConfig();
  const own = subcategories.find(s => s.id === doc.subcategoryId)?.config;
  const inherited = categories.find(c => c.id === doc.categoryId)?.config;
  const date = parseIndonesianDate(doc.tanggal) ?? new Date(reportMillis(doc) || Date.now());
  const source = foto?.source === 'camera' ? 'camera' : 'gallery';
  const result = await uploadPhotoToDateFolder({
    folderId: doc.folderId || undefined, reportId: doc.reportId,
    folderMonth: formatMonthFolder(date), folderDate: formatDateFolder(date),
    category: doc.subcategoryName || 'LAPORAN',
    driveFolder: own?.driveFolder || String(doc.subcategoryName || 'LAPORAN').toUpperCase(),
    driveRootFolderId: own?.driveRootFolderId || inherited?.driveRootFolderId,
    // Bagian acak menjamin berkas baru, sehingga membuang foto lama tidak pernah mengenai penggantinya.
    fileName: buildPhotoFileName({ source, date, index, mime, digest: crypto.randomBytes(4).toString('hex') }),
    mime, dataUrl,
  });
  return {
    photo: { link: result.linkFile, namaFile: result.fileName, fileId: result.fileId, folderId: result.folderId, source, meta: normalizeMeta(foto?.meta) },
    folderUrl: result.folderUrl,
  };
}

const photoPatch = (doc: Report, photos: PhotoLink[], username: string) => ({
  photos, jumlahFoto: photos.length, ...position(photos, String(doc.lokasi || ''), doc), updatedAt: Date.now(), updatedBy: username,
});

/** Tambah atau ganti foto. Foto lama baru dibuang setelah penggantinya tercatat. */
async function putPhoto(req: Request) {
  checkRateLimit(req, 'rekap:photo', 60, 60_000);
  const current = await getReport(req);
  assertEditable(current);
  const target = str(req.body?.replace, 500);
  const indexOf = (photos: any[]) => photos.findIndex(p => photoKey(p) === target);
  const list: any[] = current.photos || [];
  const at = target ? indexOf(list) : list.length;
  if (at < 0) throw new ApiError('Foto yang akan diganti sudah tidak ada. Muat ulang laporan.', 409, 'photo_changed');
  if (!target && list.length >= MAX_PHOTOS) throw new ApiError(`Maksimal ${MAX_PHOTOS} foto per laporan.`, 400, 'too_many_photos');

  const { photo, folderUrl } = await uploadFor(current, req.body?.foto, at + 1);
  let replaced = '';
  let saved: Report;
  try {
    saved = await updateReport(current.docId, doc => {
      assertEditable(doc);
      const photos: any[] = [...(doc.photos || [])];
      if (target) {
        const index = indexOf(photos);
        if (index < 0) throw new ApiError('Foto yang akan diganti sudah tidak ada. Muat ulang laporan.', 409, 'photo_changed');
        replaced = String(photos[index].fileId || '');
        photos[index] = photo;
      } else {
        if (photos.length >= MAX_PHOTOS) throw new ApiError(`Maksimal ${MAX_PHOTOS} foto per laporan.`, 400, 'too_many_photos');
        photos.push(photo);
      }
      return { ...photoPatch(doc, photos, req.session.username), ...(doc.folderId ? {} : { folderId: photo.folderId, folderDrive: folderUrl }) };
    });
  } catch (error) {
    await setTrashed([photo.fileId], true).catch(() => undefined); // batalkan unggahan yang tidak tercatat
    throw error;
  }
  const [sheet, drive] = await Promise.all([syncToSheet(await forSheet([saved])), setTrashed([replaced], true)]);
  return { photos: saved.photos, jumlahFoto: saved.jumlahFoto, sheet, drive };
}

async function removePhoto(req: Request) {
  const current = await getReport(req);
  const target = str(req.query.photo, 500);
  let removed = '';
  const saved = await updateReport(current.docId, doc => {
    assertEditable(doc);
    const photos: any[] = doc.photos || [];
    const hit = photos.find(p => photoKey(p) === target);
    if (!hit) throw new ApiError('Foto sudah tidak ada. Muat ulang laporan.', 409, 'photo_changed');
    if (photos.length === 1) throw new ApiError('Laporan wajib memiliki minimal satu foto. Gunakan Ganti untuk menukar foto terakhir.', 400, 'last_photo');
    removed = String(hit.fileId || '');
    return photoPatch(doc, photos.filter(p => p !== hit), req.session.username);
  });
  const [sheet, drive] = await Promise.all([syncToSheet(await forSheet([saved])), setTrashed([removed], true)]);
  return { photos: saved.photos, jumlahFoto: saved.jumlahFoto, sheet, drive };
}

/* ── Sampah ────────────────────────────────────────────────────── */

async function trashReport(req: Request) {
  const { docId } = await getReport(req);
  const doc = await updateReport(docId, () => ({
    deleted: true, deletedAt: FieldValue.serverTimestamp(), deletedBy: req.session.username, status: 'SAMPAH',
  }));
  const [sheet, drive] = await Promise.all([removeFromSheet(doc), setReportTrashed(doc, true)]);
  return { sheet, drive };
}

async function restoreReport(req: Request) {
  const { docId } = await getReport(req);
  const doc = await updateReport(docId, () => ({
    deleted: false, deletedAt: null, restoredAt: FieldValue.serverTimestamp(), restoredBy: req.session.username, status: 'TERSIMPAN',
  }));
  const [sheet, drive] = await Promise.all([syncToSheet(await forSheet([doc])), setReportTrashed(doc, false)]);
  return { sheet, drive };
}

/** Baris Sheet dihapus dan berkas Drive masuk Sampah Drive, yang dikosongkan Google setelah 30 hari. */
async function purge(doc: Report) {
  const [sheet, drive] = await Promise.all([removeFromSheet(doc), setReportTrashed(doc, true)]);
  // Dokumen dipertahankan bila Sheet gagal, supaya baris yatim masih bisa dibersihkan lewat percobaan ulang.
  if (!sheet.ok && spreadsheetIdOf(doc)) throw new ApiError(`Baris Spreadsheet gagal dihapus: ${sheet.message}. Coba lagi.`, 502, 'sheet_failed');
  await reports().doc(doc.docId).delete();
  return { sheet, drive };
}

async function purgeExpired(items: Report[]): Promise<Set<string>> {
  const cutoff = Date.now() - TRASH_DAYS * 86_400_000;
  const deletedAt = (doc: Report) => reportMillis({ createdAt: doc.deletedAt }) || Infinity;
  const gone = new Set<string>();
  for (const doc of items.filter(d => deletedAt(d) < cutoff).slice(0, PURGE_PER_REQUEST)) {
    try {
      await purge(doc);
      gone.add(doc.docId);
    } catch (error) {
      console.warn('[trash] pembersihan otomatis gagal:', (error as Error).message);
    }
  }
  return gone;
}

/* ── Sinkron Sheet ──────────────────────────────────────────── */

async function syncAll(req: Request) {
  const docs = await findReports(req, filterOf({ ...req.body, trash: false }, 2_000));
  const groups = new Map<string, Report[]>();
  for (const doc of docs) groups.set(spreadsheetIdOf(doc), [...(groups.get(spreadsheetIdOf(doc)) || []), doc]);
  let synced = 0;
  let error = '';
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += SYNC_CHUNK) {
      const chunk = await forSheet(group.slice(i, i + SYNC_CHUNK));
      const result = await syncToSheet(chunk);
      if (result.state === 'ok') synced += chunk.length;
      else error = result.error || 'Spreadsheet tidak dapat diperbarui.';
    }
  }
  if (error && !synced) throw new ApiError(`Sinkron gagal: ${error}`, 502, 'sheet_failed');
  return { total: docs.length, synced, error: error || null };
}

/* ── Rute ──────────────────────────────────────────────────────── */

export function registerReportRoutes(app: express.Express, auth: express.RequestHandler, superOnly: express.RequestHandler) {
  const handle = (task: (req: Request) => Promise<object>): express.RequestHandler => async (req, res) => {
    const { status, body } = await route(async () => ok(await task(req as Request)));
    res.status(status).json(body);
  };

  app.get('/api/admin/rekap', auth, handle(async req => {
    const filter = filterOf(req.query, Math.min(Math.max(Number(req.query.limit) || 500, 1), 2_000));
    const items = await findReports(req, filter);
    const gone = filter.trash ? await purgeExpired(items) : new Set<string>();
    const versions = await versionsOf(items);
    // Klien menampilkan, mengedit, dan mencetak tiap laporan dengan versi formatnya sendiri.
    const formats: Record<string, Record<number, FormatConfig>> = {};
    const listed = items.filter(item => !gone.has(item.docId)).map(item => {
      const { version, format } = formatOfReport(item, versions(item));
      if (version) (formats[item.subcategoryId] ??= {})[version] = format;
      return { ...toItem(item), formatVersion: version, formatFields: format.fields };
    });
    return { items: listed.map(({ formatFields, ...item }) => (item.formatVersion ? item : { ...item, formatFields })), formats };
  }));
  app.post('/api/admin/rekap/sync-sheet', auth, handle(syncAll));
  app.put('/api/admin/rekap/:id', auth, handle(editReport));
  app.post('/api/admin/rekap/:id/photos', auth, handle(putPhoto));
  app.delete('/api/admin/rekap/:id/photos', auth, handle(removePhoto));
  app.post('/api/admin/rekap/:id/trash', auth, handle(trashReport));
  app.post('/api/admin/rekap/:id/restore', auth, handle(restoreReport));
  app.delete('/api/admin/rekap/:id', auth, superOnly, handle(async req => purge(await getReport(req))));
}
