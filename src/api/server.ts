import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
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
} from './driveRoutes';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { FieldValue } from 'firebase-admin/firestore';
import { handleExportPdf } from './exportPdf';
import { handleDraftAction, listDrafts } from '../engine/server/drafts';
import { resolveSubcategory } from '../engine/server/dynamicConfig';
import { getFirestore as getDb } from '../engine/server/firebase';
import { getMainFolderId, withDriveFallback, withSheetsFallback } from '../engine/server/googleAuth';
import { ApiError, checkRateLimit, ok, route, str } from '../engine/server/http';
import { prepareSubmission, submitReport, uploadPhoto } from '../engine/server/submitCore';
import { registerReportRoutes } from './reports';

// Env lokal: .env admin, lalu .env SADEWA di folder sebelah. Di Vercel env sudah tersedia.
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
for (const p of ['.env', '../laporsadewa/.env']) loadEnvFile(path.resolve(process.cwd(), p));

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
  const FIELD_TYPES = ['text','time','date','datetime','number','multiline','location','photo','file','select','radio','checklist','table'];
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
      if (['select','radio','checklist','table'].includes(type) && options.length) field.options = options;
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
  function canAccessCategory(req: any, categoryId: string) {
    if (!categoryId) return req.session?.role === 'superadmin';
    return req.session?.role === 'superadmin' || (req.session?.categoryScopes || []).includes(categoryId);
  }

  app.post('/api/admin/sadewa', auth, async (req: any, res) => {
    const { status, body } = await route(async () => {
      const { action, data = {} } = req.body || {};
      // Admin ber-scope hanya boleh mengirim ke kategori Firestore miliknya.
      const { subcategory } = await resolveSubcategory(str(data?.kategori, 120));
      if (!canAccessCategory(req, subcategory.categoryId)) throw new ApiError('Akses ke subkategori ini ditolak.', 403, 'forbidden');
      switch (action) {
        case 'generateReportId': checkRateLimit(req, 'sadewa:id', 30, 60_000); return ok(await prepareSubmission(data));
        case 'uploadFoto': checkRateLimit(req, 'sadewa:upload', 90, 60_000); return ok(await uploadPhoto(data));
        case 'submitLaporan': checkRateLimit(req, 'sadewa:submit', 20, 60_000); return ok(await submitReport(data));
        default: throw new ApiError(`Aksi tidak dikenal: ${str(action, 30) || '(kosong)'}`, 400, 'unknown_action');
      }
    });
    res.status(status).json(body);
  });
  app.get('/api/admin/drafts', auth, async (req, res) => {
    const { status, body } = await route(async () => {
      checkRateLimit(req, 'drafts:get', 60, 60_000);
      return ok({ drafts: await listDrafts(str(req.query.scope, 40) || 'sadewa') });
    });
    res.status(status).json(body);
  });
  app.post('/api/admin/drafts', auth, async (req, res) => {
    const { status, body } = await route(async () => {
      checkRateLimit(req, 'drafts:post', 120, 60_000);
      return ok(await handleDraftAction(req.body || {}));
    });
    res.status(status).json(body);
  });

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

  registerReportRoutes(app, auth, superOnly);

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

  async function ensureDriveFolder(name: string, parentId: string): Promise<{ id: string; name: string; created: boolean }> {
    return withDriveFallback(async drive => {
      const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const found = await drive.files.list({
        q: `name='${escaped}' and mimeType='application/vnd.google-apps.folder' and trashed=false and '${parentId}' in parents`,
        fields: 'files(id)', spaces: 'drive', pageSize: 1, supportsAllDrives: true, includeItemsFromAllDrives: true,
      });
      const hit = found.data.files?.[0]?.id;
      if (hit) return { id: hit, name, created: false };
      const created = await drive.files.create({ supportsAllDrives: true, requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }, fields: 'id,permissionIds' });
      const id = String(created.data.id);
      if (!created.data.permissionIds?.includes('anyoneWithLink')) {
        await drive.permissions.create({ fileId: id, supportsAllDrives: true, requestBody: { role: 'reader', type: 'anyone' } }).catch(() => undefined);
      }
      return { id, name, created: true };
    });
  }

  app.post('/api/admin/categories/:id/provision', auth, superOnly, async (req, res) => {
    try {
      const db = getDb(); const catRef = db.collection('report_categories').doc(String(req.params.id));
      const snap = await catRef.get(); if (!snap.exists) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
      const cat = { id: snap.id, ...(snap.data() as any) };
      const cfg = { ...(cat.config || {}) };
      const force = Boolean((req.body || {}).force);
      const label = cat.name || cat.slug || 'KATEGORI';
      const result: any = { category: cat.name };

      // 1) Folder Drive kategori, di dalam folder utama.
      if (!cfg.driveRootFolderId || force) {
        const folder = await ensureDriveFolder(`SADEWA - ${label}`, getMainFolderId());
        cfg.driveRootFolderId = folder.id; result.folder = folder;
      } else { result.folder = { id: cfg.driveRootFolderId, reused: true }; }

      // 2) Spreadsheet khusus kategori bersifat opsional. Service account tanpa kuota tidak dapat
      //    membuat file; laporan tetap masuk ke Spreadsheet utama.
      if (!cfg.spreadsheetId || force) {
        try {
          const title = `SADEWA - ${label} - Laporan`;
          const created = await withSheetsFallback(sheets => sheets.spreadsheets.create({ requestBody: { properties: { title } }, fields: 'spreadsheetId,spreadsheetUrl' }));
          cfg.spreadsheetId = created.data.spreadsheetId;
          result.spreadsheet = { id: created.data.spreadsheetId, url: created.data.spreadsheetUrl, title, created: true };
        } catch (e) {
          console.warn('[provision] spreadsheet khusus tidak dibuat:', safeMsg(e));
          result.spreadsheet = { shared: true, note: 'Laporan kategori ini memakai Spreadsheet utama.' };
        }
      } else { result.spreadsheet = { id: cfg.spreadsheetId, reused: true }; }

      if (!cfg.driveFolder) cfg.driveFolder = (cat.name || cat.slug || 'KATEGORI').toUpperCase().replace(/\s+/g, '_');
      await catRef.set({ config: cfg, active: true, provisionedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      res.json({ success: true, message: `Kategori ${cat.name} siap: folder Drive ${result.folder.reused ? 'sudah ada' : 'disiapkan'}, ${result.spreadsheet.shared ? 'laporan masuk ke Spreadsheet utama' : 'Spreadsheet kategori tersedia'}.`, config: cfg, result });
    } catch (e: any) { res.status(500).json({ success: false, message: e.message || 'Gagal provisioning.' }); }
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
