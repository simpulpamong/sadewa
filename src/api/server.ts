import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { handleSadewaAction } from './ingest/sadewaRoutes';
import { handleDraftsGet, handleDraftsPost } from './ingest/draftsRoutes';
import {
  handleDriveConfig,
  handleDriveList,
  handleDriveGet,
  handleDriveDownload,
  handleDrivePreview,
  handleDriveCreateFolder,
  handleDriveRename,
  handleDriveMove,
  handleDriveTrash,
  handleDriveRestore,
  handleDriveDeletePermanent,
  handleDriveUpload,
  handleDriveStorage,
  handleDriveEmptyTrash,
  handleDriveFindEmptyFolders,
} from './ingest/driveRoutes';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { handleExportPdf } from './exportPdf';
import { withDriveFallback, withSheetsFallback } from './ingest/googleAuth';

// Load env: admin .env → sibling SADEWA .env → /data/SiproGo/sadewa/.env (shared, sama dengan SADEWA)
function loadEnvFile(p: string) {
  try {
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim(); if (!t || t.startsWith('#')) continue;
      const m = t.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  } catch {}
}
const here = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
for (const p of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../sadewa/.env'),
  path.resolve(here, '../../../sadewa/.env'),
  path.resolve(here, '../../sadewa/.env'),
  '/data/Sadewa/sadewa/.env',
  '/data/Sadewa/sadewa-vite/.env',
  '/data/SiproGo/sadewa/.env',
]) loadEnvFile(p);


function timestampMs(v: any): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? (v < 1e12 ? Math.round(v * 1000) : Math.round(v)) : null;
  if (typeof v === 'string') { const n = Number(v); if (Number.isFinite(n) && v.trim() !== '') return n < 1e12 ? Math.round(n * 1000) : Math.round(n); const p = Date.parse(v); return Number.isNaN(p) ? null : p; }
  if (typeof v?.toMillis === 'function') { const ms = v.toMillis(); return Number.isFinite(ms) ? ms : null; }
  if (typeof v?.toDate === 'function') { const d = v.toDate(); return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null; }
  const sec = typeof v.seconds === 'number' ? v.seconds : (typeof v._seconds === 'number' ? v._seconds : null);
  if (sec !== null) return Math.round(sec * 1000);
  const ms = typeof v.milliseconds === 'number' ? v.milliseconds : (typeof v._milliseconds === 'number' ? v._milliseconds : null);
  if (ms !== null) return ms < 1e12 ? Math.round(ms * 1000) : Math.round(ms);
  return null;
}

type Role = 'superadmin' | 'admin';
interface Session { userId: string; username: string; role: Role; categoryScopes: string[]; exp: number }
const sessions = new Map<string, Session>(); // cache lokal (cepat, fallback instance); sumber kebenaran = Firestore admin_sessions
const SESSION_TTL = 10 * 60 * 60 * 1000; // 10h
// Authorization cache is deliberately short: role/scope changes and revocations must take effect quickly.
const SESSION_CACHE_TTL = 5_000;
const sessionCacheAt = new Map<string, number>();
const SESSIONS_COL = 'admin_sessions';

function sessionDocId(token: string) { return crypto.createHash('sha256').update(token).digest('hex'); }
function cacheSession(token: string, s: Session) { sessions.set(token, s); sessionCacheAt.set(token, Date.now()); }
function dropSessionCache(token: string) { sessions.delete(token); sessionCacheAt.delete(token); }
async function persistSession(token: string, s: Session) {
  const db = getDb();
  await db.collection(SESSIONS_COL).doc(sessionDocId(token)).set({ ...s, createdAt: Date.now() }, { merge: false });
}
async function readPersistedSession(token: string): Promise<Session | null> {
  try {
    const db = getDb();
    const ref = db.collection(SESSIONS_COL).doc(sessionDocId(token));
    const snap = await ref.get();
    if (!snap.exists) return null;
    const d = snap.data() as any;
    const exp = Number(d?.exp || 0);
    if (!Number.isFinite(exp) || exp < Date.now()) { await ref.delete().catch(() => {}); return null; }
    if (!d?.userId || !d?.username || (d.role !== 'superadmin' && d.role !== 'admin')) { await ref.delete().catch(() => {}); return null; }
    return { userId: String(d.userId), username: String(d.username).slice(0, 80), role: d.role, categoryScopes: Array.isArray(d.categoryScopes) ? d.categoryScopes.filter((x: any) => typeof x === 'string') : [], exp };
  } catch { return null; }
}
async function deletePersistedSession(token: string) {
  try { await getDb().collection(SESSIONS_COL).doc(sessionDocId(token)).delete(); } catch {}
}

// --- brute-force / login hardening (in-memory) ---
type LoginAttempt = { fails: number; lockUntil: number; last: number };
const loginAttempts = new Map<string, LoginAttempt>();
const LOGIN_MAX_FAILS = 8;
const LOGIN_LOCK_MS = 10 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_IP_MAX_FAILS = 30;
const DUMMY_HASH = '$2b$12$F4rS42bVsCMEu9nSZzeT5OoUYca68P6XvEm2.hmkH/r8sbdIy1Bbi';
function ipOf(req: express.Request) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}
function loginKey(req: express.Request, username: string) {
  return `u:${ipOf(req)}|${String(username || '').toLowerCase().trim().slice(0, 80)}`;
}
function loginIpKey(req: express.Request) {
  return `ip:${ipOf(req)}`;
}
function getAttempt(key: string): LoginAttempt | null {
  const a = loginAttempts.get(key);
  if (!a) return null;
  if (Date.now() - a.last > LOGIN_WINDOW_MS && a.lockUntil < Date.now()) { loginAttempts.delete(key); return null; }
  return a;
}
function noteFail(key: string, maxFails = LOGIN_MAX_FAILS) {
  const a = getAttempt(key) || { fails: 0, lockUntil: 0, last: 0 };
  a.fails += 1; a.last = Date.now();
  if (a.fails >= maxFails) { a.lockUntil = Date.now() + LOGIN_LOCK_MS; a.fails = 0; }
  loginAttempts.set(key, a);
  return a;
}
function clearFail(key: string) { loginAttempts.delete(key); }
function safeMsg(e: any) { return (e && typeof e.message === 'string') ? e.message : 'Terjadi kesalahan.'; }
function safeStr(v: any, max: number) { return typeof v === 'string' ? v.trim().slice(0, max) : (v == null ? '' : String(v).slice(0, max)); }
setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (!s || s.exp < now) dropSessionCache(k);
  for (const [k, at] of sessionCacheAt) if (!sessions.has(k) || (at || 0) < now - SESSION_TTL) dropSessionCache(k);
  for (const [k, a] of loginAttempts) if (now - a.last > LOGIN_WINDOW_MS && a.lockUntil < now) loginAttempts.delete(k);
}, 5 * 60 * 1000).unref?.();

function parseServiceAccount(rawInput: string) {
  let raw = String(rawInput || '').trim();
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT kosong.');
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) raw = raw.slice(1, -1).trim();
  // support base64-encoded JSON env (common in some deploy setups)
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) raw = decoded;
    } catch {}
  }
  let sa: any;
  try { sa = JSON.parse(raw); } catch {
    // tolerate envs that store literal newlines/escaped sequences oddly or double-encoded
    try {
      const unwrapped = JSON.parse(raw.replace(/\r\n/g, '\n'));
      sa = typeof unwrapped === 'string' ? JSON.parse(unwrapped) : unwrapped;
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT bukan JSON valid.');
    }
  }
  if (sa?.private_key && typeof sa.private_key === 'string') {
    sa.private_key = sa.private_key.replace(/\\n/g, '\n').replace(/\r/g, '');
  }
  if (!sa?.project_id || !sa?.client_email || !sa?.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT tidak lengkap (butuh project_id, client_email, private_key).');
  }
  return sa;
}

function getDb() {
  const existing = getApps()[0];
  if (existing) return getFirestore(existing);
  const candidates = [process.env.FIREBASE_SERVICE_ACCOUNT, process.env.FIREBASE_SERVICE_ACCOUNT_JSON]
    .map(v => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  if (!candidates.length) throw new Error('FIREBASE_SERVICE_ACCOUNT atau FIREBASE_SERVICE_ACCOUNT_JSON belum dikonfigurasi pada server.');
  let last: unknown;
  for (const raw of candidates) {
    try {
      const sa = parseServiceAccount(raw);
      const app = initializeApp({ credential: cert(sa) });
      return getFirestore(app);
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error('FIREBASE_SERVICE_ACCOUNT bukan JSON valid.');
}

async function bestEffortDriveTrash(fileIds: string[], folderId?: string, trashed = true) {
  const ids = Array.from(new Set([...(fileIds || []), folderId || ''].map(s => String(s || '').trim()).filter(Boolean)));
  if (!ids.length) return { ok: true, skipped: true };
  try {
    await withDriveFallback(async (drive) => {
      for (const id of ids) {
        await drive.files.update({ fileId: id, requestBody: { trashed }, supportsAllDrives: true } as any).catch(() => {});
      }
    });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Drive update gagal' };
  }
}

async function bestEffortDriveDelete(fileIds: string[], folderId?: string) {
  const ids = Array.from(new Set([...(fileIds || []), folderId || ''].map(s => String(s || '').trim()).filter(Boolean)));
  if (!ids.length) return { ok: true, skipped: true };
  try {
    await withDriveFallback(async (drive) => {
      for (const id of ids) {
        await drive.files.delete({ fileId: id, supportsAllDrives: true } as any).catch(() => {});
      }
    });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Drive delete gagal' };
  }
}

function getSpreadsheetId(): string {
  return String(process.env.GOOGLE_SHEET_ID || process.env.SPREADSHEET_ID || '').trim();
}

async function bestEffortDeleteSheetRowsByReportId(reportId: string) {
  const spreadsheetId = getSpreadsheetId();
  const target = String(reportId || '').trim();
  if (!spreadsheetId || !target) return { ok: true, skipped: true };
  try {
    let deleted = 0;
    await withSheetsFallback(async (sheets) => {
      const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets(properties(sheetId,title))' } as any);
      const tabs = (meta.data.sheets || []).map((s: any) => ({ sheetId: Number(s?.properties?.sheetId), title: String(s?.properties?.title || '') })).filter((t: any) => Number.isFinite(t.sheetId) && t.title);
      for (const tab of tabs) {
        // Read header row to locate ID Laporan column.
        const headerRes = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tab.title.replace(/'/g, "''")}'!1:1` } as any).catch(() => null);
        const headers = Array.isArray(headerRes?.data?.values?.[0]) ? headerRes!.data!.values![0].map((v: any) => String(v || '').trim().toLowerCase()) : [];
        const idCol = headers.findIndex((h: string) => h === 'id laporan' || h === 'id' || h === 'report id');
        if (idCol < 0) continue;
        const colLetter = (n: number) => { let s = ''; let x = n + 1; while (x > 0) { const m = (x - 1) % 26; s = String.fromCharCode(65 + m) + s; x = Math.floor((x - 1) / 26); } return s; };
        const col = colLetter(idCol);
        const valuesRes = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tab.title.replace(/'/g, "''")}'!${col}2:${col}` } as any).catch(() => null);
        const values = Array.isArray(valuesRes?.data?.values) ? valuesRes!.data!.values! : [];
        const rowIndexes: number[] = [];
        for (let i = 0; i < values.length; i++) {
          const cell = String((values[i] as any)?.[0] ?? '').trim();
          if (cell === target) rowIndexes.push(i + 2); // 1-based row number, data starts at 2
        }
        if (!rowIndexes.length) continue;
        // Delete from bottom to top to keep row numbers stable.
        rowIndexes.sort((a, b) => b - a);
        const requests = rowIndexes.map((rowNumber) => ({
          deleteDimension: {
            range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: rowNumber - 1, endIndex: rowNumber },
          },
        }));
        await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } } as any);
        deleted += rowIndexes.length;
      }
    });
    return { ok: true, deleted };
  } catch (e: any) {
    console.warn('[sheet-delete] gagal hapus baris laporan:', target, e?.message || e);
    return { ok: false, message: e?.message || 'Gagal menghapus baris sheet' };
  }
}

function slugify(s: string) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `item-${Date.now()}`;
}

let _appPromise: Promise<express.Express> | null = null;

