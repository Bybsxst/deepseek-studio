/**
 * 裸包兼容层：DSH 插件常直接 `import { defineTool } from '@deepseek-ai/dsh-tools'`，
 * 这些包在本站不存在，ESM 解析会在装载阶段直接抛
 * "Cannot find package ... imported from ..."。
 *
 * 做法：装载前递归扫描插件源码里的裸包 import，按用到的具名导出生成一个同名的
 * node_modules 垫片包。通用名字给惰性构造器，保证 import 能解析；少数插件在
 * 模块顶层就会调用（例如 schemastery 的 z.object、home-paths 的路径解析）的包，
 * 用下面的 SPECIAL_MODULES 给出可运行的轻实现。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SPEC_RE = /['"](@deepseek-ai\/[a-z0-9][a-z0-9._-]*)['"]/g;
const FROM_RE = /from\s*['"]([^'"]+)['"]/g;
const BARE_NAMED_RE = /import\s+(?:([\w$]+)\s*,\s*)?\{([^}]*)\}\s*from\s*['"](@deepseek-ai\/[\w.-]+)['"]/g;

const GENERATED = new Map(); // specifier -> Set(names)

const SPECIAL_MODULES = {
  '@deepseek-ai/schemastery': `
// 只用契约，不做校验：本站的插件加载器不消费 Config schema，只要求模块顶层
// 调 z.object / z.boolean().default() 时不抛错。每次调用返回同一个可链式对象。
const chain = () => new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === 'then') return undefined;
    if (prop === Symbol.toPrimitive) return () => undefined;
    if (prop === 'toString') return () => '[schema]';
    return () => chain();
  },
  apply() { return chain(); },
  construct() { return chain(); },
});
const z = () => chain();
for (const name of ['object','union','intersect','const','literal','enum','any','unknown','never','boolean','natural','number','string','array','dict','tuple','ref','transform','pipe']) {
  z[name] = () => chain();
}
export default z;
export const Schema = chain();
`,
  '@deepseek-ai/dsh-session': `
export const SessionId = (value) => value ?? (globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
export class Session {}
export default Session;
`,
  '@deepseek-ai/dsh-llm': `
export function createUserMessage(input = {}) {
  return { role: 'user', content: input.content ?? input.text ?? '', ...input };
}
export class BlockAssembler {
  constructor() { this.blocks = []; }
  add(block) { this.blocks.push(block); return this; }
  push(block) { return this.add(block); }
  finish() { return this.blocks; }
  text() { return this.blocks.map((b) => typeof b === 'string' ? b : b?.text ?? '').join(''); }
}
export const createAssistantMessage = (input = {}) => ({ role: 'assistant', content: '', ...input });
export default { createUserMessage, BlockAssembler };
`,
  '@deepseek-ai/dsh-scope': `
export const scopeOf = (value) => value?.scope ?? value?.root ?? value;
export const scopeChainOf = (value) => Array.isArray(value?.scopes) ? value.scopes : [value];
export const carrierKeyOf = (value) => value?.key ?? value;
`,
  '@deepseek-ai/dsh-home-paths': `
import os from 'node:os';
import path from 'node:path';
export const resolveDshHome = () => process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
export const resolveAgentsHome = () => process.env.DSH_AGENTS_HOME || path.join(os.homedir(), '.agents');
export const dshHomeDisplay = () => '~/.dsh';
export const expandHomePath = (value) => {
  const text = String(value ?? '');
  return text === '~' ? os.homedir() : text.startsWith('~/') ? path.join(os.homedir(), text.slice(2)) : text;
};
`,
  '@deepseek-ai/dsh-skill': `
export const escapeText = (value) => String(value ?? '');
export default { escapeText };
`,
  '@deepseek-ai/dsh-system-prompt': `
export const PERSONA_PREFIX_SECTION = 'PERSONA_PREFIX';
export default { PERSONA_PREFIX_SECTION };
`,
  '@deepseek-ai/dsh-lsp': `
import path from 'node:path';
export const finalExtension = (value) => path.extname(String(value ?? '')).toLowerCase();
export default { finalExtension };
`,
  '@deepseek-ai/dsh-timeout': `
export const MAX_TIMER_DELAY_MS = 2147483647;
export function deadline(_parent, ms, code) {
  const controller = new AbortController();
  const wait = Number(ms);
  const timer = Number.isFinite(wait) && wait > 0
    ? setTimeout(() => controller.abort(new Error(String(code ?? 'deadline exceeded'))), Math.min(wait, MAX_TIMER_DELAY_MS))
    : undefined;
  const dispose = () => { if (timer !== undefined) clearTimeout(timer); };
  return { signal: controller.signal, dispose, [Symbol.dispose]: dispose };
}
export const timeout = deadline;
`,
  '@deepseek-ai/dsh-subprocess': `
export class SubprocessExecutableNotFoundError extends Error {}
export function scrubbedParentEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (/TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL/i.test(key)) delete env[key];
  }
  return env;
}
export default { SubprocessExecutableNotFoundError, scrubbedParentEnv };
`,
  '@deepseek-ai/dsh-atomic-write': `
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const chains = new Map();
export function writeFileAtomic(file, data, options) {
  const target = String(file);
  mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2);
  writeFileSync(tmp, data, options);
  renameSync(tmp, target);
  return target;
}
export async function withFileLock(file, work) {
  const key = path.resolve(String(file));
  const previous = chains.get(key) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => work());
  chains.set(key, task);
  try { return await task; } finally { if (chains.get(key) === task) chains.delete(key); }
}
export const readJson = (file, fallback) => {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback; } catch { return fallback; }
};
`,
  '@deepseek-ai/dsh-credentials': `
export const credentialKey = (name) => String(name ?? '');
export default { credentialKey };
`,
  '@deepseek-ai/dsh-attachment': `
export const isImageAdmissionError = () => false;
`,
  '@deepseek-ai/dsh-agent': `
export async function assembleContextFor(_agent, value) { return value; }
export default { assembleContextFor };
`,
  '@deepseek-ai/dsh-hook-protocol': `
export const DEFAULT_HOOK_TIMEOUT_MS = 60000;
export const DEFAULT_STDERR_SUMMARY_MAX_CHARS = 2000;
export const appendHookInvoked = () => {};
export const appendHookResult = () => {};
export const createDetachedRuns = () => ({ add() {}, dispose() {} });
export function matchesMatcher(pattern, value) {
  if (pattern === undefined || pattern === null || pattern === '') return true;
  try { return new RegExp(String(pattern)).test(String(value ?? '')); } catch { return true; }
}
export function mergeHookOutputs(a = {}, b = {}) { return { ...a, ...b }; }
export async function runHook() { return { ok: true, output: {} }; }
`,
  '@deepseek-ai/dsh-tools': `
export const defineTool = (value) => value;
export function assertSupportedJsonSchema(schema) { return schema; }
`,
};

/** 这些包在 npm 上会继续拉 cordis 等内核依赖；本站用可运行轻实现覆盖，
 * 避免“装完一个又缺下一个”的无限连锁。 */
