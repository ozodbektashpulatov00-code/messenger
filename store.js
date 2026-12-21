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
const sigJson = (obj) => JSON.stringify(obj, (k, v) => (typeof v === 'string' && v.length > BIG && !isPlaceholder(v) ? sigOf(v) : v));
function setAt(obj, path, value) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (!o || typeof o !== 'object') return;
    o = o[path[i]];
  }
  if (o && typeof o === 'object') o[path[path.length - 1]] = value;
}

// ---------- PostgreSQL ----------
function pgStore(url) {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 20000 });
  // Bepul baza bir necha daqiqa ishlatilmasa "uxlaydi" va ulanishni uzadi: bu xato serverni yiqitmasin
  pool.on('error', (err) => console.error('Baza ulanishi uzildi:', err.message));

  const saved = new Map();     // kalit -> oxirgi saqlangan iz (sigJson)
  const blobSigs = new Map();  // kalit -> Map(yo'l -> iz)

  async function init() {
    await pool.query(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS blobs (rec TEXT NOT NULL, path TEXT NOT NULL, grp TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (rec, path))`);
    await pool.query(`CREATE INDEX IF NOT EXISTS blobs_grp ON blobs (grp)`);
  }

  // Hamma yozuvlar (katta matnlar o'rnida belgi bilan)
  async function load() {
    const { rows } = await pool.query('SELECT key, value FROM kv');
    const out = new Map();
    for (const r of rows) {
      try {
        const obj = JSON.parse(r.value);
        out.set(r.key, obj);
        saved.set(r.key, r.value);
        const paths = new Map();
        for (const [p, s] of bigStrings(obj)) paths.set(JSON.stringify(p), s);
        if (paths.size) blobSigs.set(r.key, paths);
      } catch { /* buzilgan yozuv o'tkazib yuboriladi */ }
    }
    return out;
  }

  // records: Map(kalit -> { obj, grp }) — hozirgi to'liq holat
  async function save(records) {
    const kvUp = [], blobUp = [], blobDel = [], gone = [];
    for (const [key, { obj, grp }] of records) {
      const json = sigJson(obj);
      if (saved.get(key) === json) continue;
      kvUp.push([key, json]);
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
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Avval katta matnlar: ular yozilmay qolsa, yozuv ham yozilmaydi (keyingi safar qayta uriniladi)
      for (const [rec, path, grp, value] of blobUp) {
        await client.query(`INSERT INTO blobs (rec, path, grp, value) VALUES ($1, $2, $3, $4)
          ON CONFLICT (rec, path) DO UPDATE SET value = EXCLUDED.value, grp = EXCLUDED.grp`, [rec, path, grp, value]);
      }
      for (let i = 0; i < blobDel.length; i += 500) {
        const part = blobDel.slice(i, i + 500);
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
      for (const key of gone) { saved.delete(key); blobSigs.delete(key); }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      // Saqlanmadi: keyingi safar hammasi qayta solishtiriladi
      for (const [key] of kvUp) { saved.delete(key); blobSigs.delete(key); }
      throw err;
    } finally {
      client.release();
    }
  }

  // Guruhdagi katta matnlarni xotiraga qaytaradi. resolve(kalit) -> xotiradagi obyekt
  async function hydrate(grp, resolve) {
    const { rows } = await pool.query('SELECT rec, path, value FROM blobs WHERE grp = $1', [grp]);
    for (const r of rows) {
      const obj = resolve(r.rec);
      if (obj) setAt(obj, JSON.parse(r.path), r.value);
    }
  }

  // Bitta katta matn (masalan, yuklangan stiker fayli)
  async function getBlob(rec, path) {
    const { rows } = await pool.query('SELECT value FROM blobs WHERE rec = $1 AND path = $2', [rec, JSON.stringify(path)]);
    return rows[0]?.value ?? null;
  }
  async function putBlob(rec, path, value) {
    await pool.query(`INSERT INTO blobs (rec, path, grp, value) VALUES ($1, $2, $1, $3)
      ON CONFLICT (rec, path) DO UPDATE SET value = EXCLUDED.value`, [rec, JSON.stringify(path), value]);
  }
  // Ko'p katta matnni bitta so'rovda yozadi: rows = [[rec, path, value], ...]
  async function putBlobs(rows) {
    if (!rows.length) return;
    await pool.query(`INSERT INTO blobs (rec, path, grp, value) SELECT r, p, r, v FROM unnest($1::text[], $2::text[], $3::text[]) AS t(r, p, v)
      ON CONFLICT (rec, path) DO UPDATE SET value = EXCLUDED.value`, [rows.map((x) => x[0]), rows.map((x) => JSON.stringify(x[1])), rows.map((x) => x[2])]);
  }
  async function delBlobs(rec) { await pool.query('DELETE FROM blobs WHERE rec = $1', [rec]); }

  // Baza qancha joy egallagani (baytda): jami va fon rasmlari
  async function usage() {
    const { rows } = await pool.query(`SELECT pg_database_size(current_database())::bigint AS total,
      (SELECT COALESCE(SUM(pg_column_size(value)), 0) FROM blobs WHERE rec LIKE 'w:%')::bigint AS wp`);
    return { total: Number(rows[0].total), wp: Number(rows[0].wp) };
  }

  return { kind: 'postgres', init, load, save, hydrate, getBlob, putBlob, putBlobs, delBlobs, usage, end: () => pool.end() };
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
    async getBlob() { return null; },
    async putBlob() {},
    async putBlobs() {},
    async delBlobs() {},
    async usage() {
      try { return { total: fs.statSync(file).size, wp: null }; } catch { return { total: 0, wp: null }; }
    },
    async end() {},
  };
}

module.exports = { pgStore, fileStore, isPlaceholder, hasPlaceholder, sigOf };
