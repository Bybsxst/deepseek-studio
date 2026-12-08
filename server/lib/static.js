import { createReadStream } from 'node:fs';
import { readFile, stat, readdir, realpath } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { constants as zc, brotliCompress, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { rewritePaths, needsRewrite } from './base-path.js';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** 已经是压缩格式的资源再压一遍纯属浪费 CPU */
const COMPRESSIBLE = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.map',
  '.webmanifest',
]);

const COMPRESS_MIN_BYTES = 1024;

/**
 * 压缩结果内存缓存。
 * 之前每个请求都把文件现场压一遍：461KB 的 JS 走 brotli 默认质量 11，
 * 单核要 1.2s 才吐第一个字节。现在按 mtime+size 缓存，命中后直接写 buffer。
 */
const compressCache = new Map(); // key -> Buffer
const CACHE_MAX_ENTRIES = 120;

/**
 * brotli 质量档：q11 是默认值，461KB 的 JS 要 1.1s，只换来比 q9 少 10KB。
 * 大文件降到 q9（61ms），小文件照旧 q11。结果都进缓存，只在文件变化时压一次。
 */
function qualityFor(encoding, size) {
  if (encoding === 'br') return size > 200 * 1024 ? 9 : 11;
  return 9;
}

function cacheKey(abs, st, encoding) {
  return `${abs}|${st.mtimeMs}|${st.size}|${encoding}`;
}

