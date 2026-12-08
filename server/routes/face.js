import http from 'node:http';
import { sendJson, sendError, readJsonBody, clientIp } from '../lib/http.js';
import { requireAuth, issueSession } from './auth.js';

/**
 * 摄像头人脸注册 / 解锁（Via 等不支持 WebAuthn 的浏览器）。
 * 图片只在本机内存里转成特征，服务端不保存原图。
 */

const FACE_HOST = process.env.FACE_HOST || '127.0.0.1';
const FACE_PORT = Number(process.env.FACE_PORT || 9022);
const TIMEOUT_MS = 20000;
const MAX_BODY = 10 * 1024 * 1024;

const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 20;

// 固定窗口：窗口起点 start 不动，过期后整体重置。
// 旧实现每次尝试都刷新 at，窗口永远不滑动，低频尝试会让计数永久累积。
function pruneAttempts(now) {
  if (attempts.size < 200) return;
  for (const [ip, rec] of attempts) {
    if (now - rec.start > WINDOW_MS) attempts.delete(ip);
  }
}

function rateLimited(ip) {
  const now = Date.now();
  pruneAttempts(now);
  const rec = attempts.get(ip);
  if (!rec || now - rec.start > WINDOW_MS) {
    attempts.set(ip, { start: now, count: 0 });
    return false;
  }
  return rec.count >= MAX_ATTEMPTS;
}

function recordAttempt(ip) {
  const rec = attempts.get(ip);
  if (rec) rec.count += 1;
}

function forward(path, payload) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload));
    const req = http.request(
      {
        host: FACE_HOST,
        port: FACE_PORT,
        path,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
        timeout: TIMEOUT_MS,
      },
      (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = {};
          try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { error: raw.slice(0, 200) }; }
          resolve({ status: r.statusCode || 502, body: parsed });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('人脸服务超时')));
    req.on('error', reject);
    req.end(body);
  });
}

async function health() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: FACE_HOST, port: FACE_PORT, path: '/health', timeout: 5000 },
      (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
          catch { resolve({ ok: false }); }
        });
      },
    );
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    req.on('error', () => resolve({ ok: false }));
  });
}

function upstreamError(res, result, fallback) {
  const msg = result.body?.error || fallback;
  return sendError(res, result.status === 400 ? 400 : 502, msg, result.body?.detail);
}

export async function handleFace(req, res, pathname) {
  const route = pathname.replace(/^\/api\/face\/?/, '');

  if (route === 'status' && req.method === 'GET') {
    const h = await health();
    return sendJson(res, 200, {
      ok: h.ok === true,
      enrolled: h.enrolled === true,
      method: 'camera',
      model: h.model ?? null,
    });
  }

  if (req.method !== 'POST') return sendError(res, 405, '方法不允许');

  let payload;
  try {
    payload = await readJsonBody(req, res, { limitBytes: MAX_BODY });
  } catch (err) {
    return sendError(res, err.status || 400, err.message);
  }

  if (route === 'enroll' || route === 'remove') {
    if (!(await requireAuth(req, res))) return;
  }

  if (route === 'auth') {
    if (!Array.isArray(payload.images) || payload.images.length === 0) {
      return sendError(res, 400, '缺少人脸照片');
    }
    // 应用只监听 127.0.0.1，公网请求必经 nginx；nginx 会把 X-Forwarded-For
    // 覆写为真实客户端地址，所以这里可以安全信任代理头，避免所有用户共用
    // 同一个 127.0.0.1 限流桶。
    const ip = clientIp(req, { trustProxy: true });
    if (rateLimited(ip)) return sendError(res, 429, '尝试次数过多，请稍后再试');
    recordAttempt(ip);
  }

  if (!['enroll', 'auth', 'remove'].includes(route)) return sendError(res, 404, '未找到人脸接口');

  try {
    const result = await forward('/' + route, { images: payload.images });
    if (result.status !== 200 || result.body?.ok !== true) {
      return upstreamError(res, result, route === 'enroll' ? '人脸录入失败' : '人脸解锁失败');
    }
    if (route === 'auth') {
      await issueSession(req, res, { via: 'face' });
      return sendJson(res, 200, { ok: true, score: result.body.score });
    }
    if (route === 'enroll') return sendJson(res, 200, { ok: true, samples: result.body.samples });
    return sendJson(res, 200, { ok: true });
  } catch (err) {
    const msg = /ECONNREFUSED/.test(String(err?.code)) ? '人脸服务未启动' : '人脸服务异常';
    return sendError(res, 502, msg, err?.message);
  }
}
