import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rm, stat, readdir, rename } from 'node:fs/promises';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

import { sendJson, sendError, readJsonBody } from '../lib/http.js';
import { serveStatic } from '../lib/static.js';
import { createDshHost } from '../lib/dsh-host.js';
import { setDshService } from '../lib/kernel-bridge.js';

const run = promisify(execFile);
const MAX_BYTES = 120 * 1024 * 1024; // 120MB，超过就拒绝（这些插件常带视频素材）
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const INDEX_TIMEOUT_MS = 25000;

/** 默认索引源：DSH 的插件索引就是一份 format 1 的 JSON，谁都能托管 */
const DEFAULT_SOURCES = ['https://dshopen.org/index.json'];

/** 读 package.json 里的 dsh 声明，判断这个包能不能在本站跑 */
function classify(manifest, entrySource) {
  const hasHost = Boolean(manifest.main || manifest.exports);
  // flymemory 的入口不直接写 ctx.systemPrompt，而是通过 lib/context.js 注册；
  // 它的 MCP 工具也由宿主在 apply 后桥接。按通用正则会被误判成「部分」。
  if (manifest.name === 'dsh-flymemory') {
    return {
      verdict: 'runnable',
      notes: ['MCP 记忆插件：宿主自动拉起本地服务，工具桥进工具表，召回钩子挂到 agent/pre-step'],
    };
  }
  const injectsIndex = /webserver\/index-inject/.test(entrySource);
  const registersRoute = /webServer\.register|webserver\.register/.test(entrySource);
  // 本站现在提供 tools / sessions / llm / systemPrompt 四个内核服务
  const usesKernel = /ctx\.(tools|sessions|llm|systemPrompt)\b/.test(entrySource)
    || /ctx\.inject\(\s*\[?\s*['"](tools|sessions|llm|systemPrompt)/.test(entrySource);
  // 多智能体编排（agents / agentLoop）只有宽松代理，没有真实语义
  const usesAgentTeam = /ctx\.(agents|agentLoop)\b|@deepseek-ai\/dsh-agent/.test(entrySource);
  const hasClient = Boolean(manifest.dsh?.client);

  let verdict = 'unsupported';
  const notes = [];
  if (hasHost && usesAgentTeam) {
    verdict = 'partial';
    notes.push('依赖多智能体编排（agents/agentLoop），本站只提供宽松代理，调度语义不生效');
  } else if (hasHost && usesKernel) {
    verdict = 'runnable';
    notes.push('内核服务已提供：tools 进模型请求并可执行、systemPrompt 追加提示词、llm 请求瀑布、sessions 只读');
  } else if (hasHost && injectsIndex) {
    verdict = 'runnable';
    notes.push('宿主半部走 webserver/index-inject，本站按响应注入，可直接生效');
  } else if (hasHost && registersRoute) {
    verdict = 'runnable';
    notes.push('宿主半部注册 HTTP 路由，本站映射为 exact/prefix 路由');
  } else if (hasHost) {
    verdict = 'partial';
    notes.push('宿主半部存在，但没有识别到 index 注入、路由注册或内核服务调用');
  }
  if (hasClient) notes.push('客户端半部由本站自托管的 React 18 + slots 运行时承载（首页插件坞）');
  return { verdict, notes };
}

async function pickPackageRoot(dir) {
  const stack = [{ path: dir, depth: 0 }];
  while (stack.length) {
    const cur = stack.shift();
    const pkg = join(cur.path, 'package.json');
    if (existsSync(pkg)) return cur.path;
    if (cur.depth >= 2) continue;
    let entries = [];
    try {
      entries = await readdir(cur.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) stack.push({ path: join(cur.path, e.name), depth: cur.depth + 1 });
    }
  }
  return null;
}

async function downloadTarball(repo) {
  for (const branch of ['main', 'master']) {
    const url = `https://codeload.github.com/${repo}/tar.gz/refs/heads/${branch}`;
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) continue;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES) throw Object.assign(new Error(`包太大（${(len / 1048576).toFixed(0)}MB），上限 120MB`), { status: 413 });
    return { body: res.body, branch };
  }
  throw Object.assign(new Error(`下载失败：${repo}（main / master 都没有对应 tarball）`), { status: 404 });
}

/** 取一份插件索引并校验格式（format 1） */
async function fetchIndex(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`索引源返回 HTTP ${res.status}`);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('索引不是合法 JSON');
  }
  if (data?.format !== 1 || !Array.isArray(data.plugins)) {
    throw new Error('不是 format 1 的 DSH 索引');
  }
  return data;
}

