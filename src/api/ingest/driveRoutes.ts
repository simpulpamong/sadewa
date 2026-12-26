import type { Request, Response } from 'express';
import { Readable } from 'stream';
import { google } from 'googleapis';
import { getMainFolderId, getOAuthClient, withDriveFallback } from './googleAuth';
import { getFirestore } from './firebase';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // keep under global 4mb JSON body limit after base64 overhead
const LIST_FIELDS = 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,webViewLink,webContentLink,iconLink,thumbnailLink,trashed,owners(displayName,emailAddress),lastModifyingUser(displayName,emailAddress))';

function ok(res: Response, data: Record<string, unknown> = {}) {
  return res.json({ success: true, ...data });
}
function bad(res: Response, status: number, message: string) {
  return res.status(status).json({ success: false, message });
}
function str(v: unknown, max = 500) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function safeName(name: string) {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}
function escapeQ(s: string) { return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

function toFile(f: any) {
  const mimeType = String(f?.mimeType || '');
  return {
    id: String(f?.id || ''),
    name: String(f?.name || ''),
    mimeType,
    isFolder: mimeType === FOLDER_MIME,
    size: f?.size != null ? Number(f.size) : 0,
    createdTime: f?.createdTime || null,
    modifiedTime: f?.modifiedTime || null,
    parents: Array.isArray(f?.parents) ? f.parents : [],
    webViewLink: f?.webViewLink || '',
    webContentLink: f?.webContentLink || '',
    iconLink: f?.iconLink || '',
    thumbnailLink: f?.thumbnailLink || '',
    trashed: Boolean(f?.trashed),
    owner: f?.owners?.[0]?.displayName || f?.owners?.[0]?.emailAddress || '',
    modifiedBy: f?.lastModifyingUser?.displayName || f?.lastModifyingUser?.emailAddress || '',
  };
}

async function getFileMeta(fileId: string, fields = LIST_FIELDS.replace('nextPageToken,files(', '').replace(/\)$/, '')) {
  return withDriveFallback(async (drive) => {
    const r = await drive.files.get({ fileId, fields, supportsAllDrives: true } as any);
    return r.data as any;
  });
}

async function resolveDriveScope(req: any): Promise<{ rootId: string; scoped: boolean; label?: string }> {
  const globalRoot = (() => { try { return getMainFolderId(); } catch { return ''; } })();
  const session = req?.session;
  if (!session || session.role === 'superadmin') return { rootId: globalRoot, scoped: false };
  const scopes: string[] = Array.isArray(session.categoryScopes) ? session.categoryScopes.filter(Boolean) : [];
  if (scopes.length !== 1) return { rootId: globalRoot, scoped: false };
  try {
    const db = getFirestore();
    const snap = await db.collection('report_categories').doc(String(scopes[0])).get();
    if (!snap.exists) return { rootId: globalRoot, scoped: false };
    const cat = snap.data() as any;
    const driveRootFolderId = str(cat?.config?.driveRootFolderId, 200);
    const name = str(cat?.name, 120);
    if (driveRootFolderId) return { rootId: driveRootFolderId, scoped: true, label: name || 'Folder Kategori' };
    return { rootId: globalRoot, scoped: false, label: name };
  } catch {
    return { rootId: globalRoot, scoped: false };
  }
}

async function assertWithinRoot(fileId: string, rootId: string): Promise<boolean> {
  if (!rootId) return true;
  let current = fileId;
  const seen = new Set<string>();
  for (let i = 0; i < 20 && current; i++) {
    if (current === rootId) return true;
    if (seen.has(current)) break;
    seen.add(current);
    try {
      const meta = await getFileMeta(current, 'id,parents');
      const parent = Array.isArray(meta.parents) ? String(meta.parents[0] || '') : '';
      if (!parent) return false;
      current = parent;
    } catch {
      return false;
    }
  }
  return false;
}

export async function handleDriveConfig(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const rootId = scope.rootId || '';
    const configured = Boolean(rootId);
    let root: any = null;
    if (configured) {
      try {
        root = toFile(await getFileMeta(rootId, 'id,name,mimeType,parents,webViewLink,iconLink,modifiedTime,createdTime'));
      } catch {
        root = { id: rootId, name: scope.label || 'Folder Drive', isFolder: true };
      }
    }
    return ok(res, { configured, rootId, root, scoped: scope.scoped, scopeLabel: scope.label || '' });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memuat konfigurasi Drive.');
  }
}

