import http from 'node:http';
import { config, validateConfig } from './config.js';
import { getStore } from './store/index.js';
import { serveStatic } from './lib/static.js';
import { sendError, sendJson } from './lib/http.js';
import { handleAuth, handleLogin, handleLogout, requireAuth } from './routes/auth.js';
import { handleModels } from './routes/models.js';
import { handleChat, handleChatStop } from './routes/chat.js';
import { handleConversations } from './routes/conversations.js';
import { handleDrawEnhance } from './routes/draw.js';
import { handleExec } from './routes/exec.js';
import { handleExecPython } from './routes/exec_python.js';
import { handleBalance } from './routes/balance.js';
import { handleAsr } from './routes/asr.js';
import { handleSuggestions } from './routes/suggestions.js';
import { handleWebAuthn } from './routes/webauthn.js';

/**
 * 入口：零依赖 Node http 服务。
 *
 * 路由表
 *   POST /api/auth                        会话状态
 *   POST /api/login                       密码登录
 *   POST /api/logout                      退出
 *   GET  /api/models                      模型列表（代理上游 + 缓存）
 *   POST /api/chat                        流式对话（SSE）           [需登录]
 *   POST /api/exec                        JS 沙箱                   [需登录]
 *   POST /api/webauthn/enroll/{start,finish}  注册凭证               [需登录]
 *   POST /api/webauthn/auth/{start,finish}    生物识别解锁           [公开]
 *   *                                     静态资源 / SPA 回退
 */

const LOG_LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const currentLevel = LOG_LEVELS[config.logLevel] ?? LOG_LEVELS.info;

function log(level, msg, extra = {}) {
  if ((LOG_LEVELS[level] ?? 2) > currentLevel) return;
  const line = { level, msg, ts: new Date().toISOString(), ...extra };
  const text = JSON.stringify(line);
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
}

/** 通用安全响应头。CSP 针对本应用的实际资源来源收紧。 */
function applySecurityHeaders(res, urlPath) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  if (!urlPath.startsWith('/api/')) {
    // WebAuthn 需要 publickey-credentials-get/create
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );
  }
}

async function routeApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method;

  if (method === 'OPTIONS') {
    // 同源应用无需 CORS；预检直接放行
    res.setHeader('Allow', 'GET,POST,OPTIONS');
    res.writeHead(204);
    return res.end();
  }

  switch (pathname) {
    case '/api/auth':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      return handleAuth(req, res);

    case '/api/login':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      return handleLogin(req, res);

    case '/api/logout':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      return handleLogout(req, res);

    case '/api/models':
      if (method !== 'GET') return sendError(res, 405, '仅支持 GET');
      return handleModels(req, res);

    case '/api/chat':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleChat(req, res);

    case '/api/chat/stop':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleChatStop(req, res);

    case '/api/draw/enhance':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleDrawEnhance(req, res);

    case '/api/conversations':
      if (method !== 'GET') return sendError(res, 405, '仅支持 GET');
      if (!(await requireAuth(req, res))) return;
      return handleConversations(req, res, url);

    case '/api/exec':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleExec(req, res);

    case '/api/exec/python':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleExecPython(req, res);

    case '/api/balance':
      if (method !== 'GET') return sendError(res, 405, '仅支持 GET');
      if (!(await requireAuth(req, res))) return;
      return handleBalance(req, res);

    case '/api/suggestions':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleSuggestions(req, res);

    case '/api/asr':
      if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
      if (!(await requireAuth(req, res))) return;
      return handleAsr(req, res);

    default:
      break;
  }

  if (pathname.startsWith('/api/conversations/')) {
    if (!(await requireAuth(req, res))) return;
    return handleConversations(req, res, url);
  }

  if (pathname.startsWith('/api/webauthn/')) {
    if (method !== 'POST') return sendError(res, 405, '仅支持 POST');
    return handleWebAuthn(req, res, pathname);
  }

  return sendError(res, 404, `未知接口 ${pathname}`);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const startedAt = Date.now();
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    } catch {
      return sendError(res, 400, '非法的请求 URL');
    }

    applySecurityHeaders(res, url.pathname);

    const finish = (status) => {
      log('info', 'request', {
        method: req.method,
        path: url.pathname,
        status,
        ms: Date.now() - startedAt,
      });
    };
    res.on('finish', () => finish(res.statusCode));
    res.on('close', () => {
      if (!res.writableEnded) finish(res.statusCode || 499);
    });

    try {
      if (url.pathname.startsWith('/api/')) {
        return await routeApi(req, res, url);
      }

      // 静态资源
      const served = await serveStatic(req, res, {
        publicDir: config.publicDir,
        urlPath: url.pathname,
      });
      if (served) return;

      // SPA 回退：仅对导航类请求返回 index.html，避免给缺失的静态资源返回 HTML
      if (req.method === 'GET' || req.method === 'HEAD') {
        const acceptsHtml = String(req.headers.accept ?? '').includes('text/html');
        const looksLikeAsset = /\.[A-Za-z0-9]{1,6}$/.test(url.pathname);
        if (acceptsHtml && !looksLikeAsset) {
          const fallback = await serveStatic(req, res, {
            publicDir: config.publicDir,
            urlPath: '/index.html',
          });
          if (fallback) return;
        }
      }

      sendError(res, 404, '未找到资源');
    } catch (err) {
      log('error', 'unhandled', { path: url.pathname, detail: err?.message ?? String(err) });
      if (!res.headersSent) sendError(res, 500, '服务器内部错误');
      else if (!res.writableEnded) res.end();
    }
  });
}

async function main() {
  const { errors, warnings } = validateConfig();
  for (const w of warnings) log('warn', w);
  if (errors.length > 0) {
    for (const e of errors) log('error', e);
    process.exit(1);
  }

  // 预热存储，配置错误时尽早失败
  const store = await getStore();
  log('info', 'store.ready', { driver: store.driver });

  const server = createServer();
  server.listen(config.port, config.host, () => {
    log('info', 'server.listening', {
      url: `http://localhost:${config.port}`,
      host: config.host,
      gateEnabled: Boolean(config.auth.password),
      webauthnRpId: config.webauthn.rpId,
    });
    console.log('');
    console.log(`  DeepSeek Studio  →  http://localhost:${config.port}`);
    console.log('');
  });

  const shutdown = (signal) => {
    log('info', 'server.shutting_down', { signal });
    server.close(() => process.exit(0));
    // 兜底：连接长时间不释放时强制退出
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    log('error', 'unhandledRejection', { detail: reason?.message ?? String(reason) });
  });
}

// 直接运行时启动；被 import 时（如测试）只导出 createServer
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
