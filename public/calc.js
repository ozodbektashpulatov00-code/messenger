// Oddiy kalkulyator. Natijasi 2027 bo'lgan amal hisoblanganda (yoki eski maxsus amal terilganda) Calc.onUnlock chaqiriladi.
// Saytda ham, Android ilovada ham shu bitta fayl ishlatiladi.
(() => {
  const CODE = '1ivh1daev5r'; // amalning o'zi emas, undan olingan raqam
  const UNLOCK_RESULT = '2027'; // natijasi shu son chiqqan istalgan amal (= bosilganda) suhbatni ochadi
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
#calc .ex span{position:relative}
#calc .ex .cur::after,#calc .ex .cur0::before{content:'';position:absolute;top:14%;bottom:10%;width:2px;background:var(--ca);animation:calcCur 1.1s steps(1) infinite}
#calc .ex .cur::after{right:-1px}
#calc .ex .cur0::before{left:-1px}
@keyframes calcCur{50%{opacity:0}}
#calc .w{grid-column:span 2}
#calc button.down{transform:scale(.95);filter:brightness(.92)}`;

  let box, expr = '', done = false;
  let cur = 0; // kursor: shu o'ringa yoziladi va undan oldingi belgi o'chadi
  let exEl, reEl; // ekran elementlari bir marta topiladi
  const show = (ex, re) => {
    exEl.textContent = ex;
    exEl.className = 'ex' + (ex.length > 18 ? ' s' : ex.length > 11 ? ' m' : ''); // uzun misolda shrift kichrayadi
    reEl.textContent = re;
  };
  function paint() {
    const v = /[-+*/%]/.test(expr.slice(1)) ? calculate(expr) : null;
    show(pretty(expr) || '0', v !== null && Number.isFinite(v) ? '= ' + grouped(clean(v)) : '');
    if (expr) {
      // Har bir belgi alohida: raqamga tegilsa, kursor undan keyinga qo'yiladi
      exEl.replaceChildren(...[...expr].map((ch, i) => {
        const s = document.createElement('span');
        s.textContent = pretty(ch);
        s.dataset.i = i;
        if (i === cur - 1) s.className = 'cur';
        else if (i === 0 && cur === 0) s.className = 'cur0';
        return s;
      }));
    }
    if (cur === expr.length) exEl.scrollTop = exEl.scrollHeight;
  }
  // Ekranga tegish: eng yaqin belgi topiladi, uning chap yoki o'ng tomoniga kursor qo'yiladi
  function placeCursor(e) {
    if (!expr) return;
    if (done) { done = false; cur = expr.length; paint(); }
    let best = null, dist = Infinity;
    for (const s of exEl.children) {
      const r = s.getBoundingClientRect();
      const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right), dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      const d = dy * 10 + dx;
      if (d < dist) { dist = d; best = { i: +s.dataset.i, left: e.clientX < r.left }; }
    }
    cur = best ? best.i + (best.left ? 0 : 1) : expr.length;
    paint();
  }
  function press(k) {
    if (done && k !== '=') cur = expr.length;
    let left = expr.slice(0, cur), right = expr.slice(cur);
    if (k === 'C') left = right = '';
    else if (k === '<') left = done ? '' : left.slice(0, -1);
    else if (k === '=') {
      const v = calculate(expr);
      if (v === null) return;
      if (!Number.isFinite(v)) { expr = ''; cur = 0; done = false; return show("Nolga bo'lib bo'lmaydi", ''); }
      const before = pretty(expr);
      const isOp = /[-+*/%]/.test(expr.slice(1)); // haqiqiy amal (shunchaki 2027 terib = bosilmagan)
      expr = clean(v);
      cur = expr.length;
      done = true;
      show(grouped(expr), before);
      // Istalgan amal natijasi 2027 bo'lsa — suhbatga o'tiladi (masalan 2000+27, 4054/2)
      if (isOp && expr === UNLOCK_RESULT) setTimeout(() => { if (done && expr === UNLOCK_RESULT) api.onUnlock(); }, 350);
      return;
    } else if (/[0-9.]/.test(k)) {
      if (done) left = '';
      const last = left.match(/[\d.]*$/)[0];
      if (k === '.' && (last + right.match(/^[\d.]*/)[0]).includes('.')) return;
      if (/%$/.test(left) || expr.length >= 60) return;
      if (last === '0' && k !== '.') left = left.slice(0, -1);
      left += k === '.' && !last ? '0.' : k;
    } else if (k === '%') {
      if (!/\d\.?$/.test(left) || /^[\d.%]/.test(right)) return;
      left += k;
    } else {
      if (!left) { if (k !== '-') return; } // manfiy son bilan boshlash mumkin
      else if (/[-+*/]$/.test(left)) left = left.slice(0, -1);
      if (left || k === '-') left += k;
      right = right.replace(/^[-+*/]/, ''); // ikkita amal yonma-yon turmasin
    }
    expr = left + right;
    cur = left.length;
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
      exEl.parentElement.onclick = placeCursor;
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
      cur = 0;
    },
  };
  window.Calc = api;
})();
