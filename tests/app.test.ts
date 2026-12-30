import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { readTab, state } from '../src/engine/tests/fakes';
import { jpeg, seedCategories, startApp } from '../src/engine/tests/harness';
import { activeFiles, columnOf, photo, sampleReport, submitFlow } from '../src/engine/tests/submitFlow';
import { sendReport } from '../src/engine/transfer';

let app: Awaited<ReturnType<typeof startApp>>;
const headers: Record<string, string> = {};
const scoped: Record<string, string> = {};

async function call(method: string, path: string, body?: object, auth = headers) {
  const response = await fetch(app.url + path, { method, headers: { 'Content-Type': 'application/json', ...auth }, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() as any };
}
async function login(username: string) {
  const { body } = await call('POST', '/api/auth/login', { username, password: 'rahasia123' }, {});
  return `Bearer ${body.token}`;
}

before(async () => {
  seedCategories();
  const passwordHash = await bcrypt.hash('rahasia123', 4);
  state.docs.set('admin_users', new Map([
    ['u1', { username: 'super', role: 'superadmin', active: true, passwordHash, categoryScopes: [] }],
    ['u2', { username: 'tibum', role: 'admin', active: true, passwordHash, categoryScopes: ['cat2'] }],
  ]));
  app = await startApp('src/api/server.ts');
  headers.Authorization = await login('super');
  scoped.Authorization = await login('tibum');
});
after(() => app.close());

submitFlow(() => ({ url: app.url, submit: '/api/admin/sadewa', drafts: '/api/admin/drafts', headers }));

const reportDoc = (id: string) => state.docs.get('sadewa_reports')!.get(id);
let seed = 40;
async function newReport(lokasi: string, count = 2) {
  const photos = Array.from({ length: count }, () => photo(seed += 1));
  return (await sendReport(`${app.url}/api/admin/sadewa`, sampleReport({ lokasi }), photos, () => undefined, headers)).reportId;
}
const photoRows = (id: string) => columnOf('DOKUMENTASI KEBAKARAN', 'ID Laporan').map((v, i) => (v === id ? columnOf('DOKUMENTASI KEBAKARAN', 'URL Drive')[i] : '')).filter(Boolean);

test('edit isian: Firestore, teks laporan, ringkasan, dan baris Sheet yang sama ikut berubah', async () => {
  const id = await newReport('Lama');
  const rows = columnOf('KEBAKARAN', 'ID Laporan').length;
  const { status, body } = await call('PUT', `/api/admin/rekap/${id}`, { values: { lokasi: 'Lokasi Baru', apd: ['Helm, rompi', 'Sepatu'], barang: 'Selang | 9', tanggal: '2026-04-05', reportId: 'jahat' } });
  assert.equal(status, 200, body.message);
  const doc = reportDoc(id);
  assert.equal(doc.reportId, id);
  assert.equal(doc.lokasi, 'Lokasi Baru');
  assert.equal(doc.dynamicValues.tanggal, 'Minggu, 5 April 2026');
  assert.equal(doc.tanggal, 'Minggu, 5 April 2026', 'ringkasan sama dengan isian kolomnya');
  assert.match(doc.rawText, /Baru/);
  assert.equal(doc.dynamicValues.pelapor, 'Suyatno', 'kolom yang tidak dikirim tetap utuh');
  const at = columnOf('KEBAKARAN', 'ID Laporan').indexOf(id);
  assert.equal(columnOf('KEBAKARAN', 'ID Laporan').length, rows);
  assert.equal(columnOf('KEBAKARAN', 'Lokasi')[at], 'Lokasi Baru');
  assert.equal(columnOf('KEBAKARAN', 'APD')[at], 'Helm, rompi, Sepatu');
  assert.equal(columnOf('KEBAKARAN', 'Barang')[at], 'Selang | 9');
  assert.equal((await call('PUT', `/api/admin/rekap/${id}`, { values: { lokasi: '' } })).status, 400);
});

test('ganti foto: foto lama terbuang dari Drive, foto baru menempati baris Sheet yang sama', async () => {
  const id = await newReport('Foto');
  const [first, second] = reportDoc(id).photos;
  const { status, body } = await call('POST', `/api/admin/rekap/${id}/photos`, { replace: first.fileId, foto: { data: jpeg(200), mime: 'image/jpeg', source: 'gallery', meta: { lat: -7.9, lng: 111.5 } } });
  assert.equal(status, 200, body.message);
  assert.equal(body.drive.ok, true);
  assert.equal(state.drive.get(first.fileId)!.trashed, true);
  const now = reportDoc(id);
  assert.equal(now.photos.length, 2);
  assert.notEqual(now.photos[0].fileId, first.fileId);
  assert.equal(now.photos[1].fileId, second.fileId);
  assert.equal(now.lat, -7.9, 'titik laporan mengikuti GPS foto baru');
  assert.deepEqual(state.drive.get(now.photos[0].fileId)!.parents, state.drive.get(second.fileId)!.parents);
  assert.deepEqual(photoRows(id), now.photos.map((p: any) => p.link));
  assert.equal((await call('POST', `/api/admin/rekap/${id}/photos`, { replace: first.fileId, foto: { data: jpeg(201), mime: 'image/jpeg' } })).status, 409);
});

test('tambah dan hapus foto; foto terakhir tidak bisa dihapus', async () => {
  const id = await newReport('Tambah', 1);
  await call('POST', `/api/admin/rekap/${id}/photos`, { foto: { data: jpeg(210), mime: 'image/jpeg' } });
  assert.equal(photoRows(id).length, 2);
  const [first] = reportDoc(id).photos;
  assert.equal((await call('DELETE', `/api/admin/rekap/${id}/photos?photo=${first.fileId}`)).status, 200);
  assert.equal(state.drive.get(first.fileId)!.trashed, true);
  assert.equal(photoRows(id).length, 1);
  const at = columnOf('KEBAKARAN', 'ID Laporan').indexOf(id);
  assert.equal(columnOf('KEBAKARAN', 'Jumlah Foto')[at], '1');
  assert.equal((await call('DELETE', `/api/admin/rekap/${id}/photos?photo=${reportDoc(id).photos[0].fileId}`)).status, 400);
});

test('sampah menghapus baris tengah dan foto; pulihkan mengembalikan; hapus permanen tuntas', async () => {
  const ids = [await newReport('S1'), await newReport('S2'), await newReport('S3')];
  const files = reportDoc(ids[1]).photos.map((p: any) => p.fileId);
  const trashed = await call('POST', `/api/admin/rekap/${ids[1]}/trash`);
  assert.deepEqual([trashed.body.sheet.ok, trashed.body.drive.ok], [true, true]);
  assert.ok(!columnOf('KEBAKARAN', 'ID Laporan').includes(ids[1]));
  assert.deepEqual(columnOf('KEBAKARAN', 'No'), columnOf('KEBAKARAN', 'No').map((_, i) => String(i + 1)), 'nomor tetap berurutan');
  assert.ok(files.every((f: string) => state.drive.get(f)!.trashed));
  assert.equal((await call('PUT', `/api/admin/rekap/${ids[1]}`, { values: { lokasi: 'X' } })).status, 409);
  assert.ok(!(await call('GET', '/api/admin/rekap')).body.items.some((r: any) => r.id === ids[1]));
  assert.ok((await call('GET', '/api/admin/rekap?trash=1')).body.items.some((r: any) => r.id === ids[1]));

  await call('POST', `/api/admin/rekap/${ids[1]}/restore`);
  assert.ok(columnOf('KEBAKARAN', 'ID Laporan').includes(ids[1]));
  assert.ok(files.every((f: string) => !state.drive.get(f)!.trashed));

  await call('POST', `/api/admin/rekap/${ids[1]}/trash`);
  assert.equal((await call('DELETE', `/api/admin/rekap/${ids[1]}`)).status, 200);
  assert.equal(reportDoc(ids[1]), undefined);
  assert.equal(photoRows(ids[1]).length, 0);
});

test('laporan kedaluwarsa di Sampah dibersihkan otomatis setelah 7 hari', async () => {
  const id = await newReport('Usang');
  await call('POST', `/api/admin/rekap/${id}/trash`);
  reportDoc(id).deletedAt = { _seconds: Date.now() / 1000 - 8 * 86_400 };
  assert.ok(!(await call('GET', '/api/admin/rekap?trash=1')).body.items.some((r: any) => r.id === id));
  assert.equal(reportDoc(id), undefined);
});

test('Sinkron Sheet membangun ulang seluruh tab dari Firestore', async () => {
  state.tabs = [];
  const { body } = await call('POST', '/api/admin/rekap/sync-sheet', {});
  assert.equal(body.synced, body.total);
  const alive = [...state.docs.get('sadewa_reports')!.values()].filter(r => !r.deleted).map(r => r.reportId).sort();
  assert.deepEqual(columnOf('KEBAKARAN', 'ID Laporan').sort(), alive);
  assert.ok([...state.docs.get('sadewa_reports')!.values()].filter(r => !r.deleted).every(r => r.sheetSync.state === 'ok'));
});

test('admin ber-scope tidak bisa melihat, mengubah, atau mengirim ke kategori lain', async () => {
  const id = await newReport('Rahasia');
  assert.equal((await call('GET', '/api/admin/rekap', undefined, scoped)).body.items.length, 0);
  assert.equal((await call('GET', '/api/admin/rekap?categoryId=cat1', undefined, scoped)).status, 403);
  assert.equal((await call('PUT', `/api/admin/rekap/${id}`, { values: { lokasi: 'X' } }, scoped)).status, 403);
  assert.equal((await call('POST', `/api/admin/rekap/${id}/photos`, { foto: { data: jpeg(220) } }, scoped)).status, 403);
  assert.equal((await call('POST', `/api/admin/rekap/${id}/trash`, {}, scoped)).status, 403);
  assert.equal((await call('POST', '/api/admin/sadewa', { action: 'submitLaporan', data: { kategori: 'kebakaran' } }, scoped)).status, 403);
  assert.equal((await call('DELETE', `/api/admin/rekap/${id}`, undefined, scoped)).status, 403);
  assert.equal((await call('GET', '/api/admin/rekap', undefined, {})).status, 401);
});

test('unggahan foto yang gagal dicatat tidak meninggalkan berkas yatim', async () => {
  const id = await newReport('Yatim', 1);
  const before = activeFiles().length;
  await call('POST', `/api/admin/rekap/${id}/trash`);
  assert.equal((await call('POST', `/api/admin/rekap/${id}/photos`, { foto: { data: jpeg(230), mime: 'image/jpeg' } })).status, 409);
  assert.equal(activeFiles().length, before - 1);
});

/* ── Riwayat format ────────────────────────────────────────────── */

const subcategory = () => state.docs.get('report_subcategories')!.get('sub1');
const saveFormat = (fields: any[], extra: object = {}, version = subcategory().format.version) =>
  call('PUT', '/api/admin/subcategories/sub1', { format: { template: '', fields, version }, ...extra });
const headerOf = (tab: string) => readTab(tab)[0];
const cellOf = (tab: string, id: string, header: string) => columnOf(tab, header)[columnOf(tab, 'ID Laporan').indexOf(id)];

test('ganti format di tab yang sama: laporan lama tetap utuh, judul mengikuti format terbaru', async () => {
  const old = await newReport('Format Lama');
  const before = subcategory().format;
  const next = before.fields.filter((f: any) => f.key !== 'pelapor').map((f: any) => (f.key === 'lokasi' ? { ...f, label: 'Alamat Kejadian' } : f));
  next.push({ key: 'regu', label: 'Regu', type: 'text', required: true });
  const saved = await saveFormat(next);
  assert.equal(saved.status, 200, saved.body.message);
  assert.equal(saved.body.version, before.version + 1);
  assert.equal(state.docs.get('report_formats')!.get(`sub1_v${before.version}`).format.fields.length, before.fields.length);
  assert.equal((await saveFormat(next)).body.version, before.version + 1, 'menyimpan format yang sama tidak menaikkan versi');
  assert.equal((await saveFormat(before.fields, {}, before.version)).status, 409, 'format basi ditolak');

  // Kolom wajib baru tidak dituntut dari laporan lama, dan isian kolom yang dihapus tidak hilang.
  const edited = await call('PUT', `/api/admin/rekap/${old}`, { values: { korban: '4', pelapor: 'Wati' } });
  assert.equal(edited.status, 200, edited.body.message);
  assert.equal(reportDoc(old).formatVersion, before.version);
  assert.match(reportDoc(old).rawText, /Wati/);
  const header = headerOf('KEBAKARAN');
  assert.ok(header.includes('Alamat Kejadian') && !header.includes('Lokasi') && header.includes('Regu') && header.includes('Pelapor'), header.join('|'));
  assert.equal(cellOf('KEBAKARAN', old, 'Pelapor'), 'Wati');
  assert.equal(cellOf('KEBAKARAN', old, 'Alamat Kejadian'), 'Format Lama');

  const { body } = await call('GET', '/api/admin/rekap?subcategoryId=sub1');
  const row = body.items.find((r: any) => r.id === old);
  assert.ok(body.formats.sub1[row.formatVersion].fields.some((f: any) => f.key === 'pelapor'));

  // Bangun ulang dari nol tetap memuat kolom lama dan baru.
  state.tabs = [];
  await call('POST', '/api/admin/rekap/sync-sheet', {});
  assert.equal(cellOf('KEBAKARAN', old, 'Pelapor'), 'Wati');
  assert.ok(headerOf('KEBAKARAN').includes('Alamat Kejadian'));
});

test('tab baru: laporan baru pindah tab, tab lama menjadi arsip dengan kolomnya sendiri', async () => {
  const usage = (await call('GET', '/api/admin/subcategories/sub1/format-usage')).body;
  assert.ok(usage.reports > 0);
  assert.equal(usage.nextSheet, 'KEBAKARAN (2)');
  const oldVersion = subcategory().format.version;
  const saved = await saveFormat([{ key: 'lokasi', label: 'Lokasi', type: 'text', required: true }, { key: 'dampak', label: 'Dampak', type: 'multiline' }], { newSheet: true });
  assert.deepEqual([saved.status, saved.body.reportSheet], [200, 'KEBAKARAN (2)']);

  const send = (values: Record<string, string>, formatVersion?: number) => sendReport(`${app.url}/api/admin/sadewa`, {
    kategori: 'kebakaran', laporan: Object.entries(values).map(([k, v]) => `${k}: ${v}`).join('\n'), dynamicValues: values, formatVersion,
  }, [photo(seed += 1)], () => undefined, headers);
  const fresh = await send({ lokasi: 'Lokasi Baru', dampak: 'Dapur' }, saved.body.version);
  assert.match(fresh.reportId, /^SLK-KEBAKARAN-/);
  assert.deepEqual(columnOf('KEBAKARAN (2)', 'ID Laporan'), [fresh.reportId]);
  assert.ok(!headerOf('KEBAKARAN').includes('Dampak'));

  // Petugas yang formnya terbuka sebelum format diganti tetap bisa mengirim.
  const late = await send({ tanggal: 'Selasa, 3 Maret 2026', lokasi: 'Terlambat', regu: 'II' }, oldVersion);
  assert.equal(cellOf('KEBAKARAN', late.reportId, 'Regu'), 'II');
  assert.equal(reportDoc(late.reportId).formatVersion, oldVersion);

  // Edit laporan arsip tidak menambahkan kolom format baru ke tab lama.
  await call('PUT', `/api/admin/rekap/${late.reportId}`, { values: { regu: 'III' } });
  assert.equal(cellOf('KEBAKARAN', late.reportId, 'Regu'), 'III');
  assert.ok(!headerOf('KEBAKARAN').includes('Dampak'));
  await call('POST', `/api/admin/rekap/${late.reportId}/trash`);
  assert.ok(!columnOf('KEBAKARAN', 'ID Laporan').includes(late.reportId));

  // Admin kategori lain tidak boleh melihat atau mengganti format ini.
  scoped.Authorization = await login('tibum'); // sesinya dicabut saat mencoba hapus permanen
  assert.equal((await call('GET', '/api/admin/subcategories/sub1/format-usage', undefined, scoped)).status, 403);
  assert.equal((await call('PUT', '/api/admin/subcategories/sub1', { format: { fields: [] } }, scoped)).status, 403);
});

test('laporan tetap memakai formatnya setelah subkategori dihapus', async () => {
  const id = columnOf('KEBAKARAN (2)', 'ID Laporan')[0];
  assert.equal((await call('DELETE', '/api/admin/subcategories/sub1')).status, 200);
  await new Promise(resolve => setTimeout(resolve, 2_100)); // cache konfigurasi server 2 detik
  assert.equal((await call('PUT', `/api/admin/rekap/${id}`, { values: { dampak: 'Gudang' } })).status, 200);
  assert.equal(cellOf('KEBAKARAN (2)', id, 'Dampak'), 'Gudang');
});

test('jenis kolom mengisi data umum, dan subkategori tanpa format menolak laporan', async () => {
  const subs = state.docs.get('report_subcategories')!;
  subs.set('sub9', { name: 'Bebas', slug: 'bebas', categoryId: 'cat1', order: 9, active: true, format: { template: '', fields: [], version: 1 } });
  const send = (values: Record<string, string>, formatVersion: number) => sendReport(`${app.url}/api/admin/sadewa`,
    { kategori: 'bebas', laporan: 'isi', dynamicValues: values, formatVersion }, [photo(seed += 1)], () => undefined, headers);
  await new Promise(resolve => setTimeout(resolve, 2_100)); // cache konfigurasi server 2 detik
  await assert.rejects(send({ apa: 'x' }, 1), /belum diatur admin/);

  const fields = [{ key: 'titik', label: 'Di Mana', type: 'location' }, { key: 'lokasi', label: 'Lokasi', type: 'text', role: 'lokasi' }];
  const saved = await call('PUT', '/api/admin/subcategories/sub9', { format: { template: '', fields, version: 1 } });
  assert.equal(saved.status, 200, saved.body.message);
  assert.ok(subs.get('sub9').format.fields.every((f: any) => !('role' in f)), 'peran dari format lama tidak disimpan lagi');
  const { reportId } = await send({ titik: 'Pasar', lokasi: 'Dapur' }, saved.body.version);
  const doc = reportDoc(reportId);
  assert.deepEqual([doc.lokasi, doc.tanggal], ['Pasar', '']);

  // Laporan lama yang data umumnya berasal dari kolom teks.
  Object.assign(doc, { tanggal: 'Dapur', pelapor: 'Budi' });
  assert.equal((await call('PUT', `/api/admin/rekap/${reportId}`, { values: { titik: 'Alun-alun' } })).status, 200);
  assert.deepEqual([reportDoc(reportId).lokasi, reportDoc(reportId).tanggal, 'pelapor' in reportDoc(reportId)], ['Alun-alun', 'Dapur', false]);
  assert.equal((await call('PUT', `/api/admin/rekap/${reportId}`, { values: { lokasi: 'Gudang' } })).status, 200);
  assert.equal(reportDoc(reportId).tanggal, '', 'data umum yang isiannya sudah diganti tidak dipertahankan');
  assert.ok(!('parsed' in doc) && !('kronologi' in doc));
});
