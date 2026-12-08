/**
 * DSH 客户端插件运行时（本站实现）。
 *
 * DSH 的浏览器半部是 CJS 工厂：
 *   window.__ModuleLoader__.load({ id, factory: (require) => exports })
 * 导出形如 `{ name, inject: ['slots'], apply(ctx) }`，由宿主调用 apply 注入上下文。
 *
 * 这里实现三件事：
 *   1. ModuleLoader 与 require 垫片（react 由本站自带的 UMD 提供）
 *   2. 一个真实可用的 slots 服务：register / inject / render
 *   3. 渲染面：把每个 slot 下的贡献按 order 排好，渲染成卡片，逐条错误隔离
 */
(function () {
  'use strict';

  var React = window.React;
  var ReactDOM = window.ReactDOM;
  if (!React || !ReactDOM) {
    console.error('[dsh-ui] 缺少 React UMD，无法渲染插件界面');
    return;
  }

  var h = React.createElement;
  // 诊断用：React #130 只会说「element type 无效」，这里把具体名字与属性打出来。
  if (typeof React.createElement === 'function' && !React.createElement.__dshTraced) {
    var rawCreateElement = React.createElement;
    var tracedCreateElement = function (type, props) {
      // Context Provider 只接受「单个 React 元素」子节点；插件里常把数组或字符串直接塞进来，
      // 真实 DSH 运行时不会触发，这里统一包一层，避免 React #137 打断整棵设置卡。
      if (type && typeof type === 'object' && type.$$typeof && String(type.$$typeof).indexOf('react.provider') >= 0) {
        var kids = Array.prototype.slice.call(arguments, 2);
        if (kids.length !== 1 || !React.isValidElement(kids[0])) {
          return rawCreateElement(type, props, rawCreateElement('div', null, kids));
        }
      }
      if (type === undefined || type === null || (typeof type !== 'string' && typeof type !== 'function')) {
        var detail = '';
        try { detail = props ? JSON.stringify(props).slice(0, 500) : ''; } catch (e) { detail = String(props); }
        var where = '';
        try { where = String(new Error().stack || '').split('\n').slice(1, 4).join(' | '); } catch (e) { /* 无 stack */ }
        console.error('[dsh-ui] 无效的 React 元素类型', typeof type, type && type.constructor && type.constructor.name, detail, where);
      }
      return rawCreateElement.apply(this, arguments);
    };
    tracedCreateElement.__dshTraced = true;
    React.createElement = tracedCreateElement;
  }

  /** 插件登记的工厂：id -> def */
  var factories = new Map();
  /** 已物化的模块 */
  var modules = new Map();
  /** slot 名 -> entry 列表 */
  var slotEntries = new Map();
  /** 状态，供页面顶部展示 */
  var pluginState = [];

  var subscribers = new Set();
  function notify() {
    subscribers.forEach(function (fn) {
      try { fn(); } catch (e) { /* 渲染回调失败不影响数据 */ }
    });
  }

  // ---------------------------------------------------------------- 模块加载
  // 与 dsh-runtime.js 的垫片共存：谁先挂上谁持有 names 表，
  // 后到的一方只接管 load/ids，并把之前登记过的工厂接过来（合并式挂载，避免互斥覆盖）。
  var prevLoader = window.__ModuleLoader__ || {};
  window.__ModuleLoader__ = prevLoader;
  window.__ModuleLoader__.load = function (def) {
    if (!def || !def.id || typeof def.factory !== 'function') return;
    factories.set(def.id, def);
    if (typeof prevLoader.load === 'function' && prevLoader.load !== window.__ModuleLoader__.load) {
      try { prevLoader.load(def); } catch (e) { /* 对方不接受时忽略 */ }
    }
  };
  window.__ModuleLoader__.ids = function () {
    var out = Array.from(factories.keys());
    if (typeof prevLoader.ids === 'function' && prevLoader.ids !== window.__ModuleLoader__.ids) {
      try {
        (prevLoader.ids() || []).forEach(function (x) { if (out.indexOf(x) === -1) out.push(x); });
      } catch (e) { /* 忽略 */ }
    }
    return out;
  };
  // 把 runtime 早前收到的工厂接到宿主自己的表里
  if (typeof prevLoader.ids === 'function') {
    try {
      (prevLoader.ids() || []).forEach(function (id) {
        if (!factories.has(id) && typeof prevLoader.activate === 'function') {
          try {
            var mod = prevLoader.activate(id);
            factories.set(id, { id: id, factory: function () { return mod; }, preloaded: true });
          } catch (e) { /* 激活失败就跳过 */ }
        }
      });
    } catch (e) { /* 忽略 */ }
  }

  // DSH 客户端基础组件：市场插件大量使用这些名字渲染设置页。
  // 本站没有原版 UI 包，这里给一套可用的轻组件；复杂交互保持能读能点。
  function el(tag) {
    return function Primitive(props) {
      var p = props || {};
      var children = p.children;
      var forwarded = {};
      ['className', 'style', 'id', 'title', 'onClick', 'onChange', 'onInput', 'disabled', 'placeholder', 'value', 'checked', 'type', 'href'].forEach(function (k) {
        if (p[k] !== undefined) forwarded[k] = p[k];
      });
      if (tag === 'button') forwarded.type = p.type || 'button';
      if (tag === 'input' && forwarded.onChange && forwarded.checked !== undefined) {
        forwarded.onChange = function (ev) { p.onChange(ev && ev.target ? ev.target.checked : !p.checked, ev); };
      }
      if (tag === 'input' && forwarded.onChange && forwarded.value !== undefined && forwarded.type !== 'checkbox') {
        forwarded.onChange = function (ev) { p.onChange(ev && ev.target ? ev.target.value : ev, ev); };
      }
      if (tag === 'input') {
        // input 是 void 元素，绝不能把 label/children 塞进去（React #137）。
        var caption = children !== undefined ? children : p.label;
        var input = h('input', forwarded);
        if (caption === undefined || caption === null || caption === '') return input;
        return h('label', { className: p.className, style: p.style }, input, h('span', { style: { marginLeft: 8 } }, caption));
      }
      return h(tag, forwarded, children !== undefined ? children : (p.label !== undefined ? p.label : null));
    };
  }

  function textBlock(tag, fallback) {
    return function PrimitiveText(props) {
      var p = props || {};
      var value = p.children !== undefined ? p.children : (p.text !== undefined ? p.text : fallback);
      if (tag === 'pre' && typeof value !== 'string') value = JSON.stringify(value, null, 2);
      return h(tag, { className: p.className, style: p.style }, value);
    };
  }

  function SnapshotStore(initial, options) {
    this.value = initial;
    this.listeners = new Set();
    this.persistKey = options && options.persist && options.persist.name;
    if (this.persistKey) {
      try {
        var saved = window.localStorage.getItem(this.persistKey);
        if (saved !== null) this.value = JSON.parse(saved);
      } catch (e) { /* 本地存储不可用就保留初值 */ }
    }
  }
  SnapshotStore.prototype.getSnapshot = function () { return this.value; };
  SnapshotStore.prototype.subscribe = function (listener) {
    var self = this;
    this.listeners.add(listener);
    return function () { self.listeners.delete(listener); };
  };
  SnapshotStore.prototype.set = function (next) {
    this.value = typeof next === 'function' ? next(this.value) : next;
    if (this.persistKey) {
      try { window.localStorage.setItem(this.persistKey, JSON.stringify(this.value)); } catch (e) { /* 忽略 */ }
    }
    this.listeners.forEach(function (fn) { try { fn(); } catch (e) { /* 单个订阅失败不影响其他 */ } });
  };

  function icon(name) {
    return function Icon(props) {
      return h('span', {
        className: props && props.className,
        style: Object.assign({ display: 'inline-flex', width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }, props && props.style),
        title: name,
        'aria-hidden': 'true',
      }, '•');
    };
  }

  function makePrimitives() {
    function Modal(props) {
      var p = props || {};
      if (p.open === false) return null;
      var children = p.children;
      var footer = p.footer;
      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
        onClick: function (ev) { if (ev.target === ev.currentTarget && p.onClose) p.onClose(); },
      }, h('div', {
        className: p.className,
        style: { width: 'min(880px, 94vw)', maxHeight: '88vh', overflow: 'auto', background: '#14161b', border: '1px solid #303642', borderRadius: 14, padding: 20, color: '#e6e8ee' },
      }, p.title ? h('div', { style: { fontSize: 17, fontWeight: 600, marginBottom: 8 } }, p.title) : null,
        p.description ? h('div', { style: { color: '#9aa3b2', fontSize: 13, marginBottom: 12 } }, p.description) : null,
        children,
        footer ? h('div', { style: { marginTop: 16, paddingTop: 12, borderTop: '1px solid #303642', display: 'flex', gap: 8, justifyContent: 'flex-end' } }, footer) : null,
        p.onClose ? h('button', { type: 'button', onClick: p.onClose, style: { position: 'absolute', right: 18, top: 14 } }, p.closeLabel || '关闭') : null));
    }
    var genericNames = [
      'Menu', 'Modal', 'SegmentedControl', 'SegmentedTabs', 'SettingsForm',
      'SettingsSecretField', 'RiskConfirmation', 'Toast', 'Tooltip', 'DisclosureRow',
      'JsonTree', 'MarkdownText', 'StateDot', 'Tag', 'Switch', 'Input', 'Button',
    ];
    var api = {
      Button: el('button'),
      Input: el('input'),
      Switch: el('input'),
      Menu: el('div'),
      Modal: Modal,
      SegmentedControl: el('div'),
      SegmentedTabs: el('div'),
      SettingsForm: el('form'),
      SettingsSecretField: el('input'),
      RiskConfirmation: el('div'),
      Toast: el('div'),
      Tooltip: el('span'),
      DisclosureRow: el('details'),
      JsonTree: textBlock('pre', '{}'),
      MarkdownText: textBlock('div', ''),
      StateDot: el('span'),
      Tag: el('span'),
      SettingsFormModel: function SettingsFormModel(initial) { return { value: initial, get: function () { return this.value; }, set: function (v) { this.value = v; } }; },
      rankByName: function rankByName(name, query) {
        var a = String(name || '').toLowerCase();
        var b = String(query || '').toLowerCase();
        if (!b) return 0;
        if (a === b) return 100;
        if (a.indexOf(b) === 0) return 80;
        if (a.indexOf(b) >= 0) return 60;
        return 0;
      },
      relativeTime: function relativeTime(value) {
        var ms = Date.now() - new Date(value).getTime();
        if (!Number.isFinite(ms) || ms < 0) return '';
        var minute = 60000, hour = 3600000, day = 86400000;
        if (ms < minute) return '刚刚';
        if (ms < hour) return Math.floor(ms / minute) + ' 分钟前';
        if (ms < day) return Math.floor(ms / hour) + ' 小时前';
        return Math.floor(ms / day) + ' 天前';
      },
      ICON_MEDIUM_STROKE: 1.5,
    };
    [
      'IconChevronDownOutlineMedium', 'IconChevronDownOutlineRegular',
      'IconChevronLeftOutlineMedium', 'IconChevronRightOutlineMedium',
      'IconCloseOutlineMedium', 'IconCompareSplitOutlineMedium',
      'IconDeliverDocMedium', 'IconEllipsisOutlineMedium',
      'IconGlobeOutlineMedium', 'IconLoadingOutlineMedium',
      'IconPlusOutlineMedium', 'IconRefreshOutlineMedium',
      'IconSearchOutlineMedium', 'IconSettingsOutlineMedium',
      'IconShieldOutlineMedium', 'IconSparkleMedium',
      'IconTrashOutlineMedium', 'IconWarningOutlineMedium',
    ].forEach(function (name) { api[name] = icon(name); });
    // 图标与未列举的组件统一给一个不崩的占位，新版本增加组件不会白屏。
    return new Proxy(api, {
      get: function (target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string' && /^Icon/.test(prop)) return icon(prop);
        if (typeof prop === 'string') return el('div');
        return undefined;
      },
    });
  }

  var clientPrimitives = makePrimitives();
  var clientStore = { createSnapshotStore: function (initial, options) { return new SnapshotStore(initial, options); } };
  var genericClientModule = new Proxy({}, {
    get: function (_t, prop) {
      if (prop === 'then') return undefined;
      return function () { return undefined; };
    },
  });

  function makeRequire(id) {
    return function require(spec) {
      if (spec === 'react') return React;
      if (spec === 'react-dom') return ReactDOM;
      if (spec === 'react-dom/client') return ReactDOM;
      if (spec === 'react/jsx-runtime') return { jsx: h, jsxs: h, Fragment: React.Fragment };
      if (spec === '@deepseek-ai/dsh-client-ui-primitives') return clientPrimitives;
      if (spec === '@deepseek-ai/dsh-client-store') return clientStore;
      if (/^@deepseek-ai\/dsh-client-/.test(spec)) return genericClientModule;
      throw new Error('模块 ' + spec + ' 在本站不可用（插件 ' + id + '）');
    };
  }

  function materialize(id) {
    if (modules.has(id)) return modules.get(id);
    var def = factories.get(id);
    if (!def) throw new Error('插件 ' + id + ' 没有注册模块工厂');
    var mod = def.factory(makeRequire(id));
    modules.set(id, mod);
    return mod;
  }

  // ------------------------------------------------------------------ slots
  function SlotService(pluginId) {
    this.pluginId = pluginId;
  }

  SlotService.prototype.register = function (meta, Component) {
    if (!meta || !meta.name || typeof Component !== 'function') {
      throw new Error('slots.register 需要 { name, id } 与组件');
    }
    var key = meta.name;
    if (!slotEntries.has(key)) slotEntries.set(key, []);
    var entry = {
      plugin: this.pluginId,
      slot: key,
      id: meta.id || ('anon-' + Math.random().toString(36).slice(2, 8)),
      order: Number(meta.order ?? 100),
      label: meta.label,
      Component: Component,
      dispose: null,
    };
    var list = slotEntries.get(key);
    list.push(entry);
    list.sort(function (a, b) { return a.order - b.order; });
    entry.dispose = function () {
      var i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
      notify();
    };
    notify();
    return entry.dispose;
  };

  SlotService.prototype.inject = function (key, cb) {
    // DSH 里 inject 跟随 owner 的生命周期；本站没有 owner 声明期，
    // 直接执行一次，并把注册出来的条目挂在当前插件上，卸载时一并撤销。
    try {
      return cb({ slots: this });
    } catch (err) {
      console.warn('[dsh-ui] slot inject 失败 ' + key, err);
      return function () {};
    }
  };

  SlotService.prototype.render = function (key, props) {
    return renderSlotChildren(key, props || {});
  };

  // 单条贡献的错误边界：一条炸了不能拖垮整页
  class Boundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { err: null };
    }
    static getDerivedStateFromError(err) {
      return { err };
    }
    componentDidCatch(err) {
      console.warn('[dsh-ui] 渲染失败 ' + (this.props.plugin || '') + '：' + err.message);
    }
    render() {
      if (this.state.err) {
        return h('div', {
          style: { border: '1px solid #5c2a2a', background: '#1a1010', borderRadius: 8, padding: '10px 12px', margin: '8px 0', color: '#f0cfcf', fontSize: 13 },
        }, '这行插件界面渲染失败：' + this.state.err.message);
      }
      return this.props.children;
    }
  }

  /**
   * 渲染某个插槽下的全部贡献。
   * DSH 的 owner 组件靠 props.renderSlot(key, ownerProps) 渲染自己的子插槽，
   * 这里把同一个能力沿着 props 传下去，所以「页 → 行」这种嵌套结构能自己长出来。
   */
  function renderSlotChildren(key, ownerProps) {
    var list = slotEntries.get(key) || [];
    return list.map(function (entry) {
      return h(Boundary, {
        key: entry.plugin + ':' + entry.id,
        plugin: entry.plugin,
        children: h(entry.Component, Object.assign({}, ownerProps, {
          slot: key,
          renderSlot: function (childKey, childOwner) {
            return renderSlotChildren(childKey, childOwner || ownerProps || {});
          },
          renderSlotChain: function (childKey, childOwner) {
            return renderSlotChildren(childKey, childOwner || ownerProps || {});
          },
        })),
      });
    });
  }

  // ------------------------------------------------------------- 插件装载
  function applyPlugin(id) {
    var state = { id: id, status: 'pending', error: null, entries: 0 };
    pluginState.push(state);
    try {
      var mod = materialize(id);
      var api = mod && mod.default ? mod.default : mod;
      if (typeof api.apply !== 'function') throw new Error('导出里没有 apply(ctx)');

      var effects = [];      var dictionaries = {};
      function lookup(dict, key) {
        var parts = String(key).split('.');
        var value = dict;
        for (var i = 0; i < parts.length; i += 1) {
          if (!value || typeof value !== 'object') return undefined;
          value = value[parts[i]];
        }
        return value;
      }
      var locale = {
        register: function (ns, dict) {
          dictionaries[ns] = dict || {};
          notify();
          return function () { delete dictionaries[ns]; notify(); };
        },
        bind: function (ns) {
          return function (key, params) {
            var dict = dictionaries[ns] || {};
            var value = lookup(dict, key);
            if (typeof value !== 'string') value = lookup(dict.zh || {}, key) || lookup(dict.en || {}, key);
            if (typeof value !== 'string') value = String(key);
            if (params) {
              Object.keys(params).forEach(function (name) {
                value = value.replace(new RegExp('\\{' + name + '\\}', 'g'), String(params[name]));
              });
            }
            return value;
          };
        },
        subscribe: function () { return function () {}; },
      };
      var remote = {
        credentials: {
          describe: async function () { return { ok: true, value: [] }; },
          set: async function () { return { ok: false, error: { code: 'unsupported', message: '本站不提供客户端凭据写入' } }; },
          unset: async function () { return { ok: false, error: { code: 'unsupported', message: '本站不提供客户端凭据写入' } }; },
        },
        skills: { list: async function () { return { ok: true, value: { skills: [] } }; } },
        $on: function () { return function () {}; },
      };
      var ctx = {
        name: id,
        logger: {
          info: function () { console.info.apply(console, ['[dsh-ui:' + id + ']'].concat([].slice.call(arguments))); },
          warn: function () { console.warn.apply(console, ['[dsh-ui:' + id + ']'].concat([].slice.call(arguments))); },
          error: function () { console.error.apply(console, ['[dsh-ui:' + id + ']'].concat([].slice.call(arguments))); },
        },
        effect: function (fn) {
          try {
            var dispose = fn();
            if (typeof dispose === 'function') effects.push(dispose);
            return dispose;
          } catch (err) {
            console.warn('[dsh-ui:' + id + '] effect 失败', err);
            return function () {};
          }
        },
        slots: new SlotService(id),
        locale: locale,
        remote: remote,
        on: function () { return function () {}; },
        inject: function (deps, cb) {
          try { return cb(Object.assign({}, ctx, { slots: ctx.slots, configForms: undefined })); }
          catch (err) {
            console.warn('[dsh-ui:' + id + '] inject 失败', err);
            return function () {};
          }
        },
        get: function (name) {
          if (name === 'slots') return ctx.slots;
          if (name === 'locale') return locale;
          if (name === 'remote') return remote;
          throw new Error('服务 ' + name + ' 在本站不存在');
        },
      };

      api.apply(ctx);
      state.status = 'ready';
      state.entries = countEntries(id);
      // 卸载钩子：清掉本插件注册的插槽条目并执行 effect 回收函数
      state.dispose = function () {
        effects.forEach(function (fn) {
          try { fn(); } catch (e) { /* 回收失败不影响其它 */ }
        });
        slotEntries.forEach(function (list) {
          var own = list.filter(function (e) { return e.plugin === id; });
          own.forEach(function (e) { try { e.dispose(); } catch (e2) { /* 忽略 */ } });
        });
      };
    } catch (err) {
      state.status = 'failed';
      state.error = err && err.message ? err.message : String(err);
      console.warn('[dsh-ui] 插件 ' + id + ' 装载失败：' + state.error);
    }
    notify();
    return state;
  }

  function countEntries(id) {
    var n = 0;
    slotEntries.forEach(function (list) {
      list.forEach(function (e) { if (e.plugin === id) n += 1; });
    });
    return n;
  }

  // --------------------------------------------------------------- 渲染面
  function SlotBoard() {
    var _s = React.useState(0), setV = _s[1];
    React.useEffect(function () {
      var fn = function () { setV(function (x) { return x + 1; }); };
      subscribers.add(fn);
      return function () { subscribers.delete(fn); };
    }, []);

    var groups = Array.from(slotEntries.entries())
      .filter(function (pair) { return pair[1].length > 0; })
      .sort(function (a, b) { return a[0].localeCompare(b[0]); });

    if (!groups.length) {
      return h('div', { style: { color: '#8fa3bb', padding: '10px 2px', fontSize: 13.5 } },
        '这些插件还没有往任何插槽贡献界面。有些插件只在宿主侧生效（片头、路由），不上界面。');
    }

    return h('div', null, groups.map(function (pair) {
      var slot = pair[0], list = pair[1];
      return h('section', { key: slot, style: { border: '1px solid #233040', background: '#141a22', borderRadius: 12, padding: '14px 16px', marginBottom: 16 } },
        h('div', { style: { fontSize: 13, color: '#7cc4ff', fontFamily: 'ui-monospace, Menlo, monospace', marginBottom: 4 } }, slot),
        h('div', { style: { fontSize: 12.5, color: '#8fa3bb', marginBottom: 10 } },
          list.length + ' 个贡献 · 按 order 排序：' + list.map(function (e) { return e.id + '(' + e.order + ')'; }).join('、')),
        h('div', null, renderSlotChildren(slot, {})));
    }));
  }

  function StatusBar() {
    var _s = React.useState(0), setV = _s[1];
    React.useEffect(function () {
      var fn = function () { setV(function (x) { return x + 1; }); };
      subscribers.add(fn);
      return function () { subscribers.delete(fn); };
    }, []);
    return h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 } },
      pluginState.map(function (s) {
        var color = s.status === 'ready' ? '#4ade80' : s.status === 'failed' ? '#f87171' : '#8fa3bb';
        return h('span', {
          key: s.id,
          style: { border: '1px solid #2c3d51', borderRadius: 8, padding: '3px 9px', fontSize: 12.5, color: color },
        }, s.id + ' · ' + s.status + (s.error ? '（' + s.error + '）' : '') + ' · ' + s.entries + ' 项');
      }));
  }

  window.DshPluginUI = {
    /** 依次装载插件（等模块脚本先注册完）。同一 id 已 ready 时幂等跳过，防止重复 apply。 */
    mount: function (ids) {
      ids.forEach(function (id) {
        try {
          if (!factories.has(id)) {
            pluginState.push({ id: id, status: 'failed', error: '客户端 bundle 没有注册（可能没加载到）', entries: 0 });
            return;
          }
          var prev = pluginState.find(function (s) { return s.id === id && s.status === 'ready'; });
          if (prev) return; // 已装载过，不重复执行插件副作用
          applyPlugin(id);
        } catch (err) {
          pluginState.push({ id: id, status: 'failed', error: String(err && err.message), entries: 0 });
        }
      });
      notify();
      return pluginState;
    },
    /** 卸载并清理指定插件的全部副作用；不传 ids 则全部清理。 */
    reset: function (ids) {
      var targets = ids || pluginState.map(function (s) { return s.id; });
      targets.forEach(function (id) {
        var idx = pluginState.findIndex(function (s) { return s.id === id; });
        if (idx === -1) return;
        var st = pluginState[idx];
        if (typeof st.dispose === 'function') {
          try { st.dispose(); } catch (e) { console.warn('[dsh-ui] 卸载 ' + id + ' 失败', e); }
        }
        pluginState.splice(idx, 1);
        // 物化模块与工厂留着：再次 mount 时直接复用
      });
      notify();
      return pluginState;
    },
    render: function (el) {
      ReactDOM.createRoot(el).render(h('div', null, h(StatusBar), h(SlotBoard)));
    },
    summary: function () {
      return {
        factories: Array.from(factories.keys()),
        slots: Array.from(slotEntries.keys()),
        plugins: pluginState,
      };
    },
  };
})();
