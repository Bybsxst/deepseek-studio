/**
 * DSH 客户端插件加载垫片。
 *
 * DSH 的浏览器半部以 CJS 工厂注册：
 *   window.__ModuleLoader__.load({ id, factory: (require) => { ... } })
 * 这里的实现只做两件事：登记工厂、按需物化。物化时提供一个 require，
 * 能解析的只有本站真的具备的东西；解析不到就抛出，并且**不吞异常** —
 * 插件跑不起来要看得见，而不是留下半死状态。
 */
(function () {
  var defs = new Map();
  var instances = new Map();

  function makeRequire(id) {
    return function require(spec) {
      if (spec === 'react' || spec === 'react-dom' || spec.startsWith('react/')) {
        throw new Error('插件需要 React 组件树，本站未提供（客户端半部不支持）');
      }
      if (spec.startsWith('@deepseek-ai/') || spec.startsWith('dsh-')) {
        throw new Error('插件需要 DSH 内核服务 ' + spec + '，本站不存在');
      }
      throw new Error('无法解析模块 ' + spec);
    };
  }

  // 合并式挂载：页面可能先加载了宿主自己的 ModuleLoader（dsh-plugin-host.js），
  // 整体替换会丢掉宿主注册的 load/ids，导致「未注册的插件」。只在缺位时补。
  var existing = window.__ModuleLoader__ || {};
  var loader = {
    load: function (def) {
      if (!def || !def.id || typeof def.factory !== 'function') return;
      defs.set(def.id, def);
      // 透传给宿主装载器，让页面里的运行时（若存在）也能看到这个工厂
      if (typeof existing.load === 'function' && existing.load !== loader.load) {
        try { existing.load(def); } catch (e) { /* 宿主不接受时忽略 */ }
      }
    },
    has: function (id) {
      return defs.has(id);
    },
    ids: function () {
      var out = Array.from(defs.keys());
      if (typeof existing.ids === 'function' && existing.ids !== loader.ids) {
        try {
          (existing.ids() || []).forEach(function (x) { if (out.indexOf(x) === -1) out.push(x); });
        } catch (e) { /* 忽略 */ }
      }
      return out;
    },
    activate: function (id) {
      if (instances.has(id)) return instances.get(id);
      var def = defs.get(id);
      if (!def) throw new Error('未注册的插件 ' + id);
      var mod = def.factory(makeRequire(id));
      instances.set(id, mod);
      return mod;
    },
  };
  window.__ModuleLoader__ = Object.assign(existing, loader);

  // 已登记但没人激活的插件，等 DOM 就绪后尝试一次，失败只记录不改页面
  window.addEventListener('DOMContentLoaded', function () {
    if (!window.__DSH_CLIENT_PLUGINS__) return;
    (window.__DSH_CLIENT_PLUGINS__ || []).forEach(function (id) {
      try {
        loader.activate(id);
        console.info('[dsh] 已激活客户端插件 ' + id);
      } catch (err) {
        console.warn('[dsh] 客户端插件 ' + id + ' 未激活：' + err.message);
      }
    });
  });
})();
