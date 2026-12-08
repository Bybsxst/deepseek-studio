import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** APK 静态分析服务（127.0.0.1:9023）的 Node 侧薄封装。 */

export const APK_FILES_DIR = process.env.APK_FILES_DIR || '/opt/ds-apk/files';
export const APK_WORK_DIR = process.env.APK_WORK_DIR || '/opt/ds-apk/work';
export const APK_HOST = process.env.APK_HOST || '127.0.0.1';
export const APK_PORT = Number(process.env.APK_PORT || 9023);
export const APK_ID_RE = /^apk-[a-z0-9-]{8,80}$/;

const TIMEOUT_MS = Number(process.env.APK_TIMEOUT_MS || 180_000);

function request(pathname, payload, { method = 'POST', timeout = TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const body = payload ? Buffer.from(JSON.stringify(payload)) : null;
    const req = http.request(
      {
        host: APK_HOST,
        port: APK_PORT,
        path: pathname,
        method,
        headers: body
          ? { 'Content-Type': 'application/json', 'Content-Length': body.length }
          : {},
        timeout,
      },
      (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { ok: false, error: raw.slice(0, 400) || `HTTP ${r.statusCode}` };
          }
          if (!r.statusCode || r.statusCode >= 400) {
            const err = new Error(parsed?.error || `APK 服务返回 ${r.statusCode}`);
            err.status = r.statusCode || 502;
            reject(err);
            return;
          }
          resolve(parsed);
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('APK 分析超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

export async function apkHealth() {
  return request('/health', null, { method: 'GET', timeout: 5000 });
}

export async function resolveApk(id) {
  if (typeof id !== 'string' || !APK_ID_RE.test(id)) throw new Error('APK id 不合法');
  const metaPath = join(APK_FILES_DIR, `${id}.json`);
  const metaRaw = await readFile(metaPath, 'utf8');
  const meta = JSON.parse(metaRaw);
  if (!meta || meta.id !== id) throw new Error('APK 元数据不匹配');
  const file = String(meta.file || `${id}.apk`);
  if (file !== file.split('/').pop() || file.includes('..')) throw new Error('APK 文件名不合法');
  const apkPath = join(APK_FILES_DIR, file);
  const st = await stat(apkPath);
  return { ...meta, path: apkPath, file, fileSize: st.size };
}

export async function analyzeApk(path) {
  const r = await request('/analyze', { path });
  if (!r.ok) throw new Error(r.error || 'APK 分析失败');
  return r.detail;
}

export async function reportApk(path) {
  const r = await request('/report', { path });
  if (!r.ok) throw new Error(r.error || 'APK 报告生成失败');
  return r.markdown;
}

export async function callApkTool(path, tool, args = {}) {
  const r = await request('/tool', { path, tool, args });
  if (!r.ok) throw new Error(r.error || 'APK 工具执行失败');
  return r.text;
}

function getJson(pathname, params = {}, timeout = 20_000) {
  const qs = new URLSearchParams(params).toString();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: APK_HOST,
        port: APK_PORT,
        path: qs ? `${pathname}?${qs}` : pathname,
        method: 'GET',
        timeout,
      },
      (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { ok: false, error: raw.slice(0, 400) || `HTTP ${r.statusCode}` };
          }
          if (!r.statusCode || r.statusCode >= 400 || parsed?.ok === false) {
            const err = new Error(parsed?.error || `APK 服务返回 ${r.statusCode}`);
            err.status = r.statusCode || 502;
            reject(err);
            return;
          }
          resolve(parsed);
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('APK 服务超时')));
    req.on('error', reject);
    req.end();
  });
}

export async function apkAction(payload, timeout = 30_000) {
  const r = await request('/action', payload, { timeout });
  if (r.ok === false) throw Object.assign(new Error(r.error || 'APK 操作失败'), { status: 400 });
  return r;
}

export async function apkJob(jobId) {
  return getJson('/job', { job: jobId }, 10_000);
}