async function compressFile(abs, st, encoding) {
  const key = cacheKey(abs, st, encoding);
  const hit = compressCache.get(key);
  if (hit) return hit;

  const raw = await readFile(abs);
  const q = qualityFor(encoding, raw.length);
  const buf = encoding === 'br'
    ? await brotliAsync(raw, {
        params: {
          [zc.BROTLI_PARAM_QUALITY]: q,
          [zc.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      })
    : await gzipAsync(raw, { level: q });

  if (compressCache.size >= CACHE_MAX_ENTRIES) {
    let drop = Math.ceil(CACHE_MAX_ENTRIES / 4);
    for (const k of compressCache.keys()) {
      compressCache.delete(k);
      if (--drop <= 0) break;
    }
  }
  compressCache.set(key, buf);
  return buf;
}

/**
 * 启动后在后台把首页与 assets 下可压缩资源预热进缓存。
 * 不阻塞请求：预热期间来的请求自己压，随后落缓存。
 */
export async function warmStaticCache(publicDir) {
  const targets = [join(publicDir, 'index.html')];
  let names = [];
  try {
    names = await readdir(join(publicDir, 'assets'));
  } catch {
    names = [];
  }
  for (const n of names) {
    if (COMPRESSIBLE.has(extname(n).toLowerCase())) targets.push(join(publicDir, 'assets', n));
  }
  let n = 0;
  for (const abs of targets) {
    try {
      const st = await stat(abs);
      if (!st.isFile() || st.size < COMPRESS_MIN_BYTES) continue;
      await compressFile(abs, st, 'br');
      await compressFile(abs, st, 'gzip');
      n += 1;
    } catch { /* 预热失败不影响服务 */ }
  }
  return n;
}

export function mimeOf(pathname) {
  return MIME[extname(pathname).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * 把 URL 路径安全映射到 publicDir 内的绝对路径。
 * 越界（目录穿越）时返回 null，由调用方回 404。
 */
export function resolveSafe(publicDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null; // 畸形百分号编码
  }
  if (decoded.includes('\0')) return null;

  // 必须在 normalize **之前**检查原始路径段。
  // normalize('/../etc/passwd') 会把根部的 .. 直接吃掉变成 '/etc/passwd'，
  // 事后再查就永远查不到 —— 那是 fail-open，等于把穿越请求悄悄重映射进 publicDir。
  // 这里选择 fail-closed：出现 .. 段一律拒绝。
  if (decoded.split(/[\\/]/).includes('..')) return null;

  // 归一化后再查一次，兜住编码/分隔符组合出来的绕过
  const rel = normalize(decoded).replace(/^([/\\])+/, '');
  if (rel.split(/[\\/]/).includes('..')) return null;

  const abs = join(publicDir, rel);
  const rootWithSep = publicDir.endsWith(sep) ? publicDir : publicDir + sep;
  if (abs !== publicDir && !abs.startsWith(rootWithSep)) return null;
  return abs;
}

function negotiateEncoding(acceptEncoding = '', ext) {
  if (!COMPRESSIBLE.has(ext)) return 'identity';
  const lower = acceptEncoding.toLowerCase();
  // 显式 q=0 视为不接受
  if (lower.includes('br') && !/\bbr\s*;\s*q=0\b/.test(lower)) return 'br';
  if (lower.includes('gzip') && !/\bgzip\s*;\s*q=0\b/.test(lower)) return 'gzip';
  return 'identity';
}

function etagOf(st, encoding) {
  // 弱 ETag：基于 mtime + size，附加编码以免不同编码命中同一缓存条目
  return `W/"${st.mtimeMs.toString(36)}-${st.size.toString(36)}-${encoding}"`;
}

function cacheControlFor(urlPath) {
  // Vite 产物文件名带内容哈希，可永久缓存
  if (urlPath.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  // 桌宠素材与第三方库内容几乎不变，给一周缓存：回访省掉一次 304 往返
  if (urlPath.startsWith('/pet/') || urlPath.startsWith('/vendor/') || urlPath === '/favicon.svg') {
    return 'public, max-age=604800';
  }
  // 本地补丁脚本没有文件名哈希，只能短缓存：5 分钟内不发请求，过期仍走 ETag 校验
  if (/^\/dsh-[^/]*\.js$/.test(urlPath)) {
    return 'public, max-age=300, must-revalidate';
  }
  // HTML 必须每次校验，否则发版后用户拿到旧壳引用不存在的哈希资源
  return 'no-cache';
}

/**
 * 发送一段内存里的 HTML（首页注入后的结果也走这个函数拿压缩与 ETag）。
 * @param {string} opts.body        UTF-8 文本
 * @param {string} opts.cacheKey    ETag 的稳定标识（文件 mtime+size）
 */
export async function sendHtml(req, res, { body, cacheKey, cacheControl = 'no-cache' }) {
  return sendText(req, res, { body, cacheKey, cacheControl, contentType: 'text/html; charset=utf-8' });
}

/** 发送一段内存里的文本（HTML/CSS/JS 通用）：负责压缩、ETag、304 */
export async function sendText(req, res, { body, cacheKey, cacheControl = 'no-cache', contentType = 'text/plain; charset=utf-8' }) {
  const encoding = negotiateEncoding(req.headers['accept-encoding'], '.html');
  const etag = `W/"${cacheKey}-${encoding}"`;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Accept-Encoding');

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  if (req.method === 'HEAD') {
    res.writeHead(200);
    res.end();
    return;
  }

  let payload;
  if (encoding === 'identity') {
    payload = Buffer.from(body, 'utf8');
  } else {
    const key = `inline|${cacheKey}|${body.length}|${encoding}`;
    payload = compressCache.get(key);
    if (!payload) {
      const raw = Buffer.from(body, 'utf8');
      const q = qualityFor(encoding, raw.length);
      payload = encoding === 'br'
        ? await brotliAsync(raw, {
            params: {
              [zc.BROTLI_PARAM_QUALITY]: q,
              [zc.BROTLI_PARAM_SIZE_HINT]: raw.length,
            },
          })
        : await gzipAsync(raw, { level: q });
      if (compressCache.size >= CACHE_MAX_ENTRIES) compressCache.clear();
      compressCache.set(key, payload);
    }
    res.setHeader('Content-Encoding', encoding);
  }

  res.setHeader('Content-Length', String(payload.length));
  res.writeHead(200);
  res.end(payload);
}

/**
 * 静态资源服务。
 *
 * @returns {Promise<boolean>} true 表示已处理该请求；false 表示未命中文件，
 *          调用方可继续走 SPA 回退或其他路由。
 */
export async function serveStatic(req, res, { publicDir, urlPath, basePath = '' }) {
  const abs = resolveSafe(publicDir, urlPath);
  if (!abs) return false;

  // 防符号链接读穿：resolveSafe 只做字符串层面的 .. 归一，
  // 而 createReadStream / stat 会跟随符号链接。插件用 tar 解包，
  // 包里可以带 `evil -> /etc/passwd` 这样的成员，不拦就会变成任意文件读取。
  let realRoot, realAbs;
  try {
    realRoot = await realpath(publicDir);
    realAbs = await realpath(abs);
  } catch {
    return false;
  }
  if (realAbs !== realRoot && !realAbs.startsWith(realRoot + sep)) return false;

  let st;
  try {
    st = await stat(realAbs);
  } catch {
    return false;
  }
  // 目录不直接列出，交给调用方做 SPA 回退
  if (!st.isFile()) return false;

  const ext = extname(realAbs).toLowerCase();

  // 子路径部署：HTML/JS/CSS 里的根绝对 URL 需要加上前缀后再发出去。
  // 结果按 mtime+size+basePath 缓存，只在文件或部署前缀变化时重算。
  if (basePath && needsRewrite(ext)) {
    const original = await readFile(realAbs, 'utf8');
    const rewritten = rewritePaths(original, basePath);
    if (rewritten !== original) {
      await sendText(req, res, {
        body: rewritten,
        contentType: MIME[ext] ?? 'text/plain; charset=utf-8',
        cacheKey: `${st.mtimeMs.toString(36)}-${st.size.toString(36)}-${ext}-bp${basePath.length}-${basePath}`,
        cacheControl: cacheControlFor(urlPath),
      });
      return true;
    }
  }

  const compressible = COMPRESSIBLE.has(ext) && st.size >= COMPRESS_MIN_BYTES;
  const encoding = compressible ? negotiateEncoding(req.headers['accept-encoding'], ext) : 'identity';
  const etag = etagOf(st, encoding);

  res.setHeader('Content-Type', mimeOf(realAbs));
  res.setHeader('Cache-Control', cacheControlFor(urlPath));
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', st.mtime.toUTCString());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (compressible) res.setHeader('Vary', 'Accept-Encoding');

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return true;
  }

  if (req.method === 'HEAD') {
    res.writeHead(200);
    res.end();
    return true;
  }

  if (encoding !== 'identity') {
    try {
      const buf = await compressFile(realAbs, st, encoding);
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Length', String(buf.length));
      res.writeHead(200);
      res.end(buf);
      return true;
    } catch {
      res.removeHeader('Content-Encoding');
    }
  }

  res.setHeader('Content-Length', String(st.size));
  res.writeHead(200);
  try {
    await pipeline(createReadStream(realAbs), res);
  } catch {
    res.destroy();
  }
  return true;
}
