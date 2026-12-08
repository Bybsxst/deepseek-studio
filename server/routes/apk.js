import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fs, statfsSync } from 'node:fs';
import { open, readdir, rename, stat, unlink } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sendJson, sendError } from '../lib/http.js';
import {
  APK_FILES_DIR,
  APK_ID_RE,
  APK_WORK_DIR,
  apkAction,
  apkHealth,
  apkJob,
  analyzeApk,
  reportApk,
  resolveApk,
} from '../lib/apk-service.js';

const MIN_FREE = Number(process.env.APK_MIN_FREE || 300 * 1024 * 1024);
const ARCHIVE_EXTS = new Set(['.zip', '.xapk', '.apkm', '.apks']);
const ALLOWED_EXTS = new Set(['.apk', ...ARCHIVE_EXTS]);

function cleanName(raw) {
  let name = raw || 'upload.apk';
  try {
    name = decodeURIComponent(name);
  } catch { /* 保持原样 */ }
  name = basename(String(name)).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160);
  const ext = extname(name).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) throw Object.assign(new Error('只接受 .apk / .zip / .xapk / .apkm / .apks'), { status: 415 });
  return name || 'upload.apk';
}

function freeBytes() {
  try {
    const s = statfsSync(APK_FILES_DIR);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity;
  }
}

function assertDisk() {
  const free = freeBytes();
  if (free < MIN_FREE) {
    throw Object.assign(
      new Error(`服务器磁盘只剩 ${(free / 1024 / 1024).toFixed(0)} MB，低于 ${(MIN_FREE / 1024 / 1024).toFixed(0)} MB 安全余量`),
      { status: 507 },
    );
  }
}

async function saveBody(req, dest) {
  let size = 0;
  let lastCheck = 0;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size - lastCheck > 64 * 1024 * 1024) {
        lastCheck = size;
        try {
          assertDisk();
        } catch (err) {
          cb(err);
          return;
        }
      }
      cb(null, chunk);
    },
  });
  await pipeline(req, meter, createWriteStream(dest, { flags: 'wx' }));
  return size;
}

async function assertZip(path) {
  const fh = await open(path, 'r');
  try {
    const head = Buffer.alloc(4);
    await fh.read(head, 0, 4, 0);
    if (head.toString('latin1') !== 'PK\u0003\u0004') {
      throw Object.assign(new Error('这个文件不是有效的 APK/ZIP（缺少 PK 头）'), { status: 422 });
    }
  } finally {
    await fh.close();
  }
}

function metaOf(meta) {
  return {
    id: meta.id,
    name: meta.name,
    file: meta.file || `${meta.id}.apk`,
    kind: meta.kind || 'apk',
    size: meta.size,
    sha256: meta.sha256,
    createdAt: meta.createdAt,
    summary: meta.summary || null,
  };
}

async function upload(req, res) {
  const id = `apk-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const name = cleanName(req.headers['x-filename']);
  const ext = extname(name).toLowerCase();
  const kind = ext === '.apk' ? 'apk' : 'archive';
  const finalPath = join(APK_FILES_DIR, `${id}${ext}`);
  const tmpPath = `${finalPath}.part`;
  await fs.mkdir(APK_FILES_DIR, { recursive: true });
  assertDisk();

  let size = 0;
  try {
    size = await saveBody(req, tmpPath);
    if (size === 0) throw Object.assign(new Error('上传内容为空'), { status: 400 });
    await assertZip(tmpPath);
    await rename(tmpPath, finalPath);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    await unlink(finalPath).catch(() => {});
    throw err;
  }

  let detail = null;
  let summary = { kind, label: name.replace(/\.[^.]+$/, ''), size, archive: kind === 'archive', ext };
  if (kind === 'apk') {
    try {
      detail = await analyzeApk(finalPath);
      summary = detail?.summary || summary;
      summary.kind = 'apk';
    } catch (err) {
      await unlink(finalPath).catch(() => {});
      throw Object.assign(new Error(`APK 解析失败：${err.message}`), { status: 422 });
    }
  }

  const meta = {
    id,
    name,
    file: `${id}${ext}`,
    kind,
    size,
    sha256: summary.sha256 || '',
    createdAt: Date.now(),
    summary,
  };
  await fs.writeFile(join(APK_FILES_DIR, `${id}.json`), JSON.stringify(meta), 'utf8');
  return sendJson(res, 200, {
    ok: true,
    meta: metaOf(meta),
    summary,
    security: summary.security || null,
    manifest: detail?.manifest ? String(detail.manifest).slice(0, 200_000) : '',
    diskFree: freeBytes(),
  });
}

async function list(res) {
  const files = await readdir(APK_FILES_DIR).catch(() => []);
  const metas = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(join(APK_FILES_DIR, f), 'utf8');
      const m = JSON.parse(raw);
      if (m && APK_ID_RE.test(m.id)) metas.push(metaOf(m));
    } catch { /* 跳过损坏元数据 */ }
  }
  metas.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return sendJson(res, 200, { ok: true, items: metas.slice(0, 50) });
}

async function detail(res, id) {
  const meta = await resolveApk(id);
  if (meta.kind === 'archive') {
    const z = await apkAction({ id, action: 'zip-list', limit: 3000 });
    return sendJson(res, 200, {
      ok: true,
      meta: metaOf(meta),
      summary: meta.summary || { kind: 'archive', label: meta.name, size: meta.size },
      archive: true,
      entries: z.items || [],
    });
  }
  const d = await analyzeApk(meta.path);
  return sendJson(res, 200, {
    ok: true,
    meta: metaOf(meta),
    summary: d.summary,
    manifest: String(d.manifest || '').slice(0, 300_000),
    components: d.componentList || {},
    files: (d.files || []).slice(0, 5000),
  });
}

async function report(res, id, url) {
  const meta = await resolveApk(id);
  if (meta.kind === 'archive') throw Object.assign(new Error('压缩包没有 APK 静态报告，请先合并或解包'), { status: 400 });
  const markdown = await reportApk(meta.path);
  if (url.searchParams.get('download') === '1') {
    const body = Buffer.from(markdown, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Length': body.length,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(meta.name.replace(/\.apk$/i, ''))}-apk-report.md"`,
    });
    return res.end(body);
  }
  return sendJson(res, 200, { ok: true, id: meta.id, name: meta.name, markdown });
}

