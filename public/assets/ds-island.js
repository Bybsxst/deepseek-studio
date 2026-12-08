/* 灵动岛：顶栏（模型、思考强度、联网、命令、主题、绘图、APK、工作模式）全部收进岛里，
   折叠态只显示这轮对话的进度。
   数据来自 index.html 里对 /api/chat 响应流的观测（SSE 克隆解析），这个文件不改请求。

   打包 JS 里的顶栏是 React 渲染的，直接搬运节点会在 insertBefore / removeChild
   上抛 NotFoundError，所以顶栏只做视觉隐藏（visibility:hidden），
   岛里的控件是代理：读真实节点的状态，改动时用原生 setter 派发 change / click。
   服务端不返回完成百分比，进度条只是阶段指示。 */
(function () {
  'use strict';

  var TICK_MS = 120;
  var HIDE_AFTER = 6000;

  var s = {
    phase: 'idle', stRef: null, started: 0, first: 0,
    chars: 0, outTok: 0, inTok: 0, model: '',
    steps: [], elapsed: 0, error: false, doneAt: 0, expanded: false,
    _pct: 0
  };

  var el = null, card = null, dock = null;
  var ui = {};
  var ctlSig = { model: '', effort: '', os: '' };
  var ticker = null, hideTimer = null;
  var lastSteps = '';
  var lastCardAt = 0;

  function now() { return Date.now(); }
  function perfMode() { return document.documentElement.classList.contains('ds-perf'); }
  function est(charCount) { return Math.max(0, Math.round(charCount / 1.5)); }
  function fmt(n, d) { return (Number(n) || 0).toFixed(d == null ? 1 : d); }

  var LABEL = {
    idle: '空闲', request: '排队中', gen: '生成中',
    tool: '执行命令', done: '已完成', error: '出错了'
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- 岛本体 ---------- */

  function buildIsland() {
    if (el) return;
    dock = document.createElement('div');
    dock.className = 'ds-island-dock';
    document.body.appendChild(dock);

    el = document.createElement('button');
    el.id = 'ds-island';
    el.type = 'button';
    el.setAttribute('aria-label', '灵动岛：对话进度，点击展开顶栏');
    el.innerHTML =
      '<span class="dsi-orb" aria-hidden="true"></span>' +
      '<span class="dsi-label"></span>' +
      '<span class="dsi-timer"></span>';
    dock.appendChild(el);
    bindGestures();
    el.addEventListener('click', function (e) {
      e.stopPropagation();
      if (g.suppress) { g.suppress = false; return; }
      toggleCard();
    });
  }

  /* 手势：长按 460ms 展开，上滑 22px 收起，轻点仍是开关。 */
  var g = { id: null, x: 0, y: 0, down: false, timer: null, suppress: false, moved: false };

  function haptic() {
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
  }

  function clearPress() {
    if (g.timer) { clearTimeout(g.timer); g.timer = null; }
    if (el) el.classList.remove('dsi-pressing');
  }

  function bindGestures() {
    el.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      g.id = e.pointerId; g.x = e.clientX; g.y = e.clientY;
      g.down = true; g.moved = false; g.suppress = false;
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      el.classList.add('dsi-pressing');
      clearTimeout(g.timer);
      g.timer = setTimeout(function () {
        g.timer = null;
        if (!g.down) return;
        g.down = false;
        g.suppress = true;
        el.classList.remove('dsi-pressing');
        el.classList.add('dsi-longpress');
        setTimeout(function () { if (el) el.classList.remove('dsi-longpress'); }, 260);
        haptic();
        toggleCard(true);
      }, 460);
    });

    el.addEventListener('pointermove', function (e) {
      if (!g.down) return;
      var dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 8) {
        g.moved = true;
        clearPress();
      }
      if (dy < 0 && Math.abs(dy) > Math.abs(dx)) {
        el.style.transition = 'none';
        el.style.transform = 'translateY(' + Math.max(-12, dy * 0.55).toFixed(1) + 'px)';
      }
    });

    function release(e, cancel) {
      if (g.id !== null && e.pointerId !== g.id) return;
      var dy = e.clientY - g.y, dx = e.clientX - g.x;
      var wasDown = g.down;
      g.down = false;
      clearPress();
      g.id = null;
      if (el) { el.style.transition = ''; el.style.transform = ''; }
      if (cancel) return;
      if (wasDown && dy <= -22 && Math.abs(dy) > Math.abs(dx)) {
        g.suppress = true;
        toggleCard(false);
        haptic();
      }
    }

    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('pointerup', function (e) { release(e, false); });
    el.addEventListener('pointercancel', function (e) { release(e, true); });
  }

  /* ---------- 卡片：骨架只建一次，之后只改文本 ---------- */

  function buildCard() {
    if (card) return;
    card = document.createElement('div');
    card.id = 'ds-island-card';
    card.hidden = true;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '对话进度与顶栏设置');
    card.addEventListener('click', function (e) { e.stopPropagation(); });
    card.innerHTML =
      '<div class="dsi-head">' +
        '<span class="dsi-head-title">灵动岛</span>' +
        '<span class="dsi-head-state"></span>' +
        '<button type="button" class="dsi-x" aria-label="收起">×</button>' +
      '</div>' +
      '<div class="dsi-track-row">' +
        '<div class="dsi-track"><i></i></div>' +
        '<span class="dsi-pct">0%</span>' +
      '</div>' +
      '<div class="dsi-grid">' +
        '<div class="dsi-cell"><span>阶段</span><b data-k="phase">—</b></div>' +
        '<div class="dsi-cell"><span>用时</span><b data-k="time">—</b></div>' +
        '<div class="dsi-cell"><span>首字</span><b data-k="first">—</b></div>' +
        '<div class="dsi-cell"><span>输出</span><b data-k="out">—</b></div>' +
        '<div class="dsi-cell"><span>速度</span><b data-k="speed">—</b></div>' +
        '<div class="dsi-cell"><span>工具</span><b data-k="tools">—</b></div>' +
      '</div>' +
      '<div class="dsi-steps"></div>' +
      '<div class="dsi-ctl">' +
        '<div class="dsi-row">' +
          '<button type="button" class="dsi-btn dsi-side" title="展开或收起会话列表" aria-label="会话列表">≡</button>' +
          '<select class="dsi-sel dsi-model" aria-label="模型"></select>' +
          '<select class="dsi-sel dsi-effort" aria-label="思考强度"></select>' +
        '</div>' +
        '<div class="dsi-row">' +
          '<button type="button" class="dsi-tg dsi-web" title="联网搜索">联网</button>' +
          '<button type="button" class="dsi-tg dsi-cmd" title="本地命令">命令</button>' +
          '<select class="dsi-sel dsi-os" aria-label="本机系统"></select>' +
        '</div>' +
        '<div class="dsi-tools" id="ds-island-tools"></div>' +
      '</div>';
    document.body.appendChild(card);

    ui = {
      state: card.querySelector('.dsi-head-state'),
      trackI: card.querySelector('.dsi-track i'),
      pct: card.querySelector('.dsi-pct'),
      steps: card.querySelector('.dsi-steps'),
      cells: {},
      model: card.querySelector('.dsi-model'),
      effort: card.querySelector('.dsi-effort'),
      os: card.querySelector('.dsi-os'),
      web: card.querySelector('.dsi-web'),
      cmd: card.querySelector('.dsi-cmd'),
      side: card.querySelector('.dsi-side'),
      tools: card.querySelector('#ds-island-tools')
    };
    var bs = card.querySelectorAll('.dsi-cell b');
    for (var i = 0; i < bs.length; i += 1) ui.cells[bs[i].getAttribute('data-k')] = bs[i];

    card.querySelector('.dsi-x').addEventListener('click', function () { toggleCard(false); });
    ui.model.addEventListener('change', function () { writeSel('model'); });
    ui.effort.addEventListener('change', function () { writeSel('effort'); });
    ui.os.addEventListener('change', function () { writeSel('os'); });
    ui.web.addEventListener('click', function () { press('web'); });
    ui.cmd.addEventListener('click', function () { press('cmd'); });
    ui.side.addEventListener('click', function () {
      var r = realControls();
      var b = (r && r.side) || document.querySelector('.topbar .icon-btn');
      if (b) b.click();
    });
  }

  /* ---------- 控件代理 ---------- */

  function realControls() {
    var c = document.querySelector('.topbar .controls');
    if (!c) return null;
    var out = { model: null, effort: null, os: null, web: null, cmd: null, side: null };
    var wraps = c.querySelectorAll('.select-wrap');
    for (var i = 0; i < wraps.length; i += 1) {
      var w = wraps[i], sel = w.querySelector('select');
      if (!sel) continue;
      if ((w.className || '').indexOf('os-select') >= 0) { if (!out.os) out.os = sel; continue; }
      if (!out.model) out.model = sel;
      else if (!out.effort) out.effort = sel;
    }
    var tgs = c.querySelectorAll('.net-toggle');
    for (var j = 0; j < tgs.length; j += 1) {
      var t = tgs[j], tc = t.className || '';
      // 绘图按钮是本地补丁的节点，会被搬进岛里，不算顶栏代理对象
      if (t.id === 'ds-draw-toggle' || (ui.tools && ui.tools.contains(t))) continue;
      if (tc.indexOf('cmd') >= 0) { if (!out.cmd) out.cmd = t; }
      else if (!out.web) out.web = t;
    }
    out.side = document.querySelector('.topbar > .icon-btn');
    return out;
  }

  /** React 受控组件：绕过 value tracker 打原生 setter，再派发一次 change */
  function setNative(node, val) {
    try {
      var proto = node.tagName === 'SELECT'
        ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(node, val);
      else node.value = val;
    } catch (e) { node.value = val; }
    try { node.dispatchEvent(new Event('change', { bubbles: true })); }
    catch (e2) {
      var ev = document.createEvent('HTMLEvents');
      ev.initEvent('change', true, false);
      node.dispatchEvent(ev);
    }
  }

  function fillSel(proxy, src, key) {
    if (!proxy) return;
    if (!src) { proxy.style.display = 'none'; return; }
    proxy.style.display = '';
    var sig = '', i, o;
    for (i = 0; i < src.options.length; i += 1) {
      o = src.options[i];
      sig += o.value + '\u0001' + o.textContent + '\u0002';
    }
    if (ctlSig[key] !== sig) {
      ctlSig[key] = sig;
      var html = '';
      for (i = 0; i < src.options.length; i += 1) {
        o = src.options[i];
        html += '<option value="' + escapeHtml(o.value) + '">' + escapeHtml(o.textContent) + '</option>';
      }
      proxy.innerHTML = html;
    }
    if (proxy.value !== src.value) proxy.value = src.value;
  }

  function syncCtl() {
    if (!ui.model) return;
    var r = realControls();
    if (!r) return;
    fillSel(ui.model, r.model, 'model');
    fillSel(ui.effort, r.effort, 'effort');
    var cmdOn = !!(r.cmd && r.cmd.classList.contains('on'));
    var webOn = !!(r.web && r.web.classList.contains('on'));
    if (ui.cmd) ui.cmd.classList.toggle('on', cmdOn);
    if (ui.web) ui.web.classList.toggle('on', webOn);
    if (r.os) {
      fillSel(ui.os, r.os, 'os');
      ui.os.style.display = cmdOn ? '' : 'none';
    } else if (ui.os) {
      ui.os.style.display = 'none';
    }
  }

  function writeSel(name) {
    var r = realControls();
    var src = r && r[name];
    if (!src || !ui[name]) return;
    setNative(src, ui[name].value);
    setTimeout(syncCtl, 0);
  }

  function press(kind) {
    var r = realControls();
    var btn = r && r[kind];
    if (btn) btn.click();
    // 先乐观翻转，真实状态由下一轮同步纠正
    var p = kind === 'web' ? ui.web : ui.cmd;
    if (p) p.classList.toggle('on');
    setTimeout(syncCtl, 60);
  }

  /* ---------- 挂载 ---------- */

  /* 顶栏隐藏后，主题按钮 / 绘图按钮 / APK+工作模式胶囊原本挂在 .topbar 里，
     这些节点都是我们自己的脚本建的（不是 React 的），直接搬进岛卡片插槽。
     每隔 700ms 巡检一次，React 重建顶栏或脚本重挂时会被收回来。 */
  function adoptTools() {
    var slot = document.getElementById('ds-island-tools');
    if (!slot) return;
    var q = '.topbar .ds-topbar-tools, .topbar .ds-theme-toggle, .topbar #ds-draw-toggle';
    var nodes;
    try { nodes = document.querySelectorAll(q); } catch (e) { return; }
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i].parentNode !== slot) slot.appendChild(nodes[i]);
    }
  }

  function mount() {
    buildIsland();
    buildCard();
    if (dock.parentNode !== document.body) document.body.appendChild(dock);
    if (el.parentNode !== dock) dock.appendChild(el);
    if (card.parentNode !== document.body) document.body.appendChild(card);
    adoptTools();
  }

  function placeCard() {
    if (!card || card.hidden || !el) return;
    var r = el.getBoundingClientRect();
    var w = card.offsetWidth || 258;
    var half = w / 2 + 8;
    var cx = Math.min(Math.max(r.left + r.width / 2, half), window.innerWidth - half);
    card.style.left = cx + 'px';
    card.style.top = Math.max(6, r.bottom + 6) + 'px';
  }

  function toggleCard(force) {
    s.expanded = typeof force === 'boolean' ? force : !s.expanded;
    if (!card) buildCard();
    if (s.expanded) {
      syncCtl();
      paintCard(true);
      card.hidden = false;
      el.classList.add('dsi-open');
      placeCard();
      card.classList.remove('dsi-in');
      void card.offsetWidth;
      card.classList.add('dsi-in');
    } else {
      card.hidden = true;
      card.classList.remove('dsi-in');
      el.classList.remove('dsi-open');
    }
  }

  /* ---------- 渲染 ---------- */

  function elapsedSec() {
    if (!s.started) return s.elapsed || 0;
    if (s.phase === 'done' || s.phase === 'error') {
      return s.elapsed || Math.max(0, (s.doneAt - s.started) / 1000);
    }
    return Math.max(0, (now() - s.started) / 1000);
  }

  function tps() {
    if (!s.first) return 0;
    var sec = Math.max(0.1, (now() - s.first) / 1000);
    return (s.outTok || est(s.chars)) / sec;
  }

  /* 进度百分比：由本地状态推断，不是服务端给的。
     request 按已等待时长逼近 10%，工具阶段按已完成步数递增，
     生成阶段按输出 token 数做饱和曲线，done 才给 100%。
     s._pct 单调不回退，工具和生成交替时不会来回跳。 */
  function progressPct() {
    if (s.phase === 'idle') return 0;
    if (s.phase === 'done') { s._pct = 100; return 100; }
    if (s.phase === 'error') return Math.round(s._pct || 0);
    var p = s._pct || 0, i;
    if (s.phase === 'request') {
      var w = s.started ? (now() - s.started) / 1000 : 0;
      p = Math.max(p, 2 + 8 * (1 - Math.exp(-w / 2.5)));
    } else if (s.phase === 'tool') {
      var ok = 0, run = 0;
      for (i = 0; i < s.steps.length; i += 1) {
        if (s.steps[i].status === 'run') run += 1; else ok += 1;
      }
      p = Math.max(p, 14 + 9 * ok + (run ? 3 : 0));
    } else {
      var tok = Number(s.outTok) || est(s.chars);
      if (!isFinite(tok) || tok < 0) tok = 0;
      p = Math.max(p, 16 + 78 * (1 - Math.exp(-tok / 900)));
    }
    if (p > 97) p = 97;
    s._pct = p;
    return Math.round(p);
  }

  function paintPill() {
    if (!el) return;
    var lab = el.querySelector('.dsi-label');
    var tim = el.querySelector('.dsi-timer');
    if (s.phase === 'idle') {
      el.removeAttribute('data-phase');
      el.classList.add('dsi-idle');
      el.style.removeProperty('--dsi-pct');
      if (lab && lab.textContent !== '') lab.textContent = '';
      if (tim && tim.textContent !== '') tim.textContent = '';
      el.setAttribute('aria-label', '灵动岛：点击展开顶栏与设置');
      el.title = '灵动岛：点击展开顶栏与设置';
      return;
    }
    el.classList.remove('dsi-idle');
    el.setAttribute('data-phase', s.phase);
    var label = LABEL[s.phase] || '';
    var detail = '';
    if (s.phase === 'tool') {
      var running = 0;
      for (var i = 0; i < s.steps.length; i += 1) if (s.steps[i].status === 'run') running += 1;
      if (running) detail = ' ×' + running;
    } else if (s.phase === 'gen') {
      var t = s.outTok || est(s.chars);
      if (t > 0) detail = ' · ' + t + ' tok';
    } else if (s.phase === 'done') {
      detail = ' · ' + (s.outTok || est(s.chars)) + ' tok';
    }
    if (lab) {
      var text = label + detail;
      if (lab.textContent !== text) lab.textContent = text;
    }
    var pct = progressPct();
    el.style.setProperty('--dsi-pct', String(pct));
    var narrow = (window.innerWidth || 0) <= 860;
    if (tim) {
      var txt = s.phase === 'error' ? pct + '% 中断'
              : narrow ? pct + '%'
              : pct + '% · ' + elapsedSec().toFixed(1) + 's';
      if (tim.textContent !== txt) tim.textContent = txt;
    }
    el.setAttribute('aria-label', '灵动岛：' + label + ' ' + pct + '%');
    el.title = label + ' ' + pct + '%：点击展开顶栏与进度';
  }

  function stepText(st) {
    if (st.kind === 'spawn_agent') return '子智能体 ' + (st.detail || '');
    if (st.kind === 'server_exec') return '$ ' + (st.detail || '');
    return st.kind + (st.detail ? ' ' + st.detail : '');
  }

  function paintCard(force) {
    if (!card || !ui.cells) return;
    var t = now();
    if (!force && t - lastCardAt < 140) return;
    lastCardAt = t;

    var idle = s.phase === 'idle';
    var outTok = s.outTok || est(s.chars);
    var speed = '—';
    if (s.phase === 'done' && s.elapsed) speed = fmt(s.outTok / Math.max(0.1, s.elapsed)) + ' tok/s';
    else if (s.first) speed = fmt(tps()) + ' tok/s';

    var vals = {
      phase: LABEL[s.phase] || '—',
      time: idle ? '—' : elapsedSec().toFixed(1) + 's',
      first: s.first ? ((s.first - s.started) / 1000).toFixed(1) + 's'
           : (s.phase === 'request' ? '等待中' : '—'),
      out: idle ? '—' : outTok + ' tok',
      speed: speed,
      tools: idle ? '—' : s.steps.length + ' 次'
    };
    for (var k in vals) {
      var c = ui.cells[k];
      if (c && c.textContent !== vals[k]) c.textContent = vals[k];
    }
    if (ui.state) {
      var st = LABEL[s.phase] || '—';
      if (ui.state.textContent !== st) ui.state.textContent = st;
    }
    var pct = progressPct();
    if (ui.trackI) {
      ui.trackI.style.animation = 'none';
      ui.trackI.style.left = '0';
      ui.trackI.style.width = pct + '%';
    }
    if (ui.pct) {
      var ps = pct + '%';
      if (ui.pct.textContent !== ps) ui.pct.textContent = ps;
    }

    var list = s.steps.slice(-8);
    var sig = list.length + '|';
    for (var i = 0; i < list.length; i += 1) {
      sig += list[i].status + ':' + stepText(list[i]) + '\n';
    }
    if (sig !== lastSteps) {
      lastSteps = sig;
      var html = '';
      if (list.length) {
        for (var j = list.length - 1; j >= 0; j -= 1) {
          var step = list[j];
          var cls = step.status === 'ok' ? ' ok' : step.status === 'bad' ? ' bad' : '';
          html += '<div class="dsi-step' + cls + '"><em></em><u>' + escapeHtml(stepText(step)) + '</u></div>';
        }
      } else if (!idle) {
        html = '<span class="dsi-empty">本轮没有工具调用</span>';
      }
      if (ui.steps) ui.steps.innerHTML = html;
    }
    card.setAttribute('data-phase', s.phase);
  }

  /* ---------- 计时器 ---------- */

  function tick() {
    paintPill();
    if (s.expanded) paintCard(false);
    if ((s.phase === 'done' || s.phase === 'error') && s.doneAt && now() - s.doneAt > HIDE_AFTER) {
      if (!s.expanded) { s.phase = 'idle'; paintPill(); paintCard(true); }
      stopTicker();
    }
  }

  function startTicker() {
    if (ticker) return;
    ticker = setInterval(tick, perfMode() ? 320 : TICK_MS);
    tick();
  }

  function stopTicker() {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }

  /* ---------- 对外接口（index.html 的 SSE 观测调用） ---------- */

  function begin(st, req) {
    mount();
    s.phase = 'request';
    s.stRef = st || null;
    s.started = now();
    s.first = 0;
    s.chars = 0;
    s.outTok = 0;
    s.inTok = 0;
    s.elapsed = 0;
    s.error = false;
    s.doneAt = 0;
    s.model = (req && req.model) || '';
    s.steps = [];
    s._pct = 0;
    lastSteps = '';
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    startTicker();
    paintPill();
    paintCard(true);
  }

  function content(st) {
    if (st && st !== s.stRef) return;
    s.chars += 1;
    s.phase = 'gen';
    if (!s.first) s.first = now();
    paintPill();
    if (s.expanded) paintCard(false);
  }

  function tool(ev, st) {
    if (st && st !== s.stRef) return;
    if (!ev || !ev.name) return;
    var args = ev.args || {}, detail = '';
    if (ev.name === 'server_exec') detail = String(args.command || '').slice(0, 80);
    else if (ev.name === 'spawn_agent') detail = String(args.role || '');
    s.steps.push({ id: String(ev.tool_use_id || ''), kind: ev.name, detail: detail, status: 'run', at: now() });
    s.phase = 'tool';
    startTicker();
    paintPill();
    paintCard(true);
  }

  function toolResult(ev, st) {
    if (st && st !== s.stRef) return;
    if (!ev) return;
    var id = String(ev.tool_use_id || '');
    for (var i = s.steps.length - 1; i >= 0; i -= 1) {
      if (s.steps[i].id === id && s.steps[i].status === 'run') {
        s.steps[i].status = ev.error ? 'bad' : 'ok';
        break;
      }
    }
    paintPill();
    paintCard(true);
  }

  function end(st) {
    if (st && st !== s.stRef) return;
    s.phase = (s.error || (st && st.error)) ? 'error' : 'done';
    s.error = s.phase === 'error';
    s.doneAt = now();
    if (st) {
      s.outTok = st.outTok || s.outTok || est(st.chars);
      s.inTok = st.inTok || s.inTok;
      s.chars = st.chars || s.chars;
      s.elapsed = st.elapsed || (s.started ? (s.doneAt - s.started) / 1000 : 0);
    }
    for (var i = 0; i < s.steps.length; i += 1) {
      if (s.steps[i].status === 'run') s.steps[i].status = s.phase === 'error' ? 'bad' : 'ok';
    }
    startTicker();
    paintPill();
    paintCard(true);
    if (!s.expanded) {
      hideTimer = setTimeout(function () {
        hideTimer = null;
        s.phase = 'idle';
        paintPill();
        paintCard(true);
        stopTicker();
      }, HIDE_AFTER);
    } else {
      stopTicker();
    }
  }

  function reset() {
    s.phase = 'idle';
    s.stRef = null;
    s.steps = [];
    s.started = 0;
    s.first = 0;
    s.chars = 0;
    s.outTok = 0;
    s.doneAt = 0;
    s._pct = 0;
    lastSteps = '';
    stopTicker();
    paintPill();
    if (card) { card.hidden = true; card.setAttribute('data-phase', 'idle'); }
    s.expanded = false;
  }

  window.dsIsland = {
    begin: begin, content: content, tool: tool, toolResult: toolResult,
    end: end, reset: reset,
    open: function () { toggleCard(true); },
    close: function () { toggleCard(false); },
    sync: syncCtl,
    mount: mount
  };

  /* ---------- 装配 ---------- */

  function boot() {
    // 顶栏整体收进岛里：CSS 里 html.ds-island-top .topbar { display:none }
    document.documentElement.classList.add('ds-island-top');
    mount();
    syncCtl();
    // 顶栏由 React 重建、模型列表异步加载，低频同步一次状态即可
    setInterval(function () { mount(); syncCtl(); }, 700);
    document.addEventListener('click', function (e) {
      if (!s.expanded) return;
      var t = e.target;
      if (el && el.contains(t)) return;
      if (card && card.contains(t)) return;
      // 岛里的按钮会 .click() 真实顶栏节点，那个 click 会冒泡到 document，
      // 不排除掉就会刚点完「联网」卡片自己关掉
      if (t && t.closest && t.closest('.topbar')) return;
      toggleCard(false);
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && s.expanded) toggleCard(false);
    });
    window.addEventListener('resize', placeCard);
    paintPill();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
