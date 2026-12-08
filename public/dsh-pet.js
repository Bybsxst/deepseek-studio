/**
 * 网页桌宠：把 dsh-deepseek-pet 的状态接到页面上，立绘用仓库里的原画素材。
 *
 * 数据走宿主代理 /api/dsh/pet/state（再往内是插件的回环 47831），
 * 展示与桌面版一致：账户余额、赠金/充值、最近活动与消息。
 * 插件未启用时接口 503，这里自动隐身。
 *
 * 立绘：Yoshino-JF/dsh-deepseek-pet 的 pet/assets（非商业使用，见 /pet/LICENSE-ART.md）。
 */
(function () {
  'use strict';
  if (window.__dshPetLoaded) return;
  window.__dshPetLoaded = true;
  if (window.innerWidth < 320) return;

  var POS_KEY = 'dsh-pet-pos';
  var HIDE_KEY = 'dsh-pet-hidden';
  var ART = {
    idle: '/pet/idle.webp',
    blink: '/pet/blink.webp',
    worry: '/pet/worry.webp',
    sleepy: '/pet/sleepy.webp',
  };
  var spriteHeight = window.innerWidth < 560 ? 72 : 176;

  var state = null;
  var timer = null;
  var usageTimer = null;
  var blinkTimer = null;
  var failCount = 0;
  var open = false;
  var userPlaced = false;

  function loadPos() {
    try {
      var raw = localStorage.getItem(POS_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }

  function savePos(x, y) {
    try {
      localStorage.setItem(POS_KEY, JSON.stringify({ x: x, y: y }));
    } catch (e) {}
  }

  function money(v) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    // 余额币种以上游 /state 的 balance.currency 为准（CNY 默认 ¥，USD 用 $）
    var cur = (state && state.balance && String(state.balance.currency || '').toUpperCase()) || 'CNY';
    var sign = cur === 'USD' ? '$' : '¥';
    return sign + n.toFixed(2);
  }

  function timeText(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  // ---------------------------------------------------------------- 结构
  var root = document.createElement('div');
  root.setAttribute('data-dsh-pet', 'root');
  root.style.cssText = [
    'position:fixed', 'z-index:9000', 'right:16px', 'bottom:196px',
    'width:max-content', 'touch-action:none', 'user-select:none', '-webkit-user-select:none',
    'pointer-events:none',
  ].join(';');

  if (window.innerWidth < 560) {
    // 窄屏不显示悬浮余额气泡，信息仍在点开的用量面板里
    root.setAttribute('data-dsh-pet-compact', '1');
  }
  root.innerHTML = [
    '<div data-dsh-pet="bubble" style="position:absolute;left:50%;top:0;transform:translate(-50%,-100%);',
    'background:var(--petb-bubble-bg);border:1px solid var(--petb-bubble-bd);border-radius:10px;padding:5px 10px;',
    'font:12px/1.4 -apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;color:var(--petb-fg);white-space:nowrap;',
    'display:flex;align-items:center;gap:6px;pointer-events:none;margin-top:-6px">',
    '<span data-dsh-pet="dot" style="width:6px;height:6px;border-radius:50%;background:#41d18b;box-shadow:0 0 6px #41d18b"></span>',
    '<span data-dsh-pet="value">—</span>',
    '</div>',

    '<img data-dsh-pet="sprite" src="' + ART.idle + '" alt="DeepSeek 桌宠" draggable="false"',
    ' style="display:block;height:' + spriteHeight + 'px;width:auto;cursor:grab;pointer-events:auto;',
    'filter:drop-shadow(0 12px 16px var(--petb-sprite-sh));transform-origin:50% 96%;">',

    '<div data-dsh-pet="panel" style="position:absolute;right:0;bottom:calc(100% + 8px);width:256px;max-height:70vh;overflow-y:auto;pointer-events:auto;',
    'background:var(--petb-panel-bg);border:1px solid var(--petb-panel-bd);border-radius:14px;padding:12px 13px;',
    'font:13px/1.6 -apple-system,BlinkMacSystemFont,\'Segoe UI\',\'Noto Sans SC\',sans-serif;color:var(--petb-fg);',
    'box-shadow:0 18px 44px var(--petb-panel-sh);display:none">',
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">',
    '<b style="font-size:13px;color:var(--petb-strong)">DeepSeek 桌宠</b>',
    '<span data-dsh-pet="tag" style="font-size:11px;padding:1px 6px;border-radius:6px;border:1px solid var(--petb-accent-bd);color:var(--petb-accent)">在线</span>',
    '</div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>账户余额</span><b data-dsh-pet="total" style="color:var(--petb-value)">—</b></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>赠金 / 充值</span><span data-dsh-pet="split">—</span></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>更新时间</span><span data-dsh-pet="at">—</span></div>',
    '<div style="height:1px;background:var(--petb-line);margin:7px 0"></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>实时速度</span><b data-dsh-pet="speed" style="color:var(--petb-value)">—</b></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>本回合输出</span><span data-dsh-pet="turnOut">0 tok</span></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>本回合估价</span><span data-dsh-pet="turnCost">¥0.0000</span></div>',
    '<div style="height:1px;background:var(--petb-line);margin:7px 0"></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>累计输出</span><span data-dsh-pet="totOut">0 tok</span></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>累计输入</span><span data-dsh-pet="totIn">0 tok</span></div>',
    '<div style="display:flex;justify-content:space-between;color:var(--petb-dim)"><span>累计估价</span><span data-dsh-pet="totCost">¥0.0000</span></div>',
    '<div data-dsh-pet="activity" style="margin-top:6px;color:var(--petb-faint);font-size:12px;display:none"></div>',
    '<div style="display:flex;gap:8px;margin-top:10px">',
    '<button data-dsh-pet="refresh" style="flex:1;min-height:34px;background:var(--petb-btn1);border:1px solid var(--petb-accent-bd);color:var(--petb-strong);border-radius:8px;font:inherit;cursor:pointer">刷新</button>',
    '<button data-dsh-pet="mods" style="min-height:34px;background:var(--petb-btn2);border:1px solid var(--petb-accent-bd);color:var(--petb-strong);border-radius:8px;padding:0 10px;font:inherit;cursor:pointer">模块</button>',
    '<button data-dsh-pet="hide" style="min-height:34px;background:var(--petb-btn3);border:1px solid var(--petb-panel-bd);color:var(--petb-dim);border-radius:8px;padding:0 10px;font:inherit;cursor:pointer">隐藏</button>',
    '</div>',
    '<div style="margin-top:8px;font-size:11px;color:var(--petb-faint);line-height:1.5">立绘：Yoshino-JF / dsh-deepseek-pet<br>非商业使用，见 /pet/LICENSE-ART.md</div>',
    '</div>',
  ].join('');

  var el = {
    bubble: root.querySelector('[data-dsh-pet=bubble]'),
    value: root.querySelector('[data-dsh-pet=value]'),
    dot: root.querySelector('[data-dsh-pet=dot]'),
    sprite: root.querySelector('[data-dsh-pet=sprite]'),
    panel: root.querySelector('[data-dsh-pet=panel]'),
    tag: root.querySelector('[data-dsh-pet=tag]'),
    total: root.querySelector('[data-dsh-pet=total]'),
    split: root.querySelector('[data-dsh-pet=split]'),
    at: root.querySelector('[data-dsh-pet=at]'),
    activity: root.querySelector('[data-dsh-pet=activity]'),
    refresh: root.querySelector('[data-dsh-pet=refresh]'),
    mods: root.querySelector('[data-dsh-pet=mods]'),
    hide: root.querySelector('[data-dsh-pet=hide]'),
    speed: root.querySelector('[data-dsh-pet=speed]'),
    turnOut: root.querySelector('[data-dsh-pet=turnOut]'),
    turnCost: root.querySelector('[data-dsh-pet=turnCost]'),
    totOut: root.querySelector('[data-dsh-pet=totOut]'),
    totIn: root.querySelector('[data-dsh-pet=totIn]'),
    totCost: root.querySelector('[data-dsh-pet=totCost]'),
  };
  if (window.innerWidth < 560) el.bubble.style.display = 'none';

  // ---------------------------------------------------------------- 动画
  var style = document.createElement('style');
  style.textContent = [
    '[data-dsh-pet=sprite]{animation:dshPetBob 3.6s ease-in-out infinite}',
    '@keyframes dshPetBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}',
    '[data-dsh-pet=sprite][data-hop]{animation:dshPetHop .5s ease-out}',
    '@keyframes dshPetHop{0%,100%{transform:translateY(0)}32%{transform:translateY(-16px) rotate(-2deg)}62%{transform:translateY(4px)}}',
    '@media (prefers-reduced-motion:reduce){[data-dsh-pet=sprite]{animation:none}}',

  ].join('\n');
  document.head.appendChild(style);

  // ---------------------------------------------------------------- 浅色适配
  // 面板/气泡的配色原本是内联写死的深色字面值。这里改成 CSS 变量，
  // 变量值按 html[data-ds-theme] 切换，改主题时只需重设一次变量。
  var PALETTE = {
    dark: {
      '--petb-bubble-bg': 'rgba(10,17,24,.94)', '--petb-bubble-bd': '#2c4256',
      '--petb-panel-bg': 'rgba(12,19,27,.97)', '--petb-panel-bd': '#2b3d51',
      '--petb-panel-sh': 'rgba(0,0,0,.5)', '--petb-sprite-sh': 'rgba(0,0,0,.42)',
      '--petb-tab-bg': 'rgba(18,26,36,.9)',
      '--petb-fg': '#dfeaf6', '--petb-strong': '#cfe7ff', '--petb-value': '#eaf4ff',
      '--petb-accent': '#a8d4ff', '--petb-accent-bd': '#2b567d',
      '--petb-dim': '#9fb4c9', '--petb-line': '#233448', '--petb-faint': '#6f8298',
      '--petb-btn1': '#17324b', '--petb-btn2': '#16283a', '--petb-btn3': '#1a2430'
    },
    light: {
      '--petb-bubble-bg': 'rgba(255,255,255,.96)', '--petb-bubble-bd': 'rgba(40,80,160,.2)',
      '--petb-panel-bg': 'rgba(255,255,255,.98)', '--petb-panel-bd': 'rgba(40,80,160,.18)',
      '--petb-panel-sh': 'rgba(20,35,60,.18)', '--petb-sprite-sh': 'rgba(20,35,60,.22)',
      '--petb-tab-bg': 'rgba(255,255,255,.94)',
      '--petb-fg': '#22303f', '--petb-strong': '#1b2739', '--petb-value': '#131822',
      '--petb-accent': '#2f6fd0', '--petb-accent-bd': 'rgba(47,111,208,.38)',
      '--petb-dim': '#5a6b84', '--petb-line': 'rgba(17,24,39,.1)', '--petb-faint': '#6b7a91',
      '--petb-btn1': 'rgba(47,111,208,.14)', '--petb-btn2': 'rgba(47,111,208,.08)',
      '--petb-btn3': 'rgba(17,24,39,.05)'
    }
  };

  function themeIsLight() {
    return document.documentElement.getAttribute('data-ds-theme') === 'light';
  }

  function applyPalette(node) {
    if (!node || !node.style) return;
    var p = PALETTE[themeIsLight() ? 'light' : 'dark'];
    for (var k in p) { if (Object.prototype.hasOwnProperty.call(p, k)) node.style.setProperty(k, p[k]); }
  }

  applyPalette(root);

  // 主题在 <html> 的 data-ds-theme 上切换，监听属性变化同步桌宠配色
  (function watchTheme() {
    var host = document.documentElement;
    if (!window.MutationObserver) return;
    new MutationObserver(function () {
      applyPalette(root);
      var tab = document.querySelector('[data-dsh-pet="restore"]');
      if (tab) applyPalette(tab);
    }).observe(host, { attributes: true, attributeFilter: ['data-ds-theme'] });
  })();

  function setExpression() {
    if (!state || !state.balance) {
      el.sprite.src = ART.idle;
      return;
    }
    var total = Number(state.balance.total);
    var low = isFinite(total) && total < Number(state.lowBalance || 0);
    if (low) el.sprite.src = ART.worry;
    else el.sprite.src = state.stale ? ART.sleepy : ART.idle;
  }

  function blinkOnce() {
    if (document.hidden || !state) return;
    var back = el.sprite.src;
    el.sprite.src = ART.blink;
    setTimeout(function () {
      if (el.sprite.src.indexOf('/blink') !== -1) el.sprite.src = back;
      setExpression();
    }, 140);
  }

  function scheduleBlink() {
    clearInterval(blinkTimer);
    blinkTimer = setInterval(function () {
      blinkOnce();
    }, 4200 + Math.random() * 1800);
  }

  function hop() {
    el.sprite.removeAttribute('data-hop');
    void el.sprite.offsetWidth;
    el.sprite.setAttribute('data-hop', '1');
    setTimeout(function () { el.sprite.removeAttribute('data-hop'); }, 520);
  }

  // ---------------------------------------------------------------- 数据
  function render() {
    var s = state;
    if (!s || !s.balance) return;
    var b = s.balance;
    el.value.textContent = money(b.total);
    el.total.textContent = money(b.total);
    el.split.textContent = money(b.granted) + ' / ' + money(b.toppedUp);
    el.at.textContent = timeText(s.updatedAt);
    var low = Number(b.total) < Number(s.lowBalance || 0);
    el.dot.style.background = low ? '#f0b429' : '#41d18b';
    el.dot.style.boxShadow = '0 0 6px ' + (low ? '#f0b429' : '#41d18b');
    el.tag.textContent = s.stale ? '缓存' : '在线';
    el.tag.style.color = s.stale ? '#f0b429' : 'var(--petb-accent)';
    el.tag.style.borderColor = s.stale ? '#5a4a1d' : 'var(--petb-accent-bd)';
    var note = s.message || s.activityLabel || '';
    el.activity.textContent = note;
    el.activity.style.display = note ? 'block' : 'none';
    setExpression();
  }

  function tokText(v) {
    var n = Number(v);
    if (!isFinite(n)) return '0 tok';
    return n.toLocaleString('zh-CN') + ' tok';
  }

  /** 从首页的用量统计模块取实时数据；独立面板已隐藏，这里是唯一展示口 */
  function usageTick() {
    if (open !== true) return;
    var u = window.dsUsage;
    if (!u) return;
    try {
      var s = u.get();
      var t = u.totals();
      el.speed.textContent = s && s.live && s.live.first ? s.tps.toFixed(1) + ' tok/s' : '—';
      el.turnOut.textContent = tokText(s ? s.outTok : 0);
      el.turnCost.textContent = '¥' + (s ? s.cost : 0).toFixed(4);
      el.totOut.textContent = tokText(t.out);
      el.totIn.textContent = tokText(t.in);
      el.totCost.textContent = '¥' + (t.cost || 0).toFixed(4);
    } catch (e) { /* 统计模块还没挂好就跳过这一拍 */ }
  }

  function fetchState(fresh) {
    return fetch('/api/dsh/pet/state' + (fresh ? '?fresh=true' : ''), { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.balance) throw new Error('no balance');
        failCount = 0;
        state = data;
        root.style.opacity = '1';
        // 容器保持 pointer-events:none，仅立绘/面板本体接收点击，
        // 透明区域不遮挡下方消息的点击与选中文本（sprite/panel 已各自 pointer-events:auto）
        root.style.pointerEvents = 'none';
        render();
      })
      .catch(function () {
        failCount += 1;
        if (failCount >= 3) {
          root.style.opacity = '.4';
          el.value.textContent = '未连接';
          el.dot.style.background = '#7a8b9c';
          el.dot.style.boxShadow = 'none';
          el.sprite.src = ART.sleepy;
        }
      });
  }

  function loop() {
    clearInterval(timer);
    clearInterval(usageTimer);
    timer = setInterval(function () {
      // 用户手动隐藏桌宠时同样停轮询，恢复按钮点开时再拉一次
      if (document.hidden || hiddenByUser) return;
      fetchState(false);
    }, 60 * 1000);
    usageTimer = setInterval(function () {
      if (document.hidden || !open) return;
      usageTick();
    }, 800);
  }

  // ---------------------------------------------------------------- 拖拽 / 点击
  var dragging = false;
  var moved = false;
  var startX = 0;
  var startY = 0;
  var originX = 0;
  var originY = 0;

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function place(x, y) {
    var w = root.offsetWidth || 150;
    var h = root.offsetHeight || 220;
    var nx = clamp(x, 6, (document.documentElement.clientWidth || window.innerWidth) - w - 6);
    var ny = clamp(y, 6, window.innerHeight - h - 6);
    root.style.left = nx + 'px';
    root.style.top = ny + 'px';
    root.style.right = 'auto';
    root.style.bottom = 'auto';
    return { x: nx, y: ny };
  }

  function viewportWidth() {
    return document.documentElement.clientWidth || window.innerWidth;
  }

  function viewportHeight() {
    var vv = window.visualViewport && window.visualViewport.height;
    var ch = document.documentElement && document.documentElement.clientHeight;
    var vals = [window.innerHeight, ch, vv].filter(function (n) { return typeof n === 'number' && n > 0; });
    return vals.length ? Math.min.apply(Math, vals) : 600;
  }

  function autoPlace() {
    var w = root.offsetWidth || 150;
    var h = root.offsetHeight || 220;
    var stats = document.getElementById('ds-stats');
    var vw = viewportWidth();
    var vh = viewportHeight();
    var right = vw < 560 ? 8 : 16;
    var x = vw - w - right;
    var y;
    if (stats && stats.getBoundingClientRect().height > 0) {
      var sr = stats.getBoundingClientRect();
      y = sr.top - h - 10;
      // 用量面板贴着顶部时，上方放不下就挪到面板下方，别盖住它
      if (y < 8) y = Math.min(vh - h - 12, sr.bottom + 8);
    } else {
      y = vh - h - (vw < 560 ? 84 : 196);
    }
    return place(x, y);
  }

  el.sprite.addEventListener('pointerdown', function (ev) {
    dragging = true;
    moved = false;
    var rect = root.getBoundingClientRect();
    startX = ev.clientX;
    startY = ev.clientY;
    originX = rect.left;
    originY = rect.top;
    el.sprite.style.cursor = 'grabbing';
    try { el.sprite.setPointerCapture(ev.pointerId); } catch (e) {}
  });

  el.sprite.addEventListener('pointermove', function (ev) {
    if (!dragging) return;
    var dx = ev.clientX - startX;
    var dy = ev.clientY - startY;
    if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
    if (!moved) return;
    place(originX + dx, originY + dy);
  });

  el.sprite.addEventListener('pointerup', function () {
    if (!dragging) return;
    dragging = false;
    el.sprite.style.cursor = 'grab';
    if (moved) {
      var rect = root.getBoundingClientRect();
      userPlaced = true;
      savePos(rect.left, rect.top);
      return;
    }
    hop();
    open = !open;
    el.panel.style.display = open ? 'block' : 'none';
    if (open) {
      // 上方放不下就改到桌宠左侧展开（手机上很常见）
      var top = root.getBoundingClientRect().top;
      var ph = el.panel.offsetHeight;
      if (top < ph + 12) {
        el.panel.style.right = 'calc(100% + 8px)';
        el.panel.style.bottom = '0';
      } else {
        el.panel.style.right = '0';
        el.panel.style.bottom = 'calc(100% + 8px)';
      }
      usageTick();
      fetchState(true);
    }
  });

  el.sprite.addEventListener('pointercancel', function () {
    dragging = false;
    el.sprite.style.cursor = 'grab';
  });

  el.mods.addEventListener('click', function () {
    if (typeof window.dsOpenMods === 'function') window.dsOpenMods();
  });

  el.refresh.addEventListener('click', function () {
    el.refresh.textContent = '刷新中…';
    hop();
    fetchState(true).finally(function () { el.refresh.textContent = '刷新'; });
  });

  /** 收起来时留一个小按钮，避免整只桌宠彻底消失找不回来 */
  function makeRestoreTab() {
    if (document.querySelector('[data-dsh-pet="restore"]')) return;
    var tab = document.createElement('button');
    tab.type = 'button';
    tab.setAttribute('data-dsh-pet', 'restore');
    tab.textContent = '桌宠';
    tab.style.cssText = [
      'position:fixed', 'right:10px', 'bottom:150px', 'z-index:9001',
      'background:var(--petb-tab-bg)', 'color:var(--petb-accent)', 'border:1px solid var(--petb-panel-bd)',
      'border-radius:8px', 'padding:6px 9px', 'font:12px/1 -apple-system,sans-serif',
    ].join(';');
    tab.addEventListener('click', function () {
      root.style.display = 'block';
      tab.remove();
      try { localStorage.removeItem(HIDE_KEY); } catch (e) {}
      hiddenByUser = false;
      autoPlace();
      fetchState(true);
    });
    document.body.appendChild(tab);
    applyPalette(tab);
  }

  el.hide.addEventListener('click', function () {
    root.style.display = 'none';
    hiddenByUser = true;
    try { localStorage.setItem(HIDE_KEY, '1'); } catch (e) {}
    makeRestoreTab();
  });

  function reflow() {
    if (userPlaced) {
      var rect = root.getBoundingClientRect();
      place(rect.left, rect.top);
    } else {
      autoPlace();
    }
  }

  // resize 系列事件用 rAF 节流：连续 resize（拖动窗口）时每帧最多重排一次
  var reflowQueued = false;
  function reflowSoon() {
    if (reflowQueued) return;
    reflowQueued = true;
    requestAnimationFrame(function () {
      reflowQueued = false;
      reflow();
    });
  }

  window.addEventListener('resize', reflowSoon);
  window.addEventListener('orientationchange', function () { setTimeout(reflowSoon, 250); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', reflowSoon);
  // 移动端视口常常晚一拍才定下来，补几次重排
  [1200, 3000, 6000].forEach(function (ms) { setTimeout(reflowSoon, ms); });

  // ---------------------------------------------------------------- 启动
  var hiddenByUser = false;
  try { hiddenByUser = localStorage.getItem(HIDE_KEY) === '1'; } catch (e) {}

  document.body.appendChild(root);

  // 只在坐标仍落在当前视口内才沿用；手机打开桌面端存的坐标会跑到屏幕外
  var pos = viewportWidth() < 560 ? null : loadPos();
  window.addEventListener('resize', function () { if (!userPlaced) reflowSoon(); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () { if (!userPlaced) reflowSoon(); });
  }
  var vw = viewportWidth();
  var vh = viewportHeight();
  if (pos && typeof pos.x === 'number'
      && pos.x >= 0 && pos.y >= 0
      && pos.x <= vw - 80 && pos.y <= vh - 80) {
    place(pos.x, pos.y);
    userPlaced = true;
  }
  if (!userPlaced) {
    setTimeout(autoPlace, 400);
    setTimeout(autoPlace, 1600);
  }

  // 先显示再拉数据：接口失败（未登录、后端异常）也照样看得见桌宠，只是标「未连接」
  root.style.opacity = '0';
  root.style.transition = 'opacity .25s';
  setTimeout(function () { root.style.opacity = '1'; }, 60);
  if (hiddenByUser) {
    root.style.display = 'none';
    makeRestoreTab();
  }
  fetchState(false);
  scheduleBlink();
  loop();
})();
