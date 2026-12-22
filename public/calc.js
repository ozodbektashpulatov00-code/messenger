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

  // ---------- Aniq hisob ----------
  // Sonlar o'nlik ko'rinishda (BigInt) saqlanadi: 0.1+0.2 = 0.3, katta sonlar ham yaxlitlanmaydi.
  // { n, e, l } = n × 10^e; l — aniqlik: 0 to'liq aniq, 1 — 50 xonagacha yaxlitlangan (1/3, π), 2 — oddiy hisobdan (sin, ln) ~15 xona
  const DIGITS = 50, MAX_EXP = 9999;
  const fail = (kind) => { throw { kind }; }; // 'syntax' | 'zero' | 'domain' | 'big'
  const abs = (n) => (n < 0n ? -n : n);
  const len = (n) => abs(n).toString().length;
  const p10 = (k) => 10n ** BigInt(k);
  const big = (a, b) => Math.max(a, b);
  function make(n, e, l = 0) {
    if (n === 0n) return { n, e: 0, l };
    const drop = len(n) - DIGITS;
    if (drop > 0) {
      const d = p10(drop), q = (abs(n) + d / 2n) / d;
      if (q * d !== abs(n)) l = big(l, 1);
      n = n < 0n ? -q : q;
      e += drop;
    }
    if (len(n) + e > MAX_EXP) fail('big');
    if (len(n) + e < -MAX_EXP) return { n: 0n, e: 0, l };
    return { n, e, l };
  }
  const parseNum = (t) => {
    const [m, x = '0'] = t.split('e');
    const [int, frac = ''] = m.split('.');
    return make(BigInt(int + frac || '0'), Number(x) - frac.length);
  };
  const toNum = (a) => Number(a.n + 'e' + a.e);
  const fromFloat = (v) => {
    if (Number.isNaN(v)) fail('domain');
    if (!Number.isFinite(v)) fail('big');
    const a = parseNum(String(Math.abs(v)));
    return { n: v < 0 ? -a.n : a.n, e: a.e, l: 2 };
  };
  const neg = (a) => ({ ...a, n: -a.n });
  function add(a, b) {
    const l = big(a.l, b.l);
    if (!a.n || !b.n) return { ...(a.n ? a : b), l };
    const top = big(len(a.n) + a.e, len(b.n) + b.e), low = Math.min(a.e, b.e);
    if (top - low > 4 * DIGITS) return { ...(len(a.n) + a.e === top ? a : b), l: big(l, 1) }; // biri sezilmas darajada kichik
    const n = a.n * p10(a.e - low) + b.n * p10(b.e - low);
    // Yaxlitlash qoldig'i natija bo'lib ko'rinmasin: 1÷3×3−1 = 0
    if (n && l && len(n) + low < top - (l === 1 ? 45 : 14)) return { n: 0n, e: 0, l };
    return make(n, low, l);
  }
  const mul = (a, b) => make(a.n * b.n, a.e + b.e, big(a.l, b.l));
  function div(a, b) {
    if (!b.n) fail('zero');
    const k = Math.max(0, DIGITS + 2 + len(b.n) - len(a.n)), n = a.n * p10(k);
    return make(n / b.n, a.e - b.e - k, n % b.n ? big(1, big(a.l, b.l)) : big(a.l, b.l));
  }
  const int = (n) => ({ n: BigInt(n), e: 0, l: 0 });
  // Butun son bo'lsa — BigInt, bo'lmasa null (yaxlitlash qoldig'i hisobga olinadi)
  function whole(a) {
    if (a.l) a = cut(a, a.l === 1 ? 45 : 14);
    if (a.e >= 0) return a.e > 50 ? null : a.n * p10(a.e);
    const d = p10(-a.e);
    return a.n % d ? null : a.n / d;
  }
  function cut(a, sig) {
    const drop = len(a.n) - sig;
    if (drop <= 0) return a;
    const d = p10(drop), q = (abs(a.n) + d / 2n) / d;
    return { n: a.n < 0n ? -q : q, e: a.e + drop, l: a.l };
  }
  function sqrt(a) {
    if (a.n < 0n) fail('domain');
    if (!a.n) return a;
    let k = Math.max(0, 2 * DIGITS + 2 - len(a.n));
    if ((a.e - k) % 2) k++;
    const n = a.n * p10(k);
    let r = p10(Math.ceil(len(n) / 2)), next;
    while ((next = (r + n / r) / 2n) < r) r = next;
    return make(r, (a.e - k) / 2, r * r === n ? a.l : big(a.l, 1));
  }
  function pow(a, b) {
    const n = whole(b);
    if (!a.n) return n === 0n ? int(1) : b.n < 0n ? fail('zero') : a;
    if (n !== null && abs(n) <= 100000n) {
      let r = int(1), x = a;
      for (let m = abs(n); m; m >>= 1n) {
        if (m & 1n) r = mul(r, x);
        if (m > 1n) x = mul(x, x);
      }
      return n < 0n ? div(int(1), r) : r;
    }
    if (a.n < 0n) fail('domain');
    if (b.n === 5n && b.e === -1) return sqrt(a);
    return fromFloat(Math.pow(toNum(a), toNum(b)));
  }
  function factorial(a) {
    const n = whole(a);
    if (n === null || n < 0n) fail('domain');
    if (n > 3300n) fail('big');
    let r = int(1);
    for (let i = 2n; i <= n; i++) r = mul(r, { n: i, e: 0, l: 0 });
    return r;
  }
  const PI = make(314159265358979323846264338327950288419716939937510n, -50, 1);
  const EULER = make(271828182845904523536028747135266249775724709369996n, -50, 1);
  let degrees = true;
  function trig(a, name) {
    if (len(a.n) + a.e > 40) fail('domain');
    const turn = degrees ? int(360) : mul(PI, int(2));
    const q = div(a, turn), k = q.e >= 0 ? q.n * p10(q.e) : q.n / p10(-q.e); // to'liq aylanishlar olib tashlanadi
    const r = toNum(add(a, neg(mul(turn, { n: k, e: 0, l: 0 })))) * (degrees ? Math.PI / 180 : 1);
    const fix = (v) => (Math.abs(v) < 1e-15 && Math.abs(r) > 1e-6 ? 0 : v); // sin 180° = 0
    const s = fix(Math.sin(r)), c = fix(Math.cos(r));
    if (name === 'tan' && !c) fail('domain');
    return fromFloat(name === 'sin' ? s : name === 'cos' ? c : s / c);
  }
  function arc(a, f) {
    const v = f(toNum(a));
    return fromFloat(degrees ? v * 180 / Math.PI : v);
  }
  function log(a, f, ln10) {
    if (a.n <= 0n) fail('domain');
    const v = toNum(a);
    if (v > 0 && Number.isFinite(v)) return fromFloat(f(v));
    return fromFloat(f(Number('0.' + a.n)) + (len(a.n) + a.e) * ln10);
  }

  // Misol ichida har bir funksiya bitta belgi (ochuvchi qavsi bilan): ⌫ uni butunlay o'chiradi
  const FN = {
    s: ['sin(', (a) => trig(a, 'sin')], c: ['cos(', (a) => trig(a, 'cos')], t: ['tan(', (a) => trig(a, 'tan')],
    S: ['sin⁻¹(', (a) => arc(a, Math.asin)], O: ['cos⁻¹(', (a) => arc(a, Math.acos)], T: ['tan⁻¹(', (a) => arc(a, Math.atan)],
    l: ['ln(', (a) => log(a, Math.log, Math.LN10)], L: ['log(', (a) => log(a, Math.log10, 1)],
    r: ['√(', sqrt], R: ['∛(', (a) => fromFloat(Math.cbrt(toNum(a)))], a: ['abs(', (a) => ({ ...a, n: abs(a.n) })],
  };
  const CONST = { p: ['π', PI], E: ['e', EULER] };
  const OPENS = /[(sctSOTlLrRa]/, ENDS = /[\d.)%!pE]$/; // qavs ochadigan belgilar; son yoki qavs tugagan joy
  const NUM = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/;

  // "=" dan keyingi natija ekranda qisqartirilgan bo'ladi, davomida esa to'liq qiymati ishlatiladi (1÷3 = ×3 = 1)
  let ans = null; // { t: ekrandagi matn (ishorasiz), v: to'liq qiymat }

  // 12+3*4-50%, 2*(3+4), s30) kabi amalni hisoblaydi; yopilmagan qavs oxirida o'zi yopiladi. Xatoda fail()
  function evaluate(expr) {
    let i = 0, usedAns = !ans;
    const flat = (x) => (x.pct ? div(x.v, int(100)) : x.v);
    const primary = () => {
      const ch = expr[i];
      const m = expr.slice(i).match(NUM);
      if (m && m.index === 0) {
        i += m[0].length;
        if (!usedAns && m[0] === ans.t) { usedAns = true; return ans.v; }
        usedAns = true;
        return parseNum(m[0]);
      }
      if (CONST[ch]) { i++; return CONST[ch][1]; }
      if (ch === undefined || !OPENS.test(ch)) fail('syntax');
      i++;
      const v = sum();
      if (i < expr.length && expr[i++] !== ')') fail('syntax');
      return FN[ch] ? FN[ch][1](v) : v;
    };
    const postfix = () => {
      let x = { v: primary(), pct: false };
      for (; expr[i] === '%' || expr[i] === '!'; i++) x = expr[i] === '%' ? { v: flat(x), pct: true } : { v: factorial(flat(x)), pct: false };
      return x;
    };
    const unary = () => { // -2^2 = -4
      if (expr[i] === '-') { i++; const x = unary(); return { v: neg(x.v), pct: x.pct }; }
      const x = postfix();
      if (expr[i] !== '^') return x;
      i++;
      return { v: pow(flat(x), flat(unary())), pct: false };
    };
    const term = () => {
      let x = unary();
      while (i < expr.length && !/[-+)]/.test(expr[i])) {
        const op = /[*/]/.test(expr[i]) ? expr[i++] : '*'; // 2π, 3(4+5)
        x = { v: (op === '/' ? div : mul)(flat(x), flat(unary())), pct: false };
      }
      return x;
    };
    const sum = () => {
      let total = flat(term());
      while (expr[i] === '+' || expr[i] === '-') {
        const op = expr[i++], t = term();
        const r = t.pct ? div(mul(total, t.v), int(100)) : t.v; // 200+10% = 220
        total = add(total, op === '+' ? r : neg(r));
      }
      return total;
    };
    const v = sum();
    if (i < expr.length) fail('syntax');
    return v;
  }
  const attempt = (expr) => { try { return evaluate(expr); } catch (e) { if (!e.kind) throw e; return null; } };

  // Natija matni: butun son 21 xonagacha to'liq, qolganlari 15 xona; juda katta va juda kichik sonlar 1.5e+30 ko'rinishida
  function clean(a) {
    if (!a.n) return '0';
    const n0 = whole(a), full = !a.l && n0 !== null && len(n0) <= 21;
    if (full) return String(n0);
    const c = cut(a, a.l === 2 ? 13 : 15);
    let d = abs(c.n).toString(), point = d.length + c.e;
    const sign = a.n < 0n ? '-' : '';
    if (point > 15 || point < -8) {
      const m = cut(c, 12), md = abs(m.n).toString(), x = md.length + m.e - 1, rest = md.slice(1).replace(/0+$/, '');
      return sign + md[0] + (rest && '.' + rest) + 'e' + (x < 0 ? '-' : '+') + Math.abs(x);
    }
    if (point <= 0) { d = '0'.repeat(1 - point) + d; point = 1; }
    d = d.padEnd(point, '0');
    const frac = d.slice(point).replace(/0+$/, '');
    return sign + d.slice(0, point) + (frac && '.' + frac);
  }

  const SIGNS = { '*': '×', '/': '÷', '-': '−', e: 'E' };
  const glyph = (ch) => SIGNS[ch] || FN[ch]?.[0] || CONST[ch]?.[0] || ch;
  // Ekranda minglik xonalar oralig'i ochiladi: qaysi belgidan oldin joy qoldirilishini topadi
  function gaps(t) {
    const set = new Set();
    for (const m of t.matchAll(/(\d+)(\.\d*)?(e[+-]?\d+)?/g)) {
      for (let k = m[1].length - 3; k > 0; k -= 3) set.add(m.index + k);
    }
    return set;
  }
  const pretty = (t) => { const g = gaps(t); return [...t].map((ch, i) => (g.has(i) ? ' ' : '') + glyph(ch)).join(''); };
  const closed = (t) => t + ')'.repeat(Math.max(0, depth(t)));
  const depth = (t) => [...t].reduce((n, ch) => n + (ch === ')' ? -1 : OPENS.test(ch) ? 1 : 0), 0);
  // Haqiqiy amalmi (shunchaki son yoki manfiy son emas)
  const hasOp = (t) => /[^()]/.test(t.replace(/^-/, '').replace(new RegExp(NUM, 'g'), ''));

  // ---------- Saqlanadigan narsalar (tarix, sozlama) ----------
  const load = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* joy yo'q yoki taqiqlangan */ } };
  const HIST_MAX = 100;
  let hist = [];
  // Suhbatni ochadigan amal tarixga hech qachon yozilmaydi
  const opensChat = (ex, res) => hash(ex) === CODE || (res === UNLOCK_RESULT && hasOp(ex));
  function remember(ex, res) {
    if (!hasOp(ex) || opensChat(ex, res)) return;
    const last = hist[hist.length - 1];
    if (last && last[0] === ex && last[1] === res) return;
    hist = [...hist, [ex, res]].slice(-HIST_MAX);
    save('calcHist', hist);
  }

  const css = `
#calc{--cb:#f3f5f4;--ck:#fff;--ct:#1b2422;--cm:#66736f;--ca:#1c7a67;--co:#dcebe6;--cs:#e7ecea;--cr:#b3261e;position:fixed;inset:0;z-index:100;background:var(--cb);color:var(--ct);display:flex;justify-content:center;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,Roboto,sans-serif;user-select:none;-webkit-user-select:none;touch-action:manipulation}
@media (prefers-color-scheme:dark){#calc{--cb:#131817;--ck:#222a28;--ct:#eef3f1;--cm:#93a39e;--ca:#2f9d86;--co:#21443c;--cs:#1a2120;--cr:#ff8a80}}
#calc .in{width:100%;max-width:430px;display:flex;flex-direction:column;padding:calc(12px + env(safe-area-inset-top)) 16px calc(20px + env(safe-area-inset-bottom));gap:12px}
#calc .scr{position:relative;flex:1;min-height:96px;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-end;gap:6px;padding:0 8px;overflow:hidden}
#calc .tag{margin-left:8px;font-size:13px;color:var(--cm);letter-spacing:.04em}
#calc .ex{font-size:clamp(30px,11vw,50px);transition:font-size .1s;line-height:1.15;font-weight:400;text-align:right;overflow-wrap:anywhere;max-height:3.5em;overflow-y:auto;scrollbar-width:none}
#calc .re{font-size:25px;line-height:1.3;color:var(--cm);min-height:1.3em;max-height:2.6em;max-width:100%;overflow:hidden;overflow-wrap:anywhere;text-align:right;flex:none}
#calc .re.l{font-size:19px}
#calc .re.err{color:var(--cr);font-size:20px}
#calc .bar{display:flex;gap:4px;align-items:center;border-bottom:1px solid var(--co);padding-bottom:8px}
#calc .bar button{width:48px;height:40px;background:none;color:var(--cm);display:flex;align-items:center;justify-content:center;border-radius:14px;font-size:18px;font-weight:500}
#calc .bar button[aria-pressed=true]{background:var(--co);color:var(--ct)}
#calc .bar button:last-child{margin-left:auto;color:var(--ca)}
#calc .bar svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
#calc .pad{position:relative;display:flex;flex-direction:column;gap:10px}
#calc .keys{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
#calc .sci{display:none;grid-template-columns:repeat(5,1fr);gap:7px}
#calc.adv .sci{display:grid}
#calc button{font:inherit;font-size:27px;font-weight:400;height:clamp(48px,9.6vh,76px);border:0;border-radius:20px;background:var(--ck);color:var(--ct);padding:0;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .08s}
#calc .sci button{font-size:17px;height:clamp(31px,5vh,42px);border-radius:12px;background:var(--cs)}
#calc .sci button.on{background:var(--ca);color:#fff}
#calc.adv .keys{gap:8px}
#calc.adv .keys button{height:clamp(40px,7.2vh,62px);font-size:25px;border-radius:17px}
#calc button:active{transform:scale(.95)}
#calc button:focus-visible{outline:2px solid var(--ca);outline-offset:2px}
#calc .keys .op{background:var(--co)}
#calc .keys .eq{background:var(--ca);color:#fff}
#calc .ex.m{font-size:clamp(26px,8.5vw,40px)}
#calc .ex.s{font-size:clamp(22px,6.5vw,30px)}
#calc .ex span{position:relative}
#calc .ex .g{margin-left:.2em}
#calc .ex .cur::after,#calc .ex .cur0::before{content:'';position:absolute;top:14%;bottom:10%;width:2px;background:var(--ca);animation:calcCur 1.1s steps(1) infinite}
#calc .ex .cur::after{right:-1px}
#calc .ex .cur0::before{left:-1px}
@keyframes calcCur{50%{opacity:0}}
#calc button.down{transform:scale(.95);filter:brightness(.92)}
#calc .hist{position:absolute;inset:0;background:var(--cb);display:none;flex-direction:column;gap:8px}
#calc.old .hist{display:flex}
#calc .list{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;overscroll-behavior:contain}
#calc .list>div{display:flex;flex-direction:column;align-items:flex-end;padding:6px 0;border-bottom:1px solid var(--co)}
#calc .list>div:first-child{margin-top:auto}
#calc .list button{height:auto;background:none;border-radius:10px;padding:4px 8px;text-align:right;overflow-wrap:anywhere;max-width:100%;font-size:17px;color:var(--cm)}
#calc .list button+button{font-size:23px;color:var(--ca)}
#calc .list p{margin:auto;color:var(--cm);font-size:17px}
#calc .hist>button{flex:none;height:44px;font-size:17px;border-radius:14px;background:var(--co)}
#calc .tip{position:absolute;left:50%;bottom:calc(32px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--ct);color:var(--cb);padding:10px 18px;border-radius:14px;font-size:16px;white-space:nowrap;pointer-events:none}
@media (orientation:portrait) and (max-height:620px){
#calc .in{gap:8px;padding-bottom:calc(12px + env(safe-area-inset-bottom))}
#calc.adv .pad{gap:8px}
#calc.adv .keys{gap:6px}
#calc .sci{gap:5px}
}
@media (orientation:landscape) and (max-height:540px){
#calc .in{max-width:940px;padding:calc(6px + env(safe-area-inset-top)) calc(14px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(14px + env(safe-area-inset-left));gap:6px}
#calc .scr{min-height:58px;gap:0}
#calc .ex,#calc .ex.m,#calc .ex.s{font-size:26px;max-height:1.2em}
#calc .re,#calc .re.l,#calc .re.err{font-size:17px;max-height:1.3em}
#calc .bar{padding-bottom:3px}
#calc .bar button{height:30px}
#calc .bar [data-b=adv]{display:none}
#calc .pad{flex-direction:row;gap:12px}
#calc .sci{display:grid;flex:1.1;gap:6px}
#calc .keys,#calc.adv .keys{flex:1;gap:6px}
#calc .keys button,#calc.adv .keys button{height:clamp(30px,10.6vh,56px);font-size:20px;border-radius:12px}
#calc .sci button{height:auto;min-height:0}
}`;

  let box, expr = '', done = false;
  let cur = 0; // kursor: shu o'ringa yoziladi va undan oldingi belgi o'chadi
  let before = ''; // "=" bosilgandan keyin tepada turadigan misol
  let error = '';
  let repeat = ''; // "=" qayta bosilsa takrorlanadigan amal (5+3 = = → 8, 11)
  let memory = null; // M+ / M− xotirasi
  let inverse = false; // "2nd" tugmasi: sin → sin⁻¹
  let opening = null; // suhbat ochilishini kutayotgan taymer
  let exEl, reEl, tagEl, sciEl, listEl; // ekran elementlari bir marta topiladi
  const ERRORS = { syntax: 'Amal tugallanmagan', zero: "Nolga bo'lib bo'lmaydi", domain: "Bu amalni hisoblab bo'lmaydi", big: 'Son juda katta' };

  function paint() {
    const v = !done && hasOp(expr) ? attempt(expr) : null;
    const g = gaps(expr);
    const size = [...expr].reduce((n, ch) => n + glyph(ch).length, 0);
    exEl.className = 'ex' + (size > 18 ? ' s' : size > 11 ? ' m' : ''); // uzun misolda shrift kichrayadi
    // Har bir belgi alohida: raqamga tegilsa, kursor undan keyinga qo'yiladi
    if (expr) {
      exEl.replaceChildren(...[...expr].map((ch, i) => {
        const s = document.createElement('span');
        s.textContent = glyph(ch);
        s.dataset.i = i;
        s.className = (g.has(i) ? 'g' : '') + (done ? '' : i === cur - 1 ? ' cur' : i === 0 && cur === 0 ? ' cur0' : '');
        return s;
      }));
    } else exEl.textContent = '0';
    const re = error || (done ? before : v ? '= ' + pretty(clean(v)) : '');
    reEl.textContent = re;
    reEl.className = 're' + (error ? ' err' : re.length > 24 ? ' l' : '');
    tagEl.textContent = [memory && 'M', (box.classList.contains('adv') || matchMedia('(orientation:landscape) and (max-height:540px)').matches) && (degrees ? 'DEG' : 'RAD')].filter(Boolean).join('  ');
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
  // Kursordan oldingi son, qavs yoki funksiya qayerdan boshlanadi (yo'q bo'lsa — -1)
  function operandStart(t) {
    let e = t.length;
    while (/[%!]/.test(t[e - 1] || '')) e--;
    const s = t.slice(0, e);
    if (/[pE]$/.test(s)) return e - 1;
    if (s.endsWith(')')) {
      for (let i = e - 1, n = 0; i >= 0; i--) {
        if (s[i] === ')') n++;
        else if (OPENS.test(s[i]) && !--n) return i;
      }
      return -1;
    }
    const m = s.match(new RegExp(NUM.source + '$'));
    return m ? m.index : -1;
  }
  // ±: oxirgi sonning ishorasini almashtiradi
  function flip(left, right) {
    const more = /[\d.]$/.test(left) ? right.match(/^[\d.]*(?:e[+-]?\d+)?/)[0] : ''; // kursor son o'rtasida bo'lsa — butun son
    left += more;
    right = right.slice(more.length);
    let at = operandStart(left);
    if (at < 0) at = left.length;
    const pre = left.slice(0, at), num = left.slice(at);
    if (pre.endsWith('(-')) {
      if (right.startsWith(')')) return [pre.slice(0, -2) + num, right.slice(1)];
      return [pre.slice(0, num ? -1 : -2) + num, right];
    }
    if (pre === '-' || (pre.endsWith('-') && OPENS.test(pre.at(-2)))) return [pre.slice(0, -1) + num, right];
    if (!pre || OPENS.test(pre.at(-1))) return [pre + '-' + num, right];
    // (-5) ichidagi son qavsi bilan birga turadi
    const wrapped = num.match(/^\(-(.*)\)$/);
    if (wrapped && operandStart(num) === 0 && operandStart(wrapped[1]) === 0) return [pre + wrapped[1], right];
    return [pre + '(-' + num + (num ? ')' : ''), right];
  }
  // Son, funksiya yoki π qo'yish: oldida son tursa, orasiga × yoziladi
  const joined = (left, t) => (ENDS.test(left) ? left + '*' : left) + t;

  // Takrorlash uchun oxirgi amal: 5+3 dan "+3"
  function lastStep(t) {
    const at = operandStart(t);
    return at > 1 && /[-+*/^]/.test(t[at - 1]) && ENDS.test(t.slice(0, at - 1)) ? t.slice(at - 1) : '';
  }
  function equals() {
    if (done) {
      if (!repeat) return;
      expr = (repeat[0] === '^' && expr[0] === '-' ? `(${expr})` : expr) + repeat;
    }
    if (!expr) return;
    let v;
    try { v = evaluate(expr); } catch (e) {
      if (!e.kind) throw e;
      if (done) cur = expr.length;
      done = false;
      error = ERRORS[e.kind];
      return paint();
    }
    const ex = closed(expr), isOp = hasOp(expr), text = clean(v);
    repeat = lastStep(ex);
    remember(ex, text);
    before = isOp ? pretty(ex) : '';
    expr = text;
    ans = { t: text.replace(/^-/, ''), v: { ...v, n: abs(v.n) } };
    cur = expr.length;
    done = true;
    paint();
    // Istalgan amal natijasi 2027 bo'lsa — suhbatga o'tiladi (masalan 2000+27, 4054/2)
    if (isOp && expr === UNLOCK_RESULT) opening = setTimeout(() => { opening = null; api.onUnlock(); }, 350);
  }
  // M+, M−, MR, MC
  function mem(k) {
    if (k === 'MC') memory = null;
    else if (k === 'MR') {
      if (!memory) return;
      const t = clean(memory);
      if (done) { expr = ''; cur = 0; }
      let left = expr.slice(0, cur);
      const at = operandStart(left);
      if (at >= 0) left = left.slice(0, at); // yozib turgan sonning o'rniga
      left += t[0] === '-' && left && !OPENS.test(left.at(-1)) ? `(${t})` : t;
      return edit(left, expr.slice(cur));
    } else {
      const v = attempt(expr || '0');
      if (!v) { error = ERRORS.syntax; return paint(); }
      memory = add(memory || int(0), k === 'M+' ? v : neg(v));
      if (!memory.n) memory = null;
      if (expr && !hasOp(expr)) { done = true; before = ''; repeat = ''; } // keyingi raqam yangi sondan boshlanadi
    }
    paint();
  }
  function edit(left, right) {
    if (left.length + right.length > 120) return;
    clearTimeout(opening);
    opening = null;
    expr = left + right;
    cur = left.length;
    done = false;
    if (!expr) ans = null;
    paint();
    if (hash(expr) === CODE) opening = setTimeout(() => { opening = null; api.onUnlock(); }, 200);
  }
  function press(k) {
    if (opening) {
      if (k === '=') return; // "=" ikki marta bosilib ketsa ham suhbat ochilaveradi
      clearTimeout(opening);
      opening = null;
    }
    error = '';
    if (k === '=') return equals();
    if (k[0] === 'M') return mem(k);
    if (k === 'deg') { degrees = !degrees; save('calcRad', !degrees); drawSci(); return paint(); }
    if (k === '2nd') { inverse = !inverse; return drawSci(); }
    if (done) cur = expr.length;
    let left = expr.slice(0, cur), right = expr.slice(cur);
    const fresh = () => { if (done) { left = ''; ans = null; } }; // natijadan keyin yangi misol boshlanadi
    if (k === 'C') { left = right = repeat = ''; ans = null; }
    else if (k === '<') left = done ? '' : left.slice(0, -1).replace(/e[+-]?$/, '');
    else if (/^[0-9.]$/.test(k)) {
      fresh();
      const last = left.match(/[\d.]*$/)[0];
      if (k === '.' && (last + right.match(/^[\d.]*/)[0]).includes('.')) return;
      if (last === '0' && k !== '.') left = left.slice(0, -1);
      if (!last && ENDS.test(left)) left += '*';
      left += k === '.' && !last ? '0.' : k;
    } else if (k === '%' || k === '!') {
      if (!ENDS.test(left) || /%$/.test(left) || /^[\d.%]/.test(right)) return;
      left += k;
    } else if (k === '+-') [left, right] = flip(left, right);
    else if (k === '()') {
      if (done) fresh();
      return press2(ENDS.test(left) && depth(left) > 0 && depth(left + right) > 0 ? ')' : '(', left, right);
    } else if (k === '(' || k === ')') { if (k === '(') fresh(); return press2(k, left, right); }
    else if (k === 'sq' || k === 'cube' || k === 'inv' || k === 'root') { // x², x³, 1/x, ʸ√x
      if (ENDS.test(left)) left += { sq: '^(2)', cube: '^(3)', inv: '^(-1)', root: '^(1/' }[k];
      else if (k === 'inv') left += '1/';
      else return;
    } else if (k === 'exp' || k === 'ten') { fresh(); left = joined(left, k === 'exp' ? 'E^' : '10^'); }
    else if (FN[k] || CONST[k]) { fresh(); left = joined(left, k); }
    else {
      if (!left || OPENS.test(left.at(-1))) { if (k !== '-') return; } // manfiy son bilan boshlash mumkin
      else if (k === '-' && left.endsWith('^')); // 2^-3
      else if (/[-+*/^]$/.test(left)) {
        left = left.replace(/[-+*/^]+$/, '');
        if ((!left || OPENS.test(left.at(-1))) && k !== '-') return edit(left, right);
      }
      left += k;
      right = right.replace(/^[-+*/^]/, ''); // ikkita amal yonma-yon turmasin
    }
    edit(left, right);
  }
  function press2(k, left, right) {
    if (k === '(') return edit(joined(left, '('), right);
    if (ENDS.test(left) && depth(left) > 0) edit(left + ')', right);
  }

  // ---------- Nusxa olish va qo'yish ----------
  let tipTimer;
  function tip(text) {
    box.querySelector('.tip')?.remove();
    const t = document.createElement('div');
    t.className = 'tip';
    t.setAttribute('role', 'status');
    t.textContent = text;
    box.appendChild(t);
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => t.remove(), 1400);
  }
  async function copy() {
    const v = done ? null : attempt(expr);
    const text = done ? expr : v ? clean(v) : pretty(expr);
    if (!text) return tip("Nusxa olish uchun son yo'q");
    const ok = await (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => true, () => {
      const a = document.createElement('textarea'); // eski brauzer yoki Android ilova
      a.value = text;
      a.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(a);
      a.select();
      const done2 = document.execCommand?.('copy');
      a.remove();
      return done2;
    });
    if (box) tip(ok ? 'Nusxa olindi: ' + (text.length > 22 ? text.slice(0, 21) + '…' : text) : "Nusxa olib bo'lmadi");
  }
  function onPaste(e) {
    if (!box) return;
    e.preventDefault();
    let t = (e.clipboardData?.getData('text') || '').replace(/[\s=]/g, '').replace(/[×·xX]/g, '*').replace(/[÷:]/g, '/').replace(/[−–—]/g, '-');
    t = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) && !/^-?0/.test(t) ? t.replace(/,/g, '') : t.replace(/,/g, '.');
    t = t.replace(/π/g, 'p').replace(/(\d)E(?=[+-]?\d)/g, '$1e').replace(/√\(?/g, 'r');
    if (!t || t.length > 100 || !/^[\d.+\-*/%^!()pre]+$/.test(t)) return tip("Bu yerga faqat son yoki amal qo'yiladi");
    error = '';
    if (done) { expr = ''; cur = 0; ans = null; }
    const left = expr.slice(0, cur);
    edit(/^[(pr]/.test(t) ? joined(left, t) : left + t, expr.slice(cur));
  }

  // ---------- Tarix ----------
  function toggleHist(on = !box.classList.contains('old')) {
    box.classList.toggle('old', on);
    box.querySelector('[data-b=old]').setAttribute('aria-pressed', on);
    if (!on) return;
    const button = (text, label, fn) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.setAttribute('aria-label', label + ' ' + text);
      b.onclick = () => { error = ''; fn(); toggleHist(false); };
      return b;
    };
    listEl.replaceChildren(...hist.map(([ex, res]) => {
      const row = document.createElement('div');
      row.append(
        button(pretty(ex), 'Misolni qaytarish:', () => { ans = null; edit(ex, ''); }),
        button('= ' + pretty(res), 'Natijani yozish:', () => {
          if (done) { expr = ''; cur = 0; ans = null; }
          const left = expr.slice(0, cur);
          edit(joined(left, res[0] === '-' && left ? `(${res})` : res), expr.slice(cur));
        }),
      );
      return row;
    }));
    if (!hist.length) listEl.innerHTML = "<p>Hali hisob-kitob yo'q</p>";
    box.querySelector('.hist>button').hidden = !hist.length;
    listEl.scrollTop = listEl.scrollHeight;
  }

  const KEYS = {
    Enter: '=', Backspace: '<', Escape: 'C', Delete: 'C', ',': '.', x: '*', X: '*', '×': '*', '÷': '/', ':': '/',
  };
  const onKey = (e) => {
    if (!box || e.altKey) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === 'c' && !String(getSelection())) { e.preventDefault(); copy(); }
      return;
    }
    if (box.classList.contains('old')) {
      if (e.key === 'Escape') { e.preventDefault(); return toggleHist(false); }
      if (e.key === 'Enter') return; // tanlangan qator bosiladi
    }
    const k = KEYS[e.key] || e.key;
    if (!/^[-+*/%=.<C0-9()^!]$/.test(k)) return;
    e.preventDefault();
    if (k === '=' && e.repeat) return;
    toggleHist(false);
    press(k);
  };

  // Barmoq tekkan zahoti ishlaydi (qo'yib yuborishni kutmaydi); klaviatura bilan bosilsa — click orqali
  function wire(b, k) {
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
    return b;
  }
  const NAMES = {
    C: 'Tozalash', '<': "O'chirish", '/': "Bo'lish", '*': "Ko'paytirish", '-': 'Ayirish', '+': "Qo'shish", '=': 'Hisoblash', '%': 'Foiz', '()': 'Qavs', '+-': "Ishorani o'zgartirish", '.': 'Vergul',
    '2nd': 'Teskari funksiyalar', deg: 'Gradus yoki radian', r: 'Kvadrat ildiz', R: 'Kub ildiz', '^': 'Daraja', '!': 'Faktorial', sq: 'Kvadrat', cube: 'Kub', inv: 'Teskari son', root: 'Istalgan darajali ildiz', a: 'Modul',
    MC: 'Xotirani tozalash', MR: 'Xotiradagi son', 'M+': "Xotiraga qo'shish", 'M-': 'Xotiradan ayirish',
  };
  // [tugma, yozuvi, "2nd" yoqilganda tugma, yozuvi]
  const SCI = [
    ['2nd', '2nd'], ['deg'], ['r', '√', 'R', '∛'], ['^', 'xʸ'], ['!', 'x!'],
    ['s', 'sin', 'S', 'sin⁻¹'], ['c', 'cos', 'O', 'cos⁻¹'], ['t', 'tan', 'T', 'tan⁻¹'], ['l', 'ln', 'exp', 'eˣ'], ['L', 'log', 'ten', '10ˣ'],
    ['p', 'π'], ['E', 'e'], ['sq', 'x²', 'cube', 'x³'], ['inv', '1/x'], ['a', '|x|'],
    ['MC', 'MC'], ['MR', 'MR'], ['M+', 'M+'], ['M-', 'M−'], ['root', 'ʸ√x'],
  ];
  function drawSci() {
    sciEl.replaceChildren(...SCI.map(([k, t, k2, t2]) => {
      const key = inverse && k2 ? k2 : k;
      const b = wire(document.createElement('button'), key);
      b.textContent = k === 'deg' ? (degrees ? 'Deg' : 'Rad') : inverse && t2 ? t2 : t;
      if (NAMES[key]) b.setAttribute('aria-label', NAMES[key] + (k === 'deg' ? ': ' + b.textContent : ''));
      if (k === '2nd') { b.classList.toggle('on', inverse); b.setAttribute('aria-pressed', inverse); }
      return b;
    }));
  }

  const ICON = {
    old: '<path d="M4 12a8 8 0 1 0 2.600-5.900M4 4v4h4M12 8v4.500l3 1.800"/>',
    copy: '<rect x="8" y="8" width="11" height="12" rx="2.500"/><path d="M5 15.500V6.500A2.500 2.500 0 0 1 7.500 4H14"/>',
    '<': '<path d="M9 6h9.500A2.500 2.500 0 0 1 21 8.500v7a2.500 2.500 0 0 1-2.500 2.500H9l-6-6zM11.500 9.500l5 5M16.500 9.500l-5 5"/>',
  };
  const api = {
    calculate: (t) => { const v = attempt(t); return v && toNum(v); },
    onUnlock() {},
    show() {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.appendChild(style);
      hist = (load('calcHist') || []).filter?.((h) => Array.isArray(h) && h.length === 2 && h.every((t) => typeof t === 'string') && !opensChat(h[0], h[1])) || [];
      degrees = !load('calcRad');
      box = document.createElement('div');
      box.id = 'calc';
      box.innerHTML = `<div class="in"><div class="scr"><div class="ex" aria-live="polite">0</div><div class="re"></div></div>
<div class="bar"><button data-b="old" aria-label="Tarix" title="Tarix" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.old}</svg></button><button data-b="adv" aria-label="Ilmiy kalkulyator" title="Ilmiy kalkulyator">f(x)</button><button data-b="copy" aria-label="Natijadan nusxa olish" title="Nusxa olish"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.copy}</svg></button><span class="tag"></span><button data-b="del" aria-label="O'chirish" title="O'chirish"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON['<']}</svg></button></div>
<div class="pad"><div class="sci"></div><div class="keys"></div><div class="hist"><div class="list"></div><button>Tarixni tozalash</button></div></div></div>`;
      exEl = box.querySelector('.ex');
      reEl = box.querySelector('.re');
      tagEl = box.querySelector('.tag');
      sciEl = box.querySelector('.sci');
      listEl = box.querySelector('.list');
      exEl.parentElement.onclick = placeCursor;
      const bar = (n) => box.querySelector(`[data-b=${n}]`);
      const setAdv = (on) => { box.classList.toggle('adv', on); bar('adv').setAttribute('aria-pressed', on); paint(); };
      bar('old').onclick = () => toggleHist();
      bar('adv').onclick = () => { toggleHist(false); setAdv(!box.classList.contains('adv')); save('calcAdv', box.classList.contains('adv')); };
      bar('copy').onclick = copy;
      wire(bar('del'), '<');
      box.querySelector('.hist>button').onclick = () => { hist = []; save('calcHist', hist); toggleHist(true); };
      const keys = box.querySelector('.keys');
      for (const k of ['C', '()', '%', '/', '7', '8', '9', '*', '4', '5', '6', '-', '1', '2', '3', '+', '+-', '0', '.', '=']) {
        const b = wire(document.createElement('button'), k);
        b.textContent = { '()': '( )', '+-': '+/−' }[k] || glyph(k);
        if (NAMES[k]) b.setAttribute('aria-label', NAMES[k]);
        b.className = k === '=' ? 'eq' : /^(\d|\.|\+-)$/.test(k) ? '' : 'op';
        keys.appendChild(b);
      }
      document.body.appendChild(box);
      drawSci();
      setAdv(!!load('calcAdv'));
      document.addEventListener('keydown', onKey);
      document.addEventListener('paste', onPaste);
      addEventListener('resize', onResize);
    },
    hide() {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('paste', onPaste);
      removeEventListener('resize', onResize);
      box?.remove();
      box = null;
      expr = before = error = repeat = '';
      ans = memory = null;
      done = false;
      cur = 0;
    },
  };
  const onResize = () => { if (box) paint(); };
  window.Calc = api;
})();