export async function handleDriveList(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const rawParent = str(req.query.parentId, 200);
    const q = str(req.query.q, 200);
    const pageToken = str(req.query.pageToken, 500);
    const trashed = String(req.query.trashed || '') === '1';
    const onlyFolders = String(req.query.onlyFolders || '') === '1';
    const global = String(req.query.global || '') === '1'; // search across all (within root context best-effort)
    const fallbackRoot = scope.rootId || getMainFolderId();
    const parentId = rawParent || ((trashed && global) ? '' : fallbackRoot);

    if (scope.scoped && scope.rootId && !trashed) {
      const target = parentId || scope.rootId;
      const allowed = target === scope.rootId || await assertWithinRoot(target, scope.rootId);
      if (!allowed) return bad(res, 403, 'Akses folder di luar scope kategori.');
    }

    const parts: string[] = [];
    if (trashed) {
      parts.push('trashed = true');
      // show all trashed; if parentId given and not global, scope to it
      if (!global && parentId) parts.push(`'${escapeQ(parentId)}' in parents`);
    } else {
      parts.push('trashed = false');
      if (q && global) {
        // global name search (not limited to parent) - useful
        parts.push(`name contains '${escapeQ(q)}'`);
      } else {
        parts.push(`'${escapeQ(parentId)}' in parents`);
        if (q) parts.push(`name contains '${escapeQ(q)}'`);
      }
    }
    if (onlyFolders) parts.push(`mimeType = '${FOLDER_MIME}'`);

    const query = parts.join(' and ');
    const result = await withDriveFallback(async (drive) =>
      drive.files.list({
        q: query,
        fields: LIST_FIELDS,
        spaces: 'drive',
        pageSize: 100,
        pageToken: pageToken || undefined,
        orderBy: trashed ? 'modifiedTime desc' : 'folder,name_natural asc',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      } as any),
    );

    const files = (result.data.files || []).map(toFile);
    // sort: folders first then by name (for stable UX when API order varies)
    files.sort((a: any, b: any) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      if (trashed) return String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || ''));
      return a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' });
    });

    // breadcrumb
    let breadcrumb: Array<{ id: string; name: string }> = [];
    if (!trashed) {
      const rootId = scope.rootId || (() => { try { return getMainFolderId(); } catch { return ''; } })();
      breadcrumb = await buildBreadcrumb(parentId, rootId);
    }

    return ok(res, {
      files,
      nextPageToken: result.data.nextPageToken || null,
      parentId,
      breadcrumb,
    });
  } catch (e: any) {
    console.error('[drive/list]', e?.message || e);
    return bad(res, 500, e?.message || 'Gagal memuat daftar file Drive.');
  }
}

async function buildBreadcrumb(folderId: string, rootId: string): Promise<Array<{ id: string; name: string }>> {
  const out: Array<{ id: string; name: string }> = [];
  let current = folderId;
  const seen = new Set<string>();
  for (let i = 0; i < 12 && current; i++) {
    if (seen.has(current)) break;
    seen.add(current);
    try {
      const meta = await getFileMeta(current, 'id,name,parents');
      out.push({ id: String(meta.id || current), name: String(meta.name || current) });
      if (rootId && current === rootId) break;
      const parent = Array.isArray(meta.parents) ? String(meta.parents[0] || '') : '';
      if (!parent) break;
      // stop climbing above root if we started at/under root
      if (rootId && current === rootId) break;
      current = parent;
    } catch {
      if (out.length === 0) out.push({ id: current, name: current === rootId ? 'Root Sadewa' : 'Folder' });
      break;
    }
  }
  out.reverse();
  // If root is known but not in chain (navigated outside), prepend root as anchor
  if (rootId && !out.find(x => x.id === rootId)) {
    // keep as-is; user may have navigated elsewhere
  }
  return out;
}

export async function handleDriveGet(req: Request, res: Response) {
  try {
    const id = str(req.params.id, 200);
    const scope = await resolveDriveScope(req as any);
    if (scope.scoped && scope.rootId) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    if (!id) return bad(res, 400, 'ID file tidak valid.');
    const meta = await getFileMeta(id, 'id,name,mimeType,size,createdTime,modifiedTime,parents,webViewLink,webContentLink,iconLink,thumbnailLink,trashed,owners(displayName,emailAddress),lastModifyingUser(displayName,emailAddress),md5Checksum,description');
    return ok(res, { file: toFile(meta) });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memuat detail file.');
  }
}