const FORCE_LOCAL = new Set([
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-lsp',
  '@deepseek-ai/dsh-lsp-stdio',
  '@deepseek-ai/dsh-tool-lsp',
  '@deepseek-ai/dsh-hook-protocol',
]);

function shimDir(specifier) {
  return path.join(process.cwd(), 'node_modules', specifier);
}

/** 从入口向上找 package.json，返回包根；找不到返回 null */
function packageRootOf(entry) {
  let dir = path.dirname(entry);
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function writeShimAt(dir, spec, names) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'),
    JSON.stringify({ name: spec, version: '0.0.0-host-shim', type: 'module', main: 'index.js' }, null, 2));
  writeFileSync(path.join(dir, 'index.js'), renderModule(spec, names));
}

/** 扫描一个文件里的裸包 import，并顺着相对 import 继续下钻 */
function scanFile(file, out, seen = new Set(), depth = 0) {
  if (depth > 12 || seen.has(file)) return;
  seen.add(file);
  let src;
  try { src = readFileSync(file, 'utf8'); } catch { return; }

  for (const m of src.matchAll(BARE_NAMED_RE)) {
    const spec = m[3];
    const names = m[2].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter((s) => s && !s.startsWith('type '));
    if (!out.has(spec)) out.set(spec, new Set());
    for (const n of names) out.get(spec).add(n);
  }
  for (const m of src.matchAll(SPEC_RE)) {
    if (!out.has(m[1])) out.set(m[1], new Set());
  }
  for (const m of src.matchAll(FROM_RE)) {
    const rel = m[1];
    if (!rel.startsWith('.')) continue;
    const base = path.resolve(path.dirname(file), rel);
    for (const candidate of [base, base + '.js', base + '.mjs', path.join(base, 'index.js')]) {
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) scanFile(candidate, out, seen, depth + 1);
      } catch { /* 读不到就跳过 */ }
    }
  }
}

