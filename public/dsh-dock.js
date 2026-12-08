/**
 * 插件坞：把 DSH 插件的客户端半部直接长在本站界面里。
 *
 * 点右下角的「插件」按钮 → 铺一层浮层 → 懒加载 React 18 UMD 与插件运行时
 * → 按 /api/dsh/list 拉取已启用插件 → 挂载它们贡献的设置卡/插槽组件。
 *
 * 为什么懒加载：首页不该为了一个面板多背 140K 的 React；而且插件运行时与
 * 主站自己的打包 React 各用各的实例，互不干扰。
 */
(function () {
  'use strict';

  var loaded = null;
  var loadedClients = {}; // clientPath -> true，已注入过 bundle 就不再重复执行插件副作用

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('加载失败：' + src)); };
      document.head.appendChild(s);
    });
  }

  function ensureRuntime() {
    if (loaded) return loaded;
    loaded = loadScript('/vendor/react.js')
      .then(function () { return loadScript('/vendor/react-dom.js'); })
      .then(function () { return loadScript('/dsh-plugin-host.js'); })
      .then(function () {
        if (!window.DshPluginUI) throw new Error('插件运行时没有就位');
        return window.DshPluginUI;
      });
    return loaded;
  }

  function buildOverlay() {
    var wrap = document.createElement('div');
    wrap.setAttribute('data-dsh-dock', 'overlay');
    wrap.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483000',
      'background:rgba(4,7,10,.86)', 'backdrop-filter:blur(6px)',
      'display:flex', 'align-items:flex-start', 'justify-content:center',
      'padding:min(32px,4vh) min(16px,3vw)', 'overflow:auto',
    ].join(';');

    var narrow = window.innerWidth < 560;
    var panel = document.createElement('div');
    panel.style.cssText = [
      'width:100%', 'max-width:min(1000px, calc(100vw - 24px))', 'min-width:0', 'box-sizing:border-box',
      'background:#0b1117', 'color:#e8eef7',
      'border:1px solid #22303f', 'border-radius:16px', 'padding:18px 20px 24px',
      'box-shadow:0 24px 60px rgba(0,0,0,.55)',
      narrow ? 'padding:14px 12px 18px' : '',
    ].filter(Boolean).join(';');

    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px';
    var title = document.createElement('div');
    title.innerHTML = '<div style="font-size:17px;font-weight:600">插件贡献的界面</div>'
      + '<div style="font-size:12.5px;color:#8fa3bb;margin-top:2px">设置卡、插槽组件都由插件客户端半部注册，这里按 slot 顺序原样渲染</div>';
    var spacer = document.createElement('div');
    spacer.style.cssText = 'flex:1;min-width:8px';

    // 管理入口直接放在面板里，不用再猜地址
    var manage = document.createElement('a');
    manage.href = '/dsh.html';
    manage.target = '_blank';
    manage.rel = 'noopener';
    manage.textContent = '插件市场 · 索引源';
    manage.style.cssText = 'background:#16202b;color:#cfe7ff;border:1px solid #2c3d51;border-radius:8px;'
      + 'padding:7px 12px;font-size:13px;text-decoration:none;min-height:36px;display:inline-flex;align-items:center';
    var close = document.createElement('button');
    close.textContent = '关闭';
    close.style.cssText = 'background:#16202b;color:#dfe9f5;border:1px solid #2c3d51;border-radius:8px;padding:7px 14px;font-size:13.5px;cursor:pointer;min-height:36px';
    head.appendChild(title);
    head.appendChild(spacer);
    head.appendChild(manage);
    head.appendChild(close);

    // 窄屏：插件的两栏设置行会挤成竖条，改成上下堆叠（样式随浮层一起销毁，重开再补）
    if (narrow) {
      var css = document.createElement('style');
      css.setAttribute('data-dsh-dock', 'narrow');
      css.textContent = [
        '[data-dsh-dock=body] [class$="-row"], [data-dsh-dock=body] .dsh550c-row {',
        '  flex-direction:column !important; align-items:stretch !important; gap:6px !important;',
        '}',
        '[data-dsh-dock=body] [class$="-row"] > :first-child { min-width:0 !important; }',
        '[data-dsh-dock=body] [class$="-ctrl"] { justify-content:flex-start !important; }',
      ].join('\n');
      document.head.appendChild(css);
    }

    var body = document.createElement('div');
    body.setAttribute('data-dsh-dock', 'body');
    body.style.cssText = 'color:#dfe9f5;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;'
      + 'overflow-x:auto;max-width:100%;-webkit-overflow-scrolling:touch';
    body.textContent = '正在装载插件…';

    panel.appendChild(head);
    panel.appendChild(body);
    wrap.appendChild(panel);
    document.body.appendChild(wrap);

    // 统一关闭路径：撤销 Escape 监听与窄屏样式，不留在页面上泄漏
    function closeDock() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      document.removeEventListener('keydown', onEsc);
      var st = document.querySelector('style[data-dsh-dock=narrow]');
      if (st && st.parentNode) st.parentNode.removeChild(st);
      document.body.style.overflow = '';
    }
    function onEsc(e) {
      if (e.key === 'Escape') closeDock();
    }

    close.addEventListener('click', closeDock);
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) closeDock();
    });
    document.addEventListener('keydown', onEsc);
    // 打开浮层时锁定背景滚动，避免移动端双滚动条
    document.body.style.overflow = 'hidden';

    return body;
  }

  function mountInto(body) {
    body.textContent = '正在装载插件…';

    fetch('/api/dsh/list', { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) throw new Error('需要先在首页输入访问密码');
        return r.json();
      })
      .then(function (data) {
        var clients = (data.plugins || []).filter(function (p) { return p.enabled && p.clientPath; });
        if (!clients.length) {
          body.innerHTML = '<div style="color:#8fa3bb">没有已启用、且带界面半部的插件。'
            + '去 <a style="color:#7cc4ff" href="/dsh.html">插件管理</a> 启用一个带设置卡的插件。</div>';
          return;
        }
        return ensureRuntime().then(function (ui) {
          // 已注入过的 bundle 不再重复加载/执行（插件的 apply 副作用只该跑一次）
          var fresh = clients.filter(function (c) { return !loadedClients[c.clientPath]; });
          fresh.forEach(function (c) { loadedClients[c.clientPath] = false; }); // 先占位，加载成功再置 true
          var pending = fresh.length;
          var failures = 0;
          if (pending === 0) {
            run(ui, clients, body);
            return;
          }
          fresh.forEach(function (c) {
            var s = document.createElement('script');
            s.src = c.clientPath;
            s.onload = function () {
              loadedClients[c.clientPath] = true;
              pending -= 1;
              if (pending === 0) run(ui, clients, body);
            };
            s.onerror = function () {
              failures += 1;
              console.warn('[dsh-dock] 插件 bundle 加载失败：' + c.clientPath);
              delete loadedClients[c.clientPath];
              pending -= 1;
              if (pending === 0) run(ui, clients, body);
            };
            document.head.appendChild(s);
          });
        });
      })
      .catch(function (err) {
        body.innerHTML = '<div style="color:#f87171">' + err.message + '</div>';
      });
  }

  function run(ui, clients, body) {
    // 有些插件会自带整屏片头（550C 就是），面板里先压掉，别遮住卡片
    try {
      window.__dsh550cState = { applied: false, splashPlayed: true };
      document.documentElement.classList.remove('dsh550c-first');
    } catch (e) {}

    body.innerHTML = '';
    var holder = document.createElement('div');
    body.appendChild(holder);

    ui.mount(clients.map(function (c) { return c.name; }));
    ui.render(holder);

    // 片头遮罩可能由插件在挂载后异步插入，稍后再扫一遍
    setTimeout(function () {
      document.querySelectorAll('body > div').forEach(function (el) {
        if (el.getAttribute('data-dsh-dock') === 'overlay') return;
        var cs = getComputedStyle(el);
        if (cs.position === 'fixed' && Number(cs.zIndex) > 2147483000) el.remove();
      });
    }, 600);
  }

  function makeButton(count) {
    var btn = document.createElement('button');
    btn.type = 'button';
    var mobile = window.innerWidth < 560;
    btn.textContent = mobile ? '插件' : (count ? '插件 ' + count : '插件');
    btn.title = '插件贡献的设置卡与界面组件';
    btn.setAttribute('data-dsh-dock', 'button');
    btn.style.cssText = [
      'position:fixed', 'left:' + (window.innerWidth < 560 ? '8px' : '10px'),
      'bottom:' + (window.innerWidth < 560 ? '84px' : '96px'),
      'z-index:2147482000',
      'background:linear-gradient(180deg,#2f6fdd,#2356b8)', 'color:#fff',
      'border:1px solid #4b86ef', 'box-shadow:0 8px 20px rgba(20,70,160,.45)',
      'border-radius:10px',
      'padding:' + (window.innerWidth < 560 ? '6px 9px' : '8px 12px'),
      'font-size:' + (window.innerWidth < 560 ? '12px' : '13px'),
      'cursor:pointer', 'backdrop-filter:blur(8px)', 'min-height:32px', 'min-width:44px',
    ].join(';');
    btn.addEventListener('click', function () {
      var body = buildOverlay();
      mountInto(body);
    });
    document.body.appendChild(btn);
  }

  function start() {
    // 未登录时入口隐藏：/api/dsh/list 会 401
    fetch('/api/dsh/list', { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) return null;
        return r.json();
      })
      .then(function (data) {
        if (!data) return;
        // 一个插件都没装时也要有入口，否则永远找不到安装页
        var usable = (data.plugins || []).filter(function (p) { return p.enabled; }).length;
        makeButton(usable);
      })
      .catch(function () {});
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(start, 300);
  } else {
    window.addEventListener('DOMContentLoaded', function () { setTimeout(start, 300); });
  }
})();