export async function handleDriveDownload(req: Request, res: Response) {
  try {
    const id = str(req.params.id, 200);
    const scope = await resolveDriveScope(req as any);
    if (scope.scoped && scope.rootId) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    if (!id) return bad(res, 400, 'ID file tidak valid.');
    const meta = await getFileMeta(id, 'id,name,mimeType,size,trashed');
    if (!meta?.id) return bad(res, 404, 'File tidak ditemukan.');
    const mimeType = String(meta.mimeType || 'application/octet-stream');
    const name = safeName(String(meta.name || 'file')) || 'file';
    const isGoogleDoc = mimeType.startsWith('application/vnd.google-apps.');

    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}${isGoogleDoc ? '.pdf' : ''}`);

    await withDriveFallback(async (drive) => {
      if (isGoogleDoc) {
        const r = await drive.files.export({ fileId: id, mimeType: 'application/pdf' }, { responseType: 'stream' } as any);
        res.setHeader('Content-Type', 'application/pdf');
        await pipeStream(r.data as any, res);
        return;
      }
      const r = await drive.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' } as any);
      res.setHeader('Content-Type', mimeType);
      if (meta.size) res.setHeader('Content-Length', String(meta.size));
      await pipeStream(r.data as any, res);
    });
  } catch (e: any) {
    console.error('[drive/download]', e?.message || e);
    if (!res.headersSent) return bad(res, 500, e?.message || 'Gagal mengunduh file.');
    try { res.end(); } catch {}
  }
}

function pipeStream(stream: any, res: Response) {
  return new Promise<void>((resolve, reject) => {
    stream.on('error', reject);
    res.on('close', resolve);
    res.on('finish', resolve);
    stream.pipe(res);
  });
}

export async function handleDrivePreview(req: Request, res: Response) {
  try {
    const id = str(req.params.id, 200);
    const scope = await resolveDriveScope(req as any);
    if (scope.scoped && scope.rootId) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    if (!id) return bad(res, 400, 'ID file tidak valid.');
    const meta = await getFileMeta(id, 'id,name,mimeType,size');
    if (!meta?.id) return bad(res, 404, 'File tidak ditemukan.');
    const mimeType = String(meta.mimeType || 'application/octet-stream');
    const name = safeName(String(meta.name || 'file')) || 'file';
    const isGoogleDoc = mimeType.startsWith('application/vnd.google-apps.');

    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}${isGoogleDoc ? '.pdf' : ''}`);
    res.setHeader('Cache-Control', 'private, max-age=300');

    await withDriveFallback(async (drive) => {
      if (isGoogleDoc) {
        const r = await drive.files.export({ fileId: id, mimeType: 'application/pdf' }, { responseType: 'stream' } as any);
        res.setHeader('Content-Type', 'application/pdf');
        await pipeStream(r.data as any, res);
        return;
      }
      const r = await drive.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' } as any);
      res.setHeader('Content-Type', mimeType);
      await pipeStream(r.data as any, res);
    });
  } catch (e: any) {
    console.error('[drive/preview]', e?.message || e);
    if (!res.headersSent) return bad(res, 500, e?.message || 'Gagal memuat pratinjau.');
    try { res.end(); } catch {}
  }
}

export async function handleDriveCreateFolder(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const parentId = str(req.body?.parentId, 200) || scope.rootId || getMainFolderId();
    if (scope.scoped && scope.rootId) {
      const allowed = parentId === scope.rootId || await assertWithinRoot(parentId, scope.rootId);
      if (!allowed) return bad(res, 403, 'Akses folder di luar scope kategori.');
    }
    const name = safeName(str(req.body?.name, 200));
    if (!name) return bad(res, 400, 'Nama folder wajib diisi.');
    const folder = await withDriveFallback(async (drive) =>
      drive.files.create({
        supportsAllDrives: true,
        requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
        fields: 'id,name,mimeType,parents,webViewLink,createdTime,modifiedTime',
      } as any),
    );
    return ok(res, { folder: toFile(folder.data) });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal membuat folder.');
  }
}

export async function handleDriveRename(req: Request, res: Response) {
  try {
    const id = str(req.params.id, 200);
    const scope = await resolveDriveScope(req as any);
    if (scope.scoped && scope.rootId) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    const name = safeName(str(req.body?.name, 200));
    if (!id || !name) return bad(res, 400, 'ID dan nama baru wajib diisi.');
    const r = await withDriveFallback(async (drive) =>
      drive.files.update({
        fileId: id,
        supportsAllDrives: true,
        requestBody: { name },
        fields: 'id,name,mimeType,parents,modifiedTime',
      } as any),
    );
    return ok(res, { file: toFile(r.data) });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal mengganti nama.');
  }
}

