import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';

/**
 * POST /api/exec/python
 *
 * 契约：<- {code}  ->  {ok, output, result, error, blocked?}
 * 只执行「低危」代码：白名单模块 + 白名单内置函数，静态检查不通过直接拒绝，
 * 不进入执行阶段。真正的账号隔离/网络隔离由部署环境保证，见 README。
 */

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'py_sandbox.py');
const TIMEOUT_MS = 6000;
const MAX_CODE = 20000;
const MAX_OUTPUT = 8000;

function runPython(code) {
  return new Promise((resolve) => {
    const child = spawn(process.env.PYTHON_BIN || '/usr/bin/python3', ['-I', '-S', '-B', RUNNER], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' },
      cwd: '/tmp',
      timeout: TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });

    let out = '';
    child.stdin.on('error', () => { /* 子进程提前退出时避免 EPIPE 变成未捕获异常 */ });
    let err = '';
    child.stdout.on('data', (c) => { if (out.length < MAX_OUTPUT * 2) out += c.toString('utf8'); });
    child.stderr.on('data', (c) => { if (err.length < 4000) err += c.toString('utf8'); });
    child.on('error', (e) => resolve({ ok: false, error: `执行器启动失败：${e.message}` }));
    child.on('close', (codeNum, signal) => {
      if (signal === 'SIGKILL' || codeNum === null) {
        return resolve({ ok: false, error: '执行超时（限制 5 秒）' });
      }
      const text = out.trim();
      if (!text) return resolve({ ok: false, error: err.trim().slice(0, 400) || '执行器无输出' });
      try {
        const payload = JSON.parse(text);
        resolve(payload);
      } catch {
        resolve({ ok: false, error: err.trim().slice(0, 400) || '执行器返回异常' });
      }
    });

    child.stdin.end(code);
  });
}

export async function handleExecPython(req, res) {
  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: MAX_CODE + 4096 });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (!code.trim()) return sendError(res, 400, '没有可执行的代码');
  if (code.length > MAX_CODE) return sendError(res, 413, '代码过长');

  const result = await runPython(code);
  const text = String(result.output ?? '').slice(0, MAX_OUTPUT);
  sendJson(res, 200, {
    ok: Boolean(result.ok),
    output: text,
    result: result.result ?? null,
    error: result.error ?? null,
    blocked: result.blocked ?? null,
  });
}
