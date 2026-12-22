// ---- Doimiy saqlash ----
// DATABASE_URL berilsa — PostgreSQL (masalan, bepul Neon). Server uxlab qolsa yoki qayta ishga tushsa ham
// chatlar, xabarlar, rasmlar va PIN kodlar yo'qolmaydi. Berilmasa — avvalgidek fayl (DATA_FILE).
//
// Ma'lumot "yozuv"larga bo'linadi: kalit -> obyekt (masalan, 'c:<chat>' chat, 'm:<chat>:<xabar>' xabar, 'u:<ism>').
// Har saqlashda faqat o'zgargan yozuvlar bazaga yoziladi.
// Katta matnlar (rasm, ovoz, video — data URL) alohida "blob" jadvalida turadi va faqat kerak bo'lganda o'qiladi:
// server uyg'onganda butun media qayta yuklanmaydi (bepul tarifdagi trafik limiti tejaladi).
const fs = require('fs');

const BIG = 8192; // shundan uzun matn alohida saqlanadi
const MARK = '\u0001B'; // xotiradagi "hali yuklanmagan katta matn" belgisi
// Katta matnning qisqa izi: uzunligi, boshi va oxiri. Rasm o'zgarsa iz ham o'zgaradi.
const sigOf = (s) => `${MARK}${s.length}:${s.slice(0, 48)}${s.slice(-48)}`;
const isPlaceholder = (v) => typeof v === 'string' && v.startsWith(MARK);
// Obyekt ichida hali bazadan o'qilmagan katta matn bormi
const hasPlaceholder = (o) => (typeof o === 'string' ? isPlaceholder(o)
  : !!o && typeof o === 'object' && Object.values(o).some(hasPlaceholder));

// Obyektdagi katta matnlarni topadi: [[yo'l, matn], ...]
function bigStrings(obj, path = [], out = []) {
  if (typeof obj === 'string') {
    if (obj.length > BIG || isPlaceholder(obj)) out.push([path, obj]);
  } else if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) bigStrings(obj[k], [...path, k], out);
  }
  return out;
}
// Obyektda katta matn bormi (o'zi yoki bazada turgani)
const hasBig = (o) => bigStrings(o).length > 0;
const sigJson = (obj) => JSON.stringify(obj, (k, v) => (typeof v === 'string' && v.length > BIG && !isPlaceholder(v) ? sigOf(v) : v));
function setAt(obj, path, value) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (!o || typeof o !== 'object') return;
    o = o[path[i]];
  }
  if (o && typeof o === 'object') o[path[path.length - 1]] = value;
}

// ---------- PostgreSQL (bir yoki bir nechta baza) ----------
// urls[0] — asosiy baza: barcha yozuvlar (kv) shu yerda va katta fayllar ham, to'lib qolguncha.
// urls[1..] — qo'shimcha bazalar: faqat katta fayllar (rasm, ovoz, video, stiker). Asosiy baza ma'lum chegaraga
// yetsa, yangi fayllar navbatdagi bo'sh bazaga o'zi yoziladi. Har bir fayl qaysi bazada ekanini server ishga
// tushganda qo'shimcha bazalardan o'qib oladi (faqat nomlarini, fayllarning o'zini emas).
const MB = 1024 * 1024;
const isFullErr = (err) => err && (err.code === '53100' || /size limit|exceeded|no space left|disk full/i.test(err.message || ''));

