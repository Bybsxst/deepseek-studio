// Pet balance widget client module — registered with Harness ModuleLoader.
window.__ModuleLoader__.load({
  id: '@deepseekstudio/dsh-deepseek-pet',
  factory: () => {
    (function () {
      if (window.__PET_WIDGET__) return;
      window.__PET_WIDGET__ = true;

      var CSS = [
        '.pet-badge{position:fixed;top:14px;right:18px;z-index:2147483646;',
        'display:inline-flex;align-items:center;gap:8px;padding:6px 11px;',
        'background:rgba(20,28,46,.92);backdrop-filter:blur(10px);',
        'border:1px solid rgba(111,150,255,.28);border-radius:12px;',
        'color:#e2ecff;font:600 12.5px -apple-system,"PingFang SC","Segoe UI",sans-serif;',
        'box-shadow:0 6px 22px rgba(0,0,0,.32);cursor:pointer;',
        'transition:transform .18s,border-color .18s;user-select:none}',
        '.pet-badge:hover{transform:translateY(-1px);border-color:rgba(111,150,255,.55)}',
        '.pet-badge .coin{width:16px;height:16px;border-radius:50%;',
        'background:radial-gradient(circle at 30% 30%,#ffe38a,#f5a725);',
        'box-shadow:0 0 10px rgba(255,190,70,.45);position:relative}',
        '.pet-badge .coin::after{content:"¥";position:absolute;inset:0;display:grid;place-items:center;',
        'font:600 10px sans-serif;color:#6b3b00}',
        '.pet-badge .amt{font-variant-numeric:tabular-nums;min-width:48px;text-align:right}',
        '.pet-badge .low{color:#ff9aa2}',
        '.pet-badge .dot{width:6px;height:6px;border-radius:50%;background:#43d6a0;',
        'box-shadow:0 0 8px #43d6a0;animation:pulse 2.2s ease-in-out infinite}',
        '@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}',
        '.pet-badge .err{background:#ff7b8a;border-color:#ff7b8a}',
        '.pet-badge .dot.err{background:#ff7b8a;box-shadow:none;animation:none}',
        '@media(max-width:680px){.pet-badge{top:8px;right:8px;padding:5px 9px;font-size:11.5px}}'
      ].join('');

      var style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);

      function build() {
        var el = document.createElement('button');
        el.className = 'pet-badge';
        el.type = 'button';
        el.innerHTML = '<span class="coin"></span><span class="dot"></span><span class="amt">加载中…</span>';
        el.title = 'DeepSeek 余额（点击刷新）';
        document.body.appendChild(el);
        return el;
      }

      var el;
      function mount() {
        if (el) return el;
        if (!document.body) return null;
        el = build();
        el.addEventListener('click', function () { fetchState(true); });
        return el;
      }

      function render(state) {
        var node = mount();
        if (!node) return;
        var amt = node.querySelector('.amt');
        var dot = node.querySelector('.dot');
        if (state.error || !state.balance || !state.balance.isAvailable) {
          amt.textContent = '余额不可用';
          amt.className = 'amt low';
          dot.classList.add('err');
          return;
        }
        var bal = state.balance;
        var total = Number(bal.total);
        var unit = bal.currency === 'CNY' ? '¥' : '';
        amt.textContent = unit + (Number.isFinite(total) ? total.toFixed(2) : '—');
        amt.className = 'amt' + (total < (state.lowBalance || 0) ? ' low' : '');
        dot.classList.remove('err');
      }

      function fetchState(force) {
        fetch('/pet-state' + (force ? '?t=' + Date.now() : ''), { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(render)
          .catch(function () {
            var node = mount();
            if (node) {
              node.querySelector('.amt').textContent = '— 点击重试';
              node.querySelector('.amt').className = 'amt low';
            }
          });
      }

      function kick() {
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', function () { mount(); fetchState(); });
        } else {
          mount(); fetchState();
        }
        setInterval(fetchState, 60000);
      }

      kick();
    })();
    return {};
  },
});