/** 从插件入口向上找到包根，整棵 lib 都扫一遍（跳过 node_modules / client / map） */
function scanTree(entry, out) {
  let root = path.dirname(entry);
  for (let i = 0; i < 4; i += 1) {
    if (existsSync(path.join(root, 'package.json')) || path.basename(root) === 'lib') break;
    root = path.dirname(root);
  }
  const stack = [root];
  let scanned = 0;
  const seen = new Set();
  while (stack.length && scanned < 3000) {
    const dir = stack.pop();
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const item of entries) {
      if (item.name === 'node_modules' || item.name === 'client' || item.name === 'assets') continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) stack.push(full);
      else if (/\.(m?js)$/.test(item.name) && !item.name.endsWith('.map')) {
        scanFile(full, out, seen);
        scanned += 1;
      }
    }
  }
}

function renderGeneric(names) {
  const lines = [
    '// 由本站裸包兼容层生成：只为让 DSH 插件的 import 能解析。',
    'const Lazy = new Proxy(function () {}, {',
    '  get: () => Lazy,',
    '  apply: () => ({}),',
    '  construct: () => ({}),',
    '});',
  ];
  for (const name of [...names].sort()) lines.push(`export const ${name} = Lazy;`);
  lines.push('export default Lazy;');
  return lines.join('\n') + '\n';
}

function renderModule(spec, names) {
  if (SPECIAL_MODULES[spec]) return SPECIAL_MODULES[spec] + '\n';
  return renderGeneric(names);
}

/**
 * 确保插件用到的每一个 @deepseek-ai/* 裸包都有可解析的垫片。
 * @param {string} entry 插件入口绝对路径
 * @returns {Promise<{specifiers: string[], names: Record<string, string[]>}>}
 */
export async function ensureShims(entry) {
  const found = new Map();
  scanTree(entry, found);
  const localRoot = packageRootOf(entry);
  const localModules = localRoot ? path.join(localRoot, 'node_modules') : null;

  const written = [];
  for (const [spec, names] of found) {
    if (!GENERATED.has(spec)) GENERATED.set(spec, new Set());
    const merged = GENERATED.get(spec);
    const before = merged.size;
    for (const n of names) merged.add(n);
    const dir = shimDir(spec);
    const target = path.join(dir, 'index.js');
    const forceLocal = localModules && existsSync(localModules) && FORCE_LOCAL.has(spec);
    const needWrite = forceLocal || Boolean(SPECIAL_MODULES[spec]) || !existsSync(target) || merged.size !== before;
    if (!needWrite) continue;

    writeShimAt(dir, spec, merged);
    // 插件自己的 node_modules 优先级高于宿主根目录。真实 npm 包会继续 import
    // @deepseek-ai/cordis，形成缺包连锁；这些明确覆盖的包直接落本地垫片。
    if (forceLocal) writeShimAt(path.join(localModules, spec), spec, merged);
    written.push(spec);
  }

  // 真实包内部还会 import 只有它自己知道的 DSH 包（如 cordis）；这里预埋一份。
  if (localModules && existsSync(localModules)) {
    for (const spec of ['@deepseek-ai/cordis']) {
      if (!found.has(spec)) {
        writeShimAt(path.join(localModules, spec), spec, new Set());
        written.push(spec);
      }
    }
  }

  return { specifiers: [...found.keys()], written, names: Object.fromEntries([...found].map(([k, v]) => [k, [...v]])) };
}

/** 供 /api/dsh/status 之类展示用：当前垫片覆盖了哪些包 */
export function shimReport() {
  return [...GENERATED.entries()].map(([spec, names]) => ({ spec, names: [...names].sort() }));
}
