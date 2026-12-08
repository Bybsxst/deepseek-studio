import http from 'node:http';
import { config, validateConfig } from './config.js';
import { App } from './kernel/app.js';
import { loadManifest } from './kernel/loader.js';
import { sendError } from './lib/http.js';
import { stripBasePath } from './lib/base-path.js';

/**
 * 入口：不再是单体路由表，而是一个微内核装配点。
 *
 * 所有能力都是模块，由 server/modules.json 声明：
 *   store / auth / deepseek        内核服务
 *   models / chat / balance /
 *   suggestions / sandbox /
 *   webauthn                       路由模块（可运行时热插拔）
 *   static                         终端静态模块
 *
 * 运行时接口：
 *   GET  /api/modules          已加载模块清单与状态
 *   POST /api/modules/toggle   { name, enabled } 热插拔
 *
 * 环境变量：
 *   MODULE_OFF=a,b  启动时跳过指定模块（不改 json 也能临时关掉）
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
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=()');

  // 开机片头、插件设置卡要在同源 iframe 里播放，单独放开禁止被嵌入的限制
  if (urlPath.startsWith('/boot/') || urlPath.startsWith('/dsh-ui.html') || urlPath.startsWith('/dsh-preview')) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "media-src 'self' blob:",
        "frame-ancestors 'self'",
        "base-uri 'self'",
      ].join('; '),
    );
    return;
  }

  if (!urlPath.startsWith('/api/')) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "media-src 'self' blob:",
        "worker-src 'self' blob:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );
  }
}

/**
 * 用已装配好的 app 造 http server。
 * 不传 app 时自动完成「读清单 → 装配内核 → 挂载全部模块」，
 * 供测试与一次性脚本直接使用；主入口显式传入 app 以便记录模块状态。
 */
export function createServer(app = null) {
  const appPromise = app
    ? Promise.resolve(app)
    : bootDefaultApp().then((booted) => {
        app = booted;
        return booted;
      });
  const server = http.createServer(async (req, res) => {
    const currentApp = await appPromise;
    const startedAt = Date.now();
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    } catch {
      return sendError(res, 400, '非法的请求 URL');
    }

    // 子路径部署：把 /test/api/x 剥成 /api/x；不带前缀的请求重定向到前缀下，
    // 这样既能在反代后正常工作，直接访问 :3001 也能被引导到正确地址。
    if (config.basePath) {
      const stripped = stripBasePath(config.basePath, url.pathname);
      if (stripped === null) {
        if (req.method === 'GET' || req.method === 'HEAD') {
          res.statusCode = 302;
          res.setHeader('Location', `${config.basePath}${url.pathname}${url.search}`);
          res.end();
        } else {
          sendError(res, 404, '未找到资源');
        }
        return;
      }
      if (stripped !== url.pathname) url.pathname = stripped;
    }

    applySecurityHeaders(res, url.pathname);

    res.on('finish', () => {
      log('info', 'request', {
        method: req.method,
        path: url.pathname,
        status: res.statusCode,
        ms: Date.now() - startedAt,
      });
    });

    try {
      if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
        res.setHeader('Allow', 'GET,POST,OPTIONS');
        res.writeHead(204);
        return res.end();
      }

      const handled = await currentApp.dispatch(req, res, url);
      if (!handled) {
        if (!res.headersSent) sendError(res, 404, '未找到资源');
        else if (!res.writableEnded) res.end();
      }
    } catch (err) {
      log('error', 'unhandled', { path: url.pathname, detail: err?.message ?? String(err) });
      if (!res.headersSent) sendError(res, err?.status ?? 500, err?.status ? err.message : '服务器内部错误');
      else if (!res.writableEnded) res.end();
    }
  });
  return server;
}

/** 无参数启动时的默认装配路径（测试 / 脚本用） */
async function bootDefaultApp() {
  const serverDir = new URL('.', import.meta.url).pathname;
  const defs = await loadManifest(serverDir);
  const app = new App({ config, log });
  await app.boot(defs);
  return app;
}

async function main() {
  const { errors, warnings } = validateConfig();
  for (const w of warnings) log('warn', w);
  if (errors.length > 0) {
    for (const e of errors) log('error', e);
    process.exit(1);
  }

  const serverDir = new URL('.', import.meta.url).pathname;
  const defs = await loadManifest(serverDir);

  const app = new App({ config, log });
  await app.boot(defs);

  const server = createServer(app);
  // REUSE_PORT=1 时与旧实例共用同一端口（SO_REUSEPORT）。
  // 零停机发布靠它：新实例先接流量，旧实例再排空退出，nginx 不用改。
  const listenOpts = { port: config.port, host: config.host };
  // 默认开启：与影子实例共用端口。REUSE_PORT=0 可关掉。
  if (process.env.REUSE_PORT !== '0') listenOpts.reusePort = true;
  server.listen(listenOpts, () => {
    const ready = app.listModules().filter((m) => m.status === 'ready');
    log('info', 'server.listening', {
      url: `http://localhost:${config.port}`,
      host: config.host,
      gateEnabled: Boolean(config.auth.password),
      modules: ready.length,
      routes: app.routes.length,
    });
    console.log('');
    console.log(`  DeepSeek Studio  →  http://localhost:${config.port}`);
    console.log(`  模块 ${ready.length} 个已装载 · 路由 ${app.routes.length} 条`);
    console.log('');
  });

  const shutdown = (signal) => {
    const graceMs = Number(process.env.GRACE_MS || 30000);
    log('info', 'server.shutting_down', { signal, graceMs });
    // 停止接受新连接；多实例共端口时新连接会落到其他存活实例
    // 已建立的连接（主要是 SSE）继续送完，超过 grace 才强断
    server.close(async () => {
      await app.stop();
      process.exit(0);
    });
    setTimeout(() => {
      log('warn', 'server.grace_timeout', { graceMs });
      process.exit(0);
    }, graceMs).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    log('error', 'unhandledRejection', { detail: reason?.message ?? String(reason) });
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
