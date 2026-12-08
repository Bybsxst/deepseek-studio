/**
 * DSH（DeepSeek Harness）插件兼容层。
 *
 * DSH 的插件是 Cordis 插件：向共享上下文贡献服务、事件和可撤销的副作用。
 * 本站的内核是自研微内核，两者 API 不同，这里做一层最小但真实的 Cordis-lite：
 *
 *   - ctx.on / ctx.emit        → 事件总线（宿主按需触发 webserver/index-inject）
 *   - ctx.inject(deps, cb)     → 只在依赖服务存在时执行回调
 *   - ctx.effect(fn, label)    → 立即执行并登记回收函数，卸载时统一撤销
 *   - ctx.webServer.register() → 映射到本站路由表（exact / prefix）
 *
 * 覆盖范围（也是兼容边界的诚实说明）：
 *   支持：index 注入、HTTP 路由、tools / systemPrompt / llm 请求瀑布 / sessions 只读、
 *          credentials 密钥读取；客户端半部由 dsh-plugin-host.js 的 React + slots 承载。
 *   部分：agents / agentLoop 一类多智能体编排只有宽松代理，调度语义不生效。
 */

import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ensureShims } from './dsh-shims.js';
import { config } from '../config.js';

/** 插件可以监听的事件；其余事件一律忽略，避免插件以为内核在跑 */
const HOST_EVENTS = new Set([
  'webserver/index-inject',
  // 智能体内核侧的挂点：对话在装配请求前后会触发，插件可以观察/改写
  'llm/stream',
  'system-prompt/assemble',
  'session/start',
  'session/message',
  'session/event',
  'session/end',
  // 智能体单步装配：插件可在这一步追加召回内容（flymemory 用）
  'agent/pre-step',
]);

const escapeScript = (code) => String(code).replace(/<\/script/gi, '<\\/script');

function escapeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * 创建一个宿主实例。
 * @param {object} deps
 * @param {object} deps.app 内核实例（用于注册路由）
 * @param {(level: string, msg: string, extra?: object) => void} deps.log
 */
