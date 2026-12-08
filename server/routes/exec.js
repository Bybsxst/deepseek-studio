import { runInSandbox } from '../lib/sandbox.js';
import { sendJson, sendError, readJsonBody } from '../lib/http.js';
import { config } from '../config.js';

/**
 * POST /api/exec
 *
 * 前端契约：<- {code}  ->  {ok, output, result, error}
 * 前端按钮文案承诺：「无文件 / 无网络 / 无子进程，5 秒超时」。
 *
 * ⚠️ 沙箱基于 node:vm，不是安全边界。仅适合本地/可信环境。
 *    暴露公网前请替换为 isolated-vm 或容器隔离（见 DESIGN.md 7.5）。
 */
export async function handleExec(req, res) {
  let body;
  try {
    body = await readJsonBody(req, res, { limitBytes: config.exec.maxCodeBytes + 4096 });
  } catch (err) {
    return sendError(res, err.status ?? 400, err.message);
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (!code.trim()) return sendError(res, 400, '没有可执行的代码');

  try {
    const result = await runInSandbox(code);
    sendJson(res, 200, result);
  } catch (err) {
    sendError(res, 500, '沙箱执行失败', err?.message ?? String(err));
  }
}