function pgStore(urlList, opts = {}) {
  const { Pool } = require('pg');
  const urls = [...new Set((Array.isArray(urlList) ? urlList : [urlList]).filter(Boolean))];
  const LIMIT = (opts.limitMb || Number(process.env.DB_LIMIT_MB) || 1024) * MB;
  const MAIN_SHARE = 0.8;  // asosiy bazada matnlar uchun joy qolsin: fayllar 80% gacha
  const EXTRA_SHARE = 0.95; // qo'shimcha bazalar 95% gacha to'ldiriladi
  const dbs = urls.map((url, i) => {
    const pool = new Pool({ connectionString: url, max: i ? 2 : 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 20000 });
    // Bepul baza bir necha daqiqa ishlatilmasa "uxlaydi" va ulanishni uzadi: bu xato serverni yiqitmasin
    pool.on('error', (err) => console.error(`Baza ${i + 1} ulanishi uzildi:`, err.message));
    return { i, n: i + 1, pool, ready: false, full: false, size: 0, sizeAt: 0, cap: LIMIT * (i ? EXTRA_SHARE : (urls.length > 1 ? MAIN_SHARE : 1)) };
  });
  const main = dbs[0];
  const extras = dbs.slice(1);

  const saved = new Map();     // kalit -> oxirgi saqlangan iz (sigJson)
  const blobSigs = new Map();  // kalit -> Map(yo'l -> iz)
  // Qo'shimcha bazalardagi fayllar: kalit -> Map(yo'l(JSON) -> baza). Bu yerda yo'q bo'lsa — asosiy bazada.
  const where = new Map();
  const grpDbs = new Map();    // guruh -> Set(baza): qaysi qo'shimcha bazalarda shu guruh fayllari bor
  const locOf = (rec, pk) => where.get(rec)?.get(pk) || main;
  function setLoc(rec, pk, grp, db) {
    if (db === main) {
      const m = where.get(rec);
      if (m) { m.delete(pk); if (!m.size) where.delete(rec); }
      return;
    }
    if (!where.has(rec)) where.set(rec, new Map());
    where.get(rec).set(pk, db);
    if (!grpDbs.has(grp)) grpDbs.set(grp, new Set());
    grpDbs.get(grp).add(db);
  }
  const dbsOfRec = (rec) => new Set(where.get(rec)?.values() || []);

  const TABLES = [
    `CREATE TABLE IF NOT EXISTS blobs (rec TEXT NOT NULL, path TEXT NOT NULL, grp TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (rec, path))`,
    `CREATE INDEX IF NOT EXISTS blobs_grp ON blobs (grp)`,
  ];
  async function refreshSize(db) {
    const { rows } = await db.pool.query('SELECT pg_database_size(current_database())::bigint AS s');
    db.size = Number(rows[0].s);
    db.sizeAt = Date.now();
    if (db.full && db.size < db.cap) db.full = false;
    return db.size;
  }
  // Qo'shimcha bazani tayyorlaydi va undagi fayllar ro'yxatini o'qiydi
  async function initExtra(db) {
    for (const q of TABLES) await db.pool.query(q);
    const { rows } = await db.pool.query('SELECT rec, path, grp FROM blobs');
    for (const r of rows) if (!where.get(r.rec)?.has(r.path)) setLoc(r.rec, r.path, r.grp, db);
    await refreshSize(db);
    db.ready = true;
    console.log(`Qo'shimcha baza ${db.n} ulandi: ${rows.length} ta fayl, ${(db.size / MB).toFixed(1)} MB`);
  }
  let retryTimer = null;
  function retryExtras() {
    if (retryTimer || extras.every((d) => d.ready)) return;
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      await Promise.all(extras.filter((d) => !d.ready).map((d) => initExtra(d).catch(() => {})));
      retryExtras();
    }, 60000);
    retryTimer.unref?.();
  }

  async function init() {
    await main.pool.query(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    for (const q of TABLES) await main.pool.query(q);
    // Xabar kaliti vaqt bo'yicha tartiblanadi ('m:<chat>:<vaqt36><tasodifiy>'): eski xabarlarni bo'lib-bo'lib o'qish uchun
    await main.pool.query('CREATE INDEX IF NOT EXISTS kv_key_c ON kv (key COLLATE "C")');
    main.ready = true;
    await refreshSize(main).catch(() => {});
    // Qo'shimcha baza ulanmasa ham server ishga tushadi; u bir daqiqadan keyin qayta uriniladi
    await Promise.all(extras.filter((d) => !d.ready).map((d) => initExtra(d).catch((err) => {
      console.error(`Qo'shimcha baza ${d.n} ga ulanib bo'lmadi:`, err.message);
    })));
    retryExtras();
  }

  // Bazadan o'qilgan qatorni "saqlangan" deb belgilaydi va obyektini qaytaradi
  function adopt(r) {
    try {
      const obj = JSON.parse(r.value);
      saved.set(r.key, r.value);
      const paths = new Map();
      for (const [p, s] of bigStrings(obj)) paths.set(JSON.stringify(p), s);
      if (paths.size) blobSigs.set(r.key, paths);
      return obj;
    } catch { return null; /* buzilgan yozuv o'tkazib yuboriladi */ }
  }
  // Hamma yozuvlar (katta matnlar o'rnida belgi bilan). Xabarlardan har chatning oxirgi `hot` tasi o'qiladi:
  // tarix yillab o'ssa ham server tez uyg'onadi va bepul tarifdagi trafik tejaladi. Eskilari — loadOlder.
  async function load({ hot = 200 } = {}) {
    const out = new Map();
    const { rows } = await main.pool.query("SELECT key, value FROM kv WHERE key NOT LIKE 'm:%'");
    const { rows: msgs } = await main.pool.query(`SELECT kv.key, kv.value FROM kv JOIN (
        SELECT key, row_number() OVER (PARTITION BY left(key, length(key) - length(substring(key from '[^:]+$')))
          ORDER BY key COLLATE "C" DESC) AS n FROM kv WHERE key LIKE 'm:%') t ON t.key = kv.key
      WHERE t.n <= $1`, [hot]);
    for (const r of [...rows, ...msgs]) { const obj = adopt(r); if (obj) out.set(r.key, obj); }
    return out;
  }

  // ---- Eski xabarlar (xotirada yo'q, faqat bazada) ----
  // Chat ismida ':' bo'lishi mumkin, shuning uchun boshlanishi o'xshash boshqa chat xabari ajratib tashlanadi
  const RANGE = `key COLLATE "C" >= $1 AND key COLLATE "C" < $2 AND position(':' in substr(key, $3::int)) = 0`;
  const range = (chatId, from, before) => [`m:${chatId}:${from || ''}`, `m:${chatId}:${before || '~'}`, [...`m:${chatId}:`].length + 1];
  // before dan eski xabarlarni o'qiydi (yangisidan boshlab, limit tagacha; from bo'lsa — shu id gacha).
  // onRows(xabarlar, oxirigacha) darhol chaqiriladi: yozuv "saqlangan" deb belgilanishi va xotiraga qo'shilishi orasida
  // saqlash ishga tushib, uni "o'chirilgan" deb o'ylab qolmasin.
  async function loadOlder(chatId, { before, from = null, limit = 300 }, onRows) {
    const { rows } = await main.pool.query(`SELECT key, value FROM kv WHERE ${RANGE} ORDER BY key COLLATE "C" DESC LIMIT $4`,
      [...range(chatId, from, before), limit]);
    const list = [];
    for (const r of rows) { if (saved.has(r.key)) continue; const obj = adopt(r); if (obj) list.push(obj); }
    onRows(list, rows.length < limit, rows.length ? rows[rows.length - 1].key.slice(`m:${chatId}:`.length) : null);
  }
  // Matn bo'yicha qidirish: chatsList = [[chatId, before], ...]. Topilgan xabarlar (yangisidan boshlab)
  async function searchOlder(chatsList, q, limit = 200) {
    const like = `%${JSON.stringify(q).slice(1, -1).replace(/[!%_]/g, '!$&')}%`;
    const rs = chatsList.map(([id, before]) => range(id, null, before));
    const { rows } = await main.pool.query(`SELECT value FROM kv JOIN unnest($1::text[], $2::text[], $3::int[]) AS c(lo, hi, len)
        ON key COLLATE "C" >= c.lo AND key COLLATE "C" < c.hi AND position(':' in substr(key, c.len)) = 0
      WHERE substring(value from '"text":"((?:[^"\\\\]|\\\\.)*)"') ILIKE $4 ESCAPE '!'
      ORDER BY substring(key from '[^:]+$') COLLATE "C" DESC LIMIT $5`,
    [rs.map((x) => x[0]), rs.map((x) => x[1]), rs.map((x) => x[2]), like, limit]);
    return rows.map((r) => { try { return JSON.parse(r.value); } catch { return null; } }).filter(Boolean);
  }
  async function dropKeys(keys) {
    for (let i = 0; i < keys.length; i += 500) {
      const part = keys.slice(i, i + 500);
      await main.pool.query('DELETE FROM kv WHERE key = ANY($1)', [part]);
      await main.pool.query('DELETE FROM blobs WHERE rec = ANY($1)', [part]);
      for (const key of part) {
        for (const d of dbsOfRec(key)) d.pool.query('DELETE FROM blobs WHERE rec = $1', [key]).catch(() => {});
        where.delete(key);
      }
    }
    return keys.length;
  }
  // Chatning before dan eski, xotirada yo'q xabarlarini o'chiradi (chat tozalanganda)
  async function dropOlder(chatId, before, keepId = null) {
    const { rows } = await main.pool.query(`SELECT key FROM kv WHERE ${RANGE}`, range(chatId, null, before));
    return dropKeys(rows.map((r) => r.key).filter((k) => !saved.has(k) && k !== `m:${chatId}:${keepId}`));
  }
  // before dan eski media xabarlarni (rasm, video, ovoz va o'z ichida katta fayli borlarini) o'chiradi.
  // keep(kalit) — qoladiganlari; xotiradagilarini server o'zi o'chiradi.
  async function dropOldMedia(before, keep) {
    const { rows } = await main.pool.query(`SELECT key FROM kv WHERE key LIKE 'm:%' AND substring(key from '[^:]+$') COLLATE "C" < $1
      AND (value ~ '"kind":"(photo|video|voice|vnote)"' OR EXISTS (SELECT 1 FROM blobs b WHERE b.rec = kv.key))`, [before]);
    const keys = new Set(rows.map((r) => r.key));
    for (const k of where.keys()) if (k.startsWith('m:') && k.slice(k.lastIndexOf(':') + 1) < before) keys.add(k);
    return dropKeys([...keys].filter((k) => !saved.has(k) && !keep(k)));
  }

  // Fayl qaysi bazaga yozilishi kerak: avval o'zi turgan joy (sig'sa), keyin tartib bo'yicha birinchi bo'sh baza
  function pick(rec, pk, bytes, skip) {
    for (const d of dbs) if (d.ready && Date.now() - d.sizeAt > 5 * 60000) { d.sizeAt = Date.now(); refreshSize(d).catch(() => {}); }
    const fits = (d) => d.ready && !d.full && !skip.has(d) && d.size + bytes <= d.cap;
    const cur = locOf(rec, pk);
    if (fits(cur)) return cur;
    const d = dbs.find(fits);
    if (d) return d;
    // Hech qaysi sig'maydi: hali "to'ldi" deb belgilanmagan eng bo'sh qo'shimcha bazani sinaydi, oxiri — asosiy baza
    const rest = extras.filter((x) => x.ready && !x.full && !skip.has(x)).sort((a, b) => a.size - b.size);
    return rest[0] || (skip.has(main) ? null : main);
  }
  // rows: [[rec, pk, grp, value], ...] — har bir faylni o'z bazasiga yozadi (bazaga ko'ra guruhlab).
  // mainTx=true: asosiy bazaga tushganlari yozilmay qaytariladi (save ularni o'z tranzaksiyasida yozadi).
  async function placeBlobs(rows, mainTx) {
    const forMain = [];
    let todo = rows.map((r) => ({ r, skip: new Set() }));
    while (todo.length) {
      const groups = new Map();
      for (const t of todo) {
        const [rec, pk, , value] = t.r;
        const d = pick(rec, pk, value.length, t.skip);
        if (!d) {
          if (mainTx) { forMain.push(t.r); continue; } // oxirgi umid: asosiy baza
          throw new Error("Faylni saqlash uchun bo'sh baza qolmadi");
        }
        if (mainTx && d === main) { forMain.push(t.r); continue; }
        if (!groups.has(d)) groups.set(d, []);
        groups.get(d).push(t);
      }
      todo = [];
      for (const [d, list] of groups) {
        for (let i = 0; i < list.length; i += 20) {
          const part = list.slice(i, i + 20).map((t) => t.r);
          try {
            await d.pool.query(`INSERT INTO blobs (rec, path, grp, value) SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])
              ON CONFLICT (rec, path) DO UPDATE SET value = EXCLUDED.value, grp = EXCLUDED.grp`,
            [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2]), part.map((x) => x[3])]);
          } catch (err) {
            if (isFullErr(err)) { d.full = true; console.error(`Baza ${d.n} to'ldi: fayllar keyingi bazaga yoziladi`); }
            else console.error(`Baza ${d.n} ga yozib bo'lmadi:`, err.message);
            // shu bazaga yozilmay qolganlari boshqasiga uriniladi
            for (const t of list.slice(i)) { t.skip.add(d); todo.push(t); }
            break;
          }
          for (const [rec, pk, grp, value] of part) {
            const old = locOf(rec, pk);
            if (old !== d) old.pool.query('DELETE FROM blobs WHERE rec = $1 AND path = $2', [rec, pk]).catch(() => {});
            setLoc(rec, pk, grp, d);
            d.size += value.length;
          }
        }
      }
    }
    return forMain;
  }

  // records: Map(kalit -> { obj, grp, evict }) — hozirgi to'liq holat.
  // evict: saqlangach, obyektdagi katta matnlar xotiradan olinadi (o'rnida belgi qoladi), kerak bo'lsa getRec bilan o'qiladi
  async function save(records) {
    const kvUp = [], blobUp = [], blobDel = [], gone = [], evictList = [];
    for (const [key, { obj, grp, evict }] of records) {
      const json = sigJson(obj);
      if (saved.get(key) === json) continue;
      kvUp.push([key, json]);
      if (evict) evictList.push(obj);
      const before = blobSigs.get(key) || new Map();
      const now = new Map();
      for (const [p, s] of bigStrings(obj)) {
        const pk = JSON.stringify(p);
        const sig = isPlaceholder(s) ? s : sigOf(s);
        now.set(pk, sig);
        if (!isPlaceholder(s) && before.get(pk) !== sig) blobUp.push([key, pk, grp || key, s]);
      }
      for (const pk of before.keys()) if (!now.has(pk)) blobDel.push([key, pk]);
      saved.set(key, json);
      if (now.size) blobSigs.set(key, now); else blobSigs.delete(key);
    }
    for (const key of saved.keys()) if (!records.has(key)) gone.push(key);
    if (!kvUp.length && !gone.length) return;
    let mainBlobs = blobUp;
    try {
      // Qo'shimcha bazalarga tushadigan fayllar avval yoziladi (asosiy bazaga tushadiganlari — tranzaksiya ichida)
      if (extras.length) mainBlobs = await placeBlobs(blobUp, true);
    } catch (err) {
      for (const [key] of kvUp) { saved.delete(key); blobSigs.delete(key); }
      throw err;
    }
    // Endi kerak bo'lmagan fayllar qo'shimcha bazalardan o'chiriladi
    const extraDel = new Map(); // baza -> [[rec, pk]]
    const mainDel = [];
    for (const [rec, pk] of blobDel) {
      const d = locOf(rec, pk);
      if (d === main) mainDel.push([rec, pk]);
      else { if (!extraDel.has(d)) extraDel.set(d, []); extraDel.get(d).push([rec, pk]); }
    }
    const client = await main.pool.connect();
    try {
      await client.query('BEGIN');
      // Avval katta matnlar: ular yozilmay qolsa, yozuv ham yozilmaydi (keyingi safar qayta uriniladi)
      for (const [rec, pk, grp, value] of mainBlobs) {
        await client.query(`INSERT INTO blobs (rec, path, grp, value) VALUES ($1, $2, $3, $4)
          ON CONFLICT (rec, path) DO UPDATE SET value = EXCLUDED.value, grp = EXCLUDED.grp`, [rec, pk, grp, value]);
      }
      for (let i = 0; i < mainDel.length; i += 500) {
        const part = mainDel.slice(i, i + 500);
        await client.query('DELETE FROM blobs b USING unnest($1::text[], $2::text[]) AS d(rec, path) WHERE b.rec = d.rec AND b.path = d.path',
          [part.map((x) => x[0]), part.map((x) => x[1])]);
      }
      for (let i = 0; i < kvUp.length; i += 500) {
        const part = kvUp.slice(i, i + 500);
        await client.query(`INSERT INTO kv (key, value) SELECT * FROM unnest($1::text[], $2::text[])
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [part.map((x) => x[0]), part.map((x) => x[1])]);
      }
      for (let i = 0; i < gone.length; i += 500) {
        const part = gone.slice(i, i + 500);
        await client.query('DELETE FROM kv WHERE key = ANY($1)', [part]);
        await client.query('DELETE FROM blobs WHERE rec = ANY($1)', [part]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (isFullErr(err)) { main.full = true; console.error("Asosiy baza to'ldi: yangi fayllar qo'shimcha bazalarga yoziladi"); }
      // Saqlanmadi: keyingi safar hammasi qayta solishtiriladi
      for (const [key] of kvUp) { saved.delete(key); blobSigs.delete(key); }
      throw err;
    } finally {
      client.release();
    }
    for (const [rec, pk, grp, value] of mainBlobs) {
      const old = locOf(rec, pk);
      if (old !== main) old.pool.query('DELETE FROM blobs WHERE rec = $1 AND path = $2', [rec, pk]).catch(() => {});
      setLoc(rec, pk, grp, main);
      main.size += value.length;
    }
    for (const [d, list] of extraDel) {
      d.pool.query('DELETE FROM blobs b USING unnest($1::text[], $2::text[]) AS x(rec, path) WHERE b.rec = x.rec AND b.path = x.path',
        [list.map((x) => x[0]), list.map((x) => x[1])]).catch(() => {});
      for (const [rec, pk] of list) setLoc(rec, pk, '', main);
    }
    for (const key of gone) {
      saved.delete(key); blobSigs.delete(key);
      for (const d of dbsOfRec(key)) d.pool.query('DELETE FROM blobs WHERE rec = $1', [key]).catch(() => {});
      where.delete(key);
    }
    for (const obj of evictList) for (const [p, s] of bigStrings(obj)) if (!isPlaceholder(s)) setAt(obj, p, sigOf(s));
  }

  // Bitta yozuvning hamma katta matnlari: Map(yo'l(JSON) -> matn)
  async function getRec(rec) {
    const list = [main, ...dbsOfRec(rec)];
    const out = new Map();
    const results = await Promise.all(list.map((d) => d.pool.query('SELECT path, value FROM blobs WHERE rec = $1', [rec])));
    results.forEach(({ rows }, i) => { for (const r of rows) if (locOf(rec, r.path) === list[i]) out.set(r.path, r.value); });
    return out;
  }

  // Guruhdagi katta matnlarni xotiraga qaytaradi. resolve(kalit) -> xotiradagi obyekt
  async function hydrate(grp, resolve) {
    const list = [main, ...(grpDbs.get(grp) || [])];
    const results = await Promise.all(list.map((d) => d.pool.query('SELECT rec, path, value FROM blobs WHERE grp = $1', [grp])));
    results.forEach(({ rows }, idx) => {
      for (const r of rows) {
        if (locOf(r.rec, r.path) !== list[idx]) continue; // eski nusxa (fayl boshqa bazaga ko'chgan)
        const obj = resolve(r.rec);
        if (obj) setAt(obj, JSON.parse(r.path), r.value);
      }
    });
  }

  // Bitta katta matn (masalan, yuklangan stiker fayli)
  async function getBlob(rec, path) {
    const pk = JSON.stringify(path);
    const { rows } = await locOf(rec, pk).pool.query('SELECT value FROM blobs WHERE rec = $1 AND path = $2', [rec, pk]);
    return rows[0]?.value ?? null;
  }
  // Bir nechta katta matnni bir yo'la o'qiydi (har baza uchun bitta so'rov): list = [[rec, path], ...] -> Map(rec -> value)
  async function getBlobs(list) {
    const byDb = new Map();
    for (const [rec, path] of list) {
      const pk = JSON.stringify(path);
      const d = locOf(rec, pk);
      if (!byDb.has(d)) byDb.set(d, []);
      byDb.get(d).push([rec, pk]);
    }
    const out = new Map();
    await Promise.all([...byDb].map(async ([d, items]) => {
      const { rows } = await d.pool.query('SELECT rec, value FROM blobs b JOIN unnest($1::text[], $2::text[]) AS t(r, p) ON b.rec = t.r AND b.path = t.p',
        [items.map((x) => x[0]), items.map((x) => x[1])]);
      for (const r of rows) out.set(r.rec, r.value);
    }));
    return out;
  }
  const putBlob = (rec, path, value) => putBlobs([[rec, path, value]]);
  // Ko'p katta matnni yozadi: rows = [[rec, path, value], ...]
  async function putBlobs(rows) {
    if (!rows.length) return;
    await placeBlobs(rows.map(([rec, path, value]) => [rec, JSON.stringify(path), rec, value]), false);
  }
  async function delBlobs(rec) {
    await Promise.all([main, ...dbsOfRec(rec)].map((d) => d.pool.query('DELETE FROM blobs WHERE rec = $1', [rec])));
    where.delete(rec);
  }

  // O'chirilgan guruhning hamma yozuvlari: xabarlar, rasm-videolar, fonlar (xotiraga olinmaganlari ham), hamma bazalardan
  async function dropChat(id) {
    const q = (col) => `(${col} = $1 OR starts_with(${col}, $2) OR starts_with(${col}, $3))`;
    const args = [`c:${id}`, `m:${id}:`, `w:${id}:`];
    if (dbs.some((d) => !d.ready)) throw new Error("Baza hali ulanmagan");
    await main.pool.query(`DELETE FROM kv WHERE ${q('key')}`, args);
    await Promise.all(dbs.map((d) => d.pool.query(`DELETE FROM blobs WHERE ${q('rec')}`, args)));
    for (const k of [...where.keys()]) if (k === args[0] || k.startsWith(args[1]) || k.startsWith(args[2])) where.delete(k);
  }

  // Bazalar qancha joy egallagani (baytda): har biri, jami va fon rasmlari
  async function usage() {
    const list = await Promise.all(dbs.map(async (d) => {
      if (!d.ready) return { n: d.n, ok: false, total: 0, wp: 0, limit: LIMIT };
      try {
        const { rows } = await d.pool.query(`SELECT pg_database_size(current_database())::bigint AS total,
          (SELECT COALESCE(SUM(pg_column_size(value)), 0) FROM blobs WHERE rec LIKE 'w:%')::bigint AS wp`);
        d.size = Number(rows[0].total); d.sizeAt = Date.now();
        if (d.full && d.size < d.cap) d.full = false;
        return { n: d.n, ok: true, total: d.size, wp: Number(rows[0].wp), limit: LIMIT, full: d.full };
      } catch {
        if (d === main) throw new Error("Asosiy bazaga ulanib bo'lmadi");
        return { n: d.n, ok: false, total: 0, wp: 0, limit: LIMIT };
      }
    }));
    return {
      total: list.reduce((a, x) => a + x.total, 0),
      wp: list.reduce((a, x) => a + x.wp, 0),
      limit: LIMIT * dbs.length,
      dbs: list,
    };
  }

  return { kind: 'postgres', count: dbs.length, init, load, loadOlder, searchOlder, dropOlder, dropOldMedia, save, hydrate, getRec, getBlob, getBlobs, putBlob, putBlobs, delBlobs, dropChat, usage,
    end: () => Promise.all(dbs.map((d) => d.pool.end())) };
}

// ---------- Fayl (DATABASE_URL yo'q bo'lsa) ----------
function fileStore(file) {
  let pending = null;
  return {
    kind: 'file',
    async init() {},
    async load() {
      const out = new Map();
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw.records) for (const [k, v] of Object.entries(raw.records)) out.set(k, v);
        else out.legacy = raw; // eski ko'rinishdagi data.json
      } catch { /* fayl yo'q — yangi boshlanadi */ }
      return out;
    },
    async save(records) {
      const obj = {};
      for (const [k, { obj: v }] of records) obj[k] = v;
      const text = JSON.stringify({ v: 2, records: obj });
      pending = fs.promises.writeFile(file + '.tmp', text).then(() => fs.promises.rename(file + '.tmp', file));
      await pending;
    },
    async hydrate() {},
    async getRec() { return new Map(); },
    async getBlob() { return null; },
    async getBlobs() { return new Map(); },
    async putBlob() {},
    async putBlobs() {},
    async delBlobs() {},
    async dropChat() {},
    async usage() {
      try { return { total: fs.statSync(file).size, wp: null }; } catch { return { total: 0, wp: null }; }
    },
    async end() {},
  };
}

module.exports = { pgStore, fileStore, isPlaceholder, hasPlaceholder, hasBig, setAt, sigOf, BIG };