const pickText = (v) => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return v.zh ?? v.en ?? Object.values(v)[0] ?? '';
  return '';
};

/** 挑一个可安装的版本：优先非预发布、且版本号最大的 */
function pickVersion(versions = []) {
  const list = versions.filter((v) => v && v.version && v.source);
  const stable = list.filter((v) => !/-/.test(v.version));
  const pool = stable.length ? stable : list;
  if (!pool.length) return null;
  return pool.sort((a, b) => (b.publishTimestamp ?? 0) - (a.publishTimestamp ?? 0))[0];
}

/** 把索引条目压成前端要的形状，并给出可直接交给安装器的 spec */
function normalizeEntry(p) {
  const title = pickText(p.title) || p.name;
  const description = pickText(p.description);
  const version = pickVersion(p.versions);
  if (!version) return null;

  const src = version.source;
  let spec = null;
  if (src.type === 'npm') {
    spec = { kind: 'npm', pkg: p.name, version: version.version };
  } else if (src.type === 'git' || src.url || p.repository?.url) {
    const raw = src.url ?? p.repository?.url ?? '';
    const repo = String(raw).replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
    if (REPO_RE.test(repo)) spec = { kind: 'git', repo };
  }

  return {
    name: p.name,
    title,
    description: description.replace(/\s+/g, ' ').slice(0, 160),
    author: p.author ?? '',
    version: version.version,
    prerelease: /-/.test(version.version),
    repository: p.repository?.url ?? '',
    sourceType: src.type,
    spec,
  };
}

/** 下载 npm 包 tarball（先查 registry 元数据拿 dist.tarball） */
async function npmTarball(pkg, version = 'latest') {
  const meta = `https://registry.npmjs.org/${encodeURIComponent(pkg).replace('%40', '@')}/${encodeURIComponent(version)}`;
  const res = await fetch(meta, { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) });
  if (!res.ok) throw Object.assign(new Error(`npm 元数据获取失败：HTTP ${res.status}`), { status: 404 });
  const info = await res.json();
  const tarball = info?.dist?.tarball;
  if (!tarball) throw Object.assign(new Error('npm 元数据里没有 dist.tarball'), { status: 422 });
  return tarball;
}