export async function handleDriveMove(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const id = str(req.params.id, 200);
    const newParentId = str(req.body?.parentId, 200);
    if (!id || !newParentId) return bad(res, 400, 'ID file dan folder tujuan wajib diisi.');
    if (scope.scoped && scope.rootId) {
      const allowedDest = newParentId === scope.rootId || await assertWithinRoot(newParentId, scope.rootId);
      const allowedItem = await assertWithinRoot(id, scope.rootId);
      if (!allowedDest || !allowedItem) return bad(res, 403, 'Akses folder di luar scope kategori.');
    }
    const meta = await getFileMeta(id, 'id,parents,name,mimeType');
    const prevParents = Array.isArray(meta.parents) ? meta.parents.join(',') : '';
    const r = await withDriveFallback(async (drive) =>
      drive.files.update({
        fileId: id,
        supportsAllDrives: true,
        addParents: newParentId,
        removeParents: prevParents || undefined,
        fields: 'id,name,mimeType,parents,modifiedTime',
      } as any),
    );
    return ok(res, { file: toFile(r.data) });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memindahkan file.');
  }
}

export async function handleDriveTrash(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map((x: any) => str(x, 200)).filter(Boolean) : [];
    if (!ids.length) return bad(res, 400, 'Tidak ada file yang dipilih.');
    if (scope.scoped && scope.rootId) {
      for (const id of ids) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    }
    let okCount = 0; let fail = 0;
    await withDriveFallback(async (drive) => {
      for (const id of ids) {
        try {
          await drive.files.update({ fileId: id, supportsAllDrives: true, requestBody: { trashed: true } } as any);
          okCount++;
        } catch { fail++; }
      }
    });
    return ok(res, { moved: okCount, failed: fail });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memindahkan ke sampah.');
  }
}

export async function handleDriveRestore(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map((x: any) => str(x, 200)).filter(Boolean) : [];
    if (!ids.length) return bad(res, 400, 'Tidak ada file yang dipilih.');
    if (scope.scoped && scope.rootId) {
      for (const id of ids) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    }
    let okCount = 0; let fail = 0;
    await withDriveFallback(async (drive) => {
      for (const id of ids) {
        try {
          await drive.files.update({ fileId: id, supportsAllDrives: true, requestBody: { trashed: false } } as any);
          okCount++;
        } catch { fail++; }
      }
    });
    return ok(res, { restored: okCount, failed: fail });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memulihkan file.');
  }
}

export async function handleDriveDeletePermanent(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map((x: any) => str(x, 200)).filter(Boolean) : [];
    if (!ids.length) return bad(res, 400, 'Tidak ada file yang dipilih.');
    if (scope.scoped && scope.rootId) {
      for (const id of ids) { const allowed = await assertWithinRoot(id, scope.rootId); if (!allowed) return bad(res, 403, 'Akses file di luar scope kategori.'); }
    }
    let okCount = 0; let fail = 0;
    await withDriveFallback(async (drive) => {
      for (const id of ids) {
        try {
          await drive.files.delete({ fileId: id, supportsAllDrives: true } as any);
          okCount++;
        } catch { fail++; }
      }
    });
    return ok(res, { deleted: okCount, failed: fail });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal menghapus permanen.');
  }
}

function parseDataUrl(dataUrl: string): { mime: string; buffer: Buffer } | null {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  const mime = m[1].slice(0, 120);
  try {
    const buffer = Buffer.from(m[2], 'base64');
    if (!buffer.length) return null;
    return { mime, buffer };
  } catch { return null; }
}

