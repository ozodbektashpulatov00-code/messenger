// Rasmdan stiker yasash oynasi (Telegram'dagi stiker muharriri kabi):
// rasmni joylash (surish, kattalashtirish, burish), oddiy fonni bir bosishda olib tashlash,
// o'chirg'ich va tiklash cho'tkasi, matn yozish, oq hoshiya. Natija — 512 px gacha shaffof webp/png.
(() => {
  const SIZE = 512;
  const COLORS = ['#ffffff', '#111111', '#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#ff2d55'];
  const CSS = `
.stk-editor{position:fixed;inset:0;z-index:40;background:#120d18;color:#f3eff7;display:flex;flex-direction:column;align-items:center;
  padding:calc(10px + env(safe-area-inset-top)) 12px calc(12px + env(safe-area-inset-bottom));gap:10px;overflow-y:auto;user-select:none;-webkit-user-select:none}
.stk-editor .se-top{width:min(480px,100%);display:flex;align-items:center;gap:8px}
.stk-editor .se-top b{flex:1;text-align:center;font-size:17px}
.stk-editor button{font:inherit;border:0;border-radius:12px;padding:9px 12px;background:#2e2839;color:#f3eff7;cursor:pointer}
.stk-editor button.on{background:#ffa26b;color:#2a1508;font-weight:700}
.stk-editor button.main{background:#ffa26b;color:#2a1508;font-weight:700}
.stk-editor button:disabled{opacity:.45}
.stk-editor canvas{width:min(86vw,46vh,420px);height:min(86vw,46vh,420px);border-radius:18px;touch-action:none;flex:none;
  background:repeating-conic-gradient(#3a3347 0 25%,#2a2433 0 50%) 0 0/24px 24px}
.stk-editor .se-row{width:min(480px,100%);display:flex;gap:6px;flex-wrap:wrap;justify-content:center;align-items:center}
.stk-editor .se-row label{font-size:13px;color:#a99eb8;display:flex;align-items:center;gap:8px;flex:1;min-width:200px}
.stk-editor input[type=range]{flex:1;accent-color:#ffa26b}
.stk-editor .se-sw{width:30px;height:30px;padding:0;border-radius:50%;border:2px solid #3a3347}
.stk-editor .se-sw.on{border-color:#ffa26b;box-shadow:0 0 0 2px #120d18 inset}
.stk-editor .se-hint{font-size:13px;color:#a99eb8;text-align:center;max-width:480px;margin:0;min-height:18px}
`;
  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    Object.assign(e, props);
    e.append(...kids);
    return e;
  };
  const canvas = (w = SIZE, h = SIZE) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const loadImage = (src) => new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('decode'));
    i.src = src;
  });

  // Chetdan boshlab bir xil rangli fonni topadi va o'chiriladigan joylarni belgilaydi.
  // Fon rasmning chetiga tegib turishi kerak (oddiy, bir xil rangli fonda yaxshi ishlaydi).
  function floodMask(data, size, tol) {
    const n = size * size;
    const fill = new Uint8Array(n);
    const tol2 = tol * tol;
    const seeds = [];
    for (let i = 0; i < size; i++) seeds.push(i, (size - 1) * size + i, i * size, i * size + size - 1);
    const clear = (p) => data[p * 4 + 3] < 16;
    const near = (p, r, g, b) => {
      const q = p * 4;
      const dr = data[q] - r, dg = data[q + 1] - g, db = data[q + 2] - b;
      return data[q + 3] >= 16 && dr * dr + dg * dg + db * db <= tol2;
    };
    const stack = new Int32Array(n);
    while (seeds.length) {
      const s = seeds.pop();
      if (fill[s]) continue;
      const seedClear = clear(s);
      const r = data[s * 4], g = data[s * 4 + 1], b = data[s * 4 + 2];
      let top = 0;
      stack[top++] = s;
      fill[s] = 1;
      while (top) {
        const p = stack[--top];
        const x = p % size, y = (p - x) / size;
        const nb = [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, y > 0 ? p - size : -1, y < size - 1 ? p + size : -1];
        for (const q of nb) {
          if (q < 0 || fill[q]) continue;
          if (clear(q) || (!seedClear && near(q, r, g, b))) { fill[q] = 1; stack[top++] = q; }
          else if (seedClear) seeds.push(q); // shaffof joydan keyin rasmning o'z foni boshlanadi
        }
      }
    }
    // Chegaradagi yarim-fon piksellar ham olinadi (qirrada fon rangi qolmasin)
    const edge = [];
    for (let p = 0; p < n; p++) {
      if (fill[p]) continue;
      const x = p % size;
      if ((x > 0 && fill[p - 1]) || (x < size - 1 && fill[p + 1]) || (p >= size && fill[p - size]) || (p < n - size && fill[p + size])) edge.push(p);
    }
    for (const p of edge) {
      const q = p * 4;
      // qo'shni fon rangiga yaqin bo'lsa
      for (const o of [p - 1, p + 1, p - size, p + size]) {
        if (o < 0 || o >= n || !fill[o] || clear(o)) continue;
        const k = o * 4;
        const dr = data[q] - data[k], dg = data[q + 1] - data[k + 1], db = data[q + 2] - data[k + 2];
        if (dr * dr + dg * dg + db * db <= tol2 * 2.5) { fill[p] = 2; break; }
      }
    }
    return fill;
  }

  // Shaffof bo'lmagan qismni qirqib, 512 px ga sig'diradi va eng kichik formatda qaytaradi
  function exportSticker(src, maxChars) {
    const d = src.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
    let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (d[(y * SIZE + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const pad = 6;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(SIZE - 1, x1 + pad); y1 = Math.min(SIZE - 1, y1 + pad);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    for (const side of [512, 384, 256]) {
      const k = side / Math.max(w, h);
      const c = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, x0, y0, w, h, 0, 0, c.width, c.height);
      for (const type of ['image/webp', 'image/png']) {
        const data = c.toDataURL(type, 0.9);
        if (data.startsWith(`data:${type};`) && data.length <= maxChars) return data;
      }
    }
    return '';
  }

  async function open(source, { maxChars = 690000 } = {}) {
    if (!document.getElementById('stkEditorCss')) document.head.appendChild(el('style', { id: 'stkEditorCss', textContent: CSS }));
    let url = typeof source === 'string' ? source : URL.createObjectURL(source);
    let img;
    try { img = await loadImage(url); } catch {
      if (typeof source !== 'string') URL.revokeObjectURL(url);
      alert("Bu rasmni o'qib bo'lmadi");
      return null;
    }
    const iw = img.naturalWidth || SIZE, ih = img.naturalHeight || SIZE;
    const st = {
      x: SIZE / 2, y: SIZE / 2, s: Math.min(SIZE / iw, SIZE / ih) * 0.92, r: 0,
      mode: 'move', brush: 36, tol: 38, outline: false, texts: [], sel: -1, color: COLORS[0], cursor: null,
    };
    const view = canvas();
    const vctx = view.getContext('2d');
    const base = canvas(), bctx = base.getContext('2d', { willReadFrequently: true });
    const mask = canvas(), mctx = mask.getContext('2d', { willReadFrequently: true });
    const tmp = canvas(), tctx = tmp.getContext('2d');
    const out = canvas(), octx = out.getContext('2d', { willReadFrequently: true });
    const undo = [];

    function drawBase() {
      bctx.clearRect(0, 0, SIZE, SIZE);
      bctx.save();
      bctx.translate(st.x, st.y);
      bctx.rotate(st.r);
      bctx.scale(st.s, st.s);
      bctx.drawImage(img, -iw / 2, -ih / 2);
      bctx.restore();
      bctx.globalCompositeOperation = 'destination-out';
      bctx.drawImage(mask, 0, 0);
      bctx.globalCompositeOperation = 'source-over';
    }
    function textBox(ctx, t) {
      ctx.font = `800 ${t.size}px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif`;
      const lines = t.text.split('\n');
      const lh = t.size * 1.12;
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18;
      return { lines, lh, w, h: lines.length * lh + 10 };
    }
    function drawText(ctx, t, ui) {
      ctx.save();
      const b = textBox(ctx, t);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(4, t.size / 5);
      ctx.strokeStyle = t.color === '#ffffff' ? '#111111' : '#ffffff';
      b.lines.forEach((ln, k) => {
        const y = t.y + (k - (b.lines.length - 1) / 2) * b.lh;
        ctx.strokeText(ln, t.x, y);
        ctx.fillStyle = t.color;
        ctx.fillText(ln, t.x, y);
      });
      if (ui) {
        ctx.setLineDash([10, 7]);
        ctx.strokeStyle = '#4ea4f6';
        ctx.lineWidth = 3;
        ctx.strokeRect(t.x - b.w / 2, t.y - b.h / 2, b.w, b.h);
      }
      ctx.restore();
    }
    function compose(ctx, ui) {
      drawBase();
      ctx.clearRect(0, 0, SIZE, SIZE);
      if (st.outline) {
        tctx.clearRect(0, 0, SIZE, SIZE);
        const R = 9;
        for (let a = 0; a < 24; a++) {
          const t = (a / 24) * Math.PI * 2;
          tctx.drawImage(base, Math.cos(t) * R, Math.sin(t) * R);
        }
        tctx.globalCompositeOperation = 'source-in';
        tctx.fillStyle = '#ffffff';
        tctx.fillRect(0, 0, SIZE, SIZE);
        tctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(tmp, 0, 0);
      }
      ctx.drawImage(base, 0, 0);
      st.texts.forEach((t, i) => drawText(ctx, t, ui && st.mode === 'text' && i === st.sel));
      if (ui && st.cursor && (st.mode === 'erase' || st.mode === 'restore')) {
        ctx.save();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(st.cursor.x, st.cursor.y, st.brush / 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    let raf = 0;
    const render = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; compose(vctx, true); });
    };
    const saveUndo = () => {
      undo.push(mctx.getImageData(0, 0, SIZE, SIZE));
      if (undo.length > 12) undo.shift();
      undoBtn.disabled = false;
    };

    // ---- Oyna ----
    const hint = el('p', { className: 'se-hint' });
    const cancelBtn = el('button', { textContent: 'Bekor' });
    const doneBtn = el('button', { className: 'main', textContent: '✓ Tayyor' });
    const top = el('div', { className: 'se-top' }, cancelBtn, el('b', { textContent: 'Stiker yasash' }), doneBtn);
    const modeBtns = {};
    const modes = [['move', '✋ Joylash'], ['erase', '🧽 O\'chirish'], ['restore', '🖌 Tiklash'], ['text', '🔤 Matn']];
    const modeRow = el('div', { className: 'se-row' }, ...modes.map(([m, label]) => (modeBtns[m] = el('button', { textContent: label, onclick: () => setMode(m) }))));
    const range = (label, min, max, value, oninput) => {
      const r = el('input', { type: 'range', min, max, value, oninput: () => oninput(Number(r.value)) });
      return { wrap: el('label', {}, label, r), input: r };
    };
    const zoom = range('Kattalik', 5, 400, Math.round(st.s * 100), (v) => { st.s = v / 100; render(); });
    const rotBtn = el('button', { textContent: '⟳ 90°', onclick: () => { st.r += Math.PI / 2; render(); } });
    const fitBtn = el('button', { textContent: '⤢ Markazga', onclick: () => { st.x = SIZE / 2; st.y = SIZE / 2; st.s = Math.min(SIZE / iw, SIZE / ih) * 0.92; zoom.input.value = Math.round(st.s * 100); render(); } });
    const moveRow = el('div', { className: 'se-row' }, zoom.wrap, rotBtn, fitBtn);
    const brush = range("Cho'tka", 6, 120, st.brush, (v) => { st.brush = v; });
    const brushRow = el('div', { className: 'se-row' }, brush.wrap);
    const addTextBtn = el('button', { textContent: '＋ Matn qo\'shish', onclick: () => addText() });
    const editTextBtn = el('button', { textContent: '✎', title: 'Matnni o\'zgartirish', onclick: () => editText() });
    const delTextBtn = el('button', { textContent: '🗑', title: 'Matnni o\'chirish', onclick: () => { if (st.sel >= 0) { st.texts.splice(st.sel, 1); st.sel = -1; paintTools(); render(); } } });
    const swatches = COLORS.map((c) => el('button', { className: 'se-sw', title: c, onclick: () => { st.color = c; if (st.texts[st.sel]) st.texts[st.sel].color = c; paintTools(); render(); } }));
    swatches.forEach((b, i) => { b.style.background = COLORS[i]; });
    const tsize = range("Harf o'lchami", 24, 160, 64, (v) => { if (st.texts[st.sel]) { st.texts[st.sel].size = v; render(); } });
    const textRow = el('div', { className: 'se-row' }, addTextBtn, editTextBtn, delTextBtn, ...swatches);
    const textRow2 = el('div', { className: 'se-row' }, tsize.wrap);
    const magicBtn = el('button', { textContent: '🪄 Fonni olib tashlash', onclick: () => removeBg() });
    const tol = range('Kuchi', 8, 120, st.tol, (v) => { st.tol = v; });
    const outlineBtn = el('button', { textContent: '⬜ Oq hoshiya', onclick: () => { st.outline = !st.outline; paintTools(); render(); } });
    const undoBtn = el('button', { textContent: '↶ Qaytarish', disabled: true, onclick: () => {
      const last = undo.pop();
      if (last) mctx.putImageData(last, 0, 0);
      undoBtn.disabled = undo.length === 0;
      render();
    } });
    const resetBtn = el('button', { textContent: '♻️ Rasmni tiklash', onclick: () => { saveUndo(); mctx.clearRect(0, 0, SIZE, SIZE); render(); } });
    const magicRow = el('div', { className: 'se-row' }, magicBtn, tol.wrap);
    const bottomRow = el('div', { className: 'se-row' }, outlineBtn, undoBtn, resetBtn);
    const box = el('div', { className: 'stk-editor', role: 'dialog' }, top, view, hint, modeRow, moveRow, brushRow, textRow, textRow2, magicRow, bottomRow);

    const HINTS = {
      move: "Rasmni barmoq bilan suring. Ikki barmoq bilan kattalashtiring yoki pastdagi chiziqni suring.",
      erase: "Keraksiz joylarni barmoq bilan o'chiring. Oddiy fon bo'lsa, 🪄 tugmasini bosing.",
      restore: "Ortiqcha o'chib ketgan joylarni barmoq bilan qaytaring.",
      text: "＋ bilan matn qo'shing, keyin uni barmoq bilan joyiga suring.",
    };
    function paintTools() {
      for (const [m, b] of Object.entries(modeBtns)) b.classList.toggle('on', st.mode === m);
      moveRow.hidden = st.mode !== 'move';
      brushRow.hidden = st.mode !== 'erase' && st.mode !== 'restore';
      textRow.hidden = textRow2.hidden = st.mode !== 'text';
      const t = st.texts[st.sel];
      editTextBtn.disabled = delTextBtn.disabled = !t;
      tsize.input.disabled = !t;
      if (t) tsize.input.value = t.size;
      swatches.forEach((b, i) => b.classList.toggle('on', (t ? t.color : st.color) === COLORS[i]));
      outlineBtn.classList.toggle('on', st.outline);
      hint.textContent = HINTS[st.mode];
    }
    function setMode(m) { st.mode = m; st.cursor = null; paintTools(); render(); }
    function addText() {
      const v = prompt('Stikerga yoziladigan matn:');
      if (!v || !v.trim()) return;
      st.texts.push({ text: v.trim().slice(0, 60), x: SIZE / 2, y: SIZE - 80, size: 64, color: st.color });
      st.sel = st.texts.length - 1;
      setMode('text');
    }
    function editText() {
      const t = st.texts[st.sel];
      if (!t) return;
      const v = prompt('Matn:', t.text);
      if (v === null) return;
      if (!v.trim()) st.texts.splice(st.sel, 1), st.sel = -1;
      else t.text = v.trim().slice(0, 60);
      paintTools();
      render();
    }
    function removeBg() {
      saveUndo();
      drawBase();
      const fill = floodMask(bctx.getImageData(0, 0, SIZE, SIZE).data, SIZE, st.tol);
      const m = mctx.getImageData(0, 0, SIZE, SIZE);
      let count = 0;
      for (let p = 0; p < fill.length; p++) {
        if (!fill[p]) continue;
        const a = fill[p] === 2 ? 170 : 255;
        if (m.data[p * 4 + 3] < a) { m.data[p * 4 + 3] = a; count++; }
      }
      mctx.putImageData(m, 0, 0);
      hint.textContent = count > 400
        ? "Fon olib tashlandi. Qolgan joylarni 🧽 bilan o'chiring yoki «Kuchi»ni o'zgartirib qayta bosing."
        : "Fon topilmadi: rasm chetida bir xil rangli fon bo'lishi kerak. 🧽 bilan qo'lda o'chiring.";
      render();
    }

    // ---- Barmoq va sichqoncha ----
    const pts = new Map();
    let last = null, pinch = null, dragText = null;
    const pos = (e) => {
      const r = view.getBoundingClientRect();
      const k = SIZE / r.width;
      return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
    };
    const paintMask = (a, b) => {
      mctx.save();
      mctx.globalCompositeOperation = st.mode === 'erase' ? 'source-over' : 'destination-out';
      mctx.strokeStyle = '#000';
      mctx.lineCap = 'round';
      mctx.lineWidth = st.brush;
      mctx.beginPath();
      mctx.moveTo(a.x, a.y);
      mctx.lineTo(b.x + 0.01, b.y);
      mctx.stroke();
      mctx.restore();
    };
    const hitText = (p) => {
      for (let i = st.texts.length - 1; i >= 0; i--) {
        const t = st.texts[i];
        const b = textBox(vctx, t);
        if (Math.abs(p.x - t.x) <= b.w / 2 && Math.abs(p.y - t.y) <= b.h / 2) return i;
      }
      return -1;
    };
    view.onpointerdown = (e) => {
      view.setPointerCapture(e.pointerId);
      const p = pos(e);
      pts.set(e.pointerId, p);
      if (pts.size === 2 && st.mode === 'move') {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), s: st.s, r: st.r };
        return;
      }
      if (pts.size > 1) return;
      last = p;
      if (st.mode === 'erase' || st.mode === 'restore') { saveUndo(); paintMask(p, p); st.cursor = p; }
      if (st.mode === 'text') {
        st.sel = hitText(p);
        dragText = st.sel >= 0 ? { dx: st.texts[st.sel].x - p.x, dy: st.texts[st.sel].y - p.y } : null;
        paintTools();
      }
      render();
    };
    view.onpointermove = (e) => {
      const p = pos(e);
      if (!pts.has(e.pointerId)) {
        if (st.mode === 'erase' || st.mode === 'restore') { st.cursor = p; render(); }
        return;
      }
      pts.set(e.pointerId, p);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        st.s = Math.max(0.02, Math.min(8, pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)));
        st.r = pinch.r + Math.atan2(b.y - a.y, b.x - a.x) - pinch.ang;
        zoom.input.value = Math.round(st.s * 100);
        return render();
      }
      if (!last) return;
      if (st.mode === 'move') { st.x += p.x - last.x; st.y += p.y - last.y; }
      if (st.mode === 'erase' || st.mode === 'restore') { paintMask(last, p); st.cursor = p; }
      if (st.mode === 'text' && dragText && st.texts[st.sel]) { st.texts[st.sel].x = p.x + dragText.dx; st.texts[st.sel].y = p.y + dragText.dy; }
      last = p;
      render();
    };
    view.onpointerup = view.onpointercancel = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!pts.size) { last = null; dragText = null; }
    };
    view.onpointerleave = () => { if (!pts.size) { st.cursor = null; render(); } };
    view.onwheel = (e) => {
      if (st.mode !== 'move') return;
      e.preventDefault();
      st.s = Math.max(0.02, Math.min(8, st.s * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
      zoom.input.value = Math.round(st.s * 100);
      render();
    };

    document.body.appendChild(box);
    paintTools();
    render();

    return new Promise((resolve) => {
      const close = (value) => {
        cancelAnimationFrame(raf);
        box.remove();
        if (typeof source !== 'string') URL.revokeObjectURL(url);
        url = null;
        resolve(value);
      };
      cancelBtn.onclick = () => close(null);
      doneBtn.onclick = () => {
        compose(octx, false);
        const data = exportSticker(out, maxChars);
        if (data === null) return alert("Stiker bo'sh qoldi. ♻️ bilan rasmni tiklang.");
        if (!data) return alert('Stiker juda katta chiqdi. Kichikroq qilib qayta urinib ko\'ring.');
        close(data);
      };
    });
  }

  window.StickerEditor = { open, floodMask, exportSticker };
})();
