import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

/**
 * 沙箱执行入口（父进程侧）。
 *
 * 为什么用「独立子进程」而不是 worker_threads：
 *   worker 线程与主进程共享同一个 realm 的 process 对象。一旦 vm 被逃逸
 *   （实测 `globalThis.constructor.constructor("return process")()` 可行），
 *   攻击者就能读到主进程的全部环境变量 —— 包括 DEEPSEEK_API_KEY 与宿主云凭证。
 *   子进程可以用 `env: {}` 拉起，从根上消除这个泄露面。
 *
 * 三层隔离（详见 sandbox-worker.js 顶部注释）：
 *   1. 子进程 + 空环境变量 + Node 权限模型（--permission，不授予任何 fs/子进程/worker 权限）
 *   2. vm 全新上下文，无 Node 全局，禁 eval / new Function / WASM 编译
 *   3. vm timeout 中断同步死循环；父进程 SIGKILL 兜底异步挂起
 */

const WORKER_PATH = fileURLToPath(new URL('./sandbox-worker.js', import.meta.url));

const MAX_CONCURRENT = Number(process.env.EXEC_MAX_CONCURRENT || 4);
let running = 0;
const queue = [];

function acquire() {
  if (running < MAX_CONCURRENT) {
    running++;
    return Promise.resolve();
  }
  return new Promise((resolve) => queue.push(resolve));
}

function release() {
  running--;
  const next = queue.shift();
  if (next) {
    running++;
    next();
  }
}

/**
 * 在隔离沙箱中执行一段 JS。
 *
 * @param {string} code
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{ok:boolean, output:string, result?:any, error?:string}>}
 */
export async function runInSandbox(code, { timeoutMs = config.exec.timeoutMs } = {}) {
  if (typeof code !== 'string' || code.trim() === '') {
    return { ok: false, output: '', error: '没有可执行的代码' };
  }
  const bytes = Buffer.byteLength(code, 'utf8');
  if (bytes > config.exec.maxCodeBytes) {
    return {
      ok: false,
      output: '',
      error: `代码过长（${bytes} 字节，上限 ${config.exec.maxCodeBytes} 字节）`,
    };
  }

  await acquire();
  try {
    return await runOnce(code, timeoutMs);
  } finally {
    release();
  }
}

function runOnce(code, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let child;
    const stderr = [];

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill('SIGKILL');
      } catch {
        /* 已退出 */
      }
      resolve(value);
    };

    // 硬超时兜底：比子进程内部预算多留余量，让子进程有机会自己上报超时
    const timer = setTimeout(() => {
      finish({ ok: false, output: '', error: `执行超时（超过 ${timeoutMs}ms）` });
    }, timeoutMs + 1500);
    if (timer.unref) timer.unref();

    try {
      child = fork(WORKER_PATH, [], {
        // 关键：空环境。即使沙箱被逃逸也读不到任何宿主密钥
        env: {},
        // 权限模型：仅允许读取 worker 脚本自身，不授予 fs 写、子进程、worker、wasi 等权限
        execArgv: ['--permission', `--allow-fs-read=${WORKER_PATH}`],
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        // 不继承父进程 cwd 之外的任何东西；序列化走 IPC
        serialization: 'json',
      });
    } catch (err) {
      return finish({ ok: false, output: '', error: `沙箱启动失败：${err?.message ?? err}` });
    }

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d) => {
      // 限制 stderr 累积，避免异常输出撑爆内存
      if (stderr.join('').length < 8192) stderr.push(d);
    });
    // 吞掉 stdout，沙箱不应往父进程标准输出写东西
    child.stdout?.resume();

    child.once('message', (msg) => {
      finish({
        ok: msg?.ok === true,
        output: typeof msg?.output === 'string' ? msg.output : '',
        ...(msg?.result !== undefined ? { result: msg.result } : {}),
        ...(msg?.error ? { error: String(msg.error) } : {}),
      });
    });

    child.once('error', (err) => {
      finish({ ok: false, output: '', error: `沙箱异常：${err?.message ?? err}` });
    });

    child.once('exit', (exitCode, signal) => {
      // 正常路径下 message 先到达；这里兜住 OOM / 被权限模型拒绝 / 崩溃
      const detail = stderr.join('').trim().split('\n')[0] ?? '';
      finish({
        ok: false,
        output: '',
        error:
          signal === 'SIGKILL'
            ? `执行超时（超过 ${timeoutMs}ms）`
            : `沙箱异常退出（code=${exitCode}）${detail ? `：${detail.slice(0, 200)}` : ''}`,
      });
    });

    child.send({ code, timeoutMs }, (err) => {
      if (err) finish({ ok: false, output: '', error: `无法向沙箱投递代码：${err.message}` });
    });
  });
}

/** 仅供测试：读取当前并发状态 */
export function __sandboxStats() {
  return { running, queued: queue.length, maxConcurrent: MAX_CONCURRENT };
}
