/**
 * 子路径部署支持（BASE_PATH=/test）。
 *
 * 这个应用原本只按根路径部署：HTML/JS/CSS 里全是 `/api/...`、`/assets/...`
 * 这样的根绝对 URL。要挂到 https://host/test 下，必须两端配合：
 *
 *  - 入口：把 /test/api/x 剥成 /api/x 再交给内核路由（stripBasePath）
 *  - 出口：把响应里的根绝对 URL 加上前缀再发给浏览器（rewritePaths）
 *
 * 纯字符串处理，没有 IO，方便单测；改写只认本应用的命名空间，
 * 不动普通文本，避免把用户聊天内容里的 "/api/xxx" 也改掉。
 */

/** 需要加前缀的路径命名空间（本应用自己的资源和页面） */
const NAMESPACES = [
  'api/',
  'assets/',
  'vendor/',
  'dsh-assets/',
  'dsh-',
  'boot/',
  'dl/',
  'pet/',
  'favicon',
  'promo.',
  'apk\\.html',
  'face\\.html',
  'dsh\\.html',
  'dsh-ui\\.html',
  'deepseek-agent\\.mjs',
  'manifest',
];

const NS_RE_SOURCE = `(?:${NAMESPACES.join('|')})`;

function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 规范化 BASE_PATH：'' 或 '/test'（无尾斜杠，带前导斜杠） */
export function normalizeBasePath(raw) {
  let p = String(raw ?? '').trim();
  if (!p || p === '/') return '';
  if (!p.startsWith('/')) p = `/${p}`;
  return p.replace(/\/+$/, '');
}

/**
 * 剥掉前缀。
 * @returns {string|null} 剥完的路径；请求不在前缀下时返回 null（由调用方决定重定向还是 404）
 */
export function stripBasePath(basePath, pathname) {
  if (!basePath) return pathname;
  if (pathname === basePath) return '/';
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

/** 给单个路径加前缀（已经是前缀开头的原样返回） */
export function prefixUrl(basePath, p) {
  if (!basePath || typeof p !== 'string' || !p.startsWith('/')) return p;
  if (p === basePath || p.startsWith(`${basePath}/`)) return p;
  return `${basePath}${p}`;
}

/**
 * 改写一段文本里的根绝对 URL。
 *
 * 覆盖三种写法：
 *  1. HTML 属性：src="/x" href='/x' action=... poster=...
 *  2. JS/CSS 字符串：'/api/x'  "/assets/x"  `...`(…/api/x)  url(/assets/x)
 *  3. srcset 里逗号分隔的候选（出现时逐段处理）
 *
 * 已经带前缀的内容不会二次加前缀。
 */
export function rewritePaths(text, basePath) {
  if (!basePath || typeof text !== 'string' || !text) return text;

  // 前瞻用「去掉前导斜杠」的前缀：正则里那个 / 已经被消费掉了，
  // 剩下要判断的是 "test/..." 而不是 "/test/..."（否则会二次加前缀）
  const base = escRe(basePath);
  const baseInner = escRe(basePath.replace(/^\//, ''));
  let out = text;

  // 1) HTML 属性位（含 data-src 这类常见的懒加载属性）
  out = out.replace(
    new RegExp(`(\\s(?:src|href|action|poster|data-src)\\s*=\\s*)(["'])\\/(?!\\/|${baseInner}(?:[/"']))`, 'gi'),
    `$1$2${basePath}/`,
  );

  // 2) JS 字符串字面量 / CSS url()
  out = out.replace(
    new RegExp(`(["'\`(])\\/(?!\\/|${baseInner}(?:[/"'\`)]))(${NS_RE_SOURCE})`, 'g'),
    `$1${basePath}/$2`,
  );

  // 3) CSS url(/x) —— 括号已在上一条覆盖，这里兜底处理无引号写法
  out = out.replace(
    new RegExp(`url\\((\\s*)(["']?)\\/(?!\\/|${baseInner}(?:[/"')]))`, 'gi'),
    `url($1$2${basePath}/`,
  );

  // 4) srcset="a 1x, /b 2x"
  out = out.replace(
    new RegExp(`(\\ssrcset\\s*=\\s*)(["'])([^"']*)\\2`, 'gi'),
    (_m, attr, q, value) => {
      const rewritten = value
        .split(',')
        .map((part) => {
          const [u, ...rest] = part.trim().split(/\s+/);
          if (!u || !u.startsWith('/') || u.startsWith('//')) return part.trim();
          return [prefixUrl(basePath, u), ...rest].join(' ');
        })
        .join(', ');
      return `${attr}${q}${rewritten}${q}`;
    },
  );

  return out;
}

/** 该扩展名的响应是否需要做路径改写 */
const REWRITE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.webmanifest']);

export function needsRewrite(ext) {
  return REWRITE_EXTS.has(ext);
}
