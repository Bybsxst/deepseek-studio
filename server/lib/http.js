import { timingSafeEqual } from 'node:crypto';

/** HTTP 层的公共小工具：JSON 收发、body 解析、Cookie、常量时间比较。 */

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload ?? {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

/** 统一错误响应。前端会读取 error 与 detail 拼成提示文案。 */
export function sendError(res, status, message, detail) {
  const payload = { error: String(message ?? '请求失败') };
  if (detail) payload.detail = String(detail);
  sendJson(res, status, payload);
}

/**
 * 读取并解析 JSON 请求体，带大小上限。
 * 超限时直接回 413 并抛错，调用方无需重复处理。
 */
export function readJsonBody(req, res, { limitBytes = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      // 不能在这里 destroy：调用方还要用同一个 res 回 413，
      // 先暂停读取，让响应能正常发出去，连接由调用方决定是否关闭。
      try { req.pause(); req.removeAllListeners('data'); } catch { /* ignore */ }
      const err = new Error(message);
      err.status = status;
      reject(err);
    };

    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) return fail(413, '请求体过大');
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[k] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

/**
 * 序列化 Set-Cookie。
 * 默认 httpOnly + SameSite=Lax；仅在非 localhost 的 http 之外的场景加 Secure。
 */
export function serializeCookie(name, value, opts = {}) {
  const {
    maxAge,
    path = '/',
    httpOnly = true,
    sameSite = 'Lax',
    secure = false,
    domain,
  } = opts;
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (domain) parts.push(`Domain=${domain}`);
  parts.push(`Path=${path}`);
  if (maxAge != null) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (sameSite) parts.push(`SameSite=${sameSite}`);
  return parts.join('; ');
}

/** 常量时间字符串比较，避免密码校验出现时序侧信道 */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) {
    // 长度不同时 timingSafeEqual 会抛错；此处仍需消耗一定时间以减小长度泄露
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

/** 取客户端 IP，仅在显式信任反代时读取 X-Forwarded-For */
export function clientIp(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    // 取最后一跳：nginx 会把它覆盖成 $remote_addr，此时两者相同；
    // 取最左项则会采信客户端自带的伪造值，导致按 IP 的登录锁定被绕过。
    if (typeof fwd === 'string' && fwd.trim()) {
      const parts = fwd.split(',');
      return parts[parts.length - 1].trim();
    }
  }
  return req.socket?.remoteAddress ?? 'unknown';
}
