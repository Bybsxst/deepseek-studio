/**
 * 微内核：模块注册、依赖注入、路由挂载、生命周期与运行时热插拔。
 *
 * 设计取意于 DeepSeek Harness 的「一切皆插件」：模型、路由、存储、会话、
 * 沙箱、UI 面板都是模块，由 modules.json 声明装配，运行时可单独卸下/装回，
 * 不需要改内核源码。
 *
 * 与 Cordis 的对应关系（简化实现，零依赖）：
 *   ctx.provide/service  ↔ ctx.provide / ctx.inject
 *   ctx.route            ↔ 路由中间件服务
 *   ctx.on               ↔ ctx.on('ready'/'dispose')
 *   app.use(plugin)      ↔ ctx.plugin(plugin, config)
 */

const TYPE_ORDER = { core: 0, service: 1, route: 2, ui: 3 };

export class KernelError extends Error {
  constructor(message, { code = 'kernel', status = 500 } = {}) {
    super(message);
    this.name = 'KernelError';
    this.code = code;
    this.status = status;
  }
}

export function defineModule(def) {
  if (!def || typeof def !== 'object') throw new KernelError('模块定义必须是对象');
  if (!def.name || typeof def.name !== 'string') throw new KernelError('模块缺少 name');
  if (typeof def.apply !== 'function') throw new KernelError(`模块 ${def.name} 缺少 apply()`);
  return {
    type: 'service',
    version: '0.0.0',
    description: '',
    requires: [],
    optional: [],
    core: false,
    toggleable: false,
    ...def,
  };
}

export class App {
  constructor({ config, log }) {
    this.config = config;
    this.log = log;
    this.services = new Map();
    this.modules = new Map(); // name -> record
    this.order = [];
    this.routes = []; // { method, path, prefix, handler, auth, module }
    this.hooks = { ready: [], dispose: [] };
    this.startedAt = Date.now();
  }

  // ---------------------------------------------------------------- services

  provide(name, api) {
    if (this.services.has(name)) {
      throw new KernelError(`服务 ${name} 已被占用`, { code: 'duplicate-service' });
    }
    this.services.set(name, api);
    return api;
  }

  service(name) {
    const api = this.services.get(name);
    if (!api) throw new KernelError(`服务 ${name} 未加载`, { code: 'missing-service', status: 503 });
    return api;
  }

  has(name) {
    return this.services.has(name);
  }

  // ------------------------------------------------------------------- route

  route(method, path, handler, opts = {}) {
    const mod = opts.module ?? this._current ?? 'kernel';
    const entry = {
      method: String(method).toUpperCase(),
      path,
      prefix: Boolean(opts.prefix),
      handler,
      auth: opts.auth !== false,
      module: mod,
      order: this.routes.length,
    };
    this.routes.push(entry);
    return entry;
  }

  /** 撤销某条路由（插件卸载时用；与 unmount 按模块名清理等价） */
  unroute(entry) {
    const i = this.routes.indexOf(entry);
    if (i >= 0) this.routes.splice(i, 1);
    return i >= 0;
  }

