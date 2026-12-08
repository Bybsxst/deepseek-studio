import http from 'node:http';
import { sendJson, sendError } from '../lib/http.js';

/**
 * POST /api/asr
 * 接收浏览器上传的音频（webm/opus、mp4、wav 等），转发给本机 ASR 服务识别。
 * 契约：请求体为原始音频字节，Content-Type 为音频 MIME；响应 { text }
 */

const ASR_HOST = process.env.ASR_HOST || '127.0.0.1';
const ASR_PORT = Number(process.env.ASR_PORT || 9021);
const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 90000;

function readRaw(req, res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(Object.assign(new Error(message), { status }));
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) return fail(413, '音频过大');
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function forward(audio, contentType) {
  return new Promise((resolve, reject) => {
    const upstream = http.request(
      {
        host: ASR_HOST,
        port: ASR_PORT,
        path: '/asr',
        method: 'POST',
        headers: {
          'Content-Type': contentType || 'application/octet-stream',
          'Content-Length': audio.length,
        },
        timeout: TIMEOUT_MS,
      },
      (r) => {
        const parts = [];
        r.on('data', (c) => parts.push(c));
        r.on('end', () => {
          const raw = Buffer.concat(parts).toString('utf8');
          let body = {};
          try { body = raw ? JSON.parse(raw) : {}; } catch { body = { error: raw.slice(0, 200) }; }
          resolve({ status: r.statusCode || 502, body });
        });
      },
    );
    upstream.on('timeout', () => upstream.destroy(new Error('ASR 超时')));
    upstream.on('error', reject);
    upstream.end(audio);
  });
}

export async function handleAsr(req, res) {
  let audio;
  try {
    audio = await readRaw(req, res);
  } catch (err) {
    return sendError(res, err.status || 400, err.message);
  }
  if (!audio || audio.length < 500) return sendError(res, 400, '音频为空');

  try {
    const { status, body } = await forward(audio, req.headers['content-type']);
    if (status !== 200) {
      return sendError(res, status === 413 ? 413 : 502, body?.error || '语音识别失败', body?.detail);
    }
    return sendJson(res, 200, { text: String(body?.text ?? '') });
  } catch (err) {
    const msg = /ECONNREFUSED/.test(String(err?.code)) ? '语音识别服务未启动' : '语音识别服务异常';
    return sendError(res, 502, msg, err?.message);
  }
}