export async function handleDriveUpload(req: Request, res: Response) {
  try {
    const scope = await resolveDriveScope(req as any);
    const parentId = str(req.body?.parentId, 200) || scope.rootId || getMainFolderId();
    if (scope.scoped && scope.rootId) {
      const allowed = parentId === scope.rootId || await assertWithinRoot(parentId, scope.rootId);
      if (!allowed) return bad(res, 403, 'Akses folder di luar scope kategori.');
    }
    const name = safeName(str(req.body?.name, 200)) || `upload-${Date.now()}`;
    const dataUrl = str(req.body?.dataUrl, 6_000_000);
    if (!dataUrl) return bad(res, 400, 'Data file wajib diisi.');
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) return bad(res, 400, 'Format data file tidak valid.');
    if (parsed.buffer.length > MAX_UPLOAD_BYTES) {
      return bad(res, 413, `Ukuran file terlalu besar (maks ${Math.floor(MAX_UPLOAD_BYTES / 1024 / 1024)}MB).`);
    }

    const file = await withDriveFallback(async (drive) =>
      drive.files.create({
        supportsAllDrives: true,
        requestBody: { name, parents: [parentId] },
        media: { mimeType: parsed.mime, body: Readable.from(parsed.buffer) },
        fields: 'id,name,mimeType,size,createdTime,modifiedTime,parents,webViewLink,webContentLink,iconLink,thumbnailLink',
      } as any),
    );
    return ok(res, { file: toFile(file.data) });
  } catch (e: any) {
    console.error('[drive/upload]', e?.message || e);
    return bad(res, 500, e?.message || 'Gagal mengunggah file.');
  }
}

export async function handleDriveStorage(_req: Request, res: Response) {
  try {
    let quota: any = {};
    let quotaAvailable = false;

    const readQuota = async (drive: any) => {
      const about = await drive.about.get({
        fields: 'storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
      } as any);
      return (about.data as any)?.storageQuota || {};
    };
    const hasMeaningfulQuota = (q: any) => {
      const limit = Number(q?.limit);
      const usage = Number(q?.usage);
      return (Number.isFinite(limit) && limit > 0) || (Number.isFinite(usage) && usage > 0);
    };

    // Kuota Drive milik akun Google pemilik (OAuth) — service account sering mengembalikan 0/tanpa limit.
    const oauth = getOAuthClient();
    if (oauth) {
      try {
        quota = await readQuota(google.drive({ version: 'v3', auth: oauth as any }));
        quotaAvailable = true;
      } catch (e) {
        console.warn('[drive/storage] quota OAuth gagal:', (e as any)?.message || e);
      }
    }

    if (!quotaAvailable || !hasMeaningfulQuota(quota)) {
      try {
        const saQuota = await withDriveFallback(async (drive) => readQuota(drive));
        if (!quotaAvailable || hasMeaningfulQuota(saQuota)) {
          quota = saQuota;
          quotaAvailable = true;
        }
      } catch (e) {
        console.warn('[drive/storage] quota fallback gagal:', (e as any)?.message || e);
      }
    }

    // Hitung item sampah (paging agar akurat).
    let trashCount = 0;
    let trashSize = 0;
    let pageToken: string | undefined;
    let pages = 0;
    const maxPages = 10;
    let trashHasMore = false;
    try {
      do {
        const trashRes: any = await withDriveFallback(async (drive) =>
          drive.files.list({
            q: 'trashed = true',
            fields: 'nextPageToken,files(id,size)',
            pageSize: 1000,
            pageToken,
            spaces: 'drive',
            includeItemsFromAllDrives: true,
            supportsAllDrives: true,
          } as any),
        );
        const files = (trashRes.data?.files || []) as any[];
        trashCount += files.length;
        for (const f of files) trashSize += Number(f?.size || 0);
        pageToken = trashRes.data?.nextPageToken || undefined;
        pages += 1;
        if (pageToken && pages >= maxPages) { trashHasMore = true; break; }
      } while (pageToken);
    } catch (e) {
      console.warn('[drive/storage] list trash gagal:', (e as any)?.message || e);
    }

    const usageRaw = quota.usage != null ? Number(quota.usage) : null;
    const limitRaw = quota.limit != null ? Number(quota.limit) : null;
    const usageInDriveRaw = quota.usageInDrive != null ? Number(quota.usageInDrive) : null;
    const usageInDriveTrashRaw = quota.usageInDriveTrash != null ? Number(quota.usageInDriveTrash) : null;

    const usage = Number.isFinite(usageRaw as number) && usageRaw != null ? Number(usageRaw) : (quotaAvailable ? 0 : null);
    const limit = Number.isFinite(limitRaw as number) && limitRaw != null && Number(limitRaw) > 0 ? Number(limitRaw) : null;
    const usageInDrive = Number.isFinite(usageInDriveRaw as number) && usageInDriveRaw != null ? Number(usageInDriveRaw) : (quotaAvailable ? 0 : null);
    const usageInDriveTrash = Math.max(
      Number.isFinite(usageInDriveTrashRaw as number) && usageInDriveTrashRaw != null ? Number(usageInDriveTrashRaw) : 0,
      trashSize,
    );
    const percentUsed = limit && usage != null ? Math.min(100, (usage / limit) * 100) : null;

    return ok(res, {
      storage: {
        limit,
        usage,
        usageInDrive,
        usageInDriveTrash,
        percentUsed,
        trashCount,
        trashHasMore,
        quotaAvailable,
      },
      user: { displayName: '', emailAddress: '' }, // jangan bocorkan email service account
    });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memuat info storage.');
  }
}

