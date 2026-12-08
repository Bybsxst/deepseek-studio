/**
 * 测试环境变量。
 *
 * 必须在任何其他模块之前 import —— ESM 的 import 会被提升并按顺序求值，
 * 而 server/config.js 在模块求值期就读取环境变量，晚了就来不及了。
 */
process.env.PORT = process.env.TEST_PORT || '3999';
process.env.HOST = '127.0.0.1';
process.env.ACCESS_PASSWORD = 'test-password-123';
process.env.STORE_DRIVER = 'memory';
process.env.WEBAUTHN_RP_ID = 'localhost';
process.env.WEBAUTHN_RP_NAME = 'DeepSeek Studio Test';
// config 默认会按 PORT 推导 localhost origin，这里显式指定以覆盖测试端口
process.env.WEBAUTHN_ORIGINS = `http://localhost:${process.env.PORT}`;
process.env.SESSION_SECRET = 'test-session-secret-do-not-use-in-prod';
process.env.WEBAUTHN_SECRET = 'test-webauthn-secret-do-not-use-in-prod';
process.env.EXEC_TIMEOUT_MS = '1500';
process.env.LOGIN_MAX_ATTEMPTS = '3';
process.env.LOGIN_WINDOW_SEC = '600';
process.env.LOG_LEVEL = 'error';
// 生产部署可能把 BASE_PATH 写进 .env（整站在 /test 下），单测一律按根路径验证，
// 否则在 /opt 目录跑测试会被子路径重定向带偏
process.env.BASE_PATH = '';
// 单测不打真实上游；需要联网的测试单独标记
process.env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sk-test-dummy-key-0000000000';

export const TEST_PORT = Number(process.env.PORT);
export const TEST_ORIGIN = process.env.WEBAUTHN_ORIGINS;
export const TEST_PASSWORD = process.env.ACCESS_PASSWORD;