async function createApp(): Promise<express.Express> {
  const app = express();
  const isVercel = Boolean(process.env.VERCEL);
  const allowed = (process.env.ALLOWED_ORIGINS || 'http://localhost:5175,http://localhost:3010').split(',').map(s => s.trim()).filter(Boolean);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    // Content-Security-Policy: blokir skrip inline kecuali yang dibutuhkan Vite HMR
    res.setHeader('X-XSS-Protection', '1; mode=block');
    if (isVercel || process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(cors({
    origin: (o, cb) => {
      if (!o) return cb(null, true);
      if (allowed.includes(o)) return cb(null, true);
      if (isVercel && /\.vercel\.app$/.test(o)) return cb(null, true); // same-project preview/prod domains
      return cb(null, false);
    },
    credentials: true,
    methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
    allowedHeaders: ['Content-Type','Authorization','X-Session','X-Bootstrap-Key'],
  }));
  app.use(express.json({ limit: '4mb' })); // Vercel serverless membatasi body request (~4.5MB). Upload Drive base64 besar gunakan Apps Script/Drive langsung; gambar dikompresi & divalidasi per endpoint.

  app.get('/api/health', async (_req, res) => {
    try {
      await getDb().collection('admin_users').limit(1).get();
      res.json({ success: true, services: { firestore: 'connected' } });
    } catch (e: any) {
      console.error('[health] Firestore check failed:', e?.message || e);
      res.status(503).json({ success: false, message: 'Koneksi Firestore tidak tersedia.' });
    }
  });

  const bearerToken = (req: express.Request) => ((req.headers.authorization || '').replace(/^Bearer\s+/i, '') || (req.headers['x-session'] as string) || (typeof req.query?.token === 'string' ? req.query.token : '') || '').trim();
  const auth = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const token = bearerToken(req);
    if (!token) return res.status(401).json({ success: false, message: 'Sesi tidak valid / berakhir.' });
    const now = Date.now();
    const cached = sessions.get(token);
    if (cached && cached.exp >= now && (sessionCacheAt.get(token) || 0) > now - SESSION_CACHE_TTL) {
      (req as any).session = cached; (req as any).sessionToken = token; return next();
    }
    if (cached && cached.exp < now) dropSessionCache(token);
    const s = await readPersistedSession(token);
    if (!s) { dropSessionCache(token); return res.status(401).json({ success: false, message: 'Sesi tidak valid / berakhir.' }); }
    cacheSession(token, s);
    (req as any).session = s; (req as any).sessionToken = token; next();
  };
  const superOnly = async (req: any, res: any, next: any) => {
    try {
      // Never trust the role stored in the session alone. Re-read the account for every privileged request.
      const snap = await getDb().collection('admin_users').doc(String(req.session?.userId || '')).get();
      const account = snap.exists ? snap.data() as any : null;
      if (!account || account.active === false || account.role !== 'superadmin') {
        const token = String(req.sessionToken || '').trim();
        if (token) { dropSessionCache(token); await deletePersistedSession(token); }
        return res.status(403).json({ success: false, message: 'Akses khusus superadmin.' });
      }
      req.session.role = 'superadmin';
      req.session.categoryScopes = [];
      next();
    } catch {
      return res.status(403).json({ success: false, message: 'Akses tidak dapat diverifikasi.' });
    }
  };

  app.post('/api/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      const uname = String(username || '').toLowerCase().trim().slice(0, 80);
      const pw = String(password || '');
      if (!uname || !pw) return res.status(400).json({ success: false, message: 'Username dan password wajib diisi.' });
      if (pw.length > 200) return res.status(400).json({ success: false, message: 'Kredensial tidak valid.' });
      const key = loginKey(req, uname);
      const ipKey = loginIpKey(req);
      const att = getAttempt(key);
      const ipAtt = getAttempt(ipKey);
      const locked = (att && att.lockUntil > Date.now()) ? att : (ipAtt && ipAtt.lockUntil > Date.now() ? ipAtt : null);
      if (locked) {
        const wait = Math.max(1, Math.ceil((locked.lockUntil - Date.now()) / 1000));
        return res.status(429).json({ success: false, message: `Terlalu banyak percobaan gagal. Coba lagi dalam ${Math.ceil(wait / 60)} menit.` });
      }
      const db = getDb();
      const q = await db.collection('admin_users').where('username', '==', uname).limit(1).get();
      const fail = async () => { noteFail(key); noteFail(ipKey, LOGIN_IP_MAX_FAILS); await new Promise(r => setTimeout(r, 350 + Math.floor(Math.random() * 250))); return res.status(401).json({ success: false, message: 'Username/password salah.' }); };
      if (q.empty) { await bcrypt.compare(pw, DUMMY_HASH).catch(() => false); return fail(); }
      const doc = q.docs[0]; const u = doc.data() as any;
      if (u.active === false) { noteFail(key); noteFail(ipKey, LOGIN_IP_MAX_FAILS); return res.status(403).json({ success: false, message: 'Akun nonaktif.' }); }
      const hash = String(u.passwordHash || '');
      const legacyPlain = !hash && typeof u.password === 'string' ? String(u.password) : '';
      let ok = false;
      if (hash.startsWith('$2')) {
        ok = await bcrypt.compare(pw, hash);
      } else if (legacyPlain) {
        // Migrasi satu-kali dari password plaintext lama ke bcrypt. Setelah berhasil, plaintext dihapus.
        ok = legacyPlain === pw;
        if (ok) {
          try {
            await doc.ref.set({ passwordHash: await bcrypt.hash(pw, 12), password: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          } catch (e) {
            console.warn('[auth] gagal migrasi password legacy:', (e as Error)?.message || e);
            return res.status(500).json({ success: false, message: 'Migrasi keamanan akun gagal. Coba lagi.' });
          }
        }
      } else {
        await bcrypt.compare(pw, DUMMY_HASH).catch(() => false);
      }
      if (!ok) return fail();
      clearFail(key);
      clearFail(ipKey);
      const token = crypto.randomBytes(24).toString('hex');
      const session: Session = { userId: doc.id, username: safeStr(u.username, 80), role: (u.role === 'superadmin' ? 'superadmin' : 'admin'), categoryScopes: Array.isArray(u.categoryScopes) ? u.categoryScopes.filter((x: any) => typeof x === 'string') : [], exp: Date.now() + SESSION_TTL };
      await persistSession(token, session);
      cacheSession(token, session);
      res.json({ success: true, token, user: { id: doc.id, username: session.username, displayName: safeStr(u.displayName || u.nama || u.username, 80), role: session.role, categoryScopes: session.categoryScopes, active: true } });
    } catch (e: any) {
      const msg = safeMsg(e);
      console.error('[auth/login] failed:', msg);
      const hint = /FIREBASE_SERVICE_ACCOUNT|credential|permission|PERMISSION_DENIED|UNAUTHENTICATED|ENOTFOUND|fetch failed|Firestore/i.test(msg)
        ? 'Periksa FIREBASE_SERVICE_ACCOUNT / koneksi Firestore pada server.'
        : 'Layanan login sedang bermasalah. Coba lagi atau periksa konfigurasi server.';
      res.status(503).json({ success: false, message: hint });
    }
  });
  app.get('/api/auth/me', auth, async (req: any, res) => {
    try {
      const db = getDb(); const snap = await db.collection('admin_users').doc(String(req.session.userId)).get();
      if (!snap.exists || (snap.data() as any)?.active === false) return res.status(401).json({ success: false, message: 'Akun tidak aktif.' });
      const u = snap.data() as any;
      // Refresh role and scopes from the authoritative account document.
      const role = u.role === 'superadmin' ? 'superadmin' : 'admin';
      const scopes = role === 'superadmin' ? [] : (Array.isArray(u.categoryScopes) ? u.categoryScopes.filter((x: any) => typeof x === 'string') : []);
      req.session.role = role;
      req.session.categoryScopes = scopes;
      res.json({ success: true, user: { ...req.session, role, categoryScopes: scopes, displayName: u.displayName || req.session.username, active: true } });
    } catch { res.json({ success: true, user: req.session }); }
  });
  app.post('/api/auth/logout', auth, async (req: any, res) => {
    const token = (req.sessionToken || (req.headers.authorization||'').replace(/^Bearer\s+/i,'') || (req.headers['x-session'] as string) || '').trim();
    if (token) { dropSessionCache(token); await deletePersistedSession(token); }
    res.json({ success: true });
  });
  app.post('/api/auth/change-password', auth, async (req: any, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || !newPassword) return res.status(400).json({ success: false, message: 'Password saat ini dan password baru wajib diisi.' });
      if (String(newPassword).length < 8) return res.status(400).json({ success: false, message: 'Password baru minimal 8 karakter.' });
      if (!/[A-Za-z]/.test(String(newPassword)) || !/[0-9]/.test(String(newPassword))) return res.status(400).json({ success: false, message: 'Password baru harus memuat huruf dan angka.' });
      if (String(currentPassword) === String(newPassword)) return res.status(400).json({ success: false, message: 'Password baru harus berbeda.' });
      const db = getDb(); const ref = db.collection('admin_users').doc(String(req.session.userId));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Akun tidak ditemukan.' });
      const u = snap.data() as any;
      const ok = await bcrypt.compare(String(currentPassword), String(u.passwordHash || ''));
      if (!ok) return res.status(401).json({ success: false, message: 'Password saat ini salah.' });
      await ref.set({ passwordHash: bcrypt.hashSync(String(newPassword), 12), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      res.json({ success: true, message: 'Password berhasil diperbarui.' });
    } catch (e: any) { console.error('[auth/change-password] failed:', safeMsg(e)); res.status(500).json({ success: false, message: 'Gagal memperbarui password.' }); }
  });
  app.put('/api/auth/me', auth, async (req: any, res) => {
    try {
      const { displayName } = req.body || {};
      const db = getDb(); const patch: any = { updatedAt: FieldValue.serverTimestamp() };
      if (typeof displayName === 'string') patch.displayName = displayName.trim().slice(0, 80);
      await db.collection('admin_users').doc(String(req.session.userId)).set(patch, { merge: true });
      res.json({ success: true, message: 'Profil diperbarui.' });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  // Pengaturan cetak/kop: global (app_settings/print) + per kategori (report_categories/{id}.print).
  function normKopLogo(v: any): string {
    const s = String(v ?? '').trim(); if (!s) return '';
    const low = s.toLowerCase();
    if (low === 'builtin:satpol' || low === 'builtin:damkar' || low === 'builtin:linmas' || low === 'builtin:ponorogo') return low;
    if (/^https?:\/\//i.test(s) || s.startsWith('data:image/') || s.startsWith('/assets/')) return s.slice(0, 500);
    return '';
  }
  const DEFAULT_PRINT = {
    kop: { instansi1: 'SATUAN POLISI PAMONG PRAJA', instansi2: 'KABUPATEN PONOROGO', sub: 'SADEWA — Sistem Aksi Digital Praja Wibawa', alamat: '', telepon: '', email: '', website: '', showLogo: true, logoLeftUrl: '', logoRightUrl: '' },
    tandaTangan: {
      beritaAcara: { layout: 'kanan', kiriJabatan: '', kiriNama: '', kiriNip: '', kananKota: 'Ponorogo', kananJabatan: 'Mengetahui / Petugas Admin', kananNama: '', kananNip: '' },
      rekap: { layout: 'kanan-kiri', kiriJabatan: 'Dibuat oleh,', kiriNama: '', kiriNip: '', kananKota: 'Ponorogo', kananJabatan: 'Petugas Admin', kananNama: '', kananNip: '' },
    },
    footer: 'Dicetak dari SADEWA Admin',
  } as const;
  function normTtdLayout(rawLayout: any, rawSign: any, fallback: 'kanan' | 'kanan-kiri'): 'kanan' | 'kanan-kiri' {
    if (rawLayout === 'kanan' || rawLayout === 'kanan-kiri') return rawLayout;
    const hasLeftKey = rawSign && typeof rawSign === 'object' && ['kiriJabatan', 'kiriNama', 'kiriNip'].some(k => Object.prototype.hasOwnProperty.call(rawSign, k));
    if (hasLeftKey) {
      const hasLeftValue = [rawSign?.kiriJabatan, rawSign?.kiriNama, rawSign?.kiriNip].some(v => String(v ?? '').trim().length > 0);
      return hasLeftValue ? 'kanan-kiri' : 'kanan';
    }
    return fallback;
  }
  function mergePrintSign(raw: any, def: any): any {
    const src = raw && typeof raw === 'object' ? raw : {};
    const str = (v: any, fb: string, max = 100) => String(v ?? fb).slice(0, max);
    return {
      layout: normTtdLayout(src.layout, src, def.layout === 'kanan' ? 'kanan' : 'kanan-kiri'),
      kiriJabatan: str(src.kiriJabatan, def.kiriJabatan, 100),
      kiriNama: str(src.kiriNama, def.kiriNama, 100),
      kiriNip: str(src.kiriNip, def.kiriNip, 40),
      kananKota: str(src.kananKota, def.kananKota, 80),
      kananJabatan: str(src.kananJabatan, def.kananJabatan, 120),
      kananNama: str(src.kananNama, def.kananNama, 100),
      kananNip: str(src.kananNip, def.kananNip, 40),
    };
  }
  function mergePrint(data: any) {
    const d = data && typeof data === 'object' ? data : {};
    const k = d.kop && typeof d.kop === 'object' ? d.kop : {};
    return {
      kop: {
        ...DEFAULT_PRINT.kop,
        ...k,
        instansi1: String(k.instansi1 ?? DEFAULT_PRINT.kop.instansi1).slice(0, 120),
        instansi2: String(k.instansi2 ?? DEFAULT_PRINT.kop.instansi2).slice(0, 120),
        sub: String(k.sub ?? DEFAULT_PRINT.kop.sub).slice(0, 160),
        alamat: String(k.alamat ?? DEFAULT_PRINT.kop.alamat).slice(0, 200),
        telepon: String(k.telepon ?? DEFAULT_PRINT.kop.telepon).slice(0, 60),
        email: String(k.email ?? DEFAULT_PRINT.kop.email).slice(0, 80),
        website: String(k.website ?? DEFAULT_PRINT.kop.website).slice(0, 80),
        logoLeftUrl: normKopLogo(k.logoLeftUrl),
        logoRightUrl: normKopLogo(k.logoRightUrl),
        showLogo: k.showLogo !== false,
      },
      tandaTangan: {
        beritaAcara: {
          ...mergePrintSign(d.tandaTangan?.beritaAcara, DEFAULT_PRINT.tandaTangan.beritaAcara),
          layout: 'kanan', kiriJabatan: '', kiriNama: '', kiriNip: '',
        },
        rekap: mergePrintSign(d.tandaTangan?.rekap, DEFAULT_PRINT.tandaTangan.rekap),
      },
      footer: typeof d.footer === 'string' ? d.footer.slice(0, 160) : DEFAULT_PRINT.footer,
    };
  }
  function sanitizePrintInput(b: any) {
    const body = b && typeof b === 'object' ? b : {};
    const k = body.kop && typeof body.kop === 'object' ? body.kop : {};
    return {
      kop: {
        instansi1: String(k.instansi1 ?? DEFAULT_PRINT.kop.instansi1).slice(0, 120),
        instansi2: String(k.instansi2 ?? DEFAULT_PRINT.kop.instansi2).slice(0, 120),
        sub: String(k.sub ?? DEFAULT_PRINT.kop.sub).slice(0, 160),
        alamat: String(k.alamat ?? '').slice(0, 200),
        telepon: String(k.telepon ?? '').slice(0, 60),
        email: String(k.email ?? '').slice(0, 80),
        website: String(k.website ?? '').slice(0, 80),
        showLogo: k.showLogo !== false,
        logoLeftUrl: normKopLogo(k.logoLeftUrl),
        logoRightUrl: normKopLogo(k.logoRightUrl),
      },
      tandaTangan: {
        beritaAcara: {
          ...mergePrintSign(body.tandaTangan?.beritaAcara, DEFAULT_PRINT.tandaTangan.beritaAcara),
          layout: 'kanan', kiriJabatan: '', kiriNama: '', kiriNip: '',
        },
        rekap: mergePrintSign(body.tandaTangan?.rekap, DEFAULT_PRINT.tandaTangan.rekap),
      },
      footer: String(body.footer ?? DEFAULT_PRINT.footer).slice(0, 160),
    };
  }
  app.get('/api/admin/print-settings', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const categoryId = String(req.query?.categoryId || '').trim();
      const globalSnap = await db.collection('app_settings').doc('print').get();
      const globalData = globalSnap.exists ? (globalSnap.data() as any) : {};
      const globalSettings = mergePrint(globalData);
      if (categoryId) {
        if (req.session.role !== 'superadmin' && !canAccessCategory(req, categoryId)) {
          return res.status(403).json({ success: false, message: 'Tidak punya akses ke pengaturan kategori ini.' });
        }
        const catSnap = await db.collection('report_categories').doc(categoryId).get();
        if (!catSnap.exists) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
        const own = (catSnap.data() as any)?.print;
        const hasOwn = own && typeof own === 'object' && Object.keys(own).length > 0;
        res.json({ success: true, scope: 'category', categoryId, inherited: !hasOwn, settings: hasOwn ? mergePrint(own) : globalSettings });
        return;
      }
      res.json({ success: true, scope: 'global', inherited: false, settings: globalSettings });
    } catch (e: any) {
      console.warn('[print-settings] GET failed:', e?.message || e);
      const msg = /FIREBASE|credential|permission|PERMISSION|not configured|initialize/i.test(String(e?.message||e))
        ? 'Gagal memuat pengaturan cetak: koneksi/izin layanan data belum siap. Periksa konfigurasi server.'
        : 'Gagal memuat pengaturan cetak.';
      res.status(500).json({ success: false, message: msg });
    }
  });
  app.put('/api/admin/print-settings', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const categoryId = String(req.query?.categoryId || '').trim();
      if (!categoryId) {
        // Pengaturan global hanya untuk superadmin; verifikasi ulang ke akun (bukan cache sesi).
        const snap = await db.collection('admin_users').doc(String(req.session?.userId || '')).get();
        const account = snap.exists ? (snap.data() as any) : null;
        if (!account || account.active === false || account.role !== 'superadmin') {
          return res.status(403).json({ success: false, message: 'Pengaturan global hanya dapat diubah oleh superadmin.' });
        }
      } else {
        if (req.session.role !== 'superadmin' && !canAccessCategory(req, categoryId)) {
          return res.status(403).json({ success: false, message: 'Tidak punya akses ke pengaturan kategori ini.' });
        }
        const catSnap = await db.collection('report_categories').doc(categoryId).get();
        if (!catSnap.exists) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
      }
      const settings = sanitizePrintInput(req.body || {});
      if (categoryId) {
        await db.collection('report_categories').doc(categoryId).set({ print: settings, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      } else {
        await db.collection('app_settings').doc('print').set({ ...settings, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      const saved = mergePrint(settings);
      res.json({
        success: true,
        message: categoryId ? 'Pengaturan kop & surat kategori disimpan.' : 'Pengaturan kop & surat global disimpan.',
        scope: categoryId ? 'category' : 'global',
        categoryId: categoryId || null,
        settings: saved,
      });
    } catch (e: any) { console.warn('[print-settings] PUT failed:', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menyimpan pengaturan cetak.' }); }
  });

  // Bootstrap superadmin awal (hanya jika belum ada). Jika ADMIN_BOOTSTRAP_KEY diset, wajib kirim key.
  app.post('/api/auth/bootstrap', async (req, res) => {
    try {
      const requiredKey = process.env.ADMIN_BOOTSTRAP_KEY;
      if (requiredKey) {
        const given = String(req.headers['x-bootstrap-key'] || (req.body as any)?.key || '');
        if (!given || given !== requiredKey) return res.status(403).json({ success: false, message: 'Bootstrap tidak diizinkan.' });
      }
      const db = getDb();
      const existing = await db.collection('admin_users').where('role', '==', 'superadmin').limit(1).get();
      if (!existing.empty) return res.json({ success: true, message: 'Superadmin sudah ada.' });
      const pw = process.env.SEED_ADMIN_PASSWORD || String((req.body as any)?.password || '');
      if (String(pw).length < 8) return res.status(400).json({ success: false, message: 'Password bootstrap minimal 8 karakter.' });
      const username = safeStr(process.env.SEED_ADMIN_USERNAME || 'superadmin', 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '') || 'superadmin';
      await db.collection('admin_users').add({ username, displayName: 'Super Admin', passwordHash: await bcrypt.hash(String(pw), 12), role: 'superadmin', categoryScopes: [], active: true, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      res.json({ success: true, message: `Superadmin '${username}' dibuat.` });
    } catch { res.status(500).json({ success: false, message: 'Bootstrap gagal.' }); }
  });

  // Users (superadmin)
  app.get('/api/admin/users', auth, superOnly, async (_req, res) => {
    const db = getDb(); const s = await db.collection('admin_users').orderBy('username').get();
    res.json({ success: true, items: s.docs.map(d => {
      const { passwordHash: _passwordHash, ...u } = d.data() as any;
      return { id: d.id, ...u, createdAt: timestampMs(u.createdAt), updatedAt: timestampMs(u.updatedAt) };
    }) });
  });
  app.post('/api/admin/users', auth, superOnly, async (req, res) => {
    try {
      const { username, password, displayName, role, categoryScopes } = req.body || {};
      const uname = safeStr(username, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
      if (!uname || String(uname).length < 3) return res.status(400).json({ success: false, message: 'Username wajib (min 3 karakter, huruf/angka/._-).' });
      if (!password || String(password).length < 6) return res.status(400).json({ success: false, message: 'Password wajib (min 6 karakter).' });
      const db = getDb();
      const dup = await db.collection('admin_users').where('username', '==', uname).limit(1).get();
      if (!dup.empty) return res.status(409).json({ success: false, message: 'Username sudah digunakan.' });
      const roleVal = role === 'superadmin' ? 'superadmin' : 'admin';
      const scopes = roleVal === 'superadmin' ? [] : (Array.isArray(categoryScopes) ? categoryScopes.filter((x: any) => typeof x === 'string').slice(0, 50) : []);
      await db.collection('admin_users').add({ username: uname, displayName: safeStr(displayName || uname, 80), passwordHash: await bcrypt.hash(String(password), 12), role: roleVal, categoryScopes: scopes, active: true, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      res.json({ success: true });
    } catch { res.status(500).json({ success: false, message: 'Gagal membuat pengguna.' }); }
  });
  app.put('/api/admin/users/:id', auth, superOnly, async (req, res) => {
    try {
      const db = getDb(); const ref = db.collection('admin_users').doc(String(req.params.id));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
      const b = req.body || {};
      const patch: any = { updatedAt: FieldValue.serverTimestamp() };
      if (typeof b.displayName === 'string') patch.displayName = safeStr(b.displayName, 80);
      if (typeof b.username === 'string') {
        const uname = b.username.toLowerCase().trim().replace(/[^a-z0-9_.-]/g, '').slice(0, 40);
        if (uname.length >= 3) {
          const dup = await db.collection('admin_users').where('username', '==', uname).limit(1).get();
          if (!dup.empty && dup.docs[0].id !== ref.id) return res.status(409).json({ success: false, message: 'Username sudah digunakan.' });
          patch.username = uname;
        }
      }
      if (b.role === 'superadmin' || b.role === 'admin') patch.role = b.role;
      if (typeof b.active === 'boolean') patch.active = b.active;
      // ── KEAMANAN PENTING: tidak ada admin yang bisa eskalasi diri sendiri ──
      // Admin biasa tidak bisa memanggil endpoint ini (superOnly guard sudah memblokir).
      // Tapi kita tetap validasi: superadmin tidak bisa mengubah role dirinya sendiri
      // menjadi admin, dan tidak bisa menonaktifkan dirinya sendiri.
      const isSelf = String(req.params.id) === (req as any).session?.userId;
      if (isSelf && patch.role === 'admin') {
        return res.status(400).json({ success: false, message: 'Akun superadmin aktif tidak dapat menurunkan role diri sendiri. Minta superadmin lain untuk melakukannya.' });
      }
      if (isSelf && patch.active === false) {
        return res.status(400).json({ success: false, message: 'Akun yang sedang aktif tidak dapat menonaktifkan diri sendiri.' });
      }
      if (patch.role === 'superadmin') patch.categoryScopes = [];
      else if (Array.isArray(b.categoryScopes)) patch.categoryScopes = b.categoryScopes.filter((x: any) => typeof x === 'string').slice(0, 50);
      if (b.password && String(b.password).length >= 6) patch.passwordHash = await bcrypt.hash(String(b.password), 12);
      // prevent removing last superadmin
      if (snap.data()?.role === 'superadmin' && (patch.role === 'admin' || patch.active === false)) {
        const others = await db.collection('admin_users').where('role','==','superadmin').get();
        const activeOthers = others.docs.filter(d => d.id !== ref.id && d.data().active !== false);
        if (!activeOthers.length) return res.status(400).json({ success: false, message: 'Tidak dapat menurunkan/nonaktifkan superadmin terakhir.' });
      }
      await ref.set(patch, { merge: true });
      res.json({ success: true });
    } catch { res.status(500).json({ success: false, message: 'Gagal memperbarui pengguna.' }); }
  });

  app.delete('/api/admin/users/:id', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const id = String(req.params.id);
      if (id === req.session.userId) return res.status(400).json({ success: false, message: 'Tidak dapat menghapus akun sendiri yang sedang aktif.' });
      const ref = db.collection('admin_users').doc(id); const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
      if (snap.data()?.role === 'superadmin') {
        const others = await db.collection('admin_users').where('role','==','superadmin').get();
        if (others.docs.filter(d => d.id !== id).length === 0) return res.status(400).json({ success: false, message: 'Tidak dapat menghapus superadmin terakhir.' });
      }
      await ref.delete();
      res.json({ success: true, message: 'Pengguna dihapus.' });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  // Categories & subcategories
  app.get('/api/admin/categories', auth, async (req: any, res) => {
    const db = getDb();
    let cats = (await db.collection('report_categories').orderBy('order').get()).docs.map(d => ({ id: d.id, ...d.data() } as any));
    if (req.session.role !== 'superadmin') cats = cats.filter(c => req.session.categoryScopes.includes(c.id));
    const subs = (await db.collection('report_subcategories').orderBy('order').get()).docs.map(d => ({ id: d.id, ...d.data() } as any));
    const allowedCatIds = new Set(cats.map(c => c.id));
    res.json({ success: true, categories: cats, subcategories: subs.filter(s => allowedCatIds.has(s.categoryId)) });
  });
  function safeConfig(v: any) {
    const c = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    const out: any = {};
    for (const k of ['spreadsheetId','driveRootFolderId','reportSheet','photoSheet','narrativeSheet','driveFolder']) if (c[k] != null) out[k] = safeStr(c[k], 160);
    return out;
  }
  const FIELD_TYPES = ['text','time','date','datetime','number','multiline','location','photo','file','select','radio','checklist'];
  function safeFormat(v: any) {
    const base = (!v || typeof v !== 'object') ? { template: '', fields: [] } : v;
    const fields: any[] = [];
    const seenKeys = new Set<string>();
    if (Array.isArray(base.fields)) for (const raw of base.fields.slice(0, 120)) {
      const key = safeStr(raw?.key, 60).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '');
      const label = safeStr(raw?.label, 120).trim();
      if (!key || !label || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const type = FIELD_TYPES.includes(raw?.type) ? raw.type : 'text';
      const options = Array.isArray(raw?.options)
        ? Array.from(new Set(raw.options.slice(0, 40).map((o: any) => safeStr(o, 120).trim()).filter(Boolean)))
        : [];
      const field: any = {
        key, label,
        aliases: Array.isArray(raw?.aliases) ? Array.from(new Set(raw.aliases.slice(0, 24).map((a: any) => safeStr(a, 120).trim()).filter(Boolean))) : [],
        required: Boolean(raw?.required),
        type,
      };
      const placeholder = safeStr(raw?.placeholder, 160);
      const helper = safeStr(raw?.helper, 240);
      if (placeholder) field.placeholder = placeholder;
      if (helper) field.helper = helper;
      if (['select','radio','checklist'].includes(type) && options.length) field.options = options;
      fields.push(field);
    }
    const out: any = {
      template: safeStr(base.template, 20000),
      fields,
      version: Math.max(1, Math.min(999999, Number(base.version) || 1)),
    };
    const waTpl = safeStr(base.whatsappTemplate, 20000);
    const waHeader = safeStr(base.whatsappHeader, 4000);
    const waFooter = safeStr(base.whatsappFooter, 4000);
    if (waTpl) out.whatsappTemplate = waTpl;
    if (waHeader) out.whatsappHeader = waHeader;
    if (waFooter) out.whatsappFooter = waFooter;
    return out;
  }
  function catPayload(b: any, isCreate: boolean) {
    const has = (k: string) => !!b && Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
    const name = safeStr(b?.name, 120);
    const out: any = { updatedAt: FieldValue.serverTimestamp() };
    if (isCreate || has('name')) out.name = name;
    if (isCreate || has('slug') || has('name')) out.slug = safeStr(b?.slug, 120) || slugify(name || 'kategori');
    if (isCreate || has('description')) out.description = safeStr(b?.description, 500);
    if (isCreate || has('image')) out.image = safeStr(b?.image, 200);
    if (isCreate || has('order')) out.order = Math.max(0, Math.min(9999, Number(b?.order) || 0));
    if (isCreate || has('active')) out.active = b?.active !== false;
    if (isCreate || has('config')) out.config = safeConfig(b?.config);
    if (isCreate) {
      out.name = name; out.slug = safeStr(b?.slug, 120) || slugify(name || 'kategori');
      out.description = safeStr(b?.description, 500); out.image = safeStr(b?.image, 200);
out.order = Math.max(0, Math.min(9999, Number(b?.order) || 0));
      out.active = b?.active !== false; out.config = safeConfig(b?.config); out.createdAt = FieldValue.serverTimestamp();
    }
    return out;
  }
  function subPayload(b: any, isCreate: boolean) {
    // has() untuk field opsional — image harus tetap dikirim walaupun string kosong ('' = hapus foto)
    const has = (k: string) => !!b && Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
    // hasImage: izinkan '' agar foto bisa dihapus dari admin
    const hasImage = !!b && Object.prototype.hasOwnProperty.call(b, 'image');
    const name = safeStr(b?.name, 120);
    const out: any = { updatedAt: FieldValue.serverTimestamp() };
    if (isCreate || has('categoryId')) out.categoryId = safeStr(b?.categoryId, 120);
    if (isCreate || has('name')) out.name = name;
    if (isCreate || has('slug') || has('name')) out.slug = safeStr(b?.slug, 120) || slugify(name || 'subkategori');
    if (isCreate || has('description')) out.description = safeStr(b?.description, 500);
    if (isCreate || hasImage) out.image = safeStr(b?.image, 200);
    if (isCreate || has('order')) out.order = Math.max(0, Math.min(9999, Number(b?.order) || 0));
    if (isCreate || has('active')) out.active = b?.active !== false;
    if (isCreate || has('format')) out.format = safeFormat(b?.format);
    if (isCreate || has('config')) out.config = safeConfig(b?.config);
    if (isCreate) {
      out.categoryId = safeStr(b?.categoryId, 120); out.name = name;
      out.slug = safeStr(b?.slug, 120) || slugify(name || 'subkategori');
      out.description = safeStr(b?.description, 500); out.image = safeStr(b?.image, 200);
      out.order = Math.max(0, Math.min(9999, Number(b?.order) || 0)); out.active = b?.active !== false;
      out.format = safeFormat(b?.format); out.config = safeConfig(b?.config); out.createdAt = FieldValue.serverTimestamp();
    }
    return out;
  }

  app.post('/api/admin/categories', auth, superOnly, async (req, res) => {
    try {
      const db = getDb();
      const payload = catPayload(req.body || {}, true);
      const ref = await db.collection('report_categories').add(payload);
      res.json({ success: true, id: ref.id });
    } catch (e: any) { console.warn('[categories:create]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menyimpan kategori.' }); }
  });
  app.put('/api/admin/categories/:id', auth, superOnly, async (req, res) => {
    try {
      const db = getDb();
      const body = req.body || {};
      const payload = catPayload(body, false);
      await db.collection('report_categories').doc(String(req.params.id)).set(payload, { merge: true });
      res.json({ success: true });
    } catch (e: any) { console.warn('[categories:update]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menyimpan kategori.' }); }
  });
  app.post('/api/admin/subcategories', auth, superOnly, async (req, res) => {
    try {
      const p = subPayload(req.body || {}, true);
      if (!p.categoryId) return res.status(400).json({ success: false, message: 'categoryId wajib.' });
      const db = getDb(); const ref = await db.collection('report_subcategories').add(p);
      res.json({ success: true, id: ref.id });
    } catch (e: any) { console.warn('[subcategories:create]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menyimpan subkategori.' }); }
  });
  app.put('/api/admin/subcategories/:id', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const id = String(req.params.id || '').trim();
      const ref = db.collection('report_subcategories').doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ success: false, message: 'Subkategori tidak ditemukan.' });
      const existing = snap.data() as any;
      const categoryId = String(existing?.categoryId || '');

      if (req.session?.role !== 'superadmin') {
        if (!canAccessCategory(req, categoryId)) {
          return res.status(403).json({ success: false, message: 'Akses ditolak untuk subkategori ini.' });
        }
        // Admin scope: hanya boleh ubah format/template.
        const body = req.body || {};
        const allowed: any = { updatedAt: FieldValue.serverTimestamp() };
        if (Object.prototype.hasOwnProperty.call(body, 'format')) allowed.format = safeFormat(body?.format);
        if (Object.prototype.hasOwnProperty.call(body, 'config')) allowed.config = safeConfig(body?.config);
        if (Object.keys(allowed).length <= 1) return res.status(400).json({ success: false, message: 'Tidak ada perubahan format yang valid.' });
        await ref.set(allowed, { merge: true });
        return res.json({ success: true });
      }

      const body = req.body || {};
      const p = subPayload(body, false); delete p.categoryId; // jangan pindah kategori via edit biasa
      await ref.set(p, { merge: true });
      res.json({ success: true });
    } catch (e: any) { console.warn('[subcategories:update]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menyimpan subkategori.' }); }
  });
  app.delete('/api/admin/subcategories/:id', auth, superOnly, async (req, res) => {
    try {
      const db = getDb();
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ success: false, message: 'ID subkategori tidak valid.' });
      await db.collection('report_subcategories').doc(id).delete();
      res.json({ success: true, message: 'Subkategori dihapus.' });
    } catch (e: any) { console.warn('[subcategories:delete]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menghapus subkategori.' }); }
  });
  app.delete('/api/admin/categories/:id', auth, superOnly, async (req, res) => {
    try {
      const db = getDb();
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ success: false, message: 'ID kategori tidak valid.' });
      const subs = await db.collection('report_subcategories').where('categoryId', '==', id).limit(1).get();
      if (!subs.empty) return res.status(400).json({ success: false, message: 'Hapus/pindahkan dulu subkategori di dalam kategori ini.' });
      await db.collection('report_categories').doc(id).delete();
      res.json({ success: true, message: 'Kategori dihapus.' });
    } catch (e: any) { console.warn('[categories:delete]', e?.message || e); res.status(500).json({ success: false, message: e?.message || 'Gagal menghapus kategori.' }); }
  });

  // Input laporan & draft — native (mandiri), backend setara Sadewa, dengan auth RBAC admin.
  async function resolveKategoriScope(kategori: string): Promise<{ categoryId: string; subcategoryId?: string } | null> {
    const k = String(kategori || '').trim();
    if (!k) return null;
    try {
      const db = getDb();
      let snap = await db.collection('report_subcategories').where('slug', '==', k).limit(1).get();
      if (snap.empty) { const d = await db.collection('report_subcategories').doc(k).get(); if (d.exists) snap = { empty: false, docs: [d] } as any; }
      if (!snap.empty) {
        const sub = snap.docs[0].data() as any;
        return { categoryId: String(sub.categoryId || ''), subcategoryId: snap.docs[0].id };
      }
      let cs = await db.collection('report_categories').where('slug', '==', k).limit(1).get();
      if (cs.empty) { const d = await db.collection('report_categories').doc(k).get(); if (d.exists) cs = { empty: false, docs: [d] } as any; }
      if (!cs.empty) return { categoryId: cs.docs[0].id };
    } catch {}
    return null;
  }
  function canAccessCategory(req: any, categoryId: string) {
    if (!categoryId) return req.session?.role === 'superadmin';
    return req.session?.role === 'superadmin' || (req.session?.categoryScopes || []).includes(categoryId);
  }

  app.post('/api/admin/sadewa', auth, async (req: any, res) => {
    try {
      const body = req.body || {};
      const kategori = String(body?.data?.kategori || body?.kategori || '').trim();
      if (!kategori) return res.status(400).json({ success: false, message: 'Kategori/subkategori wajib dipilih.' });
      if (kategori) {
        const scope = await resolveKategoriScope(kategori);
        // Scoped admins may only submit to a real Firestore category. Never fall back to legacy/static keys.
        if (!scope || !scope.categoryId || !canAccessCategory(req, scope.categoryId)) {
          return res.status(403).json({ success: false, message: 'Kategori/subkategori tidak dikenali atau akses ditolak.' });
        }
      }
      return handleSadewaAction(req as any, res as any);
    } catch (e: any) {
      return res.status(500).json({ success: false, message: e?.message || 'Gagal memproses input laporan.' });
    }
  });
  app.get('/api/admin/drafts', auth, async (req: any, res) => handleDraftsGet(req as any, res as any));
  app.post('/api/admin/drafts', auth, async (req: any, res) => handleDraftsPost(req as any, res as any));

  // Google Drive manager (admin) — kelola file Drive Sadewa langsung dari web admin
  app.get('/api/admin/drive/config', auth, async (req, res) => handleDriveConfig(req as any, res as any));
  app.get('/api/admin/drive/storage', auth, async (req, res) => handleDriveStorage(req as any, res as any));
  app.get('/api/admin/drive/list', auth, async (req, res) => handleDriveList(req as any, res as any));
  app.get('/api/admin/drive/empty-folders', auth, superOnly, async (req, res) => handleDriveFindEmptyFolders(req as any, res as any));
  app.get('/api/admin/drive/file/:id', auth, async (req, res) => handleDriveGet(req as any, res as any));
  app.get('/api/admin/drive/download/:id', auth, async (req, res) => handleDriveDownload(req as any, res as any));
  app.get('/api/admin/drive/preview/:id', auth, async (req, res) => handleDrivePreview(req as any, res as any));
  app.post('/api/admin/drive/folder', auth, async (req, res) => handleDriveCreateFolder(req as any, res as any));
  app.post('/api/admin/drive/upload', auth, async (req, res) => handleDriveUpload(req as any, res as any));
  app.patch('/api/admin/drive/:id/rename', auth, async (req, res) => handleDriveRename(req as any, res as any));
  app.patch('/api/admin/drive/:id/move', auth, async (req, res) => handleDriveMove(req as any, res as any));
  app.post('/api/admin/drive/trash', auth, async (req, res) => handleDriveTrash(req as any, res as any));
  app.post('/api/admin/drive/restore', auth, async (req, res) => handleDriveRestore(req as any, res as any));
  app.post('/api/admin/drive/delete-permanent', auth, superOnly, async (req, res) => handleDriveDeletePermanent(req as any, res as any));
  app.post('/api/admin/drive/empty-trash', auth, superOnly, async (req, res) => handleDriveEmptyTrash(req as any, res as any));

  // Rekap + manajemen (edit / soft-delete ke sampah / restore / hapus permanen)
  function canAccessDoc(req: any, doc: any) { return req.session.role === 'superadmin' || (req.session.categoryScopes || []).includes(doc.categoryId); }
  async function purgeExpiredTrash(db: any, req: any, categoryId?: string, subcategoryId?: string) {
    const cutoff = Date.now() - (7 * 24 * 60 * 60 * 1000);
    let q: any = db.collection('sadewa_reports').where('deleted', '==', true);
    if (categoryId) q = q.where('categoryId', '==', categoryId);
    if (subcategoryId) q = q.where('subcategoryId', '==', subcategoryId);
    let s: any = await q.limit(500).get().catch(() => null);
    if (!s) {
      // fallback: fetch and filter in memory
      let q2: any = db.collection('sadewa_reports');
      if (categoryId) q2 = q2.where('categoryId', '==', categoryId);
      if (subcategoryId) q2 = q2.where('subcategoryId', '==', subcategoryId);
      s = await q2.limit(500).get().catch(() => null);
    }
    const docs = s ? s.docs : [];
    const allowed = req.session.role !== 'superadmin' ? new Set(req.session.categoryScopes || []) : null;
    for (const d of docs) {
      const data = d.data() as any;
      if (data?.deleted !== true) continue;
      if (allowed && !allowed.has(data.categoryId)) continue;
      const deletedAt = typeof data.deletedAt?.toMillis === 'function' ? data.deletedAt.toMillis()
        : (typeof data.deletedAt === 'number' ? data.deletedAt : (typeof data.deletedAt === 'string' ? Date.parse(data.deletedAt) : NaN));
      const ts = Number.isFinite(deletedAt) ? deletedAt : Number(data.updatedAt || data.createdAt || 0);
      if (!Number.isFinite(ts) || ts > cutoff) continue;
      const fileIds = Array.isArray(data.photos) ? data.photos.map((p: any) => p.fileId).filter(Boolean) : [];
      const reportIds = Array.from(new Set([String(data.idLaporan || ''), String(data.reportId || ''), String(d.id || '')].map(v => v.trim()).filter(Boolean)));
      await bestEffortDriveDelete(fileIds, data.folderId || '').catch(() => {});
      for (const rid of reportIds) await bestEffortDeleteSheetRowsByReportId(rid).catch(() => {});
      await d.ref.delete().catch(() => {});
    }
  }

  app.get('/api/admin/rekap', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const { categoryId, subcategoryId, limit = '200', trash } = req.query as any;
      const wantTrash = String(trash) === '1' || String(trash) === 'true';
      if (req.session.role !== 'superadmin' && categoryId && !req.session.categoryScopes.includes(categoryId)) {
        return res.status(403).json({ success: false, message: 'Tidak punya akses kategori ini.' });
      }
      const lim = Math.min(Number(limit)||200, 500);
      if (wantTrash) {
        await purgeExpiredTrash(db, req, categoryId ? String(categoryId) : undefined, subcategoryId ? String(subcategoryId) : undefined).catch((e) => console.warn('[trash] purge failed:', e?.message || e));
      }
      let q: any = db.collection('sadewa_reports');
      if (categoryId) q = q.where('categoryId', '==', categoryId);
      if (subcategoryId) q = q.where('subcategoryId', '==', subcategoryId);
      // avoid composite index issues: try ordered query, fallback to in-memory sort
      let s: any = await q.orderBy('createdAt', 'desc').limit(lim).get().catch(() => null);
      if (!s) {
        let q2: any = db.collection('sadewa_reports');
        if (categoryId) q2 = q2.where('categoryId', '==', categoryId);
        if (subcategoryId) q2 = q2.where('subcategoryId', '==', subcategoryId);
        s = await q2.limit(lim).get().catch(() => null);
      }
      let items = s ? s.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [];
      items.sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      items = items.filter((i: any) => wantTrash ? i.deleted === true : i.deleted !== true);
      if (req.session.role !== 'superadmin') {
        const allowed = new Set(req.session.categoryScopes);
        items = items.filter((i: any) => allowed.has(i.categoryId));
      }
      res.json({ success: true, items });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.put('/api/admin/rekap/:id', auth, async (req: any, res) => {
    try {
      const db = getDb(); const ref = db.collection('sadewa_reports').doc(String(req.params.id));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
      const doc = snap.data() as any; if (!canAccessDoc(req, doc)) return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      const b = req.body || {};
      const baseAllowed = ['lokasi','tanggal','pelapor','kronologi','tindakan','keterangan','status','objek','korban','penyebab'];
      const protectedKeys = new Set([
        'id','reportId','idLaporan','categoryId','subcategoryId','createdAt','updatedAt',
        'deleted','deletedAt','deletedBy','restoredAt','restoredBy','trashedAt','photos',
        'dynamicValues','parsed','formatFields','formatVersion','rawText','waktuSubmit',
        'folderDrive','folderId','folderUrl','lat','lng','latitude','longitude','jumlahFoto',
      ]);
      const safeFieldKey = (k: string) => /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/.test(k);
      const allowedKeys = new Set(baseAllowed);
      for (const f of (Array.isArray(doc.formatFields) ? doc.formatFields : [])) {
        if (f?.key) allowedKeys.add(String(f.key));
      }
      for (const k of Object.keys(doc.dynamicValues || doc.dynamic || {})) allowedKeys.add(k);
      for (const k of Object.keys(doc.parsed?.dynamic || {})) allowedKeys.add(k);
      for (const k of Object.keys(b)) {
        if (safeFieldKey(k) && !protectedKeys.has(k)) allowedKeys.add(k);
      }
      const cleanVal = (v: any) => {
        if (Array.isArray(v)) return v.slice(0, 100).map((x: any) => String(x ?? '').slice(0, 200)).filter(Boolean);
        if (typeof v === 'boolean' || typeof v === 'number') return String(v);
        return String(v ?? '').slice(0, 20000);
      };
      const patch: any = { updatedAt: FieldValue.serverTimestamp(), updatedBy: req.session.username };
      // sinkronkan juga ke field parsed/dynamicValues agar rekap/format kustom tetap konsisten
      const parsedPatch: any = { ...(doc.parsed || {}) };
      const dynPatch: any = { ...(doc.dynamicValues || doc.dynamic || {}) };
      for (const k of allowedKeys) {
        if (protectedKeys.has(k) || !Object.prototype.hasOwnProperty.call(b, k)) continue;
        const value = cleanVal(b[k]);
        patch[k] = value;
        parsedPatch[k] = value;
        if (k in dynPatch || !baseAllowed.includes(k)) dynPatch[k] = value;
      }
      patch.parsed = parsedPatch;
      patch.dynamicValues = dynPatch;
      await ref.set(patch, { merge: true });
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.post('/api/admin/rekap/:id/trash', auth, async (req: any, res) => {
    try {
      const db = getDb(); const ref = db.collection('sadewa_reports').doc(String(req.params.id));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
      const doc = snap.data() as any; if (!canAccessDoc(req, doc)) return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      const fileIds = Array.isArray(doc.photos) ? doc.photos.map((p: any) => p.fileId).filter(Boolean) : [];
      const drive = await bestEffortDriveTrash(fileIds, doc.folderId || '', true);
      await ref.set({ deleted: true, deletedAt: FieldValue.serverTimestamp(), deletedBy: req.session.username, status: 'SAMPAH' }, { merge: true });
      res.json({ success: true, drive });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.post('/api/admin/rekap/:id/restore', auth, async (req: any, res) => {
    try {
      const db = getDb(); const ref = db.collection('sadewa_reports').doc(String(req.params.id));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
      const doc = snap.data() as any; if (!canAccessDoc(req, doc)) return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      const fileIds = Array.isArray(doc.photos) ? doc.photos.map((p: any) => p.fileId).filter(Boolean) : [];
      const drive = await bestEffortDriveTrash(fileIds, doc.folderId || '', false);
      await ref.set({ deleted: false, deletedAt: null, restoredAt: FieldValue.serverTimestamp(), restoredBy: req.session.username, status: 'TERSIMPAN' }, { merge: true });
      res.json({ success: true, drive });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.delete('/api/admin/rekap/:id', auth, async (req: any, res) => {
    try {
      if (req.session.role !== 'superadmin') return res.status(403).json({ success: false, message: 'Hapus permanen hanya dapat dilakukan oleh superadmin.' });
      const db = getDb(); const ref = db.collection('sadewa_reports').doc(String(req.params.id));
      const snap = await ref.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan.' });
      const doc = snap.data() as any; if (!canAccessDoc(req, doc)) return res.status(403).json({ success: false, message: 'Akses ditolak.' });
      const fileIds = Array.isArray(doc.photos) ? doc.photos.map((p: any) => p.fileId).filter(Boolean) : [];
      const reportIds = Array.from(new Set([String(doc.idLaporan || ''), String(doc.reportId || ''), String(req.params.id || '')].map(v => v.trim()).filter(Boolean)));
      const drive = await bestEffortDriveDelete(fileIds, doc.folderId || '');
      const sheetResults = [];
      for (const rid of reportIds) sheetResults.push(await bestEffortDeleteSheetRowsByReportId(rid));
      await ref.delete();
      const sheetDeleted = sheetResults.reduce((n, r: any) => n + (Number(r?.deleted) || 0), 0);
      const sheetOk = sheetResults.length === 0 || sheetResults.every((r: any) => r?.ok !== false);
      res.json({ success: true, drive, sheet: { ok: sheetOk, deleted: sheetDeleted } });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  // Export rekap Firestore -> Google Sheet (sekali klik, tetap bisa dibuka/diedit di Sheets)
  app.post('/api/admin/rekap/export-sheet', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const b = req.body || {};
      const { categoryId, subcategoryId, start, end, trash } = b as any;
      const wantTrash = String(trash) === '1' || String(trash) === 'true';
      if (req.session.role !== 'superadmin' && categoryId && !req.session.categoryScopes.includes(categoryId)) {
        return res.status(403).json({ success: false, message: 'Tidak punya akses kategori ini.' });
      }
      let q: any = db.collection('sadewa_reports');
      if (categoryId) q = q.where('categoryId', '==', categoryId);
      if (subcategoryId) q = q.where('subcategoryId', '==', subcategoryId);
      let s: any = await q.orderBy('createdAt', 'desc').limit(1000).get().catch(() => null);
      if (!s) {
        let q2: any = db.collection('sadewa_reports');
        if (categoryId) q2 = q2.where('categoryId', '==', categoryId);
        if (subcategoryId) q2 = q2.where('subcategoryId', '==', subcategoryId);
        s = await q2.limit(1000).get().catch(() => null);
      }
      let items = s ? s.docs.map((d: any) => ({ id: d.id, ...d.data() })) : [];
      items.sort((a: any, b: any) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      items = items.filter((i: any) => wantTrash ? i.deleted === true : i.deleted !== true);
      if (req.session.role !== 'superadmin') {
        const allowed = new Set(req.session.categoryScopes);
        items = items.filter((i: any) => allowed.has(i.categoryId));
      }
      if (start || end) {
        items = items.filter((it: any) => {
          const raw = it.waktuSubmit || it.tanggal || '';
          const ms = Date.parse(raw); if (!Number.isFinite(ms)) return true;
          const d = new Date(ms); const day = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
          if (start && day < String(start)) return false;
          if (end && day > String(end)) return false;
          return true;
        });
      }

      // Build dynamic header dari format subkategori Firestore (sumber kebenaran),
      // bukan dari item laporan — agar header SELALU selaras dengan definisi kolom terkini.
      // Jika subkategori berbeda-beda, gabungkan kolom-kolom dari semua sub yg terpakai.
      const subcategoryIds: string[] = Array.from(new Set(items.map((it: any) => String(it.subcategoryId || '')).filter(Boolean)));
      const subFormats: Map<string, Array<{ key: string; label: string }>> = new Map();
      if (subcategoryIds.length) {
        const db2 = getDb();
        await Promise.all(subcategoryIds.map(async (sid) => {
          try {
            const snap = await db2.collection('report_subcategories').doc(sid).get();
            if (!snap.exists) return;
            const d = snap.data() as any;
            if (Array.isArray(d?.format?.fields) && d.format.fields.length) {
              subFormats.set(sid, d.format.fields.map((f: any) => ({ key: String(f.key || '').trim(), label: String(f.label || f.key || '').trim() })).filter((f: any) => f.key));
            }
          } catch {}
        }));
      }
      // Rakit urutan kolom: gabungkan semua field format, pertahankan urutan asli, hapus duplikat
      const dynKeys: string[] = [];
      const dynLabels: Record<string, string> = {};
      const tailKeys = new Set(['lokasi', 'tanggal', 'pelapor', 'kronologi', 'tindakan', 'keterangan']);
      // Prioritaskan kolom dari subkategori filter utama
      const orderedSubIds: string[] = subcategoryId ? [String(subcategoryId), ...subcategoryIds.filter(s => s !== String(subcategoryId))] : subcategoryIds;
      for (const sid of orderedSubIds) {
        const flds = subFormats.get(sid) || [];
        for (const f of flds) {
          if (!f.key || dynKeys.includes(f.key) || tailKeys.has(f.key.toLowerCase())) continue;
          dynKeys.push(f.key);
          dynLabels[f.key] = f.label || f.key;
        }
      }
      // Fallback: kolom dari dynamicValues item bila belum ada di format
      for (const it of items) {
        const dv = it.dynamicValues && typeof it.dynamicValues === 'object' ? it.dynamicValues : (it.parsed?.dynamic && typeof it.parsed.dynamic === 'object' ? it.parsed.dynamic : null);
        if (!dv) continue;
        for (const k of Object.keys(dv)) {
          if (!k || dynKeys.includes(k) || tailKeys.has(k.toLowerCase())) continue;
          dynKeys.push(k);
          dynLabels[k] = k;
        }
      }
      const base = ['No', 'Waktu Submit', 'ID Laporan', 'Kategori', 'Subkategori'];
      const tail = ['Lokasi', 'Tanggal', 'Pelapor', 'Kronologi', 'Tindakan', 'Keterangan', 'Latitude', 'Longitude', 'Google Maps', 'Folder Drive', 'Jumlah Foto', 'Status'];
      const headers = [...base, ...dynKeys.map(k => dynLabels[k] || k), ...tail];

      const rows = items.map((it: any, idx: number) => {
        const dv = it?.dynamicValues || it?.parsed?.dynamic || it?.dynamic || {};
        const p = it?.parsed || {};
        const getVal = (key: string) => {
          const v = dv?.[key] ?? p?.[key] ?? it?.[key] ?? it?.[key.toLowerCase()] ?? '';
          if (v === null || v === undefined) return '';
          if (Array.isArray(v)) return v.join(', ');
          if (typeof v === 'object') return JSON.stringify(v);
          return String(v);
        };
        const row: (string | number)[] = [
          idx + 1,
          it.waktuSubmit || '',
          it.reportId || '',
          it.categoryName || it.categoryId || '',
          it.subcategoryName || it.subcategoryId || '',
        ];
        // Kolom format dinamis — selalu dalam urutan header
        for (const k of dynKeys) row.push(getVal(k));
        // Kolom tetap di akhir
        row.push(
          it.lokasi || getVal('lokasi'),
          it.tanggal || getVal('tanggal'),
          it.pelapor || getVal('pelapor'),
          it.kronologi || getVal('kronologi'),
          it.tindakan || getVal('tindakan'),
          it.keterangan || getVal('keterangan'),
          it.lat ?? '',
          it.lng ?? '',
          it.googleMaps || '',
          it.folderDrive || '',
          it.jumlahFoto ?? '',
          it.status || 'TERSIMPAN',
        );
        return row.map(v => (v === null || v === undefined) ? '' : (typeof v === 'number' ? v : String(v)));
      });

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
      const title = `Rekap Sadewa ${stamp}`.slice(0, 100);
      const result = await withSheetsFallback(async (sheets) => {
        const created = await sheets.spreadsheets.create({ requestBody: { properties: { title }, sheets: [{ properties: { title: 'Rekap', gridProperties: { frozenRowCount: 1 } } }] } } as any);
        const spreadsheetId = String(created.data.spreadsheetId || '');
        const sheetId = Number(created.data.sheets?.[0]?.properties?.sheetId || 0);
        await sheets.spreadsheets.values.update({ spreadsheetId, range: 'Rekap!A1', valueInputOption: 'RAW', requestBody: { values: [headers, ...rows] } } as any);
        // Format: header biru tua + bold + teks putih, auto-resize kolom, freeze row pertama
        await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [
          {
            repeatCell: {
              range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
              cell: { userEnteredFormat: { backgroundColor: { red: 0.08, green: 0.24, blue: 0.42 }, textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 }, fontSize: 10 }, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP' } },
              fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
            },
          },
          // Baris data: warna selang-seling
          ...(rows.length > 0 ? [{
            addConditionalFormatRule: {
              rule: {
                ranges: [{ sheetId, startRowIndex: 1, endRowIndex: rows.length + 1 }],
                booleanRule: {
                  condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: '=ISEVEN(ROW())' }] },
                  format: { backgroundColor: { red: 0.95, green: 0.97, blue: 1 } },
                },
              },
              index: 0,
            },
          }] : []),
          { autoResizeDimensions: { dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: Math.min(headers.length, 30) } } },
          // Update metadata sheet untuk mencatat sumber
          { updateSheetProperties: { properties: { sheetId, title: 'Rekap', tabColor: { red: 0.08, green: 0.24, blue: 0.42 } }, fields: 'title,tabColor' } },
        ] } } as any);
        // Tambah sheet metadata
        const metaValues = [
          ['Diekspor pada', new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })],
          ['Filter Kategori', (categoryId as string) || 'Semua'],
          ['Filter Subkategori', (subcategoryId as string) || 'Semua'],
          ['Rentang Tanggal', [(start as string) || '', (end as string) || ''].filter(Boolean).join(' – ') || 'Semua'],
          ['Total Baris Data', rows.length],
          ['Total Kolom Format', dynKeys.length],
          ['Kolom Format', dynKeys.map(k => `${dynLabels[k] || k} (key: ${k})`).join(', ')],
          ['Sumber', 'SADEWA Admin – Satpol PP Kabupaten Ponorogo'],
        ];
        await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: 'Info Ekspor', tabColor: { red: 0.5, green: 0.5, blue: 0.5 }, gridProperties: { rowCount: 20, columnCount: 2 } } } }] } } as any);
        const sheet2 = (await sheets.spreadsheets.get({ spreadsheetId } as any)).data.sheets?.find((s: any) => s.properties?.title === 'Info Ekspor');
        const sheet2Id = sheet2?.properties?.sheetId;
        if (sheet2Id != null) {
          await sheets.spreadsheets.values.update({ spreadsheetId, range: 'Info Ekspor!A1', valueInputOption: 'RAW', requestBody: { values: metaValues } } as any);
          await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ autoResizeDimensions: { dimensions: { sheetId: sheet2Id, dimension: 'COLUMNS', startIndex: 0, endIndex: 2 } } }] } } as any);
        }
        return { spreadsheetId, spreadsheetUrl: created.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}` };
      });
      res.json({ success: true, ...result, total: items.length, title });
    } catch (e: any) { res.status(500).json({ success: false, message: e?.message || 'Gagal ekspor ke Google Sheet.' }); }
  });

  // Konfigurasi Drive (untuk menu iframe Drive di admin)
  app.get('/api/admin/drive-config', auth, (_req, res) => {
    const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID || process.env.SADEWA_DRIVE_FOLDER_ID || '';
    const folderUrl = folderId ? `https://drive.google.com/drive/folders/${folderId}` : (process.env.DRIVE_FOLDER_URL || '');
    const embedUrl = folderUrl ? folderUrl.replace(/\/view.*$/, '') : '';
    res.json({ success: true, folderId, folderUrl, embedUrl, note: 'Kelola file via tampilan Drive. Untuk embed penuh pastikan izin berbagi folder sesuai kebijakan organisasi.' });
  });

  // Bootstrap default categories/subcategories (superadmin). Data default DI-HARDCODE di sini
  // sengaja hanya sebagai SEED ke Firestore (sumber kebenaran runtime = Firestore), bukan dipakai app.
  app.post('/api/admin/bootstrap-defaults', auth, superOnly, async (_req, res) => {
    try {
      const db = getDb();
      const catSnap = await db.collection('report_categories').limit(1).get();
      if (!catSnap.empty) return res.json({ success: true, message: 'Kategori sudah ada.' });

      // Template WA lengkap (seed) — dipakai SadewaForm via Firestore format.template
      const TPL_KEBAKARAN = `Kepada,Yth. Kepala Satuan Polisi Pamong Praja Kabupaten Ponorogo di - *PONOROGO* .

*Mohon ijin Melaporkan Hasil Pelaksanaan Kegiatan,* • Pemadaman Kebakaran ( [OBJEK KEBAKARAN] )

*HARI DAN TANGGAL PELAKSANAAN :*• [Hari], [Tanggal] [Bulan] [Tahun].

*LAPORAN MASUK :* • [HH.MM] Wib.
*WAKTU BERANGKAT :*• [HH.MM] Wib.
*TIBA DILOKASI :*• [HH.MM] Wib.
*MULAI KEGIATAN :*  • [HH.MM] Wib.
*SELESAI KEGIATAN :*• [HH.MM] Wib.
*TIBA KEMBALI DI MAKO :*• [HH.MM] Wib.

*LOKASI :*• [Alamat lengkap lokasi].
GPS [Lintang]⁰S, [Bujur]⁰E

*JARAK TEMPUH PERJALANAN :* • [Jarak] Km
*ESTIMASI WAKTU PERJALANAN :*• [Durasi] Menit
*PEMBERI INFORMASI ( PELAPOR / PEMOHON ) :*• [Nama]
*PEMILIK :*• [Nama / Umum]
*JUMLAH PENGHUNI RUMAH YANG TERDAMPAK :* • [Jumlah / -]
*LUAS AREA:*• [Luas]
*KORBAN :*• [Nihil / Keterangan]
*KENDALA :*• [Nihil / Keterangan]

*PENYEBAB:*• [Penyebab]
*Kronologi* [Uraian kronologi]
*PERKIRAAN KERUGIAN:*• [Kerugian]
*PERKIRAAN HARTA BENDA YANG TERSELAMATKAN:*• [Harta benda]
*Areal yang terbakar*: • [Luas]

*TINDAKAN* [Uraian tindakan]
 *RINCIAN KEGIATAN :*• Menindak lanjuti laporan, Regu [A/B/C/D/E] Satpol PP Ponorogo melaksanakan pemadaman [uraian].

*JUMLAH UNIT KENDARAKAN YANG DIGUNAKAN :* [Jumlah] unit
• [Kendaraan dan nomor]
*PERSONIL YANG TERLIBAT :*• Personil Regu [A/B/C/D/E] Satpol PP.
• [Personil lainnya]

Pelaksanaan kegiatan tersebut sampai dengan selesai berjalan aman dan lancar.
*DOKUMENTASI TERLAMPIR*

Demikian yang dapat kami laporkan untuk menjadikan periksa, dan apabila ada perkembangan informasi dilapangan dapat dilaporkan kembali.

*YANG MELAPORKAN :*_ *[NAMA PELAPOR]*_Komandan Regu [A/B/C/D/E] Satpol PP Ponorogo.
 *TEMBUSAN*1. Dir Pol PP Kemendagri.2. Kasatpol PP Prov. Jatim.`;
      const TPL_ODNK = `Kepada,Yth. Kepala Satuan Polisi Pamong Praja Kabupaten Ponorogo di - *PONOROGO* .

*Mohon ijin Melaporkan Hasil Pelaksanaan Kegiatan Sebagai Berikut :* *OBJEK :*• [Jenis kejadian/objek non-kebakaran]

*HARI DAN TANGGAL PELAKSANAAN :*• [Hari], [Tanggal] [Bulan] [Tahun].

*LAPORAN MASUK :* • [HH.MM] Wib.
*WAKTU BERANGKAT :*• [HH.MM] Wib.
*TIBA DILOKASI :*• [HH.MM] Wib.
*MULAI KEGIATAN :*  • [HH.MM] Wib.
*SELESAI KEGIATAN :*• [HH.MM] Wib.
*TIBA KEMBALI DI MAKO :*• [HH.MM] Wib.

*LOKASI :*• [Alamat lengkap lokasi].
GPS [Lintang]⁰S, [Bujur]⁰E

*JARAK TEMPUH PERJALANAN :* • [Jarak] Km
*ESTIMASI WAKTU PERJALANAN :*• [Durasi] Menit
*PELAPOR / PEMOHON :*• [Nama]
*PEMILIK :*• [Nama / Umum]
*JUMLAH PENGHUNI :*• [Jumlah / -]
*KORBAN :*• [Nihil / Keterangan]

*PENYEBAB:*• [Penyebab / -]
*Kronologi* [Uraian kronologi]

*RINCIAN KEGIATAN :*• Menindak lanjuti laporan, Regu [A/B/C/D/E] Satpol PP Ponorogo melaksanakan [evakuasi/rescue/penanganan].
*TINDAKAN* [Uraian tindakan]

*JUMLAH UNIT KENDARAKAN YANG DIGUNAKAN :* [Jumlah] unit
• [Kendaraan dan nomor]
*KENDALA :*• [Nihil / Keterangan]
*PERSONIL YANG TERLIBAT :*• Personil Regu [A/B/C/D/E] Satpol PP.
• [Personil lainnya]

Pelaksanaan kegiatan tersebut sampai dengan selesai berjalan aman dan lancar.
*DOKUMENTASI TERLAMPIR*

Demikian yang dapat kami laporkan untuk menjadikan periksa, dan apabila ada perkembangan informasi dilapangan dapat dilaporkan kembali.

*YANG MELAPORKAN :*_ *[NAMA PELAPOR]*_Komandan Regu [A/B/C/D/E] Satpol PP Ponorogo.
 *TEMBUSAN*1. Dir Pol PP Kemendagri.2. Kasatpol PP Prov. Jatim.`;
      const TPL_PIKET = `Kepada. Yth. 
Kepala Satuan Polisi Pamong Praja Kabupaten Ponorogo

Berikut Kami Melaporkan Hasil Pelaksanaan Kegiatan Piket Mako Sebagai Berikut :
Hari Pelaksanaan Dan Lokasi Kegiatan :

- Hari : [Hari]
- Tanggal : [Tanggal]
- Jam : [Jam]
- Lokasi : 
[Rincian lokasi]
- Rincian Kegiatan :  
[Rincian kegiatan]

   Personil regu [Regu]

1. [Nama personil]

Demikian Yang Dapat Kami Laporkan Untuk Menjadikan Periksa.

Yang melaporkan
[Nama pelapor]

Tembusan :
1. Dir Pol PP Kemendagri
2. Kasatpol PP Prov Jatim.`;

      const TPL_KENDARAAN = `LAPORAN PEMAKAIAN KENDARAAN 

Kepada. Yth.  
Kepala Satuan Polisi Pamong Praja Kabupaten Ponorogo
 
Berikut Kami Sampaikan Laporan  kondisi Kendaraan Operasional Satpol PP Kab. Ponorogo

Jenis            : [Jenis Kendaraan]
Nopol           : [Nomor Polisi]
Kondisi        :  [Kondisi Kendaraan]

- Hari      : [Hari]
- Tgl       : [Tanggal]
- Waktu     : [Waktu]
 
Demikian Yang Dapat Kami Laporkan Untuk Menjadikan Periksa.

Yang melaporkan

[Nama Pelapor]`;

      const FIELDS_KEBAKARAN = [
        { key: 'objek', label: 'Objek', aliases: ['OBJEK', 'Objek Kebakaran', 'JENIS KEJADIAN'], required: true },
        { key: 'hari_tanggal', label: 'Hari dan Tanggal Pelaksanaan', aliases: ['HARI DAN TANGGAL PELAKSANAAN', 'HARI, TANGGAL PELAKSANAAN', 'HARI, TANGGAL', 'Hari, Tanggal'], required: true },
        { key: 'laporan_masuk', label: 'Laporan Masuk', aliases: ['LAPORAN MASUK', 'Waktu masuk'], required: true, type: 'time' },
        { key: 'waktu_berangkat', label: 'Waktu Berangkat', aliases: ['WAKTU BERANGKAT', 'Berangkat'], required: true, type: 'time' },
        { key: 'tiba_dilokasi', label: 'Tiba di Lokasi', aliases: ['TIBA DILOKASI', 'Tiba Di Lokasi'], required: true, type: 'time' },
        { key: 'mulai_kegiatan', label: 'Mulai Kegiatan', aliases: ['MULAI KEGIATAN'], required: true, type: 'time' },
        { key: 'selesai_kegiatan', label: 'Selesai Kegiatan', aliases: ['SELESAI KEGIATAN'], required: true, type: 'time' },
        { key: 'tiba_kembali_di_mako', label: 'Tiba Kembali di Mako', aliases: ['TIBA KEMBALI DI MAKO', 'KEMBALI KE MAKO', 'Kembali ke Mako'], required: true, type: 'time' },
        { key: 'lokasi', label: 'Lokasi', aliases: ['LOKASI', 'Alamat', 'LOKASI KEJADIAN'], required: true, type: 'multiline' },
        { key: 'jarak_tempuh', label: 'Jarak Tempuh Perjalanan', aliases: ['JARAK TEMPUH PERJALANAN', 'JARAK TEMPUH'], required: false },
        { key: 'estimasi_waktu', label: 'Estimasi Waktu Perjalanan', aliases: ['ESTIMASI WAKTU PERJALANAN', 'ESTIMASI WAKTU', 'ESTIMAS WAKTU PERJALANAN'], required: false },
        { key: 'pelapor', label: 'Pemberi Informasi (Pelapor/Pemohon)', aliases: ['PEMBERI INFORMASI ( PELAPOR / PEMOHON )', 'PEMBERI INFORMASI', 'PELAPOR', 'PEMOHON', 'PELAPOR / PEMOHON'], required: true },
        { key: 'pemilik', label: 'Pemilik', aliases: ['PEMILIK'], required: false },
        { key: 'jumlah_penghuni', label: 'Jumlah Penghuni', aliases: ['JUMLAH PENGHUNI RUMAH YANG TERDAMPAK', 'JUMLAH PENGHUNI'], required: false },
        { key: 'luas_area', label: 'Luas Area', aliases: ['LUAS AREA', 'Areal yang terbakar', 'AREAL YANG TERBAKAR'], required: false },
        { key: 'korban', label: 'Korban', aliases: ['KORBAN'], required: false },
        { key: 'kendala', label: 'Kendala', aliases: ['KENDALA'], required: false },
        { key: 'penyebab', label: 'Penyebab', aliases: ['PENYEBAB', 'PENYEBAB KEBAKARAN'], required: false, type: 'multiline' },
        { key: 'kronologi', label: 'Kronologi', aliases: ['KRONOLOGI', 'KRONOLOGI KEJADIAN'], required: false, type: 'multiline' },
        { key: 'kerugian', label: 'Perkiraan Kerugian', aliases: ['PERKIRAAN KERUGIAN', 'KERUGIAN'], required: false },
        { key: 'harta_terselamatkan', label: 'Perkiraan Harta Benda yang Terselamatkan', aliases: ['PERKIRAAN HARTA BENDA YANG TERSELAMATKAN', 'HARTA BENDA YANG TERSELAMATKAN'], required: false },
        { key: 'tindakan', label: 'Tindakan', aliases: ['TINDAKAN'], required: false, type: 'multiline' },
        { key: 'rincian_kegiatan', label: 'Rincian Kegiatan', aliases: ['RINCIAN KEGIATAN', 'Rincian Kegiatan'], required: true, type: 'multiline' },
        { key: 'armada', label: 'Jumlah Unit Kendaraan yang Digunakan', aliases: ['JUMLAH UNIT KENDARAKAN YANG DIGUNAKAN', 'JUMLAH UNIT KENDARAAN YANG DIGUNAKAN', 'JUMLAH ARMADA YANG DIGUNAKAN'], required: false, type: 'multiline' },
        { key: 'personil', label: 'Personil yang Terlibat', aliases: ['PERSONIL YANG TERLIBAT', 'PERSONIL', 'Personil'], required: true, type: 'multiline' },
        { key: 'yang_melaporkan', label: 'Yang Melaporkan', aliases: ['YANG MELAPORKAN'], required: false, type: 'multiline' },
      ];
      const FIELDS_ODNK = [
        { key: 'objek', label: 'Objek', aliases: ['OBJEK', 'OBJEK ODNK', 'JENIS KEJADIAN'], required: true },
        { key: 'hari_tanggal', label: 'Hari dan Tanggal Pelaksanaan', aliases: ['HARI DAN TANGGAL PELAKSANAAN', 'HARI, TANGGAL PELAKSANAAN', 'HARI, TANGGAL', 'Hari, Tanggal'], required: true },
        { key: 'laporan_masuk', label: 'Laporan Masuk', aliases: ['LAPORAN MASUK', 'Laporan masuk', 'Waktu masuk'], required: true, type: 'time' },
        { key: 'waktu_berangkat', label: 'Waktu Berangkat', aliases: ['WAKTU BERANGKAT', 'Berangkat', 'Waktu berangkat'], required: false, type: 'time' },
        { key: 'tiba_dilokasi', label: 'Tiba di Lokasi', aliases: ['TIBA DILOKASI', 'Tiba dilokasi', 'Tiba di lokasi'], required: false, type: 'time' },
        { key: 'mulai_kegiatan', label: 'Mulai Kegiatan', aliases: ['MULAI KEGIATAN', 'Mulai Kegiatan'], required: true, type: 'time' },
        { key: 'selesai_kegiatan', label: 'Selesai Kegiatan', aliases: ['SELESAI KEGIATAN', 'Selesai Kegiatan'], required: true, type: 'time' },
        { key: 'tiba_kembali_di_mako', label: 'Tiba Kembali di Mako', aliases: ['TIBA KEMBALI DI MAKO', 'TIBA KEMBALI KE MAKO', 'KEMBALI KE MAKO', 'Kembali ke Mako'], required: false, type: 'time' },
        { key: 'lokasi', label: 'Lokasi', aliases: ['LOKASI', 'Alamat', 'LOKASI KEJADIAN'], required: true, type: 'multiline' },
        { key: 'jarak_tempuh', label: 'Jarak Tempuh Perjalanan', aliases: ['JARAK TEMPUH PERJALANAN', 'JARAK TEMPUH', 'Jarak tempuh'], required: false },
        { key: 'estimasi_waktu', label: 'Estimasi Waktu Perjalanan', aliases: ['ESTIMASI WAKTU PERJALANAN', 'ESTIMASI WAKTU', 'Estimasi waktu perjalanan'], required: false },
        { key: 'pelapor', label: 'Pelapor/Pemohon', aliases: ['PEMBERI INFORMASI ( PELAPOR / PEMOHON )', 'PEMBERI INFORMASI', 'PELAPOR / PEMOHON', 'PELAPOR/PEMOHON', 'PELAPOR', 'PEMOHON'], required: false },
        { key: 'pemilik', label: 'Pemilik', aliases: ['PEMILIK'], required: false },
        { key: 'korban', label: 'Korban', aliases: ['KORBAN'], required: false },
        { key: 'kendala', label: 'Kendala', aliases: ['KENDALA'], required: false },
        { key: 'kronologi', label: 'Kronologi', aliases: ['KRONOLOGI', 'KRONOLOGI KEJADIAN'], required: false, type: 'multiline' },
        { key: 'tindakan', label: 'Tindakan', aliases: ['TINDAKAN'], required: false, type: 'multiline' },
        { key: 'rincian_kegiatan', label: 'Rincian Kegiatan', aliases: ['RINCIAN KEGIATAN', 'Rincian Kegiatan'], required: true, type: 'multiline' },
        { key: 'armada', label: 'Jumlah Unit Kendaraan yang Digunakan', aliases: ['JUMLAH UNIT KENDARAKAN YANG DIGUNAKAN', 'JUMLAH UNIT KENDARAAN YANG DIGUNAKAN', 'JUMLAH ARMADA YANG DIGUNAKAN'], required: false, type: 'multiline' },
        { key: 'personil', label: 'Personil yang Terlibat', aliases: ['PERSONIL YANG TERLIBAT', 'PERSONIL', 'Personil'], required: true, type: 'multiline' },
        { key: 'yang_melaporkan', label: 'Yang Melaporkan', aliases: ['YANG MELAPORKAN', 'Yang melaporkan'], required: false, type: 'multiline' },
      ];
      const FIELDS_PIKET = [
        { key: 'hari', label: 'Hari', aliases: ['Hari', 'HARI'], required: true },
        { key: 'tanggal', label: 'Tanggal', aliases: ['Tanggal', 'TANGGAL', 'Tgl', 'TGL'], required: true },
        { key: 'jam', label: 'Jam', aliases: ['Jam', 'JAM', 'Waktu', 'WAKTU'], required: false },
        { key: 'lokasi', label: 'Lokasi', aliases: ['Lokasi', 'LOKASI'], required: false, type: 'multiline' },
        { key: 'rincian_kegiatan', label: 'Rincian Kegiatan', aliases: ['Rincian Kegiatan', 'RINCIAN KEGIATAN'], required: false, type: 'multiline' },
        { key: 'personil', label: 'Personil', aliases: ['Personil regu', 'Personil', 'PERSONIL', 'PERSONIL YANG TERLIBAT'], required: false, type: 'multiline' },
        { key: 'yang_melaporkan', label: 'Yang Melaporkan', aliases: ['Yang melaporkan', 'YANG MELAPORKAN'], required: false },
      ];
      const FIELDS_KENDARAAN = [
        { key: 'jenis', label: 'Jenis', aliases: ['Jenis', 'JENIS', 'Jenis Kendaraan'], required: true },
        { key: 'nopol', label: 'Nopol', aliases: ['Nopol', 'NOPOL', 'Nomor Polisi', 'No. Polisi'], required: true },
        { key: 'kondisi', label: 'Kondisi', aliases: ['Kondisi', 'KONDISI'], required: false, type: 'multiline' },
        { key: 'hari', label: 'Hari', aliases: ['Hari', 'HARI'], required: true },
        { key: 'tanggal', label: 'Tgl', aliases: ['Tgl', 'TGL', 'Tanggal', 'TANGGAL'], required: true },
        { key: 'waktu', label: 'Waktu', aliases: ['Waktu', 'WAKTU', 'Jam', 'JAM'], required: false },
        { key: 'yang_melaporkan', label: 'Yang Melaporkan', aliases: ['Yang melaporkan', 'YANG MELAPORKAN'], required: false },
      ];
      const fmt = (template: string, fields: any[]) => ({ template, fields, version: 1 });

      const now = FieldValue.serverTimestamp();
      const damkar = await db.collection('report_categories').add({ name: 'DAMKAR', slug: 'damkar', description: 'Laporan Pemadam Kebakaran & Penyelamatan', order: 1, active: true, image: '1', config: { driveFolder: 'DAMKAR' }, createdAt: now, updatedAt: now });
      const tibum = await db.collection('report_categories').add({ name: 'TIBUM', slug: 'tibum', description: 'Laporan Ketertiban Umum', order: 2, active: true, image: '3', config: { driveFolder: 'TIBUM' }, createdAt: now, updatedAt: now });
      await db.collection('report_subcategories').add({ categoryId: damkar.id, name: 'Kebakaran', slug: 'kebakaran', description: 'Laporan pemadaman dan penanganan kebakaran', order: 1, active: true, image: '1', format: fmt(TPL_KEBAKARAN, FIELDS_KEBAKARAN), config: { driveFolder: 'KEBAKARAN', reportSheet: 'KEBAKARAN', photoSheet: 'DOKUMENTASI KEBAKARAN', narrativeSheet: 'NARASI KEBAKARAN' }, createdAt: now, updatedAt: now });
      await db.collection('report_subcategories').add({ categoryId: damkar.id, name: 'ODNK (Non-Kebakaran)', slug: 'odnk', description: 'Laporan evakuasi, rescue, dan kejadian non-kebakaran', order: 2, active: true, image: '2', format: fmt(TPL_ODNK, FIELDS_ODNK), config: { driveFolder: 'ODNK', reportSheet: 'ODNK', photoSheet: 'DOKUMENTASI ODNK', narrativeSheet: 'NARASI ODNK' }, createdAt: now, updatedAt: now });
      await db.collection('report_subcategories').add({ categoryId: tibum.id, name: 'Piket Mako', slug: 'piket-mako', description: 'Laporan piket mako', order: 1, active: true, image: '4', format: fmt(TPL_PIKET, FIELDS_PIKET), config: { driveFolder: 'PIKET_MAKO', reportSheet: 'PIKET MAKO', photoSheet: 'DOKUMENTASI PIKET MAKO', narrativeSheet: 'NARASI PIKET MAKO' }, createdAt: now, updatedAt: now });
      await db.collection('report_subcategories').add({ categoryId: tibum.id, name: 'Piket Kantor', slug: 'piket-kantor', description: 'Laporan piket kantor', order: 2, active: true, image: '4', format: fmt(TPL_PIKET.replace('Piket Mako', 'Piket Kantor').replace('piket mako', 'piket kantor'), FIELDS_PIKET), config: { driveFolder: 'PIKET_KANTOR', reportSheet: 'PIKET KANTOR', photoSheet: 'DOKUMENTASI PIKET KANTOR', narrativeSheet: 'NARASI PIKET KANTOR' }, createdAt: now, updatedAt: now });
      await db.collection('report_subcategories').add({ categoryId: tibum.id, name: 'Penggunaan Kendaraan', slug: 'penggunaan-kendaraan', description: 'Laporan penggunaan kendaraan', order: 3, active: true, image: '5', format: fmt(TPL_KENDARAAN, FIELDS_KENDARAAN), config: { driveFolder: 'PENGGUNAAN_KENDARAAN', reportSheet: 'PENGGUNAAN KENDARAAN', photoSheet: 'DOKUMENTASI PENGGUNAAN KENDARAAN', narrativeSheet: 'NARASI PENGGUNAAN KENDARAAN' }, createdAt: now, updatedAt: now });
      res.json({ success: true, message: 'Kategori default (DAMKAR, TIBUM + subkategori, template lengkap) berhasil dibuat.' });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  // --- Google clients (Drive/Sheets). Prioritaskan OAuth untuk provisioning; fallback service account. ---
  async function getGoogleClients() {
    let google: any;
    try { google = (await import('googleapis')).google; } catch {}
    if (!google) {
      try { const { createRequire } = await import('module'); const req = createRequire(path.resolve(process.cwd(), '../sadewa/package.json')); google = req('googleapis').google; } catch {}
    }
    if (!google) {
      try { const { createRequire } = await import('module'); const req = createRequire('/data/Sadewa/sadewa/package.json'); google = req('googleapis').google; } catch {}
    }
    if (!google) {
      try { const { createRequire } = await import('module'); const req = createRequire('/data/SiproGo/sadewa/package.json'); google = req('googleapis').google; } catch {}
    }
    if (!google) throw new Error('googleapis tidak tersedia. Pasang dependensi googleapis (npm i googleapis).');
    const clientId = process.env.GOOGLE_CLIENT_ID; const clientSecret = process.env.GOOGLE_CLIENT_SECRET; const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
    const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
    let auth: any = null;
    if (clientId && clientSecret && refreshToken) {
      const o = new google.auth.OAuth2(clientId, clientSecret); o.setCredentials({ refresh_token: refreshToken }); auth = o;
    }
    if (!auth && raw) {
      try {
        const creds = JSON.parse(raw); if (creds.private_key) creds.private_key = creds.private_key.replace(/\\n/g, '\n');
        const scopes = ['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/drive'];
        const a = google.auth.fromJSON(creds as any) as any;
        if (a && typeof a.createScopedRequired === 'function' && a.createScopedRequired() && typeof a.createScoped === 'function') auth = a.createScoped(scopes); else { if (a && !a.scopes) a.scopes = scopes; auth = a; }
      } catch {}
    }
    if (!auth) throw new Error('Kredensial Google tidak ditemukan (GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN atau GOOGLE_SERVICE_ACCOUNT_JSON).');
    return { drive: google.drive({ version: 'v3', auth }), sheets: google.sheets({ version: 'v4', auth }) };
  }

  async function ensureDriveFolder(drive: any, name: string, parentId?: string) {
    const safeName = name.replace(/'/g, "\\'");
    const q = [`name='${safeName}'`, `mimeType='application/vnd.google-apps.folder'`, 'trashed=false', parentId ? `'${parentId}' in parents` : null].filter(Boolean).join(' and ');
    try { const found = await drive.files.list({ q, fields: 'files(id,name)', spaces: 'drive', pageSize: 5, supportsAllDrives: true, includeItemsFromAllDrives: true }); const hit = (found.data.files||[])[0]; if (hit?.id) return { id: hit.id, name: hit.name, created: false }; } catch {}
    const created = await drive.files.create({ supportsAllDrives: true, requestBody: { name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }, fields: 'id,name,webViewLink' });
    // make link-readable best-effort
    try { await drive.permissions.create({ fileId: created.data.id, supportsAllDrives: true, requestBody: { role: 'reader', type: 'anyone' } }); } catch {}
    return { id: created.data.id, name: created.data.name, created: true, webViewLink: created.data.webViewLink };
  }

  app.post('/api/admin/categories/:id/provision', auth, superOnly, async (req, res) => {
    try {
      const db = getDb(); const catRef = db.collection('report_categories').doc(String(req.params.id));
      const snap = await catRef.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
      const cat = { id: snap.id, ...(snap.data() as any) };
      const cfg = { ...(cat.config || {}) };
      const force = Boolean((req.body || {}).force);
      const { drive, sheets } = await getGoogleClients();
      const result: any = { category: cat.name };

      // 1) Folder Drive per kategori (root). Coba di bawah global root bila ada; fallback ke root akun kredensial.
      const globalRoot = process.env.GOOGLE_DRIVE_FOLDER_ID || process.env.FOLDER_UTAMA_ID || '';
      if (!cfg.driveRootFolderId || force) {
        const folderName = `SADEWA - ${cat.name || cat.slug || 'KATEGORI'}`;
        let folder: any = null;
        if (globalRoot) { try { folder = await ensureDriveFolder(drive, folderName, globalRoot); folder.parent = 'global'; } catch (e:any) { folder = { _warn: e.message }; } }
        if (!folder?.id) { folder = await ensureDriveFolder(drive, folderName); folder.parent = 'account-root'; folder.note = folder._warn ? `Global root tidak dapat diakses (${folder._warn}); dibuat di root akun.` : 'Dibuat di root akun kredensial.'; }
        cfg.driveRootFolderId = folder.id; result.folder = folder;
      } else { result.folder = { id: cfg.driveRootFolderId, reused: true }; }

      // 2) Spreadsheet per kategori
      if (!cfg.spreadsheetId || force) {
        const title = `SADEWA - ${cat.name || cat.slug || 'Kategori'} - Laporan`;
        const created = await sheets.spreadsheets.create({ requestBody: { properties: { title } }, fields: 'spreadsheetId,spreadsheetUrl,properties' });
        cfg.spreadsheetId = created.data.spreadsheetId;
        result.spreadsheet = { id: created.data.spreadsheetId, url: created.data.spreadsheetUrl, title, created: true };
        // share spreadsheet best-effort (reader anyone? no - keep restricted; service account owner is enough for API; Apps Script deployer needs access - advise)
        result.spreadsheet.note = 'Spreadsheet ekspor (opsional) dibuat. Beri akses Editor bila perlu dibuka manual.';
      } else { result.spreadsheet = { id: cfg.spreadsheetId, reused: true }; }

      if (!cfg.driveFolder) cfg.driveFolder = (cat.name || cat.slug || 'KATEGORI').toUpperCase().replace(/\s+/g, '_');
      await catRef.set({ config: cfg, active: true, provisionedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      res.json({ success: true, message: `Kategori ${cat.name} diprovision & diaktifkan (Folder Drive + Spreadsheet ekspor opsional).`, config: cfg, result });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message || 'Gagal provisioning.' }); }
  });

  app.post('/api/admin/provision-all', auth, superOnly, async (req, res) => {
    try {
      const db = getDb(); const cats = (await db.collection('report_categories').orderBy('order').get()).docs;
      const results: any[] = [];
      for (const d of cats) {
        try {
          const catRef = db.collection('report_categories').doc(d.id);
          const cat = { id: d.id, ...(d.data() as any) }; const cfg = { ...(cat.config || {}) };
          const force = Boolean((req.body||{}).force);
          const { drive, sheets } = await getGoogleClients();
          const globalRoot = process.env.GOOGLE_DRIVE_FOLDER_ID || process.env.FOLDER_UTAMA_ID || '';
          if (!cfg.driveRootFolderId || force) {
            const folderName = `SADEWA - ${cat.name || cat.slug || 'KATEGORI'}`;
            let folder: any = null; if (globalRoot) { try { folder = await ensureDriveFolder(drive, folderName, globalRoot); } catch {} }
            if (!folder?.id) folder = await ensureDriveFolder(drive, folderName);
            cfg.driveRootFolderId = folder.id;
          }
          if (!cfg.spreadsheetId || force) {
            const title = `SADEWA - ${cat.name || cat.slug || 'Kategori'} - Laporan`;
            const created = await sheets.spreadsheets.create({ requestBody: { properties: { title } }, fields: 'spreadsheetId,spreadsheetUrl' });
            cfg.spreadsheetId = created.data.spreadsheetId;
          }
          if (!cfg.driveFolder) cfg.driveFolder = (cat.name || 'KATEGORI').toUpperCase().replace(/\s+/g, '_');
          await catRef.set({ config: cfg, active: true, provisionedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          results.push({ id: d.id, name: cat.name, spreadsheetId: cfg.spreadsheetId, driveRootFolderId: cfg.driveRootFolderId });
        } catch (e:any) { results.push({ id: d.id, name: (d.data() as any).name, error: e.message }); }
      }
      res.json({ success: true, message: 'Provisioning semua kategori selesai.', results });
    } catch (e:any) { res.status(500).json({ success: false, message: e.message }); }
  });

  // --- Dashboard (pemantauan) ---
  app.get('/api/admin/dashboard', auth, async (req: any, res) => {
    try {
      const db = getDb();
      const [catSnap, subSnap, repSnap, trashSnap] = await Promise.all([
        db.collection('report_categories').orderBy('order').get(),
        db.collection('report_subcategories').orderBy('order').get(),
        db.collection('sadewa_reports').orderBy('createdAt','desc').limit(500).get().catch(()=>null),
        db.collection('sadewa_reports').where('deleted','==',true).limit(500).get().catch(()=>null),
      ]);
      let cats = catSnap.docs.map(d=>({id:d.id, ...(d.data() as any)}));
      if (req.session.role !== 'superadmin') cats = cats.filter(c => (req.session.categoryScopes||[]).includes(c.id));
      const allowed = new Set(cats.map(c=>c.id));
      const subs = subSnap.docs.map(d=>({id:d.id, ...(d.data() as any)})).filter(s=>allowed.has(s.categoryId));
      let reports = repSnap ? repSnap.docs.map(d=>({id:d.id, ...(d.data() as any)})) : [];
      reports = reports.filter(r => r.deleted !== true && (req.session.role === 'superadmin' || allowed.has(r.categoryId)));
      const now = Date.now();
      const dayMs = 86400000;
      const today = reports.filter(r => (r.createdAt||0) > now - dayMs).length;
      const week = reports.filter(r => (r.createdAt||0) > now - 7*dayMs).length;
      const month = reports.filter(r => (r.createdAt||0) > now - 30*dayMs).length;
      const gps = reports.filter(r => Number.isFinite(Number(r.lat??r.latitude)) && Number.isFinite(Number(r.lng??r.longitude))).length;
      const trashCount = (trashSnap ? trashSnap.docs.map(d=>d.data()) : []).filter((r:any)=> req.session.role==='superadmin' || allowed.has(r.categoryId)).length;
      const byCategory = cats.map(c => ({ id:c.id, name:c.name, total: reports.filter(r=>r.categoryId===c.id).length }));
      const bySub = subs.map(s => ({ id:s.id, name:s.name, categoryId:s.categoryId, total: reports.filter(r=>r.subcategoryId===s.id).length }));
      const recent = reports.slice(0, 12).map(r => ({ id:r.id, reportId:r.reportId, categoryId:r.categoryId, subcategoryId:r.subcategoryId, lokasi:r.lokasi, pelapor:r.pelapor, waktuSubmit:r.waktuSubmit, status:r.status, jumlahFoto:r.jumlahFoto, hasGps: Number.isFinite(Number(r.lat??r.latitude)) }));
      const trend7 = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(now - (6 - i) * dayMs);
        const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        const label = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
        const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        const end = start + dayMs;
        const totalDay = reports.filter(r => { const t = Number(r.createdAt)||0; return t >= start && t < end; }).length;
        return { key, label, total: totalDay };
      });
      res.json({ success:true, stats:{ total:reports.length, today, week, month, gps, trash:trashCount, categories:cats.length, subcategories:subs.length, users: req.session.role==='superadmin' ? (await db.collection('admin_users').get()).size : undefined }, byCategory, bySub, trend7, recent, categories: cats, subcategories: subs, role: req.session.role });
    } catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  // --- Drive File Manager (API v3, bukan iframe) ---
  async function getDriveRoots(req:any) {
    const db = getDb();
    let cats = (await db.collection('report_categories').orderBy('order').get()).docs.map(d=>({id:d.id,...(d.data() as any)}));
    if (req.session.role !== 'superadmin') cats = cats.filter(c => (req.session.categoryScopes||[]).includes(c.id));
    const roots:any[] = [];
    const globalId = process.env.GOOGLE_DRIVE_FOLDER_ID || process.env.FOLDER_UTAMA_ID || '';
    if (globalId && req.session.role === 'superadmin') roots.push({ id: globalId, name: 'Root Proyek (Global)', type: 'global' });
    for (const c of cats) {
      if (c.config?.driveRootFolderId) roots.push({ id: c.config.driveRootFolderId, name: `Folder ${c.name}`, type: 'category', categoryId: c.id });
      else roots.push({ id: globalId || '', name: `Folder ${c.name} (global)`, type: 'category-global', categoryId: c.id, missing: !c.config?.driveRootFolderId });
    }
    return roots.filter(r=>r.id);
  }

  app.get('/api/admin/drive/roots', auth, async (req:any, res) => {
    try { const roots = await getDriveRoots(req); res.json({ success:true, roots }); }
    catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  app.get('/api/admin/drive/files', auth, async (req:any, res) => {
    try {
      const folderId = String(req.query.folderId||'');
      const trashed = String(req.query.trashed||'0') === '1';
      const pageToken = String(req.query.pageToken||'');
      const search = String(req.query.q||'').replace(/'/g, "\\'");
      if (!folderId) return res.status(400).json({ success:false, message:'folderId wajib.' });
      const { drive } = await getGoogleClients();
      const parts = [`'${folderId}' in parents`, `trashed = ${trashed}`];
      if (search) parts.push(`name contains '${search}'`);
      const r = await drive.files.list({
        q: parts.join(' and '),
        fields: 'nextPageToken, files(id,name,mimeType,size,createdTime,modifiedTime,webViewLink,webContentLink,iconLink,thumbnailLink,parents,trashed)',
        orderBy: 'folder,modifiedTime desc',
        pageSize: 100,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        ...(pageToken ? { pageToken } : {}),
      });
      // resolve folder name/breadcrumb hint
      let folderInfo:any = null;
      try { const fi = await drive.files.get({ fileId: folderId, fields:'id,name,parents,webViewLink', supportsAllDrives:true }); folderInfo = fi.data; } catch {}
      res.json({ success:true, files: r.data.files||[], nextPageToken: r.data.nextPageToken||null, folder: folderInfo });
    } catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  app.post('/api/admin/drive/upload', auth, async (req:any, res) => {
    try {
      const { folderId, fileName, mimeType, contentBase64 } = req.body || {};
      if (!folderId || !fileName || !contentBase64) return res.status(400).json({ success:false, message:'folderId, fileName, contentBase64 wajib.' });
      const { drive } = await getGoogleClients();
      const buf = Buffer.from(String(contentBase64).replace(/^data:[^;]+;base64,/,''), 'base64');
      if (buf.length > 18*1024*1024) return res.status(413).json({ success:false, message:'File terlalu besar (maks 18MB).' });
      const { Readable } = await import('stream');
      const created = await drive.files.create({
        supportsAllDrives: true,
        requestBody: { name: String(fileName), parents: [String(folderId)] },
        media: { mimeType: mimeType || 'application/octet-stream', body: Readable.from(buf) },
        fields: 'id,name,mimeType,size,webViewLink,webContentLink,createdTime',
      });
      res.json({ success:true, file: created.data, message:`File "${fileName}" diunggah.` });
    } catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  app.get('/api/admin/drive/download/:fileId', auth, async (req:any, res) => {
    try {
      const fileId = String(req.params.fileId);
      const { drive } = await getGoogleClients();
      const meta = await drive.files.get({ fileId, fields:'id,name,mimeType,size', supportsAllDrives:true });
      const isGoogle = String(meta.data.mimeType||'').startsWith('application/vnd.google-apps');
      if (isGoogle) {
        const exp = await drive.files.export({ fileId, mimeType: 'application/pdf' }, { responseType:'stream' });
        res.setHeader('Content-Type','application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(String(meta.data.name||'file')+'.pdf')}"`);
        (exp.data as any).pipe(res);
        return;
      }
      const dl = await drive.files.get({ fileId, alt:'media', supportsAllDrives:true }, { responseType:'stream' });
      if (meta.data.mimeType) res.setHeader('Content-Type', String(meta.data.mimeType));
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(meta.data.name||'download'))}`);
      (dl.data as any).pipe(res);
    } catch(e:any){ if (!res.headersSent) res.status(500).json({ success:false, message:e.message }); }
  });

  app.patch('/api/admin/drive/files/:fileId', auth, async (req:any, res) => {
    try {
      const fileId = String(req.params.fileId); const { name, trashed } = req.body || {};
      const { drive } = await getGoogleClients();
      const requestBody:any = {};
      if (typeof name === 'string' && name.trim()) requestBody.name = name.trim();
      if (typeof trashed === 'boolean') requestBody.trashed = trashed;
      if (!Object.keys(requestBody).length) return res.status(400).json({ success:false, message:'Tidak ada perubahan.' });
      const r = await drive.files.update({ fileId, supportsAllDrives:true, requestBody, fields:'id,name,trashed,mimeType,webViewLink' });
      res.json({ success:true, file: r.data });
    } catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  app.delete('/api/admin/drive/files/:fileId', auth, async (req:any, res) => {
    try {
      const fileId = String(req.params.fileId);
      const { drive } = await getGoogleClients();
      await drive.files.delete({ fileId, supportsAllDrives:true });
      res.json({ success:true, message:'File dihapus permanen.' });
    } catch(e:any){ res.status(500).json({ success:false, message:e.message }); }
  });

  // Pemetaan: PDF vektor server (alias agar kompatibel dengan client PETA). Butuh auth (CPU-intensive).
  app.post('/api/export-pdf', auth, (req, res) => void handleExportPdf(req, res));
  app.post('/api/pemetaan/export-pdf', auth, (req, res) => void handleExportPdf(req, res));

  // --- Pemetaan (kerawanan wilayah): kategori & skor di Firestore (bukan IDB) ---
  // Koleksi: pemetaan_categories, pemetaan_scores (doc id = `${categoryId}__${regionId}`)
  // Cache memori (hemat baca Firestore; invalidasi saat mutasi). Aman di serverless (per-instance).
  let _pmCatCache: { at: number; data: any } | null = null;
  const _pmScoreCache = new Map<string, { at: number; data: any }>();
  const PM_TTL = 30_000;
  const pmInvalidate = (scoresToo = true, catId?: string) => { _pmCatCache = null; if (scoresToo) { if (catId) _pmScoreCache.delete(catId); else _pmScoreCache.clear(); } };

  app.get('/api/admin/pemetaan/categories', auth, async (_req: any, res) => {
    try {
      if (_pmCatCache && Date.now() - _pmCatCache.at < PM_TTL) return res.json(_pmCatCache.data);
      const db = getDb();
      const s = await db.collection('pemetaan_categories').orderBy('createdAt', 'asc').get().catch(async () => {
        return db.collection('pemetaan_categories').get();
      });
      const categories = s.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
      const payload = { success: true, categories };
      _pmCatCache = { at: Date.now(), data: payload };
      res.json(payload);
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.post('/api/admin/pemetaan/categories', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const b = req.body || {};
      const id = String(b.id || '').trim();
      const doc = {
        name: String(b.name || 'Kategori').slice(0, 120),
        description: String(b.description || '').slice(0, 500),
        palette: Array.isArray(b.palette) && b.palette.length === 5 ? b.palette : ['#fef3c7','#fde68a','#f59e0b','#ea580c','#b91c1c'],
        bands: Array.isArray(b.bands) && b.bands.length === 5 ? b.bands : ['Sangat Rendah','Rendah','Sedang','Tinggi','Sangat Tinggi'],
        icon: String(b.icon || 'flame'),
        noDataColor: String(b.noDataColor || '#e2e8f0'),
        createdAt: b.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: req.session?.username || null,
      };
      pmInvalidate(false);
      if (id) {
        await db.collection('pemetaan_categories').doc(id).set(doc, { merge: true });
        res.json({ success: true, category: { id, ...doc } });
      } else {
        const ref = await db.collection('pemetaan_categories').add(doc);
        res.json({ success: true, category: { id: ref.id, ...doc } });
      }
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.put('/api/admin/pemetaan/categories/:id', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const id = String(req.params.id); const b = req.body || {};
      const patch: any = { updatedAt: new Date().toISOString() };
      for (const k of ['name','description','palette','bands','icon','noDataColor']) if (k in b) patch[k] = b[k];
      if (patch.name) patch.name = String(patch.name).slice(0, 120);
      await db.collection('pemetaan_categories').doc(id).set(patch, { merge: true });
      const snap = await db.collection('pemetaan_categories').doc(id).get();
      pmInvalidate(false);
      res.json({ success: true, category: { id, ...(snap.data() as any) } });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.delete('/api/admin/pemetaan/categories/:id', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const id = String(req.params.id);
      await db.collection('pemetaan_categories').doc(id).delete();
      // hapus skor kategori ini
      const scores = await db.collection('pemetaan_scores').where('categoryId', '==', id).get();
      const batch = db.batch(); scores.docs.forEach(d => batch.delete(d.ref));
      if (scores.size) await batch.commit();
      pmInvalidate(true, id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.get('/api/admin/pemetaan/scores', auth, async (req: any, res) => {
    try {
      const categoryId = String(req.query.categoryId || '');
      const ck = categoryId || '__all__';
      const hit = _pmScoreCache.get(ck);
      if (hit && Date.now() - hit.at < PM_TTL) return res.json(hit.data);
      const db = getDb();
      let q: any = db.collection('pemetaan_scores');
      if (categoryId) q = q.where('categoryId', '==', categoryId);
      const s = await q.get();
      const scores: Record<string, any> = {};
      s.docs.forEach((d: any) => { const v = d.data() as any; const key = `${v.categoryId}::${v.regionId}`; scores[key] = { regionId: v.regionId, categoryId: v.categoryId, score: v.score, note: v.note || '', updatedAt: v.updatedAt || '' }; });
      const payload = { success: true, scores };
      _pmScoreCache.set(ck, { at: Date.now(), data: payload });
      res.json(payload);
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.put('/api/admin/pemetaan/scores', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const b = req.body || {};
      const upserts: any[] = Array.isArray(b.upserts) ? b.upserts : (b.record ? [b.record] : []);
      const deletes: any[] = Array.isArray(b.deletes) ? b.deletes : [];
      const batch = db.batch();
      for (const r of upserts) {
        if (!r?.categoryId || !r?.regionId || !r?.score) continue;
        const docId = `${r.categoryId}__${r.regionId}`;
        batch.set(db.collection('pemetaan_scores').doc(docId), { categoryId: r.categoryId, regionId: r.regionId, score: r.score, note: String(r.note || ''), updatedAt: new Date().toISOString(), updatedBy: req.session?.username || null }, { merge: true });
      }
      for (const r of deletes) {
        if (!r?.categoryId || !r?.regionId) continue;
        batch.delete(db.collection('pemetaan_scores').doc(`${r.categoryId}__${r.regionId}`));
      }
      if (upserts.length || deletes.length) await batch.commit();
      pmInvalidate(true);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  app.delete('/api/admin/pemetaan/scores', auth, superOnly, async (req: any, res) => {
    try {
      const db = getDb(); const categoryId = String((req.query.categoryId || (req.body && req.body.categoryId) || ''));
      if (!categoryId) return res.status(400).json({ success: false, message: 'categoryId wajib.' });
      const s = await db.collection('pemetaan_scores').where('categoryId', '==', categoryId).get();
      const batch = db.batch(); s.docs.forEach(d => batch.delete(d.ref));
      if (s.size) await batch.commit();
      pmInvalidate(true, categoryId);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message }); }
  });

  /* Kapasitas Drive & Firestore (hanya superadmin) */
  app.get('/api/admin/system-usage', auth, superOnly, async (_req: any, res) => {
    const result: any = {
      firestore: null,
      drive: null,
      timestamp: new Date().toISOString(),
    };

    const withTimeout = async <T>(p: Promise<T>, ms: number, label: string): Promise<T> => {
      let t: any;
      try {
        return await Promise.race([
          p,
          new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${label} timeout`)), ms); }),
        ]);
      } finally {
        clearTimeout(t);
      }
    };

    const firestoreTask = (async () => {
      const db = getDb();
      const [reportsSnap, categoriesSnap, subsSnap, usersSnap, sessionsSnap, pemetaanSnap, scoresSnap] = await Promise.all([
        db.collection('sadewa_reports').count().get(),
        db.collection('report_categories').count().get(),
        db.collection('report_subcategories').count().get(),
        db.collection('admin_users').count().get(),
        db.collection('admin_sessions').count().get(),
        db.collection('pemetaan_categories').count().get(),
        db.collection('pemetaan_scores').count().get(),
      ]);
      result.firestore = {
        collections: {
          sadewa_reports: reportsSnap.data().count,
          report_categories: categoriesSnap.data().count,
          report_subcategories: subsSnap.data().count,
          admin_users: usersSnap.data().count,
          admin_sessions: sessionsSnap.data().count,
          pemetaan_categories: pemetaanSnap.data().count,
          pemetaan_scores: scoresSnap.data().count,
        },
        totalDocs: reportsSnap.data().count + categoriesSnap.data().count + subsSnap.data().count + usersSnap.data().count + pemetaanSnap.data().count + scoresSnap.data().count,
        note: 'Firestore Spark plan: gratis hingga 1 GB storage. Estimasi dokumen ditampilkan.',
        plan: process.env.FIREBASE_PLAN || 'Spark (Free)',
      };
    })().catch((e: any) => {
      result.firestore = { error: e?.message || 'Gagal membaca statistik Firestore.' };
    });

    const driveTask = (async () => {
      await withDriveFallback(async (drive) => {
        const about = await (drive as any).about.get({ fields: 'storageQuota,user' } as any);
        const q = about.data?.storageQuota;
        if (q) {
          const used = Number(q.usage || 0);
          const total = Number(q.limit || 0);
          result.drive = {
            usedBytes: used,
            totalBytes: total,
            usedMb: +(used / 1024 / 1024).toFixed(2),
            usedGb: +(used / 1024 / 1024 / 1024).toFixed(3),
            totalGb: total ? +(total / 1024 / 1024 / 1024).toFixed(2) : null,
            percentUsed: total ? +((used / total) * 100).toFixed(1) : null,
            userEmail: about.data?.user?.emailAddress || null,
            note: total ? undefined : 'Google Workspace (unlimited) atau Drive shared.',
          };
        } else {
          result.drive = { note: 'Quota tidak tersedia dari Drive API.' };
        }
      });
    })().catch((e: any) => {
      result.drive = { error: e?.message || 'Drive tidak terhubung atau quota tidak tersedia.' };
    });

    try {
      await withTimeout(Promise.allSettled([firestoreTask, driveTask]), 10000, 'system-usage');
    } catch (e: any) {
      if (!result.firestore) result.firestore = { error: 'Timeout membaca Firestore.' };
      if (!result.drive) result.drive = { error: 'Timeout membaca Drive.' };
      result.warning = e?.message || 'Sebagian data timeout.';
    }
    res.json({ success: true, ...result });
  });

  if (!isVercel) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
      app.use(vite.middlewares);
    } else {
      const dist = path.resolve(process.cwd(), 'dist/client');
      app.use(express.static(dist));
      app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    }
  }

  app.use('/api', (_req, res) => { if (!res.headersSent) res.status(404).json({ success: false, message: 'Endpoint API tidak ditemukan.' }); });
  app.use((err: any, _req: any, res: any, _next: any) => {
    console.error('[api] unhandled:', err?.message || err);
    if (res.headersSent) return;
    const msg = safeMsg(err);
    const status = Number(err?.status || err?.statusCode) || 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ success: false, message: msg || 'Terjadi kesalahan pada server.' });
  });

  return app;
}

export function getApp() {
  if (!_appPromise) _appPromise = createApp();
  return _appPromise;
}

// Vercel serverless handler (Node)
export default async function handler(req: any, res: any) {
  const app = await getApp();
  return app(req, res);
}

// Standalone (local / self-hosted)
const isDirect = typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;
if (!process.env.VERCEL && (isDirect || process.env.NODE_ENV === 'production' || process.argv[1]?.includes('server'))) {
  getApp().then(app => {
      const port = Number(process.env.PORT || 3010);
      app.listen(port, () => console.log(`SADEWA Admin running on :${port}`));
  }).catch(e => { console.error(e); process.exit(1); });
}