export async function handleDriveEmptyTrash(req: Request, res: Response) {
  try {
    // Only delete trashed files that are within our root scope? Safer: delete by ids if provided,
    // otherwise list trashed files and delete them in batches (limited). Avoid drive.files.emptyTrash()
    // because it empties the entire account trash (could affect outside Sadewa).
    const rootId = (() => { try { return getMainFolderId(); } catch { return ''; } })();
    const scopeToRoot = String(req.body?.scopeToRoot ?? '1') !== '0';
    let ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map((x: any) => str(x, 200)).filter(Boolean) : [];

    if (!ids.length) {
      // Collect trashed files. If scopeToRoot, we walk descendants? expensive. Instead: list all trashed and
      // delete those whose ancestor chain hits root. For practicality, we also accept "global" false by listing
      // trashed and checking parents==root or just deleting listed trashed items returned by our UI.
      // Simpler: list trashed files (first 200) and delete them. This is admin tool; make it explicit.
      const listed = await withDriveFallback(async (drive) =>
        drive.files.list({
          q: 'trashed = true',
          fields: 'files(id,name,parents)',
          spaces: 'drive',
          pageSize: 200,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        } as any),
      );
      const items = (listed.data.files || []).map((f: any) => ({ id: String(f.id || ''), parents: Array.isArray(f.parents) ? f.parents : [] })).filter((x: any) => x.id);

      void scopeToRoot; void rootId; // sengaja: kosongkan sampah akun Drive yang dikelola admin ini (aksi eksplisit + konfirmasi)
      ids = items.map((x: any) => x.id);
    }

    if (!ids.length) return ok(res, { deleted: 0, failed: 0, message: 'Tidak ada file di sampah.' });

    let okCount = 0; let fail = 0;
    await withDriveFallback(async (drive) => {
      for (const id of ids.slice(0, 300)) {
        try { await drive.files.delete({ fileId: id, supportsAllDrives: true } as any); okCount++; }
        catch { fail++; }
      }
    });
    return ok(res, { deleted: okCount, failed: fail });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal mengosongkan sampah.');
  }
}

export async function handleDriveFindEmptyFolders(req: Request, res: Response) {
  try {
    const rootId = str(req.query.rootId, 200) || getMainFolderId();
    const maxDepth = Math.min(5, Math.max(1, Number(req.query.depth || 3) || 3));
    const empty: Array<{ id: string; name: string; parentId: string; path: string }> = [];

    async function walk(folderId: string, path: string, depth: number) {
      if (depth > maxDepth) return;
      const listed = await withDriveFallback(async (drive) =>
        drive.files.list({
          q: `'${escapeQ(folderId)}' in parents and trashed = false`,
          fields: 'files(id,name,mimeType)',
          spaces: 'drive',
          pageSize: 500,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        } as any),
      );
      const children = (listed.data.files || []).map((f: any) => ({ id: String(f.id || ''), name: String(f.name || ''), mimeType: String(f.mimeType || '') }));
      if (children.length === 0) {
        empty.push({ id: folderId, name: path.split(' / ').pop() || folderId, parentId: '', path });
        return;
      }
      for (const child of children) {
        if (child.mimeType === FOLDER_MIME) {
          await walk(child.id, `${path} / ${child.name}`, depth + 1);
        }
      }
    }

    // walk children of root, not root itself
    const top = await withDriveFallback(async (drive) =>
      drive.files.list({
        q: `'${escapeQ(rootId)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
        fields: 'files(id,name,mimeType)',
        spaces: 'drive',
        pageSize: 500,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      } as any),
    );
    const topFolders = (top.data.files || []).map((f: any) => ({ id: String(f.id || ''), name: String(f.name || '') }));
    for (const f of topFolders) {
      await walk(f.id, f.name, 1);
    }

    return ok(res, { empty, scannedDepth: maxDepth });
  } catch (e: any) {
    return bad(res, 500, e?.message || 'Gagal memindai folder kosong.');
  }
}
