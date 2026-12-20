// Oddiy kalkulyator. Maxsus amal terilganda Calc.onUnlock chaqiriladi.
// Saytda ham, Android ilovada ham shu bitta fayl ishlatiladi.
(() => {
  const CODE = '1ivh1daev5r'; // amalning o'zi emas, undan olingan raqam
  const hash = (str) => {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (const ch of str) {
      const c = ch.charCodeAt(0);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };

  // 12+3*4-50% kabi amalni hisoblaydi; tugallanmagan yoki xato bo'lsa null
  function calculate(expr) {
    const tokens = expr.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[-+*/%]/g);
    if (!tokens || tokens.join('') !== expr) return null;
    let i = 0;
    const number = () => {
      let sign = 1;
      while (tokens[i] === '-') { sign = -sign; i++; }
      const v = parseFloat(tokens[i++]);
      if (Number.isNaN(v)) return null;
      let percent = false;
      if (tokens[i] === '%') { percent = true; i++; }
      return { v: sign * v, percent };
    };
    const term = () => {
      const first = number();
      if (!first) return null;
      let { v, percent } = first;
      while (tokens[i] === '*' || tokens[i] === '/') {
        const op = tokens[i++];
        const n = number();
        if (!n) return null;
        if (percent) { v /= 100; percent = false; }
        const r = n.percent ? n.v / 100 : n.v;
        v = op === '*' ? v * r : v / r;
      }
      return { v, percent };
    };
    const first = term();
    if (!first) return null;
    let total = first.percent ? first.v / 100 : first.v;
    while (i < tokens.length) {
      const op = tokens[i++];
      if (op !== '+' && op !== '-') return null;
      const t = term();
      if (!t) return null;
      const r = t.percent ? total * t.v / 100 : t.v; // 200+10% = 220
      total = op === '+' ? total + r : total - r;
    }
    return total;
  }
  const clean = (n) => String(parseFloat(n.toPrecision(12)));
  const pretty = (t) => t.replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−');
  const grouped = (t) => (/e/.test(t) ? t : t.replace(/^(-?\d+)/, (m) => m.replace(/\B(?=(\d{3})+$)/g, ' '))).replace(/-/g, '−');

  const css = `
#calc{--cb:#f3f5f4;--ck:#fff;--ct:#1b2422;--cm:#66736f;--ca:#1c7a67;--co:#dcebe6;position:fixed;inset:0;z-index:100;background:var(--cb);color:var(--ct);display:flex;justify-content:center;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,Roboto,sans-serif;user-select:none;-webkit-user-select:none;touch-action:manipulation}
@media (prefers-color-scheme:dark){#calc{--cb:#131817;--ck:#222a28;--ct:#eef3f1;--cm:#93a39e;--ca:#2f9d86;--co:#21443c}}
#calc .in{width:100%;max-width:430px;display:flex;flex-direction:column;padding:calc(16px + env(safe-area-inset-top)) 16px calc(20px + env(safe-area-inset-bottom));gap:16px}
#calc .scr{flex:1;min-height:110px;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-end;gap:6px;padding:0 8px;overflow:hidden}
#calc .ex{font-size:clamp(30px,11vw,50px);transition:font-size .1s;line-height:1.15;font-weight:400;text-align:right;overflow-wrap:anywhere;max-height:3.5em;overflow-y:auto;scrollbar-width:none}
#calc .re{font-size:25px;color:var(--cm);min-height:1.3em}
#calc .keys{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
#calc button{font:inherit;font-size:27px;font-weight:400;height:clamp(54px,10.4vh,78px);border:0;border-radius:20px;background:var(--ck);color:var(--ct);padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .08s}
#calc button:active{transform:scale(.95)}
#calc button:focus-visible{outline:2px solid var(--ca);outline-offset:2px}
#calc .op{background:var(--co)}
#calc .eq{background:var(--ca);color:#fff}
#calc .ex.m{font-size:clamp(26px,8.5vw,40px)}
#calc .ex.s{font-size:clamp(22px,6.5vw,30px)}
#calc .w{grid-column:span 2}
#calc button.down{transform:scale(.95);filter:brightness(.92)}`;

  let box, expr = '', done = false;
  let exEl, reEl; // ekran elementlari bir marta topiladi
  const show = (ex, re) => {
    exEl.textContent = ex;
    exEl.className = 'ex' + (ex.length > 18 ? ' s' : ex.length > 11 ? ' m' : ''); // uzun misolda shrift kichrayadi
    reEl.textContent = re;
  };
  function paint() {
    const v = /[-+*/%]/.test(expr.slice(1)) ? calculate(expr) : null;
    show(pretty(expr) || '0', v !== null && Number.isFinite(v) ? '= ' + grouped(clean(v)) : '');
    exEl.scrollTop = exEl.scrollHeight;
  }
  function press(k) {
    if (k === 'C') expr = '';
    else if (k === '<') expr = done ? '' : expr.slice(0, -1);
    else if (k === '=') {
      const v = calculate(expr);
      if (v === null) return;
      if (!Number.isFinite(v)) { expr = ''; done = false; return show("Nolga bo'lib bo'lmaydi", ''); }
      const before = pretty(expr);
      expr = clean(v);
      done = true;
      return show(grouped(expr), before);
    } else if (/[0-9.]/.test(k)) {
      if (done) expr = '';
      const last = expr.match(/[\d.]*$/)[0];
      if (k === '.' && last.includes('.')) return;
      if (/%$/.test(expr) || expr.length >= 60) return;
      if (last === '0' && k !== '.') expr = expr.slice(0, -1);
      expr += k === '.' && !last ? '0.' : k;
    } else if (k === '%') {
      if (!/\d\.?$/.test(expr)) return;
      expr += k;
    } else {
      if (!expr) { if (k !== '-') return; } // manfiy son bilan boshlash mumkin
      else if (/[-+*/]$/.test(expr)) expr = expr.slice(0, -1);
      if (!expr && k !== '-') return paint();
      expr += k;
    }
    done = false;
    paint();
    if (hash(expr) === CODE) setTimeout(() => { if (hash(expr) === CODE) api.onUnlock(); }, 200);
  }

  const onKey = (e) => {
    if (!box || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = { Enter: '=', Backspace: '<', Escape: 'C', Delete: 'C', ',': '.' }[e.key] || e.key;
    if (!/^[-+*/%=.<C0-9]$/.test(k)) return;
    e.preventDefault();
    press(k);
  };
  const api = {
    calculate,
    onUnlock() {},
    show() {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.appendChild(style);
      box = document.createElement('div');
      box.id = 'calc';
      box.innerHTML = '<div class="in"><div class="scr"><div class="ex" aria-live="polite">0</div><div class="re"></div></div><div class="keys"></div></div>';
      exEl = box.querySelector('.ex');
      reEl = box.querySelector('.re');
      const keys = box.querySelector('.keys');
      const names = { C: 'Tozalash', '<': "O'chirish", '/': "Bo'lish", '*': "Ko'paytirish", '-': 'Ayirish', '+': "Qo'shish", '=': 'Hisoblash', '%': 'Foiz' };
      for (const k of 'C<%/789*456-123+0.=') {
        const b = document.createElement('button');
        b.textContent = { '<': '⌫' }[k] || pretty(k);
        if (names[k]) b.setAttribute('aria-label', names[k]);
        b.className = (k === '=' ? 'eq' : /[0-9.]/.test(k) ? '' : 'op') + (k === '0' ? ' w' : '');
        // Barmoq tekkan zahoti ishlaydi (qo'yib yuborishni kutmaydi); klaviatura bilan bosilsa — click orqali
        let hold = null;
        const up = () => { b.classList.remove('down'); clearTimeout(hold); };
        b.onpointerdown = (e) => {
          if (e.button) return;
          e.preventDefault();
          b.classList.add('down');
          navigator.vibrate?.(8);
          press(k);
          if (k === '<') hold = setTimeout(() => { navigator.vibrate?.(20); press('C'); }, 500); // bosib tursa — hammasi tozalanadi
        };
        b.onpointerup = b.onpointercancel = b.onpointerleave = up;
        b.onclick = (e) => { if (e.detail === 0) press(k); };
        b.oncontextmenu = (e) => e.preventDefault();
        keys.appendChild(b);
      }
      document.body.appendChild(box);
      document.addEventListener('keydown', onKey);
    },
    hide() {
      document.removeEventListener('keydown', onKey);
      box?.remove();
      box = null;
      expr = '';
    },
  };
  window.Calc = api;
})();