async function download(res, id) {
  const meta = await resolveApk(id);
  const st = await stat(meta.path);
  res.writeHead(200, {
    'Content-Type': meta.kind === 'archive' ? 'application/zip' : 'application/vnd.android.package-archive',
    'Content-Length': st.size,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(meta.name)}"`,
  });
  createReadStream(meta.path).pipe(res);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16 * 1024 * 1024) throw Object.assign(new Error('请求过大（单次编辑上限 8 MB）'), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function artifact(res, id, rel) {
  if (!APK_ID_RE.test(id)) throw Object.assign(new Error('APK id 不合法'), { status: 400 });
  const base = resolve(APK_WORK_DIR, id);
  const full = resolve(base, String(rel || ''));
  if (!(full === base || full.startsWith(base + sep))) {
    throw Object.assign(new Error('产物路径不合法'), { status: 400 });
  }
  const st = await stat(full);
  if (!st.isFile()) throw Object.assign(new Error('产物不是文件'), { status: 400 });
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': st.size,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(basename(full))}"`,
  });
  createReadStream(full).pipe(res);
}

export async function handleApk(req, res, urlPath, url) {
  try {
    const pathname = urlPath.replace(/\/+$/, '');
    if (req.method === 'POST' && pathname === '/api/apk/upload') {
      return await upload(req, res);
    }
    if (req.method === 'POST' && pathname === '/api/apk/action') {
      const body = await readJson(req);
      const r = await apkAction(body);
      return sendJson(res, 200, { ok: true, ...r });
    }
    if (req.method === 'GET' && pathname === '/api/apk/job') {
      const r = await apkJob(url.searchParams.get('job') || '');
      return sendJson(res, 200, { ok: true, ...r });
    }
    if (req.method === 'GET' && pathname === '/api/apk/artifact') {
      return await artifact(res, url.searchParams.get('id') || '', url.searchParams.get('path') || '');
    }
    if (req.method === 'GET' && pathname === '/api/apk/health') {
      const health = await apkHealth();
      return sendJson(res, 200, { ok: true, ...health, diskFree: freeBytes() });
    }
    if (req.method === 'GET' && pathname === '/api/apk/list') {
      return await list(res);
    }
    if (req.method === 'GET' && pathname === '/api/apk/info') {
      const id = url.searchParams.get('id') || '';
      const meta = await resolveApk(id);
      return sendJson(res, 200, { ok: true, meta: metaOf(meta) });
    }
    if (req.method === 'GET' && pathname === '/api/apk/detail') {
      return await detail(res, url.searchParams.get('id') || '');
    }
    if (req.method === 'GET' && pathname === '/api/apk/report') {
      return await report(res, url.searchParams.get('id') || '', url);
    }
    if (req.method === 'GET' && pathname === '/api/apk/download') {
      return await download(res, url.searchParams.get('id') || '');
    }
    return sendError(res, 404, 'APK 接口不存在');
  } catch (err) {
    if (res.headersSent) {
      res.end();
      return;
    }
    return sendError(res, err.status || 400, err.message || 'APK 请求失败');
  }
}
