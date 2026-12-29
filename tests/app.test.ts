import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { state } from '../src/engine/tests/fakes';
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
  const { status, body } = await call('PUT', `/api/admin/rekap/${id}`, { values: { lokasi: 'Baru', apd: ['Helm, rompi', 'Sepatu'], barang: 'Selang | 9', tanggal: '2026-04-05', reportId: 'jahat' } });
  assert.equal(status, 200, body.message);
  const doc = reportDoc(id);
  assert.equal(doc.reportId, id);
  assert.equal(doc.lokasi, 'Baru');
  assert.equal(doc.dynamicValues.tanggal, 'Minggu, 5 April 2026');
  assert.equal(doc.tanggal, '5 April 2026', 'ringkasan sebentuk dengan hasil kirim');
  assert.match(doc.rawText, /Baru/);
  assert.equal(doc.dynamicValues.pelapor, 'Suyatno', 'kolom yang tidak dikirim tetap utuh');
  const at = columnOf('KEBAKARAN', 'ID Laporan').indexOf(id);
  assert.equal(columnOf('KEBAKARAN', 'ID Laporan').length, rows);
  assert.equal(columnOf('KEBAKARAN', 'Lokasi')[at], 'Baru');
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