export function createDshHost({ app, log }) {
  /** @type {Map<string, { indexRows: object[], disposers: Function[], status: string, error?: string, entry?: string }>} */
  const plugins = new Map();

  /**
   * 智能体内核侧的三张表。插件通过这些服务把自己的能力挂进对话循环：
   *   tools           → 模型可调用的工具（schema 进请求，调用回本站执行）
   *   sessions        → 会话只读视图（列表/详情/生命周期事件）
   *   llm             → 请求装配前的瀑布（改 messages / systemPrompts）
   *   systemPrompt    → 追加提示词
   */
  const toolRegistry = new Map();
  const sessionListeners = new Map();
  const promptListeners = new Set();
  const llmListeners = new Set();
  const adapters = new Map();
  /** 动态提示词上下文：每次装配时现算，key 为 `plugin:name` */
  const promptContexts = new Map();
  /** 静态提示词段落：注册时给文本，key 为 `plugin:name` */
  const promptSections = new Map();

  /** 把 defineTool 风格的参数表（{path:{type,required}}）折成 JSON Schema */
  function normalizeParameters(params) {
    if (!params) return { type: 'object', properties: {}, required: [] };
    if (params.type === 'object' && params.properties) return params;
    const properties = {};
    const required = [];
    for (const [key, value] of Object.entries(params)) {
      if (!value || typeof value !== 'object') continue;
      const prop = { type: value.type || 'string' };
      if (value.description) prop.description = String(value.description);
      if (value.enum) prop.enum = value.enum;
      if (value.items) prop.items = value.items;
      properties[key] = prop;
      if (value.required !== false) required.push(key);
    }
    return { type: 'object', properties, required };
  }

  function registerTool(pluginName, def, state) {
    if (!def || typeof def !== 'object') throw new Error('tools.register 需要工具定义');
    const name = String(def.name ?? '').trim();
    if (!name) throw new Error('tools.register 需要工具名');
    if (typeof def.execute !== 'function' && typeof def.handler !== 'function') {
      throw new Error(`工具 ${name} 缺少 execute`);
    }
    if (toolRegistry.has(name)) throw new Error(`工具 ${name} 已注册`);
    const entry = {
      name,
      plugin: pluginName,
      description: String(def.description ?? ''),
      parameters: normalizeParameters(def.parameters ?? def.inputSchema ?? def.schema),
      execute: def.execute ?? def.handler,
      output: def.output ?? null,
    };
    toolRegistry.set(name, entry);
    log('info', 'dsh.tool_registered', { plugin: pluginName, tool: name });
    const dispose = () => {
      const cur = toolRegistry.get(name);
      // 同名被后来的插件顶掉时不误删别人的
      if (cur && cur === entry) toolRegistry.delete(name);
    };
    if (state) state.disposers.push(dispose);
    return dispose;
  }

  async function executeTool(name, args, { signal } = {}) {
    const entry = toolRegistry.get(name);
    if (!entry) throw new Error(`未知工具 ${name}`);
    const value = await entry.execute(args ?? {}, { signal, tool: name });
    if (entry.output && typeof entry.output.render === 'function') {
      try {
        const blocks = entry.output.render(args, value);
        if (Array.isArray(blocks)) {
          return blocks
            .map((b) => (typeof b === 'string' ? b : b?.text ?? JSON.stringify(b)))
            .join('\n');
        }
      } catch (err) {
        log('warn', 'dsh.tool_render_failed', { plugin: entry.plugin, tool: name, detail: err?.message });
      }
    }
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  /** 模型请求要用的 function schema（OpenAI 兼容形状，DeepSeek 直接吃） */
  function toolSchemas() {
    return [...toolRegistry.values()].map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }

  /** 会话只读视图：读的是本站真实的 conversations，不是另造一份 */
  function sessionSummary(conv) {
    return {
      id: conv.id,
      title: conv.title ?? '',
      updatedAt: conv.updatedAt ?? conv.createdAt ?? null,
      messages: Array.isArray(conv.messages) ? conv.messages.length : 0,
    };
  }

  function makeServices(pluginName, state) {
    const tools = {
      register(def, opts = {}) {
        return registerTool(pluginName, def, state);
      },
      list: () => [...toolRegistry.values()].map((t) => ({ name: t.name, plugin: t.plugin, description: t.description })),
      has: (name) => toolRegistry.has(name),
      execute: (name, args) => executeTool(name, args),
      guard() {
        // DSH 的 guard 是单调策略门禁；本站只在记录层面接受，不改变分发
        return () => {};
      },
    };

    const sessions = {
      async list() {
        const mod = await import('../store/conversations.js');
        const rows = await mod.listConversations();
        return rows.map(sessionSummary);
      },
      async get(id) {
        const mod = await import('../store/conversations.js');
        const conv = await mod.getConversation(id);
        return conv ? sessionSummary(conv) : null;
      },
      async create(input = {}) {
        const mod = await import('../store/conversations.js');
        const now = Date.now();
        const conv = {
          id: mod.newConversationId(),
          title: String(input?.title || '插件创建的会话').slice(0, 80),
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
        await mod.saveConversation(conv);
        return sessionSummary(conv);
      },
      async delete(id) {
        const mod = await import('../store/conversations.js');
        await mod.deleteConversation(String(id));
        return true;
      },
      async title(id, value) {
        const mod = await import('../store/conversations.js');
        const conv = await mod.getConversation(String(id));
        if (!conv) return null;
        if (value != null) {
          conv.title = String(value).slice(0, 80);
          await mod.saveConversation(conv);
        }
        return conv.title ?? '';
      },
      async messages(id) {
        const mod = await import('../store/conversations.js');
        const conv = await mod.getConversation(String(id));
        return Array.isArray(conv?.messages) ? conv.messages : [];
      },
      on(event, fn) {
        if (typeof fn !== 'function') return () => {};
        if (!sessionListeners.has(event)) sessionListeners.set(event, new Set());
        sessionListeners.get(event).add(fn);
        return () => sessionListeners.get(event)?.delete(fn);
      },
      /** 本站每次写入都已落盘；这里保留接口语义。 */
      async flush(id) {
        const mod = await import('../store/conversations.js');
        if (id) {
          const conv = await mod.getConversation(String(id));
          if (conv) await mod.saveConversation(conv);
        }
        return true;
      },
    };

    const systemPrompt = {
      add(fn) {
        if (typeof fn !== 'function') return () => {};
        promptListeners.add(fn);
        if (state) state.disposers.push(() => promptListeners.delete(fn));
        return () => promptListeners.delete(fn);
      },
      register(fn) {
        return this.add(fn);
      },
      /**
       * DSH 的动态上下文：text 可以是字符串，也可以是每次装配都会调用的函数。
       * flymemory 用它在每轮请求前把「记忆指针」放进系统提示词。
       */
      context(spec) {
        if (!spec || typeof spec !== 'object') throw new Error('systemPrompt.context 需要对象');
        const name = String(spec.name || '').trim();
        if (!name) throw new Error('systemPrompt.context 需要 name');
        const key = `${pluginName}:${name}`;
        const entry = {
          name,
          plugin: pluginName,
          order: Number(spec.order ?? 0) || 0,
          text: spec.text,
          interpolate: spec.interpolate !== false,
          required: spec.required === true,
        };
        promptContexts.set(key, entry);
        const dispose = () => {
          if (promptContexts.get(key) === entry) promptContexts.delete(key);
        };
        if (state) state.disposers.push(dispose);
        return dispose;
      },
      section(spec) {
        if (!spec || typeof spec !== 'object') throw new Error('systemPrompt.section 需要对象');
        const name = String(spec.name || '').trim();
        if (!name) throw new Error('systemPrompt.section 需要 name');
        const key = `${pluginName}:${name}`;
        const entry = {
          name,
          plugin: pluginName,
          order: Number(spec.order ?? 0) || 0,
          text: spec.text,
          interpolate: spec.interpolate !== false,
          required: spec.required === true,
        };
        promptSections.set(key, entry);
        const dispose = () => {
          if (promptSections.get(key) === entry) promptSections.delete(key);
        };
        if (state) state.disposers.push(dispose);
        return dispose;
      },
    };

    const llm = {
      registerAdapter(providers, adapter) {
        const list = Array.isArray(providers) ? providers : [providers];
        for (const p of list) adapters.set(String(p), adapter);
        log('info', 'dsh.llm_adapter_registered', { plugin: pluginName, providers: list.join(',') });
        const dispose = () => list.forEach((p) => adapters.delete(String(p)));
        if (state) state.disposers.push(dispose);
        return dispose;
      },
      listProviders: () => [...adapters.keys()],
      async stream(request, next) {
        if (typeof next === 'function') return next(request);
        throw new Error('本站的 llm.stream 需要宿主侧调用');
      },
    };

    /**
     * 兜底服务：DSH 的服务面远比本站大（agent/agents/approval/...）。
     * 未知方法一律返回「什么也不做」的异步函数，并把访问记进日志 ——
     * 这样插件不会因为取不到方法而崩，同时我们知道自己缺什么。
     */
    function permissive(label) {
      return new Proxy(
        {},
        {
          get(target, prop) {
            if (prop === 'then') return undefined;
            if (typeof prop === 'symbol') return undefined;
            return (...args) => {
              log('debug', 'dsh.service_noop', { plugin: pluginName, service: label, method: String(prop) });
              return undefined;
            };
          },
        },
      );
    }

    /**
     * credentials：插件普遍用 ctx.credentials.get('DEEPSEEK_API_KEY') 取密钥。
     * 先读环境变量，再退到 data/dsh-credentials.json；都没有返回 undefined，
     * 让插件自己报「未配置」，比伪造一个字符串安全。
     */
    const credentials = {
      get(name) {        const key = String(name);
        if (process.env[key]) return process.env[key];
        // 本站密钥由 config 从 .env 读取，没写进 process.env，这里补上映射
        if (key === 'DEEPSEEK_API_KEY' && config.deepseek?.apiKey) return config.deepseek.apiKey;
        try {
          const file = path.join(process.cwd(), 'data', 'dsh-credentials.json');
          if (existsSync(file)) {
            const map = JSON.parse(readFileSync(file, 'utf8'));
            if (map && typeof map[key] === 'string') return map[key];
          }
        } catch (err) {
          log('warn', 'dsh.credentials_read_failed', { plugin: pluginName, detail: err?.message });
        }
        return undefined;
      },
      has(name) {
        return credentials.get(name) !== undefined;
      },
      /** DSH 的取值语义是 resolve(ref) → { value }，插件普遍写成 cred && cred.value */
      async resolve(name) {
        const value = credentials.get(name);
        if (value === undefined) return undefined;
        return { value, source: process.env[String(name)] ? 'env' : 'store' };
      },
      list() {
        return ['DEEPSEEK_API_KEY'];
      },
      async set(name, value) {
        const file = path.join(process.cwd(), 'data', 'dsh-credentials.json');
        let map = {};
        try {
          if (existsSync(file)) map = JSON.parse(readFileSync(file, 'utf8')) || {};
        } catch { /* 坏文件就重建 */ }
        map[String(name)] = String(value);
        writeFileSync(file, JSON.stringify(map, null, 2));
        return true;
      },
    };

    /**
     * settings：市场插件用 `describe()` 读 locale 投影，用命名空间读写开关。
     * 本站没有通用设置服务，这里只实现插件实际会碰到的投影面；所有值可读可写，
     * 但不会持久化到 DSH 的 profile（本站的设置在 data/dsh-settings.json）。
     */
    const settingsStore = new Map();
    const settings = {
      describe() {
        return [
          {
            ns: 'locale',
            value: { preference: settingsStore.get('locale.preference') ?? 'zh' },
            schema: null,
          },
          {
            ns: 'dsh-agent-plugins-market',
            value: { ...(settingsStore.get('dsh-agent-plugins-market') ?? {}) },
            schema: null,
          },
        ];
      },
      get(ns) {
        return settings.describe().find((entry) => entry.ns === String(ns))?.value;
      },
      read(ns) {
        return settings.get(ns);
      },
      async update(ns, value) {
        settingsStore.set(String(ns), value);
        return value;
      },
      async set(ns, value) {
        return settings.update(ns, value);
      },
    };

    /**
     * skills / commands：市场插件通过 registerProvider 把已启用的套件和用户
     * 自建技能挂进来。宿主保存 provider 并在装配提示词时取清单；本站还不支持
     * DSH 的斜杠命令面板，但注册本身必须是真实可用的。
     */
    const skillProviders = new Set();
    const skillControl = {
      invalidate() {},
      refresh() {},
      notify() {},
    };
    const skills = {
      registerProvider(factory) {
        try {
          const provider = typeof factory === 'function' ? factory(skillControl) : factory;
          if (provider && typeof provider.list === 'function') {
            skillProviders.add(provider);
            const dispose = () => skillProviders.delete(provider);
            if (state) state.disposers.push(dispose);
            return dispose;
          }
        } catch (err) {
          log('warn', 'dsh.skill_provider_failed', { plugin: pluginName, detail: err?.message });
        }
        return () => {};
      },
      async list(options) {
        const all = [];
        for (const provider of skillProviders) {
          try {
            const rows = await provider.list(options);
            if (Array.isArray(rows)) all.push(...rows);
          } catch (err) {
            log('warn', 'dsh.skill_list_failed', { plugin: pluginName, detail: err?.message });
          }
        }
        return all;
      },
      async get(name) {
        for (const provider of skillProviders) {
          if (typeof provider.get !== 'function') continue;
          try {
            const value = await provider.get({ locator: { name }, name });
            if (value) return value;
          } catch { /* 下一个 provider */ }
        }
        return undefined;
      },
      has: async (name) => Boolean(await skills.get(name)),
    };

    const commandRegistry = new Map();
    const commands = {
      register(def) {
        if (!def || !def.name) return () => {};
        commandRegistry.set(String(def.name), def);
        const dispose = () => commandRegistry.delete(String(def.name));
        if (state) state.disposers.push(dispose);
        return dispose;
      },
      list: () => [...commandRegistry.keys()],
      get: (name) => commandRegistry.get(String(name)),
    };

    /**
     * timer：市场插件用 interval / timeout / debounce 调度对账。
     * 三者都返回可调用且带 dispose() 的回收器，语义与 DSH 的 timer seat 对齐。
     */
    const timer = {
      interval(callback, delayMs) {
        const handle = setInterval(callback, Number(delayMs) || 1);
        handle.unref?.();
        const dispose = () => clearInterval(handle);
        dispose.dispose = dispose;
        return dispose;
      },
      timeout(callback, delayMs) {
        const handle = setTimeout(callback, Number(delayMs) || 1);
        handle.unref?.();
        const dispose = () => clearTimeout(handle);
        dispose.dispose = dispose;
        return dispose;
      },
      debounce(callback, delayMs) {
        let handle;
        const trigger = () => {
          if (handle !== undefined) clearTimeout(handle);
          handle = setTimeout(() => {
            handle = undefined;
            callback();
          }, Number(delayMs) || 1);
          handle.unref?.();
        };
        trigger.dispose = () => {
          if (handle !== undefined) clearTimeout(handle);
          handle = undefined;
        };
        return trigger;
      },
    };

    return { tools, sessions, llm, systemPrompt, credentials, settings, timer, skills, commands, permissive };
  }

  /** 每个插件把自己的行推到这里；渲染时按插件顺序合并 */
  function makeContext(name, state) {
    const listeners = new Map();
    // 让宿主侧能广播到插件注册的监听器（提示词装配、llm 瀑布、会话事件）
    state.listeners = listeners;
    const services = makeServices(name, state);

    const emit = async (event, payload) => {
      const fns = listeners.get(event) ?? [];
      for (const fn of fns) {
        try {
          await fn(payload);
        } catch (err) {
          log('warn', 'dsh.listener_failed', { plugin: name, event, detail: err?.message });
        }
      }
    };

    const webServer = {
      // 市场插件的同源写入校验会读这两个字段；生产站是 HTTPS 域名。
      host: process.env.DSH_PUBLIC_HOST || 'deepseek.bingyan.xyz',
      protocol: 'https:',
      register({ kind, path, handler } = {}) {
        if (!path || typeof handler !== 'function') throw new Error('webServer.register 需要 path 与 handler');
        const prefix = kind === 'prefix';
        const entry = app.route('*', path, async (req, res) => {
          try {
            await handler(req, res);
          } catch (err) {
            log('warn', 'dsh.route_failed', { plugin: name, path, detail: err?.message });
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ error: '插件路由执行失败', plugin: name }));
            } else {
              res.end();
            }
          }
        }, { prefix, auth: false, module: `dsh:${name}` });
        state.disposers.push(() => app.unroute(entry));
        return () => app.unroute(entry);
      },
    };

    const ctx = {
      name,
      logger: {
        debug: (m) => log('debug', `dsh:${name}`, { detail: String(m) }),
        info: (m) => log('info', `dsh:${name}`, { detail: String(m) }),
        warn: (m) => log('warn', `dsh:${name}`, { detail: String(m) }),
        error: (m) => log('error', `dsh:${name}`, { detail: String(m) }),
      },
      on(event, fn) {
        if (!HOST_EVENTS.has(event)) return () => {};
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
        return () => {
          const arr = listeners.get(event) ?? [];
          const i = arr.indexOf(fn);
          if (i >= 0) arr.splice(i, 1);
        };
      },
      emit,
      effect(fn, label) {
        if (typeof fn !== 'function') return () => {};
        try {
          const dispose = fn();
          if (typeof dispose === 'function') state.disposers.push(dispose);
          return dispose;
        } catch (err) {
          log('warn', 'dsh.effect_failed', { plugin: name, label: String(label ?? ''), detail: err?.message });
          return () => {};
        }
      },
      /**
       * 只满足本站真的拥有的服务。缺任何一个就不执行回调 ——
       * 这与 Cordis 的语义一致（依赖不满足时 fiber 挂起，而不是带病运行）。
       */
      inject(deps, cb) {
        const names = Array.isArray(deps) ? deps : [deps];
        const provided = {};
        for (const dep of names) {
          if (dep === 'webServer') provided.webServer = webServer;
          else if (services[dep]) provided[dep] = services[dep];
          else {
            provided[dep] = services.permissive(dep);
            log('warn', 'dsh.inject_proxied', { plugin: name, dep });
          }
        }
        try {
          const ret = cb({ ...ctx, ...provided });
          return ret ?? (() => {});
        } catch (err) {
          log('warn', 'dsh.inject_failed', { plugin: name, deps: names.join(','), detail: err?.message });
          return () => {};
        }
      },
      get(name) {
        if (name === 'webServer') return webServer;
        if (services[name]) return services[name];
        log('warn', 'dsh.get_proxied', { plugin: name, service: String(name) });
        return services.permissive(name);
      },
      tools: services.tools,
      skills: services.skills,
      commands: services.commands,
      sessions: services.sessions,
      llm: services.llm,
      systemPrompt: services.systemPrompt,
      credentials: services.credentials,
    };

    return ctx;
  }

  /**
   * 带 MCP 客户端的插件（目前是 dsh-flymemory）：它的入口只负责拉起本地
   * MCP 服务，工具本身在 patch 的另一行里。本站没有 @deepseek-ai/dsh-mcp-client，
   * 所以在 apply 之后直接问服务要 tools/list，把每个工具注册进宿主的工具表。
   *
   * 只依赖插件自己导出的 resolveOptions / mcpUrl / rpc，不猜端口、不硬编码
   * flymemory；服务没起来时返回 unavailable，插件其余功能照常。
   */
  async function bridgeMcpTools(pluginName, mod, ctx, state) {
    if (!mod || typeof mod.resolveOptions !== 'function' || typeof mod.mcpUrl !== 'function' || typeof mod.rpc !== 'function') {
      return null;
    }
    let url = '';
    try {
      url = mod.mcpUrl(mod.resolveOptions({}));
    } catch (err) {
      log('warn', 'dsh.mcp_url_failed', { plugin: pluginName, detail: err?.message });
      return { status: 'unavailable', error: '无法解析 MCP 地址' };
    }
    let answer;
    try {
      answer = await mod.rpc(url, 'tools/list', {}, 12000);
    } catch (err) {
      answer = { ok: false, error: err?.message ?? String(err) };
    }
    if (!answer?.ok) {
      const error = String(answer?.error || 'MCP 服务未响应');
      log('warn', 'dsh.mcp_unavailable', { plugin: pluginName, url, detail: error });
      return { status: 'unavailable', url, error };
    }
    const tools = Array.isArray(answer.result?.tools) ? answer.result.tools : [];
    const registered = [];
    for (const tool of tools) {
      const name = String(tool?.name || '').trim();
      if (!name) continue;
      try {
        ctx.tools.register({
          name,
          description: String(tool.description || ''),
          parameters: tool.inputSchema || { type: 'object', properties: {}, required: [] },
          execute: async (args) => {
            const res = await mod.rpc(url, 'tools/call', { name, arguments: args ?? {} }, 120000);
            if (!res?.ok) throw new Error(`MCP 工具 ${name} 调用失败：${res?.error || 'unknown'}`);
            if (typeof res.text === 'string' && res.text) return res.text;
            return JSON.stringify(res.result ?? {}, null, 2);
          },
        });
        registered.push(name);
      } catch (err) {
        log('warn', 'dsh.mcp_tool_register_failed', { plugin: pluginName, tool: name, detail: err?.message });
      }
    }
    log('info', 'dsh.mcp_bridged', { plugin: pluginName, url, tools: registered.length });
    return { status: 'ready', url, tools: registered };
  }

  /**
   * 装载一个插件包。
   * @param {{ name: string, dir: string, entry: string }} def
   */
  async function mountNow(def) {
    // 入口文件不存在时直接返回失败状态，避免 import 抛出一串难读的底层错误
    if (!def.entry || !existsSync(def.entry)) {
      const state = {
        indexRows: [], disposers: [], status: 'failed',
        error: `插件入口不存在：${String(def.entry ?? '(未指定)')}`, entry: def.entry,
      };
      plugins.set(def.name, state);
      return state;
    }
    // boot 与手动启用可能各调一次；同一个入口已经装好就直接复用，
    // 不重复拉起插件、也不重复注册工具。
    if (plugins.has(def.name)) {
      const existing = plugins.get(def.name);
      if (existing.status === 'ready' && existing.entry === def.entry) return existing;
      unmount(def.name);
    }
    const state = { indexRows: [], disposers: [], status: 'ready', entry: def.entry };
    plugins.set(def.name, state);

    try {
      // 先补齐 @deepseek-ai/* 裸包垫片，否则 import 阶段就抛「找不到包」
      const shims = await ensureShims(def.entry);
      if (shims.written.length) log('info', 'dsh.shims_ready', { plugin: def.name, specs: shims.written });
      const mod = await import(pathToFileURL(def.entry).href);
      const ctx = makeContext(def.name, state);
      // 收集 index 注入行：每次页面被发出去时让插件现场推一遍，符合 DSH 的 per-response 语义
      state.collect = async () => {
        const table = [];
        await ctx.emit('webserver/index-inject', table);
        return table;
      };

      if (typeof mod.apply === 'function') await mod.apply(ctx);
      else if (typeof mod.default === 'function') await mod.default(ctx);
      else if (mod.default && typeof mod.default.apply === 'function') await mod.default.apply(ctx);
      else throw new Error('插件没有导出 apply(ctx)');

      // MCP 桥接：必须在 apply 完成（服务已拉起）之后。冷启动的 Python 服务
      // 可能比 apply 慢，先立即试一次；没起来就在后台继续等，工具一出现就注册。
      state.mcp = await bridgeMcpTools(def.name, mod, ctx, state);
      if (state.mcp?.status !== 'ready' && state.mcp?.url) {
        state.mcpAttempts = 0;
        const timer = setInterval(async () => {
          if (state.mcp?.status === 'ready' || ++state.mcpAttempts > 42) {
            clearInterval(timer);
            return;
          }
          const next = await bridgeMcpTools(def.name, mod, ctx, state);
          if (next?.status === 'ready') {
            state.mcp = next;
            clearInterval(timer);
            log('info', 'dsh.mcp_bridged_late', { plugin: def.name, tools: next.tools?.length ?? 0, attempts: state.mcpAttempts });
          }
        }, 4000);
        if (typeof timer.unref === 'function') timer.unref();
        state.disposers.push(() => clearInterval(timer));
      }

      const probe = await state.collect();
      state.indexRows = probe;
      log('info', 'dsh.mounted', { plugin: def.name, rows: probe.length });
      return state;
    } catch (err) {
      state.status = 'failed';
      state.error = err?.message ?? String(err);
      log('warn', 'dsh.mount_failed', { plugin: def.name, detail: state.error, stack: err?.stack ? String(err.stack).split('\n').slice(0, 18).join('\n') : undefined });
      return state;
    }
  }

  /** 同一插件的并发 mount 串行化，避免两次 apply 各起一份服务。 */
  const mountChains = new Map();
  async function mount(def) {
    const key = String(def?.name || '');
    const previous = mountChains.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(() => mountNow(def));
    mountChains.set(key, task);
    try {
      return await task;
    } finally {
      if (mountChains.get(key) === task) mountChains.delete(key);
    }
  }

  /** 卸载一个插件：撤销所有副作用 */
  function unmount(name) {
    const state = plugins.get(name);
    if (!state) return false;
    for (const dispose of state.disposers.splice(0)) {
      try {
        dispose();
      } catch (err) {
        log('warn', 'dsh.dispose_failed', { plugin: name, detail: err?.message });
      }
    }
    plugins.delete(name);
    return true;
  }

  /**
   * 把插件注入的行渲染进 HTML。
   * @param {string} html 原始 index.html
   * @param {string[]} only 只渲染这些插件（预览用）；不传则渲染全部
   */
  async function injectInto(html, only = null) {
    const headRows = [];
    const bodyRows = [];

    for (const [name, state] of plugins) {
      if (state.status !== 'ready' || !state.collect) continue;
      if (only && !only.includes(name)) continue;
      let table = [];
      try {
        table = await state.collect();
      } catch (err) {
        log('warn', 'dsh.collect_failed', { plugin: name, detail: err?.message });
        continue;
      }
      for (const row of table) {
        if (!row || typeof row !== 'object') continue;
        if (row.kind === 'style' && typeof row.text === 'string') {
          headRows.push(`<style data-dsh="${name}">${row.text}</style>`);
        } else if (row.kind === 'script' && typeof row.text === 'string') {
          const tag = `<script data-dsh="${name}">${escapeScript(row.text)}</script>`;
          (row.placement === 'head' ? headRows : bodyRows).push(tag);
        } else if (row.kind === 'global') {
          bodyRows.push(`<script data-dsh="${name}">globalThis[${escapeJson(row.name)}]=${escapeJson(row.value)};</script>`);
        }
      }
    }

    if (!headRows.length && !bodyRows.length) return html;
    headRows.unshift('<script src="/dsh-runtime.js" data-dsh="runtime"></script>');
    let out = html;
    // 必须插到最后一个 </head> / </body>：index.html 的 JS 里含有
    // `'</body>'`、`'</html>'` 这类字符串，replace 首个会把 <script> 截断，
    // 造成 “Unexpected end of input”，整页脚本失效甚至黑屏。
    // head 只认第一个：正文 JS 里嵌了 '<head>…</head><body>' 这样的字符串，
    // lastIndexOf 会插进字符串，把后续脚本整段打断。
    const headAt = out.indexOf('</head>');
    if (headRows.length && headAt !== -1) {
      out = out.slice(0, headAt) + headRows.join('\n') + '\n' + out.slice(headAt);
    }
    const bodyAt = out.lastIndexOf('</body>');
    if (bodyRows.length && bodyAt !== -1) {
      out = out.slice(0, bodyAt) + bodyRows.join('\n') + '\n' + out.slice(bodyAt);
    }
    return out;
  }

  /** 对话装配前跑一遍插件注册的提示词贡献，返回要追加的段落 */
  async function promptContributions(payload) {
    const out = [];
    const collect = (ret) => {
      if (typeof ret === 'string' && ret.trim()) out.push(ret);
      else if (Array.isArray(ret)) out.push(...ret.filter((x) => typeof x === 'string' && x.trim()));
    };

    // DSH 的 systemPrompt.section()/context()：先静态段落，再动态上下文。
    // order 小的先放；同 order 按注册顺序。动态上下文每次请求现算，失败只跳过自己。
    const sorted = (map) => [...map.values()].sort((a, b) => (a.order - b.order) || String(a.name).localeCompare(String(b.name)));
    for (const entry of sorted(promptSections)) {
      try {
        const text = typeof entry.text === 'function' ? await entry.text(payload) : entry.text;
        collect(text);
      } catch (err) {
        log('warn', 'dsh.prompt_section_failed', { plugin: entry.plugin, section: entry.name, detail: err?.message });
      }
    }
    for (const entry of sorted(promptContexts)) {
      try {
        const text = typeof entry.text === 'function' ? await entry.text(payload) : entry.text;
        collect(text);
      } catch (err) {
        log('warn', 'dsh.prompt_context_failed', { plugin: entry.plugin, context: entry.name, detail: err?.message });
      }
    }
    for (const fn of promptListeners) {
      try {
        collect(await fn(payload));
      } catch (err) {
        log('warn', 'dsh.prompt_failed', { detail: err?.message });
      }
    }
    for (const [name, state] of plugins) {
      for (const fn of state.listeners?.get('system-prompt/assemble') ?? []) {
        try {
          collect(await fn(payload));
        } catch (err) {
          log('warn', 'dsh.prompt_listener_failed', { plugin: name, detail: err?.message });
        }
      }
    }
    return out;
  }

  /** llm 瀑布：插件可以在请求发出前改 messages / systemPrompts，返回值即最终载荷 */
  async function llmWaterfall(payload) {
    for (const [name, state] of plugins) {
      const listeners = state.listeners?.get?.('llm/stream') ?? [];
      for (const fn of listeners) {
        try {
          const ret = await fn(payload);
          if (ret && typeof ret === 'object') Object.assign(payload, ret);
        } catch (err) {
          log('warn', 'dsh.llm_listener_failed', { plugin: name, detail: err?.message });
        }
      }
    }
    return payload;
  }

  /**
   * 智能体单步装配瀑布。DSH 的监听器签名是 (payload, next) => decision；
   * next() 把控制权交给下一个插件，最终返回 decision。本站只支持最常用的
   * `agent/pre-step`，用于召回注入和提示词刷新。
   */
  async function preStep(payload = {}) {
    const listeners = [];
    for (const [name, state] of plugins) {
      for (const fn of state.listeners?.get('agent/pre-step') ?? []) {
        if (typeof fn === 'function') listeners.push({ name, fn });
      }
    }
    let decision = payload.decision && Array.isArray(payload.decision.messages)
      ? payload.decision
      : { kind: 'enter', messages: payload.messages ?? [] };
    let index = 0;
    const next = async () => {
      if (index >= listeners.length) return decision;
      const { name, fn } = listeners[index];
      index += 1;
      try {
        const ret = await fn({ ...payload, decision }, next);
        if (ret && typeof ret === 'object' && Array.isArray(ret.messages)) decision = ret;
      } catch (err) {
        log('warn', 'dsh.pre_step_failed', { plugin: name, detail: err?.message });
      }
      return decision;
    };
    return next();
  }

  /** 会话生命周期广播：目前由对话路由在开始/结束处触发 */
  function emitSessionEvent(event, data) {
    const fns = sessionListeners.get(event);
    if (!fns) return;
    for (const fn of fns) {
      try {
        fn(data);
      } catch (err) {
        log('warn', 'dsh.session_listener_failed', { event, detail: err?.message });
      }
    }
  }

  return {
    mount,
    unmount,
    injectInto,
    toolSchemas,
    executeTool,
    promptContributions,
    preStep,
    llmWaterfall,
    emitSessionEvent,
    toolList: () => [...toolRegistry.values()].map((t) => ({ name: t.name, plugin: t.plugin, description: t.description })),
    status: () => [...plugins].map(([name, s]) => ({
      name,
      status: s.status,
      error: s.error,
      rows: s.indexRows.length,
      tools: [...toolRegistry.values()].filter((t) => t.plugin === name).map((t) => t.name),
      mcp: s.mcp ?? null,
    })),
  };
}
