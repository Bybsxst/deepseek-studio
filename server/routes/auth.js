import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { getStore } from '../store/index.js';
import {
  sendJson,
  sendError,
  readJsonBody,
  parseCookies,
  serializeCookie,
  safeEqual,
  clientIp,
} from '../lib/http.js';

/**
 * 密码门与会话。
 *
 * 前端契约：
 *   POST /api/auth   -> {gateEnabled, authed}
 *   POST /api/login  <- {password} -> 200 或 4xx {error}
 *   POST /api/logout -> 200
 *
 * 会话：随机 token 落 Store（key: session:<token>），Cookie 只存 token 本身，
 *       服务端可随时吊销，不依赖签名 JWT 的过期语义。
 */

const SESSION_PREFIX = 'session:';
const ATTEMPT_PREFIX = 'login:';

/** 未配置 ACCESS_PASSWORD 时密码门关闭 */
export function gateEnabled() {
  return Boolean(config.auth.password);
}

function sessionCookieValue(token) {
  return token;
}

export function readSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie ?? '');
  const raw = cookies[config.auth.cookieName];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

/** 校验会话是否有效，有效则顺带续期（滑动过期） */
export async function resolveSession(req) {
  if (!gateEnabled()) return { authed: true, anonymous: true };
  const token = readSessionToken(req);
  if (!token) return { authed: false };
  const store = await getStore();
  const key = SESSION_PREFIX + token;
  const sess = await store.get(key);
  if (!sess) return { authed: false };
  // 滑动续期：活跃用户不会被踢下线
  await store.set(key, sess, config.auth.sessionTtl);
  return { authed: true, token, session: sess };
}

/**
 * 受保护路由的守卫。
 * @returns {Promise<boolean>} true 表示已放行；false 表示已写入 401 响应
 */
export async function requireAuth(req, res) {
  const sess = await resolveSession(req);
  if (sess.authed) return true;
  sendError(res, 401, '需要登录', '会话不存在或已过期，请重新输入访问密码');
  return false;
}

function setSessionCookie(res, token, req) {
  // localhost / 纯 http 内网环境下加 Secure 会导致 Cookie 被浏览器丢弃
  const secure = Boolean(req.headers['x-forwarded-proto'] === 'https') || config.forceSecureCookie;
  res.setHeader(
    'Set-Cookie',
    serializeCookie(config.auth.cookieName, sessionCookieValue(token), {
      maxAge: config.auth.sessionTtl,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/',
    }),
  );
}

/**
 * 签发一个新会话并写入 Cookie。
 * 供密码登录与 WebAuthn 生物识别解锁共用——前端在生物识别成功后不会再调 /api/login，
 * 因此 auth/finish 必须自己建立会话。
 *
 * @returns {Promise<string>} 新会话 token
 */
export async function issueSession(req, res, meta = {}) {
  const store = await getStore();
  const token = randomBytes(32).toString('base64url');
  const ip = clientIp(req, { trustProxy: config.trustProxy });
  await store.set(
    SESSION_PREFIX + token,
    { createdAt: Date.now(), ip, ...meta },
    config.auth.sessionTtl,
  );
  setSessionCookie(res, token, req);
  return token;
}

/**
 * 读取当前失败计数，判断是否已锁定。
 * 注意：这里**不自增**。计数只在密码错误时增加，否则成功登录也会累加，
 * 正常用户多点几次就被自己锁在门外。
 */
async function isLocked(ip) {
  const store = await getStore();
  const count = (await store.get(`${ATTEMPT_PREFIX}${ip}`)) ?? 0;
  return { locked: Number(count) >= config.auth.loginMaxAttempts, count: Number(count) };
}

async function recordFailure(ip) {
  const store = await getStore();
  return store.incr(`${ATTEMPT_PREFIX}${ip}`, config.auth.loginWindowSec);
}

export async function handleAuth(req, res) {
  const sess = await resolveSession(req);
  sendJson(res, 200, {
    gateEnabled: gateEnabled(),
    authed: sess.authed === true,
  });
}

export async function handleLogin(req, res) {
  if (!gateEnabled()) {
    // 未设密码时不存在登录语义，直接告知已放行
    return sendJson(res, 200, { ok: true, gateEnabled: false });
  }

  const ip = clientIp(req, { trustProxy: config.trustProxy });
  const { locked } = await isLocked(ip);
  if (locked) {
    const retryMin = Math.ceil(config.auth.loginWindowSec / 60);
    return sendError(
      res,
      429,
      '尝试次数过多',
      `请稍后重试（约 ${retryMin} 分钟后自动解锁）`,
    );
  }

  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: 4096 });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  const password = typeof body.password === 'string' ? body.password.trim() : '';
  // 仅精确匹配。不做大小写归一：那会显著降低密码熵，
  // 且手机键盘自动大写的场景应当由用户自行修正。
  const matched = safeEqual(password, config.auth.password);
  if (!matched) {
    const attempts = await recordFailure(ip);
    console.warn(
      JSON.stringify({ level: 'warn', msg: 'login.failed', ip, attempts }),
    );
    return sendError(res, 401, '访问密码不正确');
  }

  await issueSession(req, res, { via: 'password' });
  // 登录成功后清空该 IP 的失败计数
  const store = await getStore();
  await store.del(`${ATTEMPT_PREFIX}${ip}`);

  sendJson(res, 200, { ok: true });
}

export async function handleLogout(req, res) {
  const token = readSessionToken(req);
  if (token) {
    const store = await getStore();
    await store.del(SESSION_PREFIX + token);
  }
  res.setHeader(
    'Set-Cookie',
    serializeCookie(config.auth.cookieName, '', { maxAge: 0, path: '/', httpOnly: true, sameSite: 'Lax' }),
  );
  sendJson(res, 200, { ok: true });
}