  /** 按顺序尝试匹配；返回 true 表示已处理 */
  async dispatch(req, res, url) {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const pathname = url.pathname;

    // 第一轮：只按路径收集，区分「方法与路径都匹配」与「路径匹配但方法不匹配」。
    // 静态兜底是 prefix '/' + method '*'，任何 API 路径都会被它命中，
    // 若不单独挑出「方法不符」，GET /api/chat 会落到静态模块变成 404 而不是 405。
    const candidates = [];
    const methodMismatch = [];
    for (const r of this.routes) {
      const hit = r.prefix ? pathname.startsWith(r.path) : pathname === r.path;
      if (!hit) continue;
      if (r.method === method || r.method === '*') candidates.push(r);
      else methodMismatch.push(r);
    }
    // 路径存在、但没有支持该方法的处理器：对 API 路径回 405 + Allow，
    // 而不是被静态兜底吞成 404。浏览器与前端依赖这个语义做错误提示。
    const realCandidates = candidates.filter((r) => r.method !== '*');
    if (realCandidates.length === 0 && methodMismatch.length > 0 && pathname.startsWith('/api/')) {
      const allow = [...new Set(methodMismatch.map((r) => r.method))].filter((m) => m !== '*');
      if (allow.length > 0) {
        res.writeHead(405, {
          'Content-Type': 'application/json; charset=utf-8',
          Allow: allow.join(', '),
          'Cache-Control': 'no-store',
        });
        return res.end(JSON.stringify({ error: `仅支持 ${allow.join(' / ')}` }));
      }
    }
    // 精确路由 > 前缀路由；同为前缀时更长的路径更具体，必须优先命中，
    // 否则后挂载的插件前缀会被静态兜底 '/' 抢走。
    candidates.sort((a, b) => Number(a.prefix) - Number(b.prefix)
      || (b.prefix ? b.path.length - a.path.length : 0)
      || a.order - b.order);

    for (const r of candidates) {
      if (r.auth) {
        if (!this.services.has('auth')) {
          res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: '鉴权模块未加载，已拒绝访问' }));
        }
        const ok = await this.service('auth').requireAuth(req, res);
        if (!ok) return true; // 已写出 401
      }
      await r.handler(req, res, url);
      return true;
    }
    return false;
  }

  on(event, fn) {
    if (!this.hooks[event]) this.hooks[event] = [];
    this.hooks[event].push(fn);
  }

  async emit(event, payload) {
    for (const fn of this.hooks[event] ?? []) {
      try {
        await fn(payload);
      } catch (err) {
        this.log('error', `hook.${event}.failed`, { detail: err?.message ?? String(err) });
      }
    }
  }

  // ------------------------------------------------------------------ module

  record(name) {
    return this.modules.get(name) ?? null;
  }

  listModules() {
    return this.order.map((n) => this.modules.get(n)).filter(Boolean);
  }

  /** 挂载一个模块：依赖检查 → apply → 记录 */
  async mount(def) {
    const record = {
      name: def.name,
      displayName: def.displayName ?? def.name,
      type: def.type,
      version: def.version,
      description: def.description,
      requires: def.requires ?? [],
      core: Boolean(def.core),
      toggleable: Boolean(def.toggleable),
      status: 'loading',
      error: null,
      routes: 0,
      mountedAt: null,
      def,
      cleanup: null,
    };

    const missing = record.requires.filter((d) => !this.services.has(d) && !this.modules.has(d));
    if (missing.length > 0) {
      record.status = 'blocked';
      record.error = `缺少依赖: ${missing.join(', ')}`;
      this.modules.set(def.name, record);
      this.log('warn', 'module.blocked', { module: def.name, detail: record.error });
      return record;
    }

    const routesBefore = this.routes.length;
    const ctx = this._ctx(def, record);
    this._current = def.name;
    try {
      const cleanup = await def.apply(ctx, def.config ?? {});
      record.cleanup = typeof cleanup === 'function' ? cleanup : null;
      record.status = 'ready';
      record.mountedAt = Date.now();
      record.routes = this.routes.length - routesBefore;
      this.modules.set(def.name, record);
      // 新挂载的模块可能让之前 blocked 的模块变得可挂
      if (!this.order.includes(def.name)) this.order.push(def.name);
      this.log('info', 'module.mounted', {
        module: def.name,
        type: record.type,
        routes: record.routes,
        requires: record.requires,
      });
    } catch (err) {
      record.status = 'failed';
      record.error = err?.message ?? String(err);
      this.routes.splice(routesBefore);
      this.modules.set(def.name, record);
      this.log('error', 'module.mount_failed', { module: def.name, detail: record.error });
    } finally {
      this._current = null;
    }
    return record;
  }

  /** 卸载：撤路由 → 执行 cleanup → 释放它提供的服务 */
  async unmount(name) {
    const record = this.modules.get(name);
    if (!record) throw new KernelError(`模块 ${name} 不存在`, { code: 'no-module', status: 404 });
    if (record.core) throw new KernelError(`模块 ${name} 为内核必需，不可卸载`, { code: 'core-module', status: 400 });

    const dependents = this.order.filter((n) => {
      const r = this.modules.get(n);
      return r && r.name !== name && r.status === 'ready' && r.requires.includes(name);
    });
    if (dependents.length > 0) {
      throw new KernelError(
        `有模块依赖它，无法卸载: ${dependents.join(', ')}`,
        { code: 'has-dependents', status: 409 },
      );
    }

    this.routes = this.routes.filter((r) => r.module !== name);
    if (record.cleanup) {
      try {
        await record.cleanup();
      } catch (err) {
        this.log('warn', 'module.cleanup_failed', { module: name, detail: err?.message });
      }
    }
    record.status = 'disabled';
    record.mountedAt = null;
    record.routes = 0;
    record.cleanup = null;
    this.log('info', 'module.unmounted', { module: name });
    return record;
  }

  /** 重新挂载（配置变更或热插拔场景） */
  async remount(name) {
    const record = this.modules.get(name);
    if (!record) throw new KernelError(`模块 ${name} 不存在`, { code: 'no-module', status: 404 });
    if (record.status === 'ready') await this.unmount(name);
    return this.mount(record.def);
  }

  _ctx(def, record) {
    const app = this;
    return {
      app,
      options: def.config ?? {},
      moduleName: def.name,
      provide: (n, api) => app.provide(n, api),
      service: (n) => app.service(n),
      has: (n) => app.has(n),
      route: (m, p, h, o = {}) => app.route(m, p, h, { ...o, module: def.name }),
      on: (e, fn) => app.on(e, fn),
      log: (level, msg, extra = {}) => app.log(level, String(msg), { module: def.name, ...extra }),
    };
  }

  // -------------------------------------------------------------- boot/stop

  /**
   * 按 modules.json 的顺序装配。
   * @param {Array} defs 已解析的模块定义（含 file 与 config）
   */
  async boot(defs) {
    const sorted = [...defs].sort(
      (a, b) => (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9),
    );
    for (const def of sorted) {
      const record = await this.mount(def);
      if (record.status === 'blocked') {
        // 依赖可能稍后才挂载，全量装配完再补一次
        continue;
      }
    }
    // 补挂被依赖顺序挡下的模块
    for (const def of sorted) {
      const r = this.modules.get(def.name);
      if (r && r.status === 'blocked') await this.mount(def);
    }
    await this.emit('ready', this);
    return this;
  }

  async stop() {
    for (const name of [...this.order].reverse()) {
      const record = this.modules.get(name);
      if (record?.status === 'ready' && record.cleanup) {
        try {
          await record.cleanup();
        } catch {
          /* 退出路径忽略 */
        }
      }
    }
    await this.emit('dispose', this);
  }
}
