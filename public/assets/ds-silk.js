/* 丝滑层脚本（ds-silk.js）
 *
 * 三件事，都是 ds-silk.css 里那几条规则的开关：
 * 1) 滚动期间给 <html> 挂 ds-scrolling，暂停背景光斑动画；
 * 2) 切换会话时给 .messages 挂一次 ds-swap，做 180ms 的淡入；
 * 3) 流式输出期间测帧率，连续三次低于 40fps 就挂 ds-silk-lite（关模糊、关入场动画），
 *    记进 localStorage，下次直接生效。撤销用 ?silk=off 或 ?silk=on。
 *
 * 这里不碰 .chat-scroll 的 scrollTop，吸底由 index.html 现有的三处逻辑负责。
 */
(function () {
  'use strict';
  var html = document.documentElement;
  var LITE_KEY = 'ds-silk-lite';
  var HITS_KEY = 'ds-silk-lite-hits';
  var forcedOff = false;

  /* ---------------- 0. 开关 ---------------- */
  try {
    var m = /[?&]silk=(off|lite|on)\b/.exec(location.search);
    if (m) {
      if (m[1] === 'off') { forcedOff = true; localStorage.removeItem(LITE_KEY); localStorage.removeItem(HITS_KEY); }
      else if (m[1] === 'lite') localStorage.setItem(LITE_KEY, '1');
      else localStorage.removeItem(LITE_KEY);
    }
  } catch (e) { /* 忽略 */ }

  function applyLite(on) {
    html.classList.toggle('ds-silk-lite', !!on && !forcedOff);
  }
  try { applyLite(localStorage.getItem(LITE_KEY) === '1'); } catch (e) { /* 忽略 */ }

  /* ---------------- 1. 滚动状态 ---------------- */
  var idle = 0;
  var scrolling = false;
  function beginScroll() {
    if (!scrolling) {
      scrolling = true;
      html.classList.add('ds-scrolling');
    }
    clearTimeout(idle);
    idle = setTimeout(function () {
      scrolling = false;
      html.classList.remove('ds-scrolling');
    }, 160);
  }
  document.addEventListener('scroll', beginScroll, { passive: true, capture: true });
  document.addEventListener('wheel', beginScroll, { passive: true, capture: true });
  document.addEventListener('touchmove', beginScroll, { passive: true, capture: true });

  /* ---------------- 2. 会话切换淡入 ---------------- */
  var swapTimer = 0;
  function swapIn() {
    var box = document.querySelector('.messages');
    if (!box) return;
    box.classList.remove('ds-swap');
    void box.offsetWidth;          /* 强制回流一次，让同名动画能重播 */
    box.classList.add('ds-swap');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(function () { box.classList.remove('ds-swap'); }, 400);
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (!t.closest('.convo-item') && !t.closest('.new-chat')) return;
    /* React 的渲染在 click 之后同步完成，推到下一帧再挂类 */
    setTimeout(swapIn, 24);
  }, true);

  /* ---------------- 3. 帧率看门狗 ---------------- */
  /* 只在流式输出时测量：那时候 scroll、markdown 重排、吸底同时在跑，
     是唯一值得拿帧率说话的场景。空闲时测出来的数字没有意义。 */
  var strikes = 0;
  var rafId = 0;
  var winStart = 0;
  var frames = 0;
  var preFrames = 0;

  function loop(ts) {
    rafId = 0;
    if (!winStart) { winStart = ts; frames = 0; preFrames = 0; }
    else {
      /* 头两帧通常是切类名造成的长帧，不记账 */
      if (preFrames < 2) preFrames += 1;
      else frames += 1;
    }
    var span = ts - winStart;
    if (span >= 1000) {
      var fps = frames * 1000 / span;
      if (span > 2000 || frames < 12) {
        /* 切到后台回来、或者这个窗口里根本没跑几帧，都不算掉帧证据 */
        strikes = 0;
      } else if (fps < 40) strikes += 1;
      else if (strikes > 0) strikes -= 1;
      winStart = 0;
      if (strikes >= 5 && !html.classList.contains('ds-silk-lite') && !forcedOff) {
        /* 首次只是在本次会话里降级，下一次会话重新评估；
           连续两个会话都掉到 40fps 以下才记到 localStorage。
           首屏刚加载那几秒本来就慢，不该被当成机器不行。 */
        var hits = 1;
        try {
          hits = (parseInt(localStorage.getItem(HITS_KEY) || '0', 10) || 0) + 1;
          localStorage.setItem(HITS_KEY, String(hits));
        } catch (e) { /* 忽略 */ }
        applyLite(true);
        if (hits >= 2) {
          try { localStorage.setItem(LITE_KEY, '1'); } catch (e) { /* 忽略 */ }
        }
        try {
          console.info(hits >= 2
            ? '[ds-silk] 帧率持续低于 40fps，已切到轻量模式并记住；?silk=off 可撤销'
            : '[ds-silk] 本次会话帧率偏低，已临时切到轻量模式；下次打开会重新评估');
        } catch (e) { /* 忽略 */ }
        return;                     /* 降级后不再测量 */
      }
    }
    if (html.classList.contains('ds-streaming')) rafId = requestAnimationFrame(loop);
    else winStart = 0;
  }

  function startWatch() {
    if (rafId || html.classList.contains('ds-silk-lite') || forcedOff) return;
    if (!window.requestAnimationFrame) return;
    winStart = 0;
    rafId = requestAnimationFrame(loop);
  }

  /* React 只是增删 html 上的 ds-streaming 类，盯着 class 属性就够了 */
  try {
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i].attributeName === 'class') {
          if (html.classList.contains('ds-streaming')) startWatch();
          else if (rafId) { cancelAnimationFrame(rafId); rafId = 0; winStart = 0; }
          return;
        }
      }
    }).observe(html, { attributes: true, attributeFilter: ['class'] });
  } catch (e) { /* 忽略 */ }

  if (html.classList.contains('ds-streaming')) startWatch();
})();
