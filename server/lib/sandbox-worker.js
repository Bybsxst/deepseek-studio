import vm from 'node:vm';
import { inspect } from 'node:util';

/**
 * 沙箱执行子进程。
 *
 * 隔离设计（纵深防御，三层）：
 *
 *  1. **独立子进程 + 空环境变量 + Node 权限模型**（真正的边界）
 *     由 sandbox.js 用 `env: {}` 与 `--permission` 拉起。即使沙箱内代码完成
 *     完全逃逸、拿到本进程的 `process`，也读不到任何宿主环境变量（API Key、
 *     云凭证等），且 fs / child_process / worker 均被权限模型拒绝。
 *     这一层是关键 —— node:vm 单独使用时**不是**安全边界：
 *     把宿主 realm 创建的对象当 sandbox 传入，其原型链会通回宿主 realm，
 *     `globalThis.constructor.constructor("return process")()` 即可逃逸
 *     （实测可读出宿主全部环境变量）。
 *
 *  2. **vm 上下文**：无 require / process / Node 全局，禁 eval / new Function / WASM 编译
 *
 *  3. **超时**：vm 的 timeout 中断同步死循环；子进程侧再 SIGKILL 兜底异步挂起
 */

const MAX_OUTPUT_CHARS = 64 * 1024;


/**
 * 输出缓冲。bootstrap 之后由 vm 内部数组接管（见下方 console 构造）。
 * 宿主侧不再提供任何函数给 sandbox 使用。
 */
let lines = [];

/**
 * 在 vm 内部构造 console 的引导脚本。
 * 关键点：console 的每个方法都必须是 vm realm 的函数。
 * 之前直接把宿主对象 { log: (...a) => push(...) } 塞进 context，
 * 于是 `console.log.constructor.constructor("return process")()` 能拿回宿主 realm
 * 的 process，绕过了「空环境变量」这一层。
 */
const BOOTSTRAP = String.raw`
(() => {
  const out = [];
  let used = 0;
  let truncated = false;
  const LIMIT = ${MAX_OUTPUT_CHARS};
  const fmt = (v) => {
    if (typeof v === 'string') return v;
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'function') return '[Function ' + (v.name || 'anonymous') + ']';
    if (typeof v === 'bigint') return String(v) + 'n';
    if (typeof v === 'symbol') return String(v);
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  };
  const push = (prefix, args) => {
    if (truncated) return;
    const text = args.map(fmt).join(' ');
    if (used + text.length > LIMIT) {
      truncated = true;
      out.push('…（输出过长，已截断）');
      return;
    }
    used += text.length + 1;
    out.push(prefix ? prefix + ' ' + text : text);
  };
  const c = {
    log: (...a) => push('', a), info: (...a) => push('', a), debug: (...a) => push('', a),
    warn: (...a) => push('⚠', a), error: (...a) => push('✖', a), trace: (...a) => push('', a),
    table: (...a) => push('', a), dir: (...a) => push('', a),
    group: () => {}, groupEnd: () => {}, time: () => {}, timeEnd: () => {},
    assert: (ok, ...a) => { if (!ok) push('✖', ['Assertion failed:', ...a]); },
  };
  Object.defineProperty(globalThis, 'console', { value: c, enumerable: false, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__sandboxOut', { value: out, enumerable: false, writable: false, configurable: false });
})();
`;

function toResultValue(value) {
  if (value === undefined) return { hasResult: false };
  const t = typeof value;
  if (value === null || t === 'string' || t === 'number' || t === 'boolean') {
    return { hasResult: true, result: value };
  }
  if (t === 'bigint') return { hasResult: true, result: `${value}n` };
  if (t === 'function') return { hasResult: true, result: `[Function ${value.name || 'anonymous'}]` };
  try {
    return { hasResult: true, result: inspect(value, { depth: 3, colors: false, breakLength: 120 }) };
  } catch {
    return { hasResult: true, result: String(value) };
  }
}

function reply(payload) {
  try {
    process.send(payload);
  } catch {
    /* 父进程已断开，无需回复 */
  }
}

process.once('message', async (msg) => {
  const code = String(msg?.code ?? '');
  const timeoutMs = Number(msg?.timeoutMs) || 5000;
  const startedAt = Date.now();
  const syncBudget = Math.max(50, Math.floor(timeoutMs * 0.8));

  // 创建一个全新的空上下文，不注入任何宿主对象。
  // 传宿主 realm 的对象当 sandbox（哪怕只是 {console}）会让其原型链通回宿主 realm，
  // 从而可用 globalThis.constructor.constructor(...) 逃逸 —— 这是必须避免的。
  let context;
  try {
    context = vm.createContext(undefined, {
      codeGeneration: { strings: false, wasm: false },
      name: 'exec-sandbox',
    });
  } catch (err) {
    return reply({ ok: false, output: '', error: `创建沙箱失败：${err.message}` });
  }

  // console 完全在 vm 内部构造，宿主不向 context 传任何函数或对象。
  try {
    vm.runInContext(BOOTSTRAP, context, { filename: 'sandbox-console.js' });
  } catch (err) {
    return reply({ ok: false, output: '', error: `初始化沙箱失败：${err?.message ?? err}` });
  }
  // 取出 vm realm 的数组引用；元素都是 vm 内生成的字符串，宿主只读不写。
  lines = vm.runInContext('globalThis.__sandboxOut', context);

  let raw;
  try {
    raw = vm.runInContext(code, context, {
      timeout: syncBudget,
      displayErrors: true,
      breakOnSigint: true,
      filename: 'sandbox-user-code.js',
    });
  } catch (err) {
    // 必须精确匹配 Node 的超时错误，不能用宽松的 /timed?\s*out/ ——
    // 那个模式里的 time+out 会匹配上标识符 setTimeout 本身，
    // 导致 "setTimeout is not defined" 被误报成「执行超时」。
    const isTimeout =
      err?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ||
      /^Script execution timed out/i.test(err?.message ?? '');
    return reply({
      ok: false,
      output: lines.join('\n'),
      error: isTimeout ? `执行超时（超过 ${timeoutMs}ms）` : (err?.message ?? String(err)),
    });
  }

  // 支持顶层返回 Promise 的代码
  let value = raw;
  if (raw && typeof raw.then === 'function') {
    const remaining = Math.max(50, timeoutMs - (Date.now() - startedAt));
    try {
      value = await Promise.race([
        raw,
        new Promise((_, reject) => {
          const t = setTimeout(() => reject(new Error('__TIMEOUT__')), remaining);
          if (t.unref) t.unref();
        }),
      ]);
    } catch (err) {
      return reply({
        ok: false,
        output: lines.join('\n'),
        error:
          err?.message === '__TIMEOUT__'
            ? `执行超时（超过 ${timeoutMs}ms）`
            : (err?.message ?? String(err)),
      });
    }
  }

  const { hasResult, result } = toResultValue(value);
  reply({
    ok: true,
    output: lines.join('\n'),
    ...(hasResult ? { result } : {}),
  });
});
