import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, isAbsolute } from 'node:path';
import { normalizeBasePath } from './lib/base-path.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(__dirname, '..');

/**
 * 极简 .env 解析（零依赖）。
 * 支持 KEY=VALUE、# 注释、单双引号包裹的值。
 * 已存在的 process.env 优先级更高，便于容器/云平台直接注入环境变量。
 */
function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return {};
  const out = {};
  for (const rawLine of readFileSync(filePath, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

const fileEnv = loadDotEnv(resolve(ROOT, '.env'));
const env = (key, fallback = '') => {
  const v = process.env[key];
  if (v !== undefined && v !== '') return v;
  const f = fileEnv[key];
  if (f !== undefined && f !== '') return f;
  return fallback;
};

const ephemeral = [];
function secret(key, value) {
  if (value) return value;
  const generated = randomBytes(32).toString('base64url');
  ephemeral.push(key);
  return generated;
}

function toBool(value, fallback = false) {
  if (value === '' || value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

export const config = {
  port: Number(env('PORT', '3000')),
  host: env('HOST', '0.0.0.0'),

  deepseek: {
    apiKey: env('DEEPSEEK_API_KEY'),
    baseUrl: env('DEEPSEEK_BASE_URL', 'https://api.deepseek.com').replace(/\/+$/, ''),
    // 上游整体超时。流式响应下指「首字节 + 帧间隔」而非总时长
    timeoutMs: Number(env('DEEPSEEK_TIMEOUT_MS', '120000')),
  },


  auth: {
    // 为空表示不启用密码门，/api/auth 返回 gateEnabled=false
    password: env('ACCESS_PASSWORD'),
    sessionSecret: secret('SESSION_SECRET', env('SESSION_SECRET')),
    // 会话有效期（秒），默认 7 天
    sessionTtl: Number(env('SESSION_TTL', String(7 * 24 * 3600))),
    cookieName: env('SESSION_COOKIE', 'ds_session'),
    // 登录限流：窗口内最多尝试次数
    loginMaxAttempts: Number(env('LOGIN_MAX_ATTEMPTS', '10')),
    loginWindowSec: Number(env('LOGIN_WINDOW_SEC', '600')),
  },

  webauthn: {
    rpId: env('WEBAUTHN_RP_ID', 'localhost'),
    rpName: env('WEBAUTHN_RP_NAME', 'DeepSeek Studio'),
    secret: secret('WEBAUTHN_SECRET', env('WEBAUTHN_SECRET')),
    challengeTtl: Number(env('WEBAUTHN_CHALLENGE_TTL', '300')),
    timeoutMs: Number(env('WEBAUTHN_TIMEOUT_MS', '60000')),
    enabled: toBool(env('WEBAUTHN_ENABLED', 'true'), true),
  },

  store: {
    driver: env('STORE_DRIVER', 'file'),
    dir: (() => {
      const d = env('STORE_DIR', './data');
      return isAbsolute(d) ? d : resolve(ROOT, d);
    })(),
  },

  exec: {
    timeoutMs: Number(env('EXEC_TIMEOUT_MS', '5000')),
    maxCodeBytes: Number(env('EXEC_MAX_CODE_BYTES', '65536')),
  },

  publicDir: resolve(ROOT, env('PUBLIC_DIR', 'public')),
  // 子路径部署：BASE_PATH=/test 时整站挂在 https://host/test 下。
  // 入口剥前缀、出口给根绝对 URL 加前缀，见 server/lib/base-path.js。
  basePath: normalizeBasePath(env('BASE_PATH', '')),
  trustProxy: toBool(env('TRUST_PROXY', 'false'), false),
  // 强制会话 Cookie 带 Secure。反代只转发了 x-forwarded-proto 而未正确设置
  // 或无法保证协议头可信时，可显式打开。
  forceSecureCookie: toBool(env('FORCE_SECURE_COOKIE', 'false'), false),
  logLevel: env('LOG_LEVEL', 'info'),
};

/** 启动期配置自检。返回 { errors, warnings }，由入口决定如何处理。 */
export function validateConfig() {
  const errors = [];
  const warnings = [];

  if (!config.deepseek.apiKey) {
    errors.push('缺少 DEEPSEEK_API_KEY：/api/chat 无法调用上游模型。请在 .env 中配置。');
  } else if (!/^sk-[A-Za-z0-9]{16,}$/.test(config.deepseek.apiKey)) {
    warnings.push('DEEPSEEK_API_KEY 格式不像标准 DeepSeek Key（通常以 sk- 开头），请确认是否正确。');
  }

  if (!config.auth.password) {
    warnings.push('未设置 ACCESS_PASSWORD：密码门已关闭，站点将对任何访问者开放。');
  }

  if (ephemeral.length > 0) {
    warnings.push(
      `${ephemeral.join('、')} 未配置，本次启动已随机生成。` +
        '重启后会话与已注册的 WebAuthn 凭证将全部失效，生产环境请显式配置。',
    );
  }

  if (config.webauthn.rpId === 'localhost' && config.port !== 80) {
    warnings.push(`WEBAUTHN_RP_ID=localhost，请确保通过 http://localhost:${config.port} 访问，否则浏览器会拒绝注册凭证。`);
  }

  if (Number.isNaN(config.port) || config.port < 1 || config.port > 65535) {
    errors.push(`PORT 非法：${config.port}`);
  }

  return { errors, warnings };
}