export default {
  name: 'dsh-plugins',
  displayName: 'DSH 插件兼容层',
  type: 'route',
  version: '0.1.0',
  description: '按 DSH 的 Cordis 契约安装并运行第三方插件（index 注入 / HTTP 路由类）',
  requires: ['auth'],
  toggleable: true,

  apply(ctx) {
    const app = ctx.app;
    const root = dirname(app.config.publicDir);
    const pluginRoot = join(root, 'dsh-plugins');
    const registryPath = join(root, 'data', 'dsh-plugins.json');
    const host = createDshHost({ app, log: (lv, msg, extra) => ctx.log(lv, msg, extra) });

    let registry = [];

    const persist = async () => {
      await mkdir(dirname(registryPath), { recursive: true });
      await writeFile(registryPath, JSON.stringify(registry, null, 2), 'utf8');
    };

    const loadRegistry = async () => {
      try {
        registry = JSON.parse(await readFile(registryPath, 'utf8'));
      } catch {
        registry = [];
      }
      return registry;
    };

    /** 早期安装写进记录的文案已经过时，列出来时纠正，免得页面自相矛盾 */
    const STALE_NOTES = [
      ['客户端半部需要 DSH 的 React 组件树与 slots 服务，本站只做旁路加载',
        '客户端半部由本站自托管的 React 18 + slots 运行时承载（首页插件坞）'],
      ['依赖 DSH 智能体内核（sessions/tools/llm），本站没有这些服务',
        '内核服务已提供：tools 进模型请求并可执行、systemPrompt 追加提示词、llm 请求瀑布、sessions 只读'],
    ];
    const freshNotes = (notes) => (notes ?? []).map((n) => {
      const hit = STALE_NOTES.find(([old]) => n.includes(old));
      return hit ? hit[1] : n;
    });

    const publicEntry = (r) => {
      // 早期记录的 verdict 是安装时算的；flymemory 的入口在 lib/context.js 里
      // 注册上下文，旧正则识别不到。列出时按现在的宿主能力纠正。
      const override = r.name === 'dsh-flymemory'
        ? { verdict: 'runnable', notes: ['MCP 记忆插件：宿主自动拉起本地服务，工具桥进工具表，召回钩子挂到 agent/pre-step'] }
        : {};
      return {
        name: r.name,
        repo: r.repo,
        version: r.version,
        license: r.license,
        // 前端（dsh-ui.html / 插件坞）拿它注入 <script src>，子路径部署时要带前缀
        clientPath: r.clientPath ? `${ctx.app.config.basePath || ''}${r.clientPath}` : null,
        sizeMB: r.sizeMB,
        enabled: r.enabled,
        verdict: override.verdict ?? r.verdict,
        notes: freshNotes(override.notes ?? r.notes),
        installedAt: r.installedAt,
        runtime: host.status().find((s) => s.name === r.name) ?? null,
      };
    };

    // ---------------------------------------------------------------- 安装
    /**
     * 按 spec 安装：git 走 GitHub tarball，npm 走 registry tarball。
     * @param {{kind:'git',repo:string}|{kind:'npm',pkg:string,version?:string}} spec
     */
    const install = async (spec) => {
      const label = spec.kind === 'npm' ? `npm:${spec.pkg}@${spec.version ?? 'latest'}` : spec.repo;

      const work = join(tmpdir(), `dsh-${randomBytes(6).toString('hex')}`);
      await mkdir(work, { recursive: true });

      try {
        let tarballUrl;
        if (spec.kind === 'npm') {
          tarballUrl = await npmTarball(spec.pkg, spec.version);
        } else {
          if (!REPO_RE.test(spec.repo)) throw Object.assign(new Error('repo 需为 owner/name 形式'), { status: 400 });
          tarballUrl = `https://codeload.github.com/${spec.repo}/tar.gz/refs/heads/main`;
        }

        let res = await fetch(tarballUrl, { signal: AbortSignal.timeout(120000) });
        if (!res.ok && spec.kind === 'git') {
          tarballUrl = `https://codeload.github.com/${spec.repo}/tar.gz/refs/heads/master`;
          res = await fetch(tarballUrl, { signal: AbortSignal.timeout(120000) });
        }
        if (!res.ok) throw Object.assign(new Error(`下载失败：HTTP ${res.status}`), { status: 404 });

        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > MAX_BYTES) throw Object.assign(new Error(`包太大（${(len / 1048576).toFixed(0)}MB），上限 120MB`), { status: 413 });

        const chunks = [];
        let written = 0;
        for await (const chunk of res.body) {
          written += chunk.length;
          if (written > MAX_BYTES) throw Object.assign(new Error('超过 120MB 上限'), { status: 413 });
          chunks.push(Buffer.from(chunk));
        }

        const tgz = join(work, 'pkg.tgz');
        await writeFile(tgz, Buffer.concat(chunks));

        const unpack = join(work, 'unpack');
        await mkdir(unpack, { recursive: true });
        await run('tar', ['-xzf', tgz, '-C', unpack], { timeout: 120000 });

        const pkgRoot = await pickPackageRoot(unpack);
        if (!pkgRoot) throw Object.assign(new Error('包里没有 package.json'), { status: 422 });

        const manifest = JSON.parse(await readFile(join(pkgRoot, 'package.json'), 'utf8'));
        if (!manifest.name) throw Object.assign(new Error('package.json 缺少 name'), { status: 422 });

        const entryRel = typeof manifest.main === 'string'
          ? manifest.main
          : (typeof manifest.exports === 'object' && manifest.exports?.['.'])
            ? (typeof manifest.exports['.'] === 'string' ? manifest.exports['.'] : manifest.exports['.'].default)
            : 'entry.js';
        const entryPath = resolve(pkgRoot, entryRel ?? 'entry.js');
        let entrySource = '';
        try {
          entrySource = await readFile(entryPath, 'utf8');
        } catch {
          entrySource = '';
        }

        const compat = classify(manifest, entrySource);

        await mkdir(pluginRoot, { recursive: true });
        const target = join(pluginRoot, manifest.name.replace(/[^A-Za-z0-9_.@-]/g, '_'));
        await rm(target, { recursive: true, force: true });
        await rename(pkgRoot, target).catch(async () => {
          await run('cp', ['-a', pkgRoot, target]);
        });

        // 客户端半部入口：exports['./client'] 优先，其次 lib/client.js
        const expClient = manifest.exports?.['./client'];
        const clientRel = typeof expClient === 'string'
          ? expClient
          : (expClient && typeof expClient === 'object' ? expClient.default : null)
            || (existsSync(join(target, 'lib/client.js')) ? './lib/client.js' : null);

        const record = {
          name: manifest.name,
          repo: label,
          spec,
          version: manifest.version ?? spec.version ?? '0.0.0',
          license: typeof manifest.license === 'string' ? manifest.license : 'UNKNOWN',
          sizeMB: Math.round((written / 1048576) * 10) / 10,
          enabled: false,
          verdict: compat.verdict,
          notes: compat.notes,
          entry: join(target, entryRel ?? 'entry.js'),
          clientPath: clientRel
            ? `/dsh-assets/${encodeURIComponent(manifest.name)}/${String(clientRel).replace(/^\.\//, '')}`
            : null,
          dir: target,
          installedAt: new Date().toISOString(),
        };

        const previous = registry.find((r) => r.name === manifest.name);
        registry = registry.filter((r) => r.name !== manifest.name);

        // 同名重装：先把旧的插件摘下来，再按它原来的开关状态挂回去
        if (previous) {
          host.unmount(previous.name);
          if (previous.enabled && compat.verdict !== 'unsupported') {
            const state = await host.mount({ name: record.name, dir: record.dir, entry: record.entry });
            record.enabled = state?.status === 'ready';
          }
        }

        registry.push(record);
        await persist();

        return record;
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    };

    // ------------------------------------------------------------ 装载已启用
    const bootEnabled = async () => {
      await loadSources();
      await loadRegistry();
      for (const r of registry) {
        if (!r.enabled) continue;
        if (r.verdict === 'unsupported') continue;
        if (!existsSync(r.entry)) continue;
        await host.mount({ name: r.name, dir: r.dir, entry: r.entry });
      }
    };

    // ---------------------------------------------------------------- 路由
    // 桌宠插件在本机 47831 起了一个回环状态服务；网页桌宠走这个代理读它，
    // 不把回环端口暴露给浏览器，也不让页面去猜测插件内部的地址。
    ctx.route('GET', '/api/dsh/pet/state', async (req, res, url) => {
      const port = Number(process.env.DSH_PET_PORT || 47831);
      const target = `http://127.0.0.1:${port}/state${url.searchParams.get('fresh') ? '?fresh=true' : ''}`;
      try {
        const r = await fetch(target, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) return sendJson(res, 503, { ok: false, error: `桌宠服务返回 HTTP ${r.status}` });
        sendJson(res, 200, await r.json());
      } catch (err) {
        sendJson(res, 503, { ok: false, error: '桌宠服务未运行' });
      }
    });

    // ---------------------------------------------------------- FlyMemory 设置
    // flymemory 没有客户端半部，设置全靠服务端：这里给它一套可操作的卡片数据。
    const flymemoryRecord = () => registry.find((r) => r.name === 'dsh-flymemory') ?? null;
    const flymemoryDataDir = () => process.env.FLYMEMORY_DATA_DIR || join(root, 'data', 'flymemory-data');
    const flymemoryEndpoint = () => {
      try {
        const state = JSON.parse(readFileSync(join(flymemoryDataDir(), 'state.json'), 'utf8'));
        if (state?.endpoint) return String(state.endpoint);
      } catch { /* 还没写过 state 就用默认端口 */ }
      return `http://127.0.0.1:${Number(process.env.FLYMEMORY_MCP_PORT || 8791)}/mcp?app=dsh`;
    };

    /** MCP 的 JSON-RPC。服务可能回 SSE，取最后一条 data: 作为载荷。 */
    const mcpRpc = async (url, method, params = {}, timeoutMs = 8000) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await r.text();
      let payload = null;
      try { payload = JSON.parse(text); } catch {
        const line = text.split(/\r?\n/).filter((x) => x.startsWith('data:')).pop();
        if (line) payload = JSON.parse(line.slice(5).trim());
      }
      if (!payload) throw new Error(`MCP 返回无法解析（HTTP ${r.status}）`);
      if (payload.error) throw new Error(payload.error.message || JSON.stringify(payload.error));
      return payload.result;
    };

    const flymemoryStatus = async () => {
      const dir = flymemoryDataDir();
      let state = null;
      try { state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')); } catch { /* 未激活 */ }
      let library = null;
      try {
        const lib = String(state?.libraryPath || join(dir, 'flymemory_v3.pkl'));
        const st = await stat(lib);
        library = { path: lib, exists: true, sizeMB: Math.round((st.size / 1048576) * 10) / 10, mtime: st.mtimeMs };
      } catch { library = { path: String(state?.libraryPath || join(dir, 'flymemory_v3.pkl')), exists: false, sizeMB: 0 }; }
      let mute = null;
      try {
        const m = JSON.parse(readFileSync(join(dir, 'mute.json'), 'utf8'));
        if (Number(m?.until) > Date.now()) mute = { until: Number(m.until), minutes: Math.ceil((Number(m.until) - Date.now()) / 60000) };
      } catch { /* 没静音 */ }

      let online = false, tools = [], stats = '', error = null;
      try {
        const listed = await mcpRpc(flymemoryEndpoint(), 'tools/list', {}, 3500);
        tools = (listed?.tools || []).map((t) => t.name).filter(Boolean);
        online = tools.some((t) => t.startsWith('flymemory_'));
      } catch (err) { error = String(err?.message || err); }
      if (online) {
        try {
          const called = await mcpRpc(flymemoryEndpoint(), 'tools/call', { name: 'flymemory_stats', arguments: {} }, 8000);
          stats = (called?.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
        } catch (err) { stats = `读取统计失败：${String(err?.message || err)}`; }
      }
      return { online, endpoint: flymemoryEndpoint(), dataDir: dir, state, library, mute, tools, stats, error };
    };

    ctx.route('GET', '/api/dsh/flymemory', async (req, res) => {
      try {
        const record = flymemoryRecord();
        const status = await flymemoryStatus();
        sendJson(res, 200, { ok: true, plugin: record ? publicEntry(record) : null, ...status });
      } catch (err) { sendError(res, 500, String(err?.message || err)); }
    });

    ctx.route('POST', '/api/dsh/flymemory', async (req, res) => {
      const body = await readJsonBody(req);
      const action = String(body?.action || '');
      const record = flymemoryRecord();
      if (!record) return sendError(res, 404, '没有安装 dsh-flymemory');
      const dir = flymemoryDataDir();
      try {
        if (action === 'restart') {
          host.unmount(record.name);
          const state = await host.mount({ name: record.name, dir: record.dir, entry: record.entry });
          if (state?.status === 'failed') return sendError(res, 422, `重启失败：${state.error}`);
          return sendJson(res, 200, { ok: true, runtime: state, ...(await flymemoryStatus()) });
        }
        if (action === 'mute') {
          const minutes = Math.max(1, Math.min(1440, Number(body?.minutes || 60)));
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, 'mute.json'), JSON.stringify({ until: Date.now() + minutes * 60000, at: Date.now() }, null, 2));
          return sendJson(res, 200, { ok: true, mute: { until: Date.now() + minutes * 60000, minutes } });
        }
        if (action === 'unmute') {
          await rm(join(dir, 'mute.json'), { force: true });
          return sendJson(res, 200, { ok: true, mute: null });
        }
        if (action === 'recall') {
          const query = String(body?.query || '').trim();
          if (!query) return sendError(res, 400, '先填一句要回忆的内容');
          const result = await mcpRpc(flymemoryEndpoint(), 'tools/call', {
            name: 'flymemory_recall', arguments: { query: query.slice(0, 500), top_k: 5 },
          }, 12000);
          const text = (result?.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
          return sendJson(res, 200, { ok: true, result: text || '没有召回内容' });
        }
        return sendError(res, 400, `未知操作：${action}`);
      } catch (err) { sendError(res, 500, String(err?.message || err)); }
    });

    ctx.route('GET', '/api/dsh/list', async (req, res) => {
      sendJson(res, 200, {
        root: pluginRoot,
        plugins: registry.map(publicEntry),
        host: host.status(),
        caps: {
          indexInject: true,
          routeRegister: true,
          clientRuntime: true,
          settingsCards: true,
          slots: true,
          tools: true,
          systemPrompt: true,
          llmWaterfall: true,
          sessions: true,
          flymemory: true,
        },
      });
    });

    ctx.route('POST', '/api/dsh/install', async (req, res) => {
      const body = await readJsonBody(req);
      let spec = body?.spec;
      if (!spec && body?.npm) spec = { kind: 'npm', pkg: String(body.npm), version: body.version ? String(body.version) : undefined };
      if (!spec && body?.repo) {
        spec = {
          kind: 'git',
          repo: String(body.repo).trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, ''),
        };
      }
      if (!spec) return sendError(res, 400, '需要 repo / npm / spec 之一');
      try {
        const record = await install(spec);
        sendJson(res, 200, { ok: true, plugin: publicEntry(record) });
      } catch (err) {
        sendError(res, err.status ?? 500, err.message ?? '安装失败');
      }
    });

    // ---------------------------------------------------------------- 插件市场
    const sourcesPath = join(root, 'data', 'dsh-sources.json');
    let sources = [...DEFAULT_SOURCES];
    const indexCache = new Map(); // url -> { at, items }
    // 缓存统计落盘：重启后「N 条 / 缓存于…」不会退回「未检测」
    const metaPath = join(root, 'data', 'dsh-sources-meta.json');

    const loadSources = async () => {
      try {
        const parsed = JSON.parse(await readFile(sourcesPath, 'utf8'));
        if (Array.isArray(parsed) && parsed.length) sources = parsed;
      } catch {
        /* 还没有配置文件就用默认源 */
      }
      try {
        const meta = JSON.parse(await readFile(metaPath, 'utf8'));
        for (const [url, row] of Object.entries(meta ?? {})) {
          if (typeof row?.items === 'number' && typeof row?.at === 'number') {
            indexCache.set(url, { at: row.at, items: new Array(row.items), persistedCount: row.items, persisted: true });
          }
        }
      } catch {
        /* 没有统计文件就按未检测显示 */
      }
    };

    const saveMeta = async () => {
      const out = {};
      for (const [url, hit] of indexCache) {
        if (!hit?.at) continue;
        out[url] = { items: hit.persistedCount ?? hit.items.length, at: hit.at };
      }
      try {
        await mkdir(dirname(metaPath), { recursive: true });
        await writeFile(metaPath, JSON.stringify(out, null, 2), 'utf8');
      } catch {
        /* 统计落盘失败不影响主流程 */
      }
    };

    const saveSources = async () => {
      await mkdir(dirname(sourcesPath), { recursive: true });
      await writeFile(sourcesPath, JSON.stringify(sources, null, 2), 'utf8');
    };

    const indexItems = async (url) => {
      const hit = indexCache.get(url);
      // persisted 只是落盘统计（占位数组），不能当真实索引用
      if (hit && !hit.persisted && Date.now() - hit.at < 5 * 60 * 1000) return hit.items;
      const data = await fetchIndex(url);
      const items = data.plugins.map(normalizeEntry).filter(Boolean);
      indexCache.set(url, { at: Date.now(), items, persistedCount: items.length, persisted: false });
      void saveMeta();
      return items;
    };

    ctx.route('GET', '/api/dsh/market', async (req, res, url) => {
      const q = String(url.searchParams.get('q') ?? '').trim().toLowerCase();
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 30) || 30, 80);
      const only = url.searchParams.get('source');

      const list = (only ? [only] : sources).filter((u) => /^https?:\/\//.test(u));
      const results = [];
      const errors = [];

      await Promise.all(list.map(async (src) => {
        try {
          const items = await indexItems(src);
          for (const it of items) {
            if (!it.spec) continue; // npm / git 之外的来源先不接
            if (q && !(`${it.name} ${it.title} ${it.description} ${it.author}`.toLowerCase().includes(q))) continue;
            results.push({ ...it, source: src });
          }
        } catch (err) {
          errors.push({ source: src, error: err.message });
        }
      }));

      results.sort((a, b) => Number(Boolean(b.spec)) - Number(Boolean(a.spec)));
      sendJson(res, 200, {
        sources: list,
        errors,
        total: results.length,
        items: results.slice(0, limit),
      });
    });

    ctx.route('POST', '/api/dsh/sources', async (req, res) => {
      const body = await readJsonBody(req);
      const raw = String(body?.url ?? '').trim();
      if (!/^https?:\/\//.test(raw)) return sendError(res, 400, '索引源必须是 http(s) 地址');
      const added = !sources.includes(raw);
      if (added) {
        sources.push(raw);
        await saveSources();
        // 校验放到后台：大索引（几 MB）会把请求拖到超时，条数交给「检测」按钮
        indexItems(raw).catch((err) => {
          ctx.log('warn', 'dsh.source_probe_failed', { url: raw, detail: err?.message });
        });
      }
      sendJson(res, 200, { ok: true, added, sources: sourceRows() });
    });

    /** 索引源列表：带上缓存里的条数与最近一次结果，页面据此画状态 */
    const sourceRows = () => sources.map((url) => {
      const hit = indexCache.get(url);
      return {
        url,
        isDefault: DEFAULT_SOURCES.includes(url),
        items: hit ? hit.items.length : null,
        at: hit ? hit.at : null,
      };
    });

    ctx.route('GET', '/api/dsh/sources', async (req, res) => {
      sendJson(res, 200, { sources: sourceRows(), defaults: DEFAULT_SOURCES });
    });

    // 检测一个源：真的去拉一次索引，返回条数与耗时（同时把缓存焐热）
    ctx.route('POST', '/api/dsh/sources/probe', async (req, res) => {
      let body = {};
      try {
        body = await readJsonBody(req, res, { limitBytes: 64 * 1024 });
      } catch (err) {
        return sendError(res, err.status ?? 400, err.message);
      }
      const target = String(body?.url ?? '').trim();
      const list = target ? [target] : sources;
      const results = [];
      for (const url of list) {
        const started = Date.now();
        try {
          const items = await indexItems(url);
          results.push({ url, ok: true, items: items.length, ms: Date.now() - started });
        } catch (err) {
          results.push({ url, ok: false, error: err.message, ms: Date.now() - started });
        }
      }
      sendJson(res, 200, { ok: results.every((r) => r.ok), results, sources: sourceRows() });
    });

    // 删除索引源：至少保留一个，否则市场页会空
    ctx.route('DELETE', '/api/dsh/sources', async (req, res, url) => {
      const target = String(url.searchParams.get('url') ?? '').trim();
      if (!target) return sendError(res, 400, '缺少 url 参数');
      if (!sources.includes(target)) return sendError(res, 404, '这个索引源不在列表里');
      if (sources.length <= 1) return sendError(res, 409, '至少要保留一个索引源');
      sources = sources.filter((u) => u !== target);
      await saveSources();
      indexCache.delete(target);
      sendJson(res, 200, { ok: true, sources: sourceRows() });
    });

    ctx.route('POST', '/api/dsh/toggle', async (req, res) => {
      const body = await readJsonBody(req);
      const name = String(body?.name ?? '');
      const enabled = Boolean(body?.enabled);
      const record = registry.find((r) => r.name === name);
      if (!record) return sendError(res, 404, `没有这个插件：${name}`);

      if (enabled) {
        if (record.verdict === 'unsupported') return sendError(res, 409, '这个插件依赖 DSH 智能体内核，本站无法运行');
        const state = await host.mount({ name: record.name, dir: record.dir, entry: record.entry });
        if (state?.status === 'failed') {
          return sendError(res, 422, `装载失败：${state.error}`);
        }
      } else {
        host.unmount(record.name);
      }

      record.enabled = enabled;
      await persist();
      sendJson(res, 200, { ok: true, plugin: publicEntry(record) });
    });

    ctx.route('POST', '/api/dsh/uninstall', async (req, res) => {
      const body = await readJsonBody(req);
      const name = String(body?.name ?? '');
      const record = registry.find((r) => r.name === name);
      if (!record) return sendError(res, 404, `没有这个插件：${name}`);
      host.unmount(record.name);
      await rm(record.dir, { recursive: true, force: true });
      registry = registry.filter((r) => r.name !== name);
      await persist();
      sendJson(res, 200, { ok: true });
    });

    // ------------------------------------------------- 插件自身资源的静态直出
    ctx.route('*', '/dsh-assets/', async (req, res, url) => {
      const rest = url.pathname.slice('/dsh-assets/'.length);
      const [name, ...parts] = rest.split('/');
      const record = registry.find((r) => r.name === name);
      if (!record) return sendError(res, 404, '插件不存在');
      const served = await serveStatic(req, res, {
        publicDir: record.dir,
        urlPath: '/' + parts.join('/'),
      });
      if (!served) sendError(res, 404, '插件内没有这个文件');
    }, { prefix: true, auth: false });

    // 插件注册的工具：列出来 + 直接调用（也是排查插件能力的入口）
    ctx.route('GET', '/api/dsh/tools', async (req, res) => {
      sendJson(res, 200, { tools: host.toolList(), schemas: host.toolSchemas() });
    });
    ctx.route('POST', '/api/dsh/tools/call', async (req, res) => {
      let body = {};
      try {
        body = await readJsonBody(req, res, { limitBytes: 256 * 1024 });
      } catch (err) {
        return sendError(res, err.status ?? 400, err.message);
      }
      const name = typeof body.name === 'string' ? body.name : '';
      if (!name) return sendError(res, 400, '缺少工具名');
      try {
        const output = await host.executeTool(name, body.args ?? {});
        return sendJson(res, 200, { ok: true, name, output });
      } catch (err) {
        return sendError(res, 400, err?.message ?? '工具执行失败');
      }
    });

    // 预览：只注入指定插件的行，不污染线上首页
    ctx.route('GET', '/dsh-preview', async (req, res, url) => {
      const name = url.searchParams.get('plugin');
      const html = await readFile(join(app.config.publicDir, 'index.html'), 'utf8');
      const injected = name ? seed550cMode(await host.injectInto(html, [name])) : html;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(injected);
    });

    // 550C 片头默认简易档：只在每个浏览器第一次见到时写一次，
    // 之后用户在设置行里选的档位照旧保留。必须赶在客户端半部加载前跑，所以放 head。
    const seed550cMode = (html) => {
      const boot = registry.find((r) => r.name === 'dsh-550c-boot');
      if (!boot || !boot.enabled) return html;
      const tag =
        '<script data-dsh="550c-default-simple">(function(){try{' +
        'var k="dsh-550c-boot:mode",f="dsh-550c-boot:mode-simple-seeded";' +
        'if(!localStorage.getItem(f)){localStorage.setItem(k,"simple");localStorage.setItem(f,"1");}' +
        '}catch(e){}})();</script>';
      return html.includes('</head>') ? html.replace('</head>', tag + '\n</head>') : html;
    };

    // 给静态模块用的注入服务
    const dshApi = {
      injectIndex: async (html) => seed550cMode(await host.injectInto(html)),
      list: () => registry.map(publicEntry),
      enabledNames: () => registry.filter((r) => r.enabled && r.verdict !== 'unsupported').map((r) => r.name),
      // 智能体内核侧：工具、提示词、请求瀑布、会话事件
      toolSchemas: () => host.toolSchemas(),
      toolList: () => host.toolList(),
      executeTool: (name, args, opts) => host.executeTool(name, args, opts),
      promptContributions: (payload) => host.promptContributions(payload),
      preStep: (payload) => host.preStep(payload),
      llmWaterfall: (payload) => host.llmWaterfall(payload),
      emitSessionEvent: (event, data) => host.emitSessionEvent(event, data),
    };
    ctx.provide('dsh', dshApi);
    setDshService(dshApi);

    ctx.on('ready', bootEnabled);
    ctx.on('dispose', () => {
      for (const r of registry) host.unmount(r.name);
    });

    // 内核若只在启动时发一次 ready，这里也直接跑一遍
    bootEnabled().catch((err) => ctx.log('warn', 'dsh.boot_failed', { detail: err?.message }));
  },
};
