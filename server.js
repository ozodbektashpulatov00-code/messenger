const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { pgStore, fileStore, isPlaceholder, hasPlaceholder, hasBig, setAt, sigOf, BIG } = require('./store');
const webpush = require('web-push');
const createGroups = require('./groups');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const APP_PASSWORD = process.env.APP_PASSWORD || ''; // bo'sh bo'lsa parolsiz kiriladi
// Doimiy baza (masalan, bepul Neon PostgreSQL). Bo'sh bo'lsa — DATA_FILE fayliga yoziladi.
const DATABASE_URL = process.env.DATABASE_URL || '';
// Boshqalarning PIN kodini bekor qila oladiganlar (vergul bilan ismlar)
const ADMINS = (process.env.ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);
// Qo'shimcha bepul bazalar: DATABASE_URL_2, DATABASE_URL_3, ... (yoki DATABASE_URLS ro'yxati).
// Asosiy baza to'la boshlasa, yangi rasm/ovoz/video/stikerlar navbatdagisiga o'zi yoziladi.
const EXTRA_DB_URLS = [
  ...Object.keys(process.env).filter((k) => /^DATABASE_URL_\d+$/.test(k)).sort((a, b) => a.slice(13) - b.slice(13)).map((k) => process.env[k]),
  ...(process.env.DATABASE_URLS || '').split(/[\s,]+/),
].map((s) => (s || '').trim()).filter((s) => /^postgres(ql)?:\/\//.test(s));
if (!DATABASE_URL && EXTRA_DB_URLS.length) console.error("DATABASE_URL bo'sh: qo'shimcha bazalar ishlatilmaydi");
const store = DATABASE_URL ? pgStore([DATABASE_URL, ...EXTRA_DB_URLS]) : fileStore(DATA_FILE);
// "Videolar" bo'limi: havola faqat muhit o'zgaruvchisida turadi (kodda yo'q).
// VIDEO_USERS bo'sh bo'lsa — hammaga, aks holda vergul bilan berilgan ismlarga ko'rinadi.
const VIDEO_URL = /^https:\/\/\S+$/.test(process.env.VIDEO_URL || '') ? process.env.VIDEO_URL : '';
const VIDEO_USERS = (process.env.VIDEO_USERS || '').split(',').map((s) => s.trim()).filter(Boolean);
const videoFor = (name) => (VIDEO_URL && (!VIDEO_USERS.length || VIDEO_USERS.includes(name)) ? VIDEO_URL : null);
// Ilova fayllari o'zgarganini telefon bilishi uchun: sahifa o'z versiyasini biladi (app-ver),
// server esa har ulanishda hozirgisini aytadi. Farq qilsa, ochiq turgan ilova o'zi yangilanadi.
const PUBLIC_DIR = path.join(__dirname, 'public');
const APP_VERSION = crypto.createHash('sha1')
  .update(fs.readdirSync(PUBLIC_DIR).filter((f) => /\.(html|js|json)$/.test(f)).sort()
    .map((f) => f + '\n' + fs.readFileSync(path.join(PUBLIC_DIR, f), 'utf8')).join('\n'))
  .digest('hex').slice(0, 12);
const PAGE = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace('content="__APP_VER__"', `content="${APP_VERSION}"`);
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 12 * 1024 * 1024, // video/ovoz uchun
  pingTimeout: 45000, // sekin internetda katta video yuborilayotganda ulanish uzilmasin
});

app.use(require('compression')()); // HTML/JS 3-4 barobar kichikroq yuklanadi
// sw.js har doim yangisi tekshirilsin (ilova yangilansa, telefondagi nusxa ham yangilanadi)
app.get('/sw.js', (req, res, next) => { res.setHeader('Cache-Control', 'no-cache'); next(); });
const sendPage = (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(PAGE);
};
app.get('/', sendPage);
app.get('/index.html', sendPage);
app.use(express.static(PUBLIC_DIR));

// Stiker to'plamlari: tayyorlari (library.json) va foydalanuvchi yuklaganlari (user-sets.json)
const LIB_DIR = process.env.LIB_DIR || path.join(__dirname, 'library');
const USER_SETS_FILE = path.join(LIB_DIR, 'user-sets.json');
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
const builtInSets = readJson(path.join(LIB_DIR, 'library.json'));
let userSets = readJson(USER_SETS_FILE);
const libPaths = new Set();
const allSets = () => [...builtInSets, ...userSets];
function refreshLibPaths() {
  libPaths.clear();
  for (const s of allSets()) for (const p of s.stickers) libPaths.add(p);
}
refreshLibPaths();
// Parol bo'lsa, fayllar faqat kirganda berilgan kalit bilan ochiladi
const FILE_KEY = APP_PASSWORD && crypto.createHmac('sha256', APP_PASSWORD).update('lib-files').digest('hex');
app.use('/lib', (req, res, next) => {
  if (!FILE_KEY || (req.headers.cookie || '').split(/; */).includes(`fk=${FILE_KEY}`)) return next();
  res.sendStatus(403);
});
// Profil va guruh rasmlari alohida manzilda beriladi: ro'yxat har yangilanganda rasm qayta yuborilmaydi,
// telefon esa rasmni bir marta yuklab, o'zida saqlaydi (manzildagi ?v= rasm almashganda o'zgaradi)
function sendDataUrl(res, data) {
  const m = /^data:(image\/(?:webp|jpeg|png|gif));base64,(.+)$/.exec(data || '');
  if (!m) return res.sendStatus(404);
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.send(Buffer.from(m[2], 'base64'));
}
app.get('/lib/_ava/:name', async (req, res) => {
  const u = users.get(req.params.name);
  if (isPlaceholder(u?.avatar)) await hydrate('u:' + u.name);
  sendDataUrl(res, u?.avatar);
});
app.get('/lib/_gava/:id', async (req, res) => {
  const c = chats.get(req.params.id);
  if (isPlaceholder(c?.avatar)) await hydrate('c:' + c.id);
  sendDataUrl(res, c?.avatar);
});
// Almashinadigan fon rasmi: har biri o'z manzilida, telefon bir marta yuklab o'zida saqlaydi (id o'zgarmaydi)
// Rasm katta bo'lgani uchun xotiraga olinmaydi: har so'rovda bazadan o'qiladi (telefon uni bir marta yuklab saqlaydi)
app.get('/lib/_wp/:chatId/:id', async (req, res) => {
  const w = wpImages.get(`${req.params.chatId}/${req.params.id}`);
  if (!w) return res.sendStatus(404);
  if (!isPlaceholder(w.image)) return sendDataUrl(res, w.image);
  try {
    sendDataUrl(res, await store.getBlob(`w:${w.chatId}:${w.id}`, ['image']));
  } catch (err) {
    console.error("Fon rasmini bazadan olib bo'lmadi:", err.message);
    res.sendStatus(503);
  }
});
// Xabardagi rasm, video va ovoz: chat ochilganda faqat manzili yuboriladi, faylning o'zini telefon bir marta yuklaydi.
// Manzildagi k — imzo: uni faqat chat a'zolari oladi.
app.get('/lib/_m/:chatId/:id', async (req, res) => {
  const { chatId, id } = req.params;
  if (req.query.k !== mediaKey(chatId, id)) return res.sendStatus(403);
  const c = chats.get(chatId);
  if (!c || !MSG_ID_RE.test(id) || gone.has(id) || idTime(id) <= (c.clearedAll || 0)) return res.sendStatus(404);
  const m = c.messages.find((x) => x.id === id);
  let data = m && m[MEDIA_FIELD[m.kind]];
  if (!data || isPlaceholder(data)) {
    try {
      data = [...(await recBlobs(`m:${chatId}:${id}`)).values()][0];
    } catch (err) {
      console.error("Xabar faylini bazadan olib bo'lmadi:", err.message);
      return res.sendStatus(503);
    }
  }
  sendMedia(req, res, data);
});
// Faylni qismlab ham beradi (Range): iPhone va video ichida oldinga surish shuni talab qiladi
function sendMedia(req, res, data) {
  const m = /^data:((?:image|audio|video)\/[\w.+-]+)((?:;\s*[\w-]+=[\w.,"' +-]+)*);base64,/.exec(String(data || '').slice(0, 300));
  if (!m) return res.sendStatus(404);
  if (/svg|xml/i.test(m[1])) return res.sendStatus(404);
  const buf = Buffer.from(data.slice(m[0].length), 'base64');
  res.setHeader('Content-Type', m[1] + m[2]);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('Accept-Ranges', 'bytes');
  const range = req.headers.range ? req.range(buf.length, { combine: true }) : null;
  if (range === -1) { res.setHeader('Content-Range', `bytes */${buf.length}`); return res.sendStatus(416); }
  if (Array.isArray(range) && range.type === 'bytes' && range.length === 1) {
    const { start, end } = range[0];
    res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
    return res.end(buf.subarray(start, end + 1));
  }
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
}
app.use('/lib', express.static(LIB_DIR, { maxAge: '30d', setHeaders: (res) => res.setHeader('Cache-Control', 'private, max-age=2592000') }));
// Foydalanuvchi yuklagan stiker fayli diskda yo'q bo'lsa (server qayta ishga tushgan), bazadan olinadi
// Panel ochilganda telefon o'nlab faylni birdan so'raydi: ular bitta baza so'roviga yig'iladi (har biri alohida kutilmaydi).
// Faqat so'ralganlari o'qiladi — bepul trafik limiti behuda sarflanmaydi.
const fileWaits = new Map(); // kalit -> [resolve, reject][]
let fileTimer = null;
function fileFromDb(rec) {
  return new Promise((resolve, reject) => {
    if (!fileWaits.has(rec)) fileWaits.set(rec, []);
    fileWaits.get(rec).push([resolve, reject]);
    if (fileWaits.size >= 40) flushFiles();
    else if (!fileTimer) fileTimer = setTimeout(flushFiles, 15);
  });
}
async function flushFiles() {
  clearTimeout(fileTimer);
  fileTimer = null;
  const batch = new Map(fileWaits);
  fileWaits.clear();
  try {
    const got = await store.getBlobs([...batch.keys()].map((rec) => [rec, ['b64']]));
    for (const [rec, waits] of batch) for (const [res] of waits) res(got.get(rec) || null);
  } catch (err) {
    for (const waits of batch.values()) for (const [, rej] of waits) rej(err);
  }
}
app.get('/lib/:dir/:file', async (req, res) => {
  const { dir, file } = req.params;
  if (!/^u[a-z0-9]{4,30}$/.test(dir) || !/^\d{3}\.(tgs|webm|webp|png|jpg|gif)$/.test(file)) return res.sendStatus(404);
  try {
    const b64 = await fileFromDb(`f:${dir}/${file}`);
    if (!b64) return res.sendStatus(404);
    fs.mkdirSync(path.join(LIB_DIR, dir), { recursive: true });
    if (!fs.existsSync(path.join(LIB_DIR, dir, file))) fs.writeFileSync(path.join(LIB_DIR, dir, file), Buffer.from(b64, 'base64'));
    res.setHeader('Cache-Control', 'private, max-age=2592000');
    res.sendFile(path.join(LIB_DIR, dir, file));
  } catch (err) {
    console.error("Stiker faylini bazadan olib bo'lmadi:", err.message);
    res.sendStatus(503);
  }
});

const MAX_UPLOAD_BYTES = 1024 * 1024;       // bitta stiker
const MAX_USER_BYTES = 300 * 1024 * 1024;   // barcha yuklangan to'plamlar
const MAX_USER_SETS = 100;
// Fayl turi ichidagi bayt belgisi bo'yicha tekshiriladi
const SIGNATURES = {
  tgs: (b) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b,
  webm: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3,
  webp: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  png: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47,
  jpg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.length > 6 && b.toString('ascii', 0, 4) === 'GIF8',
};
const userBytes = () => userSets.reduce((n, s) => n + (s.bytes || 0), 0);
// To'plam fayllarini diskdan va bazadan o'chiradi
function removeSetFiles(set) {
  fs.rmSync(path.join(LIB_DIR, set.id.slice(4)), { recursive: true, force: true });
  const mine = (p) => p.startsWith(`/lib/${set.id.slice(4)}/`);
  const kept = Object.keys(keptFiles).filter(mine);
  for (const p of [...set.stickers, ...kept]) store.delBlobs(`f:${set.id.slice(4)}/${path.basename(p)}`).catch(() => {});
  for (const p of kept) delete keptFiles[p];
  for (const p of Object.keys(sentStickers).filter(mine)) delete sentStickers[p];
}
// To'plam almashtirilganda hammaning tartibi, yashirgan va qo'shgan ro'yxatida eski id yangisiga almashadi
function renameSetInPrefs(oldId, newId) {
  for (const [name, st] of stickerState) {
    const p = st.prefs;
    if (!p) continue;
    let changed = false;
    for (const key of ['order', 'hiddenSets', 'addedSets']) {
      if (Array.isArray(p[key]) && p[key].includes(oldId)) { p[key] = p[key].map((x) => (x === oldId ? newId : x)); changed = true; }
    }
    if (!changed) continue;
    st.at = Date.now();
    scheduleSave();
    for (const sid of socketsOf(name)) io.to(sid).emit('stk_changed'); // telefonlari yangi tartibni oladi
  }
}
// quiet: hali davomi bor (bo'lib-bo'lib qo'shilyapti), telefonlar ro'yxatni har bo'lakda qayta so'ramasin
function saveUserSets(quiet = false) {
  fs.mkdirSync(LIB_DIR, { recursive: true });
  fs.writeFileSync(USER_SETS_FILE, JSON.stringify(userSets));
  scheduleSave();
  refreshLibPaths();
  if (!quiet) io.emit('library_changed');
}

// ---- ZIP ni server o'zi ochib, to'plamlarga ajratadi ----
// Telefon ZIP faylni bo'laklab yuboradi (HTTP, /zip/:id). Hammasi yetib kelgach, ilova yopilsa ham ish serverda davom etadi.
// Qaysi papka qaysi to'plam bo'lishini telefon oldindan aytadi (reja: nom, almashtiriladigan to'plam, fayl raqamlari).
const zlib = require('zlib');
const ZIP_DIR = path.join(require('os').tmpdir(), 'stk-zips');
const MAX_ZIP_BYTES = 300 * 1024 * 1024;
const ZIP_EXT = { tgs: 'tgs', webm: 'webm', webp: 'webp', png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif' };
const zipJobs = new Map(); // id -> ish
const zipFile = (id) => path.join(ZIP_DIR, id + '.zip');
const ZIP_CHUNK = 2 * 1024 * 1024; // yangi telefonlar bo'laklarni shu o'lchamda, bir nechtasini birdaniga yuboradi
const zipPublic = (j) => ({ id: j.id, state: j.state, name: j.name, size: j.size, received: j.received, sets: j.sets ?? j.plan.length, got: j.got || null,
  made: j.made, replaced: j.replaced, files: j.files, doneFiles: j.doneFiles, skipped: j.skipped, big: j.big, error: j.error || null, at: j.at });
let zipEmitAt = 0;
function zipEmit(j, force = false) {
  if (!force && Date.now() - zipEmitAt < 700) return;
  zipEmitAt = Date.now();
  emitTo([j.owner], 'zip_job', zipPublic(j));
}
function pruneZipJobs() {
  let changed = false;
  for (const [id, j] of zipJobs) {
    if (Date.now() - j.at > 3 * 24 * 3600 * 1000 || (j.state === 'receiving' && Date.now() - j.at > 24 * 3600 * 1000)) {
      zipJobs.delete(id);
      fs.rm(zipFile(id), { force: true }, () => {});
      changed = true;
    }
  }
  if (changed) scheduleSave();
}
// ZIP ichidagi fayllar ro'yxati (markaziy katalog). Tartib — telefon ko'rgan tartib bilan bir xil.
async function zipEntries(fh, size) {
  const tailLen = Math.min(size, 65557);
  const tail = Buffer.alloc(tailLen);
  await fh.read(tail, 0, tailLen, size - tailLen);
  let e = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Bu ZIP faylni ochib bo'lmadi");
  const count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  if (count === 0xffff || cdOff === 0xffffffff) throw new Error("ZIP juda katta formatda (ZIP64). Kichikroq qismlarga bo'lib siqing");
  const cd = Buffer.alloc(cdSize);
  await fh.read(cd, 0, cdSize, cdOff);
  const out = [];
  for (let k = 0, p = 0; k < count && p + 46 <= cd.length; k++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32);
    out.push({
      path: cd.toString('utf8', p + 46, p + 46 + nlen).replace(/\\/g, '/'),
      flags: cd.readUInt16LE(p + 8), method: cd.readUInt16LE(p + 10),
      csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24), off: cd.readUInt32LE(p + 42),
    });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
async function zipRead(fh, e) {
  let start = e.raw;
  if (start === undefined) {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, e.off);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error('bad entry');
    start = e.off + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  }
  const raw = Buffer.alloc(e.csize);
  await fh.read(raw, 0, e.csize, start);
  return e.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_UPLOAD_BYTES + 1 });
}
let zipQueue = Promise.resolve();
const runZipJob = (j) => { zipQueue = zipQueue.then(() => processZip(j)).catch((err) => console.error('ZIP ishida xato:', err.message)); };
async function processZip(j) {
  j.state = 'working';
  j.at = Date.now();
  zipEmit(j, true);
  let fh = null;
  try {
    fh = await fs.promises.open(zipFile(j.id), 'r');
    // Yangi telefonlar butun ZIP emas, faqat kerakli stikerlarning siqilgan baytlarini ketma-ket yuboradi (j.parts)
    const entries = j.parts ? null : await zipEntries(fh, j.size);
    for (const g of j.plan) {
      const old = g.replace && userSets.find((x) => x.id === g.replace && x.owner === j.owner);
      if (!old && userSets.length >= MAX_USER_SETS) { j.error = "To'plamlar soni chegaraga yetdi"; break; }
      const dir = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      fs.mkdirSync(path.join(LIB_DIR, dir), { recursive: true });
      const files = [];
      let bytes = 0, next = 0, rows = [];
      const flush = async () => { if (rows.length) { await store.putBlobs(rows); rows = []; } };
      for (const idx of g.files.slice(0, MAX_SET_STICKERS)) {
        j.doneFiles++;
        zipEmit(j);
        let e, ext;
        if (j.parts) {
          const p = j.parts[idx];
          e = p && { method: p.m, csize: p.c, usize: p.u, raw: p.o, flags: 0 };
          ext = p && ZIP_EXT[p.x];
        } else {
          e = entries[idx];
          ext = e && ZIP_EXT[(e.path.split('.').pop() || '').toLowerCase()];
        }
        if (!e || !ext || e.flags & 1 || ![0, 8].includes(e.method)) { j.skipped++; continue; }
        if (e.usize > MAX_UPLOAD_BYTES) { j.big++; continue; }
        let buf;
        try { buf = await zipRead(fh, e); } catch { j.skipped++; continue; }
        if (buf.length > MAX_UPLOAD_BYTES) { j.big++; continue; }
        if (!SIGNATURES[ext](buf)) { j.skipped++; continue; }
        if (userBytes() + bytes + buf.length - (old?.bytes || 0) > MAX_USER_BYTES) { j.error = "Stikerlar uchun joy tugadi"; break; }
        const file = `${String(++next).padStart(3, '0')}.${ext}`;
        await fs.promises.writeFile(path.join(LIB_DIR, dir, file), buf);
        rows.push([`f:${dir}/${file}`, ['b64'], buf.toString('base64')]);
        files.push(`/lib/${dir}/${file}`);
        bytes += buf.length;
        if (rows.length >= 20) await flush();
      }
      await flush();
      if (!files.length) { fs.rmSync(path.join(LIB_DIR, dir), { recursive: true, force: true }); if (j.error) break; continue; }
      const set = { id: `lib:${dir}`, name: g.name, owner: j.owner, stickers: files, bytes, next };
      if (old && userSets.includes(old)) {
        userSets[userSets.indexOf(old)] = set;
        removeSetFiles(old);
        renameSetInPrefs(old.id, set.id);
        j.replaced++;
        emitTo([j.owner], 'set_replaced', { from: old.id, to: set.id });
      } else userSets.push(set);
      j.made++;
      j.last = set.id;
      saveUserSets(true);
      zipEmit(j, true);
      if (j.error) break;
    }
    j.state = 'done';
  } catch (err) {
    console.error('ZIP ochilmadi:', err.message);
    j.state = 'failed';
    j.error = /ZIP/.test(err.message) ? err.message : "ZIP faylni ochib bo'lmadi";
  } finally {
    await fh?.close().catch(() => {});
    fs.rm(zipFile(j.id), { force: true }, () => {});
    j.sets = j.plan.length;
    delete j.parts; delete j.got; // bazada joy olmasin
    j.plan = [];
    j.at = Date.now();
    scheduleSave();
    if (j.made) io.emit('library_changed');
    zipEmit(j, true);
  }
}
// ZIP bo'laklari (bitta bo'lak 4 MB gacha). off — bo'lak boshlanadigan joy; mos kelmasa, server qancha olganini aytadi.
app.post('/zip/:id', express.raw({ type: () => true, limit: '4mb' }), async (req, res) => {
  const j = zipJobs.get(req.params.id);
  if (!j || !j.key || req.get('x-key') !== j.key) return res.status(404).json({ error: 'not-found' });
  if (j.state !== 'receiving') return res.json({ received: j.received, state: j.state });
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (j.got) { // bo'lak raqami bilan: bir nechta bo'lak birdaniga, istalgan tartibda keladi
    const k = Number(req.query.k), n = Math.ceil(j.size / ZIP_CHUNK);
    const len = Math.min(ZIP_CHUNK, j.size - k * ZIP_CHUNK);
    if (!Number.isInteger(k) || k < 0 || k >= n || body.length !== len) return res.status(409).json({ received: j.received, got: j.got, state: j.state });
    if (!j.got.includes(k)) {
      try {
        await fs.promises.mkdir(ZIP_DIR, { recursive: true });
        const fh = await fs.promises.open(zipFile(j.id), 'r+'); // fayl zip_start da ochilgan
        try { await fh.write(body, 0, body.length, k * ZIP_CHUNK); } finally { await fh.close(); }
      } catch (err) {
        console.error('ZIP bo\'lagi yozilmadi:', err.message);
        return res.status(503).json({ received: j.received, got: j.got, state: j.state });
      }
      if (zipJobs.get(j.id) !== j || j.state !== 'receiving') return res.json({ received: j.received, state: j.state });
      if (!j.got.includes(k)) { j.got.push(k); j.received += body.length; }
      j.at = Date.now();
      if (j.got.length === n) { j.state = 'queued'; scheduleSave(); runZipJob(j); }
      zipEmit(j);
    }
    return res.json({ received: j.received, state: j.state });
  }
  const off = Number(req.query.off);
  if (j.busy || off !== j.received || !body.length || j.received + body.length > j.size) return res.status(409).json({ received: j.received, state: j.state });
  j.busy = true;
  try {
    await fs.promises.mkdir(ZIP_DIR, { recursive: true });
    await fs.promises.appendFile(zipFile(j.id), body);
    j.received += body.length;
    j.at = Date.now();
  } catch (err) {
    console.error('ZIP bo\'lagi yozilmadi:', err.message);
    return res.status(503).json({ received: j.received, state: j.state });
  } finally { j.busy = false; }
  if (j.received === j.size) { j.state = 'queued'; scheduleSave(); runZipJob(j); }
  zipEmit(j);
  res.json({ received: j.received, state: j.state });
});

// Chatda yuborilgan (yoki fonda turgan) stiker to'plamdan olib tashlansa ham, fayli o'chirilmaydi: eski xabarlar buzilmasin.
// sentStickers: chatga yuborilgan yuklama stikerlar (manzil -> 1). Xabarlarning o'zidan qidirilmaydi, chunki eskilari xotirada bo'lmasligi mumkin.
// keptFiles: to'plamdan olib tashlangan, lekin saqlab qolinganlar (manzil -> vaqt). To'plamning o'zi o'chirilganda ular ham o'chadi.
let sentStickers = {};
let keptFiles = {};
function markSent(p) {
  if (typeof p === 'string' && p.startsWith('/lib/u') && !Object.hasOwn(sentStickers, p)) { sentStickers[p] = 1; scheduleSave(); }
}
const markSentMsg = (m) => { if (m.kind === 'sticker') markSent(m.image); else if (m.kind === 'pack' && m.pack?.lib) m.pack.stickers.slice(0, 4).forEach(markSent); };
const setDir = (set) => set.id.slice(4); // 'lib:u...' -> 'u...'
const fileNo = (p) => Number(path.basename(p).slice(0, 3)) || 0;
const setNameKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
const stickerInUse = (p) => Object.hasOwn(sentStickers, p) || [...chats.values()].some((c) => c.bg?.sticker === p);
function deleteStickerFile(p) {
  const [, , dir, file] = p.split('/');
  fs.rmSync(path.join(LIB_DIR, dir, file), { force: true });
  store.delBlobs(`f:${dir}/${file}`).catch(() => {});
}
const users = new Map();    // name -> { name, lastSeen, avatar }
const devices = new Map();  // name -> Map(socketId -> ekranda turibdimi); bir ism bir nechta qurilmada ochiq bo'lishi mumkin
const chats = new Map();    // chatId -> { id, type, name, members:Set, messages:[] }
const inCall = new Map();   // name -> { peer, sid, call, lost }; sid — qo'ng'iroqdagi qurilma (javob berilguncha null), lost — uzilgan, qaytishi kutilmoqda

const goneChats = new Map(); // o'chirilgan guruh id -> { at, clean }; clean — bazadagi xabar va fayllari ham o'chirib bo'lingan
const gone = new Map();     // hamma uchun o'chirilgan xabar id -> vaqt (tiklanib qolmasin)
// Bildirishnoma (Web Push): VAPID kalitlari bazada saqlanadi, Render'ga yangi sozlama qo'yish shart emas.
// subs: ism -> [{ endpoint, keys, tok, at }]. Bildirishnomada xabar matni ham, kimdanligi ham yo'q.
let pushState = { pub: null, priv: null, subs: {} };
// Almashinadigan fon rasmlari: '<chatId>/<id>' -> { chatId, id, image }. Ro'yxat (tartib) chatning o'zida: c.wp = [{ id, by, at }]
const wpImages = new Map();

// Avval hamma avtomatik qo'shiladigan "Umumiy" chat bor edi; u olib tashlandi
const OLD_GENERAL_ID = 'general';
const SYNC_IDS = 1000;        // telefon solishtirish uchun yuboradigan xabarlar soni (har chatdan)
const FILE_MAX = 5000;        // faqat bazasiz (data.json) rejimda: chatdagi eng ko'p xabar
const HOT_MESSAGES = 200;     // server ishga tushganda har chatdan o'qiladigan oxirgi xabarlar; eskisi so'ralganda o'qiladi
const MAX_IMAGE_CHARS = 700000;
const MAX_PHOTO_CHARS = 3000000;
const MAX_PACK_STICKERS = 120;
const MAX_PACK_CHARS = 9000000;
// Stiker turlari: rasm, animatsiyali (.tgs) va video (.webm)
const STICKER_RE = /^data:(image\/(png|webp|gif|jpeg)|application\/x-tgsticker|video\/webm);base64,/;
const MAX_SET_STICKERS = 120; // bitta to'plamda (Telegram'dagi kabi)
const SET_FULL = `Bitta to'plamga ${MAX_SET_STICKERS} tagacha stiker sig'adi`;

// O'zi qulflanish: necha daqiqa tegilmasa, hammada kalkulyator ochiladi (0 — o'chiq). Admin tanlaydi.
const LOCK_CHOICES = [0, 1, 5, 10, 15];
let conf = { lockMin: 0 };
// Admin birovning ilovasini yopganda qaysi telefonlar "yopildim" deganini kutadi: id -> { wait: Set(socket.id), finish }
const lockAsks = new Map();
const LOCK_WAIT_MS = Number(process.env.LOCK_WAIT_MS) || 6000;
// Telefonda chat openFor ms dan beri ochiq va admin shu orada yopgan bo'lsa — hali yopilmagan
const mustLock = (u, openFor) => !!u?.lockAt && Number(openFor) > Date.now() - u.lockAt;

// Stiker to'plamlari: stikerni bosganda butun to'plam ko'rinishi uchun (oxirgi ishlatilganidan 30 kun saqlanadi)
const PACKS_FILE = DATA_FILE.replace(/\.json$/, '') + '-packs.json';
const packStore = new Map(); // id -> { id, name, stickers, owner, sig, at }
const savePackStore = () => scheduleSave();

// ---- Stiker sozlamalari har kimning o'zida emas, serverda (Telegram'dagi kabi): yangi telefonda ham qoladi ----
// 's:<ism>' — sevimlilar, oxirgilar, to'plamlar tartibi va shaxsiy emoji belgilari.
// Ro'yxatlarda tayyor stiker manzili ('/lib/..') yoki o'zi yuklagan rasm izi ('h:<sha256>') turadi;
// rasmning o'zi bir marta 'sd:<iz>' yozuvida saqlanadi (bir xil rasm qayta yozilmaydi).
const stickerState = new Map(); // ism -> { favs, recent, prefs, tags, at }
const stickerData = new Map();  // iz -> { h, d, at }
let sharedTags = {};            // stiker -> emoji (to'plam egasi yoki admin qo'ygan, hamma ko'radi)
const MAX_FAVS = 200;
const MAX_RECENT = 32;
const MAX_TAGS = 3000;
const LIB_FILE_RE = /^\/lib\/[a-z0-9]{2,40}\/\d{3}\.(tgs|webm|webp|png|jpg|gif)$/;
const HASH_RE = /^h:[0-9a-f]{40}$/;
const stickerHash = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 40);
const cleanEmoji = (v) => (String(v || '').match(/\p{Extended_Pictographic}/gu) ? String(v).replace(/[^\p{Extended_Pictographic}\u200D\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, '').slice(0, 32) : '');
const okId = (id) => typeof id === 'string' && (LIB_FILE_RE.test(id) || (HASH_RE.test(id) && stickerData.has(id.slice(2))));
const cleanIds = (list, max) => (Array.isArray(list) ? [...new Set(list.filter(okId))].slice(0, max) : []);
const cleanStrList = (list, max) => (Array.isArray(list) ? [...new Set(list.filter((x) => typeof x === 'string' && x.length <= 300))].slice(0, max) : []);
function cleanTags(obj, allow = okId) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [id, v] of Object.entries(obj).slice(0, MAX_TAGS)) {
    const e = cleanEmoji(v);
    if (e && allow(id)) out[id] = e;
  }
  return out;
}
// Hech kimning ro'yxatida qolmagan rasmlar o'chiriladi (yangi yuklangani 15 daqiqa kutadi)
function pruneStickerData() {
  const used = new Set();
  for (const st of stickerState.values()) {
    for (const id of [...st.favs, ...st.recent]) if (id.startsWith('h:')) used.add(id.slice(2));
  }
  let changed = false;
  for (const [h, e] of stickerData) {
    if (!used.has(h) && Date.now() - (e.at || 0) > 15 * 60 * 1000) { stickerData.delete(h); changed = true; }
  }
  if (changed) scheduleSave();
}

// Stikerlar to'plamini tekshiradi. Noto'g'ri bo'lsa null.
function cleanSet(p, maxCount) {
  if (!p || typeof p !== 'object') return null;
  const name = String(p.name || '').trim().slice(0, 40);
  const stickers = Array.isArray(p.stickers) ? p.stickers : [];
  if (!name || stickers.length === 0 || stickers.length > maxCount) return null;
  const valid = stickers.every((s) => typeof s === 'string' && s.length <= MAX_IMAGE_CHARS && STICKER_RE.test(s));
  if (!valid || stickers.reduce((n, s) => n + s.length, 0) > MAX_PACK_CHARS) return null;
  const id = String(p.id || '').slice(0, 60) || Math.random().toString(36).slice(2, 10);
  return { id, name, stickers };
}
const setSig = (stickers) => `${stickers.length}:${stickers.reduce((n, s) => n + s.length, 0)}`;

// ---- Saqlash: baza yoki data.json (server qayta ishga tushsa ham chatlar qoladi) ----
// Har bir chat, xabar, foydalanuvchi va to'plam alohida yozuv: bazaga faqat o'zgarganlari yoziladi.
function snapshot() {
  const r = new Map();
  for (const c of chats.values()) {
    const { messages, members, ...meta } = c;
    r.set('c:' + c.id, { obj: { ...meta, members: [...members] } });
    for (const m of messages) r.set(`m:${c.id}:${m.id}`, { obj: m, grp: 'chat:' + c.id, evict: true });
  }
  for (const u of users.values()) r.set('u:' + u.name, { obj: u });
  for (const p of packStore.values()) r.set('p:' + p.id, { obj: p, evict: true });
  for (const w of wpImages.values()) r.set(`w:${w.chatId}:${w.id}`, { obj: w, grp: `w:${w.chatId}:${w.id}` });
  r.set('sets', { obj: userSets });
  for (const [name, st] of stickerState) r.set('s:' + name, { obj: { ...st, name } });
  for (const e of stickerData.values()) r.set('sd:' + e.h, { obj: e, grp: 'sd:' + e.h });
  r.set('tags', { obj: sharedTags });
  r.set('kept', { obj: { files: keptFiles, sent: sentStickers } });
  r.set('gone', { obj: [...gone] });
  r.set('goneChats', { obj: [...goneChats].map(([id, g]) => [id, g.at, g.clean]) });
  r.set('push', { obj: pushState });
  r.set('conf', { obj: conf });
  for (const j of zipJobs.values()) r.set('zj:' + j.id, { obj: j });
  return r;
}
// Eski data.json (va data-packs.json) ko'rinishidan o'qish
function loadLegacy(raw) {
  for (const c of raw.chats || []) chats.set(c.id, { ...c, members: new Set(c.members || []) });
  for (const u of raw.users || []) users.set(u.name, { name: u.name, lastSeen: u.lastSeen, avatar: u.avatar || null, av: u.av || 1 });
  try { for (const p of JSON.parse(fs.readFileSync(PACKS_FILE, 'utf8'))) packStore.set(p.id, p); } catch { /* yo'q */ }
}
async function load() {
  let recs = null;
  for (let i = 1; ; i++) {
    try {
      await store.init();
      recs = await store.load({ hot: HOT_MESSAGES });
      break;
    } catch (err) {
      console.error(`Bazaga ulanib bo'lmadi (${i}-urinish):`, err.message);
      if (i >= 6) throw err;
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
  const msgs = [];
  for (const [k, v] of recs) {
    if (k.startsWith('c:')) chats.set(v.id, { ...v, members: new Set(v.members || []), messages: [] });
    else if (k.startsWith('u:')) users.set(v.name, v);
    else if (k.startsWith('p:')) packStore.set(v.id, v);
    else if (k.startsWith('m:')) msgs.push(v);
    else if (k.startsWith('w:')) wpImages.set(`${v.chatId}/${v.id}`, v);
    else if (k === 'sets' && Array.isArray(v)) userSets = v;
    else if (k.startsWith('sd:')) stickerData.set(v.h, v);
    else if (k.startsWith('zj:') && v?.id) {
      // Server qayta ishga tushdi: vaqtinchalik ZIP fayli yo'qoldi, tugamagan ish davom etmaydi
      if (!['done', 'failed', 'lost'].includes(v.state)) v.state = 'lost';
      zipJobs.set(v.id, v);
    }
    else if (k.startsWith('s:')) { const { name, ...st } = v; stickerState.set(name, st); }
    else if (k === 'tags' && v && typeof v === 'object') sharedTags = v;
    else if (k === 'kept' && v && typeof v === 'object') { keptFiles = v.files || {}; sentStickers = v.sent || {}; }
    else if (k === 'gone' && Array.isArray(v)) for (const [id, at] of v) gone.set(id, at);
    else if (k === 'goneChats' && Array.isArray(v)) for (const [id, at, clean] of v) goneChats.set(id, { at, clean: !!clean });
    else if (k === 'conf' && v && typeof v === 'object') conf = { lockMin: LOCK_CHOICES.includes(v.lockMin) ? v.lockMin : 0 };
    else if (k === 'push' && v && typeof v === 'object') pushState = { pub: v.pub || null, priv: v.priv || null, subs: v.subs || {} };
  }
  for (const m of msgs.sort((a, b) => a.time - b.time)) chats.get(m.chatId)?.messages.push(m);
  if (store.kind === 'postgres') for (const c of chats.values()) {
    if (c.messages.length < HOT_MESSAGES) continue;
    Object.assign(histOf(c), { more: true, min: c.messages.reduce((a, m) => (m.id < a ? m.id : a), c.messages[0].id) });
  }
  if (recs.legacy) loadLegacy(recs.legacy); // fayl rejimi, eski ko'rinishdagi data.json
  else if (!recs.size && store.kind === 'postgres' && fs.existsSync(DATA_FILE)) { // baza endi ulandi: diskdagi eski ma'lumot ko'chiriladi
    try { loadLegacy(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))); console.log("data.json bazaga ko'chirildi"); } catch { /* buzilgan */ }
  }
  for (const c of chats.values()) c.messages.forEach(markSentMsg);
  // Eski ma'lumotda vaqt yo'q: oxirgi xabar vaqti olinadi
  for (const c of chats.values()) for (const m of c.messages) {
    const u = users.get(m.from) || { name: m.from, lastSeen: 0 };
    u.lastSeen = Math.max(u.lastSeen || 0, m.time);
    users.set(m.from, u);
  }
  // Eski "Umumiy" chat, uning xabarlari va fon rasmlari o'chiriladi (keyingi saqlashda bazadan ham)
  if (chats.delete(OLD_GENERAL_ID)) console.log('"Umumiy" chat o\'chirildi');
  for (const [k, w] of wpImages) if (w.chatId === OLD_GENERAL_ID) wpImages.delete(k);
  for (const c of chats.values()) groups.normalize(c); // eski guruhlarda egasi yozilmagan: yaratgan odam egasi bo'ladi
  for (const [id, g] of goneChats) if (!g.clean) purgeChat(id); // o'chirish yarmida server to'xtagan bo'lsa, oxiriga yetkaziladi
  refreshLibPaths();
  setupPush();
  mediaSecret = crypto.createHash('sha256').update('media:' + pushState.priv).digest();
  scheduleSave();
}
let saveTimer = null;
let saving = null;
let saveAgain = false;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(runSave, 500);
}
// Saqlashlar navbat bilan bajariladi (bir vaqtda ikkitasi emas)
async function runSave() {
  clearTimeout(saveTimer);
  if (saving) { saveAgain = true; return saving; }
  saving = (async () => {
    do {
      saveAgain = false;
      try { await store.save(snapshot()); } catch (err) {
        console.error('Saqlashda xato:', err.message);
        saveTimer = setTimeout(runSave, 5000); // baza vaqtincha javob bermasa, qayta uriniladi
        break;
      }
    } while (saveAgain);
  })();
  try { await saving; } finally {
    saving = null;
    if (saveAgain) scheduleSave(); // tugash arafasida kelgan o'zgarish ham saqlansin
  }
}
// Katta fayllar (rasm, ovoz, video) bazadan faqat kerak bo'lganda o'qiladi
const hydrated = new Map(); // guruh -> Promise
function hydrate(grp) {
  if (!hydrated.has(grp)) {
    const resolve = (rec) => {
      if (rec.startsWith('c:')) return chats.get(rec.slice(2));
      if (rec.startsWith('u:')) return users.get(rec.slice(2));
      if (rec.startsWith('sd:')) return stickerData.get(rec.slice(3));
      if (rec.startsWith('w:')) { const [chatId, id] = [rec.slice(2, rec.lastIndexOf(':')), rec.slice(rec.lastIndexOf(':') + 1)]; return wpImages.get(`${chatId}/${id}`); }
      return null;
    };
    hydrated.set(grp, store.hydrate(grp, resolve).catch((err) => {
      console.error("Bazadan o'qib bo'lmadi:", err.message);
      hydrated.delete(grp); // keyingi safar qayta uriniladi
    }));
  }
  return hydrated.get(grp);
}

// Xabar va to'plamlardagi katta fayllar saqlangach xotirada turmaydi: so'ralganda bazadan o'qiladi.
// Oxirgi so'ralganlari 48 MB gacha xotirada qoladi (bepul bazaning trafigi tejaladi).
const recCache = new Map(); // yozuv -> { map, size }
const recWaiting = new Map();
const REC_CACHE_MAX = 48 * 1024 * 1024;
let recCacheSize = 0;
function dropRec(rec) {
  const e = recCache.get(rec);
  if (e) { recCacheSize -= e.size; recCache.delete(rec); }
}
function recBlobs(rec) {
  const hit = recCache.get(rec);
  if (hit) { recCache.delete(rec); recCache.set(rec, hit); return Promise.resolve(hit.map); }
  if (!recWaiting.has(rec)) {
    recWaiting.set(rec, store.getRec(rec).then((map) => {
      const size = [...map.values()].reduce((n, v) => n + v.length, 0);
      if (size) { dropRec(rec); recCache.set(rec, { map, size }); recCacheSize += size; }
      for (const k of recCache.keys()) { if (recCacheSize <= REC_CACHE_MAX) break; dropRec(k); }
      return map;
    }).finally(() => recWaiting.delete(rec)));
  }
  return recWaiting.get(rec);
}
// Obyektning katta matnlari to'ldirilgan nusxasi (asl obyekt o'zgarmaydi)
async function filled(rec, obj) {
  if (!hasPlaceholder(obj)) return obj;
  const out = structuredClone(obj);
  try { for (const [p, v] of await recBlobs(rec)) setAt(out, JSON.parse(p), v); } catch (err) {
    console.error("Bazadan o'qib bo'lmadi:", err.message);
  }
  return out;
}
// Xabarning telefonga boradigan ko'rinishi: rasm, video va ovoz o'rnida manzili
const MEDIA_FIELD = { photo: 'image', video: 'video', vnote: 'video', voice: 'audio' };
let mediaSecret = crypto.randomBytes(32);
const mediaKey = (chatId, id) => crypto.createHmac('sha256', mediaSecret).update(`${chatId}/${id}`).digest('hex').slice(0, 24);
function viewOf(c, m) {
  const f = MEDIA_FIELD[m.kind];
  if (f && typeof m[f] === 'string' && (m[f].length > BIG || isPlaceholder(m[f]))) {
    return { ...m, [f]: `/lib/_m/${encodeURIComponent(c.id)}/${m.id}?k=${mediaKey(c.id, m.id)}` };
  }
  return filled(`m:${c.id}:${m.id}`, m);
}

// ---- Uzun tarix: xotirada har chatning oxirgi xabarlari turadi, eskilari kerak bo'lganda bazadan qo'shiladi ----
// c.messages doim uzluksiz: min dan boshlab hammasi. more — bazada bundan eskisi ham bor.
const hist = new Map(); // chatId -> { more, min, lock }
function histOf(c) {
  if (!hist.has(c.id)) hist.set(c.id, { more: false, min: null, lock: Promise.resolve() });
  return hist.get(c.id);
}
// Xabar id'si vaqt bilan boshlanadi: 8 ta belgi — Date.now(), 36-likda
const idTime = (id) => parseInt(String(id).slice(0, 8), 36) || 0;
const idAt = (t) => Math.max(0, Math.floor(t)).toString(36).padStart(8, '0');
const JUMP_MAX = 200000; // eski xabarga o'tganda bazadan bir yo'la o'qiladigan eng ko'p xabar
const GAP_MAX = 1000;   // telefon bundan uzoqqa sakrasa, unga faqat o'sha joy atrofi beriladi (newer: pastda davomi bor)
// Bitta chatning eski xabarlari ustidagi ishlar navbat bilan bajariladi
function withHist(c, fn) {
  const h = histOf(c);
  const run = h.lock.then(() => fn(h));
  h.lock = run.catch(() => {});
  return run;
}
const extendBack = (c, { from = null, limit = 300 } = {}) => withHist(c, async (h) => {
  if (!h.more || (from && from >= h.min)) return;
  await store.loadOlder(c.id, { before: h.min, from, limit: from ? JUMP_MAX : limit }, (list, end, lowest) => {
    if (lowest) h.min = lowest;
    if (end && from) h.min = from < h.min ? from : h.min;
    if (end && !from) h.more = false;
    c.messages = [...list.sort((a, b) => a.time - b.time), ...c.messages];
  });
});
// Xabarni topadi; xotirada bo'lmasa, tarixni o'sha joygacha bazadan o'qiydi
async function findMsg(c, id) {
  const find = () => c.messages.find((x) => x.id === id);
  const m = find();
  const h = histOf(c);
  if (m || !h.more || typeof id !== 'string' || !MSG_ID_RE.test(id) || id >= h.min || gone.has(id)) return m;
  try { await extendBack(c, { from: id }); } catch (err) { console.error("Eski xabarni o'qib bo'lmadi:", err.message); }
  return find();
}

// ---- Tarix muddati: matnlar doimiy; rasm, video, ovoz (va ichida katta fayli bor xabarlar) 30 kun ----
// Mahkamlangan xabar va "Saqlangan xabarlar" chatidagilar o'chmaydi.
const MEDIA_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SYNC_MS = 24 * 60 * 60 * 1000; // telefondagi nusxadan faqat oxirgi 24 soat xabarlari qaytariladi
const isHeavy = (m) => !!MEDIA_FIELD[m.kind] || hasBig(m);
function pruneOldMessages() {
  pruneZipJobs();
  const mediaCut = Date.now() - MEDIA_TTL_MS;
  const syncCut = Date.now() - SYNC_MS;
  let changed = false;
  for (const c of chats.values()) {
    const kept = c.messages.filter((m) => m.id === c.pinned?.id
      || (m.time > (c.clearedAll || 0) && (c.type === 'saved' || m.time >= mediaCut || !isHeavy(m))));
    if (kept.length !== c.messages.length) {
      c.messages = kept;
      changed = true;
    }
  }
  if (changed) scheduleSave();
  for (const [id, at] of gone) if (at < syncCut) gone.delete(id);
  let packsChanged = false;
  for (const [id, p] of packStore) {
    if (p.at < mediaCut) {
      packStore.delete(id);
      dropRec('p:' + id);
      packsChanged = true;
    }
  }
  if (packsChanged) savePackStore();
  pruneStickerData();
}
// Xotiraga olinmagan eski xabarlar uchun ham shu qoida (bazada). Kamdan-kam: baza bekorga uyg'onmasin
async function pruneOlder() {
  if (store.kind !== 'postgres') return;
  try {
    const pinned = new Set([...chats.values()].filter((c) => c.pinned).map((c) => `m:${c.id}:${c.pinned.id}`));
    const n = await store.dropOldMedia(idAt(Date.now() - MEDIA_TTL_MS), (key) => key.startsWith('m:' + SAVED_PREFIX) || pinned.has(key));
    if (n) console.log(`30 kundan eski ${n} ta rasm/video/ovoz o'chirildi`);
    for (const c of chats.values()) if (c.clearedAll) await dropCleared(c);
  } catch (err) { console.error("Eski fayllarni o'chirib bo'lmadi:", err.message); }
}
// Hamma uchun tozalangan (c.clearedAll gacha) xabarlarning xotirada yo'qlarini bazadan o'chiradi
const dropCleared = (c) => withHist(c, async (h) => {
  if (!h.more || !c.clearedAll) return;
  const upTo = idAt(c.clearedAll + 1);
  const all = h.min <= upTo;
  await store.dropOlder(c.id, all ? h.min : upTo, c.pinned?.id);
  if (all && !c.pinned) h.more = false;
});
setInterval(pruneOldMessages, 10 * 60 * 1000).unref();

// "Saqlangan xabarlar": har kimning faqat o'zi ko'radigan chati
const SAVED_PREFIX = 'me:';
const savedId = (name) => SAVED_PREFIX + name;
function ensureSaved(name) {
  const id = savedId(name);
  if (!chats.has(id)) chats.set(id, { id, type: 'saved', name: 'Saqlangan xabarlar', members: new Set([name]), messages: [] });
}
const directId = (a, b) => 'd:' + [a, b].sort().join('|');
const isMember = (c, name) => c.members.has(name);
const avaUrl = (u) => (u?.avatar ? `/lib/_ava/${encodeURIComponent(u.name)}?v=${u.av || 1}` : null);
const groupAvaUrl = (c) => (c.avatar ? `/lib/_gava/${encodeURIComponent(c.id)}?v=${c.av || 1}` : null);
const summary = (c) => ({ id: c.id, type: c.type, name: c.name, members: [...c.members], bgv: c.bgv || 0,
  avatar: groupAvaUrl(c), av: c.av || 0, pinned: c.pinned || null, wp: (c.wp || []).map((w) => w.id),
  ...(c.type === 'group' ? groups.info(c) : {}) });
// Ro'yxat uchun: oxirgi xabar va shu odam o'qimagan xabarlar soni
// "Faqat o'zim uchun" o'chirilgan xabarlar shu odamga ko'rinmaydi
const visibleTo = (m, name) => !(m.hiddenFor || []).includes(name);
// "Chatni tozalash" (faqat o'zim uchun): shu vaqtgacha bo'lgan xabarlar shu odamga ko'rinmaydi
const clearedAt = (c, name) => Math.max(c.cleared?.[name] || 0, c.clearedAll || 0);
const messagesFor = (c, name) => { const t = clearedAt(c, name); return c.messages.filter((m) => m.time > t && visibleTo(m, name)); };
const summaryFor = (c, name) => {
  const t = clearedAt(c, name);
  let last = null, unread = 0;
  // Oxiridan boshlab: chatni ochganda hammasi o'qilgan bo'ladi, shuning uchun birinchi o'qilganida to'xtasa bo'ladi
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.time <= t) break;
    if (!visibleTo(m, name)) continue;
    last = last || m;
    if (m.from === name) continue;
    if (!(m.readBy || []).includes(name)) unread++;
    else if (m.kind !== 'call' && m.kind !== 'sys') break; // xizmat yozuvi hamma uchun o'qilgan; javob berilgan qo'ng'iroq o'zi "o'qilgan" bo'ladi: undan oldingilar o'qilmagan bo'lishi mumkin
  }
  const sum = summary(c);
  if (sum.pinned && sum.pinned.time <= t) sum.pinned = null; // tozalangan chatda eski mahkamlangan xabar ko'rinmaydi
  return { ...sum, last: last ? { from: last.from, preview: previewOf(last), time: last.time, ...(last.kind === 'sys' ? { sys: true } : {}) } : null, unread };
};
const publicUsers = () => [...users.values()].map((u) => ({
  name: u.name, online: [...(devices.get(u.name)?.values() || [])].some(Boolean), lastSeen: u.lastSeen || null, avatar: avaUrl(u),
}));
const recipientsOf = (c) => [...c.members];
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🙏'];
const MAX_AVATAR_CHARS = 200000;
const MAX_TOPS = 20; // ro'yxat tepasiga mahkamlanadigan chatlar
// Fonga rasm qo'yilmaydi: faqat rang yoki animatsiyali stiker (avval yuklangan rasmlar bazada turibdi, lekin ko'rsatilmaydi)
const CHAT_BGS = ['std', 'tong', 'oqshom', 'bog', 'stk', 'stkset'];
const ANIM_RE = /\.(tgs|webm|gif)$/;
const NO_PICTURE_BG = "Endi fonga rasm qo'yilmaydi, faqat animatsiyali stiker. Ilovani yopib, qayta oching";
const socketsOf = (name) => [...(devices.get(name)?.keys() || [])];
const emitTo = (names, event, payload) => {
  for (const n of names) {
    const ids = socketsOf(n);
    if (ids.length) io.to(ids).emit(event, payload);
  }
};
// Qo'ng'iroq hodisasi faqat gaplashayotgan qurilmaga boradi (hali javob berilmagan bo'lsa — hammasiga)
const emitCall = (name, event, payload) => {
  const sid = inCall.get(name)?.sid;
  if (sid) io.to(sid).emit(event, payload);
  else emitTo([name], event, payload);
};

// ---- Bildirishnoma (Web Push) ----
// Telefonga faqat "Hisoblashni bajaring" degan yozuv boradi: xabar matni va yuboruvchi push xizmatiga ham berilmaydi.
const MAX_SUBS = 10;                 // bitta odamning telefon/brauzerlari
const PUSH_GAP_MS = 15000;           // ketma-ket xabarlarda telefon har safar jiringlamasin
const PUSH_HOST_RE = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const okPushEndpoint = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' && u.length < 1000 && PUSH_HOST_RE.test(x.hostname); } catch { return false; }
};
function dropSub(name, endpoint) {
  const list = pushState.subs[name];
  if (!list) return false;
  const kept = list.filter((s) => s.endpoint !== endpoint);
  if (kept.length === list.length) return false;
  if (kept.length) pushState.subs[name] = kept; else delete pushState.subs[name];
  return true;
}
function setupPush() {
  const envPub = process.env.VAPID_PUBLIC_KEY, envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) Object.assign(pushState, { pub: envPub, priv: envPriv });
  if (!pushState.pub || !pushState.priv) {
    const k = webpush.generateVAPIDKeys();
    pushState = { pub: k.publicKey, priv: k.privateKey, subs: {} }; // kalit yangi: eski obunalar ishlamaydi
  }
  const subject = /^https:\/\//.test(process.env.RENDER_EXTERNAL_URL || '') ? process.env.RENDER_EXTERNAL_URL : 'mailto:push@kalkulyator.app';
  webpush.setVapidDetails(subject, pushState.pub, pushState.priv);
}
const PUSH_WAIT_MS = Number(process.env.PUSH_WAIT_MS) || 10000; // boshqa qurilmada ochiq bo'lsa: shuncha vaqtda o'qilmasa, telefonga boradi
const lastPush = new Map();   // obuna manzili -> oxirgi bildirishnoma vaqti
const pushWaits = new Set();  // '<ism> <chatId>' — o'qilishi kutilayotganlar
const goneSubs = new Set();   // push xizmati "bunday obuna yo'q" degan manzillar: telefon yangidan obuna bo'ladi
const sockTok = new Map();    // socket.id -> qurilma kaliti izi
const deviceOpen = (name, tok) => [...(devices.get(name) || [])].some(([sid, on]) => on && sockTok.get(sid) === tok);
async function sendPush(name, sub, ttl = 6 * 3600) {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, '{"t":"c"}', { TTL: ttl, urgency: 'high', topic: 'calc' });
    return { ok: true };
  } catch (err) {
    const code = err.statusCode || 0;
    if ([404, 410].includes(code)) { // obuna eskirgan
      if (goneSubs.size > 1000) goneSubs.clear();
      goneSubs.add(sub.endpoint);
      if (dropSub(name, sub.endpoint)) scheduleSave();
    } else console.error('Bildirishnoma yuborilmadi:', code || err.message, String(err.body || '').slice(0, 200));
    return { ok: false, code };
  }
}
const isMuted = (name, chatId) => !!users.get(name)?.mutes?.includes(chatId); // bu odam shu chat ovozini o'chirgan
// Shu odamning ilova ekranda ochiq TURMAGAN hamma telefonlariga
function pushNow(name) {
  const valid = new Set((users.get(name)?.tokens || []).map((t) => t.h)); // "Chiqish" qilgan yoki PIN almashgan telefonga bormaydi
  for (const s of pushState.subs[name] || []) {
    if (!valid.has(s.tok) || deviceOpen(name, s.tok) || Date.now() - (lastPush.get(s.endpoint) || 0) < PUSH_GAP_MS) continue;
    lastPush.set(s.endpoint, Date.now());
    sendPush(name, s);
  }
}
const unreadSince = (c, name, t) => c.messages.some((m) => m.time >= t && m.from !== name && m.kind !== 'sys'
  && !(m.readBy || []).includes(name) && visibleTo(m, name) && m.time > clearedAt(c, name));
function pushTo(name, c) {
  if (isMuted(name, c.id) || !pushState.subs[name]?.length) return;
  if (![...(devices.get(name)?.values() || [])].some(Boolean)) return pushNow(name);
  // Ilova biror qurilmada ochiq (masalan, kompyuterda): o'sha yerda o'qilmasa, telefonga ham boradi
  const key = `${name} ${c.id}`, since = Date.now() - 1000;
  if (pushWaits.has(key)) return;
  pushWaits.add(key);
  setTimeout(() => {
    pushWaits.delete(key);
    if (chats.get(c.id) === c && isMember(c, name) && !isMuted(name, c.id) && unreadSince(c, name, since)) pushNow(name);
  }, PUSH_WAIT_MS).unref();
}
// Telefon "ochiqman" deb turib aloqasi jim uzilgan: shu orada kelgan xabarlar unga yetib bormagan
function pushMissed(name, ms) {
  for (const c of chats.values()) if (isMember(c, name) && !isMuted(name, c.id) && unreadSince(c, name, Date.now() - ms)) return pushNow(name);
}

// ---- Server qayta ishga tushganda suhbatlarni tiklash ----
// Bepul xostingda disk o'chib ketadi, shuning uchun telefonlar oxirgi 24 soatlik nusxani saqlab,
// qayta ulanganda serverda yo'q xabarlarni qaytaradi.
const hiddenIds = new Map(); // ism -> Set(faqat o'zidan o'chirgan xabarlar)
const MSG_ID_RE = /^[a-z0-9]{6,24}$/;
const validName = (n) => typeof n === 'string' && n.trim() === n && n.length >= 2 && n.length <= 24;
function ensureChat(info, me) {
  if (!info || typeof info.id !== 'string') return null;
  if (goneChats.has(info.id)) return null; // guruh o'chirilgan: telefondagi nusxadan qaytmasin
  const old = chats.get(info.id);
  if (old) return isMember(old, me) ? old : null;
  const members = Array.isArray(info.members) ? [...new Set(info.members)].slice(0, groups.MAX_MEMBERS) : [];
  if (!members.includes(me) || !members.every(validName)) return null;
  const direct = info.type === 'direct' && members.length === 2 && directId(...members) === info.id;
  if (info.type === 'saved' && info.id === savedId(me) && members.length === 1) { ensureSaved(me); scheduleSave(); return chats.get(info.id); }
  const name = String(info.name || '').trim().slice(0, 40);
  if (!direct && !(info.type === 'group' && /^g:[a-z0-9]{6,24}$/.test(info.id) && name)) return null;
  for (const n of members) if (!users.has(n)) users.set(n, { name: n, lastSeen: null, avatar: null });
  const chat = { id: info.id, type: direct ? 'direct' : 'group', name: direct ? members.find((n) => n !== me) : name, members: new Set(members), messages: [] };
  if (!direct) { chat.restored = Date.now(); groups.normalize(chat); }
  chats.set(chat.id, chat);
  scheduleSave();
  emitTo(members, 'chat_added', summary(chat));
  broadcastUsers();
  return chat;
}
const refreshTimers = new Map();
function refreshChat(c) {
  clearTimeout(refreshTimers.get(c.id));
  refreshTimers.set(c.id, setTimeout(() => {
    refreshTimers.delete(c.id);
    for (const n of recipientsOf(c)) emitTo([n], 'chat_refresh', summaryFor(c, n));
  }, 500));
}
const broadcastUsers = () => io.emit('users', publicUsers());
// Mahkamlangan xabarni o'zgartirib, chatdagilarga xabar beradi. by — kim qildi (bo'lmasa, jim yangilanadi)
function setPinned(c, pinned, by = null) {
  if (pinned) c.pinned = pinned; else delete c.pinned;
  scheduleSave();
  // Keyin qo'shilgan (yoki chatni tozalagan) a'zoga eski xabar matni ko'rinmaydi
  emitTo(recipientsOf(c).filter((n) => !c.pinned || c.pinned.time > clearedAt(c, n)), 'message_pinned', { chatId: c.id, pinned: c.pinned || null, by });
}
// ---- Guruhlar (qoidalari groups.js da) ----
const okAvatar = (v) => typeof v === 'string' && v.length <= MAX_AVATAR_CHARS && /^data:image\/(webp|jpeg|png);base64,/.test(v);
function addMessage(c, m) {
  const msg = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), chatId: c.id, time: Date.now(), ...m };
  c.messages.push(msg);
  trimFile(c);
  scheduleSave();
  emitTo(recipientsOf(c), 'message', { chatId: c.id, msg });
}
// O'chirilgan guruhning xabarlari, rasm-videolari va fon rasmlari xotiradan ham, hamma bazalardan ham o'chiriladi
async function purgeChat(id) {
  for (const [k, w] of wpImages) if (w.chatId === id) wpImages.delete(k);
  for (const k of [...hydrated.keys()]) if (k === 'c:' + id || k.startsWith(`w:${id}:`)) hydrated.delete(k);
  for (const k of [...recCache.keys()]) if (k.startsWith(`m:${id}:`)) dropRec(k);
  hist.delete(id);
  clearTimeout(refreshTimers.get(id));
  refreshTimers.delete(id);
  try {
    await runSave(); // shu paytda yozilayotgan narsalar tugasin
    await store.dropChat(id);
    const g = goneChats.get(id);
    if (g) { g.clean = true; scheduleSave(); }
  } catch (err) { console.error("Guruh fayllarini bazadan o'chirib bo'lmadi (keyingi ishga tushishda qayta uriniladi):", err.message); }
}
const groups = createGroups({ chats, users, goneChats, emitTo, scheduleSave, summaryFor, avatarUrl: groupAvaUrl, okAvatar, addMessage, purge: (c) => purgeChat(c.id) });
const RING_MS = 45000;   // javob berilmasa, qo'ng'iroq shuncha vaqtdan keyin tugaydi
const RESUME_MS = 15000; // internet uzilib qolsa, qo'ng'iroq darhol uzilmaydi: shuncha kutiladi
const trimFile = (c) => { if (store.kind !== 'postgres' && c.messages.length > FILE_MAX) c.messages.shift(); };
// Qo'ng'iroq tugaganda chatga yoziladi: "📞 Qo'ng'iroq, 2:31" yoki "O'tkazib yuborilgan qo'ng'iroq"
function logCall(call, status) {
  const id = directId(call.from, call.to);
  let c = chats.get(id);
  if (!c) {
    c = { id, type: 'direct', name: call.to, members: new Set([call.from, call.to]), messages: [] };
    chats.set(id, c);
    emitTo([call.from, call.to], 'chat_added', summary(c));
  }
  const msg = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    chatId: c.id, from: call.from, time: Date.now(), kind: 'call',
    video: !!call.video, status, dur: call.acceptedAt ? Math.round((Date.now() - call.acceptedAt) / 1000) : 0,
    readBy: status === 'missed' ? [] : [call.to], // javob bergan yoki rad etgan odam uni allaqachon ko'rgan
  };
  c.messages.push(msg);
  trimFile(c);
  scheduleSave();
  emitTo([call.from, call.to], 'message', { chatId: c.id, msg });
}
// Ikkala tomonni bo'shatadi va natijani chatga yozadi. reason: 'end' | 'reject' | 'timeout' | 'lost'
function endCall(a, b, reason = 'end') {
  const call = inCall.get(a)?.call || inCall.get(b)?.call;
  for (const n of [a, b]) {
    const x = inCall.get(n);
    if (x) clearTimeout(x.resume);
    inCall.delete(n);
  }
  if (!call || call.done) return;
  call.done = true;
  clearTimeout(call.ring);
  endedAt.set(directId(a, b), Date.now());
  if (!call.unsure) logCall(call, call.acceptedAt ? 'done' : reason === 'reject' ? 'rejected' : 'missed');
}

// Gaplashayotgan qurilma uzildi: biroz kutamiz, qaytsa (call_resume) qo'ng'iroq davom etadi
function holdCall(name, mine) {
  mine.lost = true;
  clearTimeout(mine.resume);
  mine.resume = setTimeout(() => {
    if (inCall.get(name) !== mine) return;
    emitCall(mine.peer, 'call_ended', { from: name, reason: 'lost' });
    endCall(name, mine.peer, 'lost');
  }, RESUME_MS);
}
// Server yangilanganda bu ro'yxat yo'qoladi, suhbat esa telefonlar orasida to'g'ridan-to'g'ri ketaveradi. Birinchi qaytgan
// telefon yozuvni tiklaydi, ikkinchisi RESUME_MS ichida qaytib tasdiqlaydi (tasdiqlanmagani tarixga yozilmaydi).
// Render eski serverni yangisi ishga tushgandan 60 soniya keyin o'chiradi: telefonlar shundan keyin keladi.
let upAt = Infinity; // server ulanish qabul qila boshlagan vaqt
const RESTORE_MS = 5 * 60000;
const endedAt = new Map(); // juftlik -> oxirgi qo'ng'irog'i tugagan vaqt: tugagan suhbat kech qaytgan telefon tufayli "tirilmasin"
function restoreCall(name, peer, { caller, video, sec } = {}) {
  const now = Date.now(), dur = Math.round(Number(sec)) * 1000, acceptedAt = now - dur;
  if (!(dur >= 0 && dur < 86400000) || now - upAt > RESTORE_MS || endedAt.get(directId(name, peer)) >= acceptedAt - 2000) return null;
  if (peer === name || !users.has(peer) || inCall.has(peer)) return null;
  const call = { from: caller ? name : peer, to: caller ? peer : name, video: !!video, at: acceptedAt, acceptedAt, unsure: name };
  const mine = { peer, sid: null, call, lost: true }, other = { peer: name, sid: null, call };
  inCall.set(name, mine);
  inCall.set(peer, other);
  holdCall(peer, other);
  return mine;
}

const callText = (m) => `${m.video ? '📹' : '📞'} ${m.status === 'missed' ? "O'tkazib yuborilgan qo'ng'iroq"
  : m.status === 'rejected' ? "Rad etilgan qo'ng'iroq" : `Qo'ng'iroq, ${Math.floor(m.dur / 60)}:${String(m.dur % 60).padStart(2, '0')}`}`;
// Javob ko'rinishida chiqadigan qisqa matn
function previewOf(m) {
  switch (m.kind) {
    case 'text': return String(m.text || '').slice(0, 120);
    case 'sticker': return '🧩 Stiker';
    case 'voice': return '🎙 Ovozli xabar';
    case 'vnote': return '⏺ Dumaloq video';
    case 'photo': return '📷 Rasm';
    case 'video': return '🎬 Video';
    case 'pack': return '🧩 Stiker guruhi';
    case 'call': return callText(m);
    case 'sys': return m.text;
    default: return '';
  }
}

const isDataUrl = (v, prefix) => typeof v === 'string' && v.startsWith(`data:${prefix}`) && v.length < 12 * 1024 * 1024;
const clampDuration = (d) => Math.min(300, Number(d) || 0);

// Xabar turiga qarab tarkibni tekshirish. Noto'g'ri bo'lsa null qaytaradi.
function buildContent(m, restoring = false) {
  switch (m.kind) {
    case 'call': // qo'ng'iroq yozuvini faqat server yaratadi; telefondan faqat tiklanadi
      return restoring && ['done', 'missed', 'rejected'].includes(m.status)
        ? { video: !!m.video, status: m.status, dur: Math.max(0, Math.min(86400, Math.round(Number(m.dur) || 0))) } : null;
    case 'text': {
      const text = String(m.text || '').trim().slice(0, 4000);
      return text ? { text } : null;
    }
    case 'sticker': {
      if (typeof m.image === 'string') {
        const fromLibrary = libPaths.has(m.image) || Object.hasOwn(keptFiles, m.image);
        if (!fromLibrary && (!STICKER_RE.test(m.image) || m.image.length > MAX_IMAGE_CHARS)) return null;
        if (fromLibrary) markSent(m.image);
        const content = { image: m.image };
        if (m.packRef && m.packRef.id) {
          content.packRef = { id: String(m.packRef.id).slice(0, 60), name: String(m.packRef.name || '').slice(0, 40) };
        }
        return content;
      }
      const s = String(m.sticker || '').slice(0, 16);
      return s ? { sticker: s } : null;
    }
    case 'voice':
      return isDataUrl(m.audio, 'audio/') ? { audio: m.audio, duration: clampDuration(m.duration) } : null;
    case 'pack': {
      // Serverdagi to'plamni ulashish: faqat havolasi yuboriladi, do'st bir bosishda o'ziga qo'shadi
      const lib = m.pack && typeof m.pack.id === 'string' && m.pack.id.startsWith('lib:') && allSets().find((x) => x.id === m.pack.id);
      if (lib) lib.stickers.slice(0, 4).forEach(markSent); // kartochkada ko'rinadigan namunalari
      if (lib) return { pack: { id: lib.id, name: lib.name, stickers: lib.stickers.slice(0, MAX_PACK_STICKERS), lib: true } };
      const set = cleanSet(m.pack, MAX_PACK_STICKERS);
      return set ? { pack: set } : null;
    }
    case 'photo':
      return typeof m.image === 'string' && /^data:image\/(png|webp|gif|jpeg);base64,/.test(m.image) && m.image.length <= MAX_PHOTO_CHARS
        ? { image: m.image } : null;
    case 'video':
      return isDataUrl(m.video, 'video/') ? { video: m.video, duration: clampDuration(m.duration) } : null;
    case 'vnote':
      return isDataUrl(m.video, 'video/') ? { video: m.video, duration: clampDuration(m.duration) } : null;
    default:
      return null;
  }
}

// Parolni vaqt bo'yicha taxmin qilib bo'lmaydigan usulda solishtiradi
const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
const passwordOk = (v) => !APP_PASSWORD || crypto.timingSafeEqual(digest(v || ''), digest(APP_PASSWORD));

// ---- Shaxsiy PIN: har kim faqat o'z ismi bilan kiradi ----
// PIN o'zi saqlanmaydi, faqat tuzli scrypt izi. Kirgandan keyin telefon kalit (token) oladi va keyingi safar
// PINsiz kiradi; kalitning ham faqat izi saqlanadi.
const PIN_RE = /^\d{4,8}$/;
const scrypt = (pin, salt) => new Promise((ok, fail) => crypto.scrypt(String(pin), salt, 32, (e, k) => (e ? fail(e) : ok(k))));
async function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `s1$${salt}$${(await scrypt(pin, salt)).toString('hex')}`;
}
async function pinOk(pin, stored) {
  const [, salt, hash] = String(stored || '').split('$');
  if (!salt || !hash || typeof pin !== 'string') return false;
  return crypto.timingSafeEqual(await scrypt(pin, salt), Buffer.from(hash, 'hex'));
}
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function issueToken(u) {
  const token = crypto.randomBytes(24).toString('hex');
  u.tokens = [...(u.tokens || []).slice(-9), { h: tokenHash(token), at: Date.now() }]; // 10 ta qurilmagacha
  return token;
}
const tokenOk = (u, token) => typeof token === 'string' && token.length === 48 && (u?.tokens || []).some((t) => t.h === tokenHash(token));
// PIN terib topishga urinishni to'xtatish: 5 marta xato — 15 daqiqa kutish
const pinFails = new Map(); // ism -> { n, until }
const LOCK_MS = 15 * 60 * 1000;
// Ismning hamma qurilmalarini chiqarib yuboradi (PIN o'zgarganda yoki bekor qilinganda)
function kickDevices(name, except, reason) {
  for (const sid of socketsOf(name)) {
    if (sid === except) continue;
    io.to(sid).emit('session_ended', { reason });
    io.sockets.sockets.get(sid)?.disconnect(true);
  }
}

// Qo'ng'iroq uchun STUN/TURN. TURN kalitlari faqat serverda turadi, klientga vaqtinchalik ruxsat beriladi.
const STUN = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
async function iceServers() {
  const { CF_TURN_KEY_ID, CF_TURN_API_TOKEN, TURN_URL, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  if (CF_TURN_KEY_ID && CF_TURN_API_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${CF_TURN_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 14400 }),
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return [...STUN, ...[(await r.json()).iceServers].flat()];
    } catch (err) { console.error('TURN olinmadi:', err.message); }
  }
  if (TURN_URL) return [...STUN, { urls: TURN_URL.split(','), username: TURN_USERNAME, credential: TURN_CREDENTIAL }];
  return STUN;
}

// Buzuq so'rov (null, noto'g'ri tur, javobsiz) serverni hamma uchun qulatmasin: xato shu so'rovning o'zida qoladi va rad
// etiladi. Hamma hodisalar, jumladan groups.js dagilar ham, shu o'ram orqali ulanadi.
let badAt = 0; // jurnal buzuq so'rovlarga to'lib ketmasin
function guardSocket(socket) {
  const on = socket.on.bind(socket);
  socket.on = (ev, fn) => on(ev, async (...args) => {
    const last = args.at(-1), ack = typeof last === 'function' ? last : null;
    const [data] = ack ? args.slice(0, -1) : args;
    try { await fn(data ?? undefined, ...(ack ? [ack] : [])); } catch (err) {
      if (Date.now() - badAt > 1000) { badAt = Date.now(); console.error(`So'rov bajarilmadi (${ev}):`, err); }
      ack?.({ ok: false, error: "So'rovni bajarib bo'lmadi" });
    }
  });
}
// Kutilmagan joyda ushlanmay qolgan xato (masalan, fayl so'rovida) ham serverni to'xtatmasin
process.on('unhandledRejection', (err) => console.error('Ushlanmagan xato:', err));

io.on('connection', (socket) => {
  guardSocket(socket);
  socket.emit('app_version', APP_VERSION); // kalkulyator ekranida turgan (hali kirmagan) telefon ham bilsin
  let me = null;
  let wrongTries = 0;
  let upload = null; // yuklanayotgan stiker to'plami
  const dropUpload = () => {
    if (upload) {
      fs.rmSync(path.join(LIB_DIR, upload.dir), { recursive: true, force: true });
      for (const p of upload.files) store.delBlobs(`f:${upload.dir}/${path.basename(p)}`).catch(() => {});
    }
    upload = null;
  };

  let myToken = null; // shu qurilmaning kaliti izi (chiqishda o'chiriladi)
  const slow = (ms) => new Promise((r) => setTimeout(r, ms)); // terib topishni sekinlashtiradi
  socket.on('register', async (data, reply = () => {}) => {
    const { name: rawName, password, pin, newPin, token, v } = data && typeof data === 'object' ? data : { name: data };
    // Telefonda eski ilova nusxasi qolgan bo'lsa, PIN maydoni yo'q: qayta ochish kerakligini aytamiz
    const ack = (res) => reply(v !== 2 && (res.needPin || res.setPin)
      ? { ...res, error: "Ilova yangilandi: endi PIN kod bilan kiriladi. Ilovani yopib, qayta oching." } : res);
    const name = String(rawName || '').trim().slice(0, 24).trim();
    if (name.length < 2) return ack({ ok: false, error: "Ism kamida 2 harf bo'lsin" });
    let u = users.get(name);
    let issued = null;
    if (tokenOk(u, token)) {
      myToken = tokenHash(token); // shu telefon avval kirgan: PIN so'ralmaydi
    } else if (u?.pin) {
      const fail = pinFails.get(name);
      if (fail?.until > Date.now()) {
        return ack({ ok: false, needPin: true, error: `PIN ko'p marta xato kiritildi. ${Math.ceil((fail.until - Date.now()) / 60000)} daqiqadan keyin urinib ko'ring` });
      }
      if (!pin) return ack({ ok: false, needPin: true, error: token ? 'Qayta kirish uchun PIN kodingizni kiriting' : 'PIN kodingizni kiriting' });
      if (!(await pinOk(String(pin), u.pin))) {
        wrongTries++;
        const n = (fail?.n || 0) + 1;
        pinFails.set(name, n >= 5 ? { n: 0, until: Date.now() + LOCK_MS } : { n, until: 0 });
        await slow(1000);
        ack({ ok: false, needPin: true, error: "PIN noto'g'ri" });
        if (wrongTries >= 8) socket.disconnect(true);
        return;
      }
      pinFails.delete(name);
      issued = issueToken(u);
    } else {
      // Yangi ism yoki hali PIN qo'ymagan eski foydalanuvchi: suhbat paroli va yangi PIN kerak
      if (!passwordOk(password)) {
        wrongTries++;
        await slow(password ? 1000 : 0);
        ack({ ok: false, needPassword: true, error: password ? "Parol noto'g'ri" : 'Suhbat parolini kiriting' });
        if (wrongTries >= 8) socket.disconnect(true);
        return;
      }
      if (!PIN_RE.test(String(newPin || ''))) {
        return ack({ ok: false, setPin: true, old: !!u,
          error: u ? "Endi har kim o'z PIN kodi bilan kiradi. O'zingizga 4–8 raqamli PIN o'ylab toping" : "O'zingizga 4–8 raqamli PIN o'ylab toping" });
      }
      const hash = await hashPin(String(newPin));
      u = users.get(name);
      if (u?.pin) return ack({ ok: false, needPin: true, error: 'Bu ism band. PIN kodini kiriting' }); // shu orada boshqasi egallagan
      if (!u) { u = { name, lastSeen: Date.now(), avatar: null }; users.set(name, u); }
      u.pin = hash;
      issued = issueToken(u);
    }
    if (issued) myToken = tokenHash(issued);
    // Aloqasi yo'q paytda admin yopgan: chat ko'rsatilmaydi, telefon kalkulyatorga o'tadi
    if (mustLock(u, data?.openFor)) {
      emitTo([u.lockBy], 'lock_late', { name });
      return ack({ ok: false, lock: true, ...(issued ? { token: issued } : {}) });
    }
    if (me && me !== name) devices.get(me)?.delete(socket.id);
    u.lastSeen = Date.now();
    if (u.avatar === undefined) u.avatar = null;
    ensureSaved(name);
    if (!devices.has(name)) devices.set(name, new Map());
    // Orqa fonda turgan ilova ham (server yangilansa, internet uzilsa) o'zi qayta ulanadi: u "ochiq" deb hisoblanmasin
    devices.get(name).set(socket.id, data?.active !== false);
    sockTok.set(socket.id, myToken);
    scheduleSave();
    me = name;
    broadcastUsers();
    ack({
      ok: true,
      name,
      ...(issued ? { token: issued } : {}),
      admin: ADMINS.includes(name),
      chats: [...chats.values()].filter((c) => isMember(c, name)).map((c) => summaryFor(c, name)),
      tops: u.tops || [], mutes: u.mutes || [],
      users: publicUsers(),
      fileKey: FILE_KEY,
      videoUrl: videoFor(name),
      appVersion: APP_VERSION,
      lockMin: conf.lockMin,
    });
  });

  // Chiqish: shu telefonning kaliti bekor qilinadi
  socket.on('logout', (data, ack = () => {}) => {
    const u = me && users.get(me);
    if (u && myToken) { u.tokens = (u.tokens || []).filter((t) => t.h !== myToken); scheduleSave(); }
    ack({ ok: true });
  });
  // PIN ni o'zgartirish: eskisi kerak. Boshqa qurilmalardan chiqariladi.
  socket.on('change_pin', async ({ pin, newPin } = {}, ack = () => {}) => {
    const u = me && users.get(me);
    if (!u) return ack({ ok: false });
    if (!PIN_RE.test(String(newPin || ''))) return ack({ ok: false, error: "Yangi PIN 4–8 raqamdan iborat bo'lsin" });
    if (u.pin && !(await pinOk(String(pin || ''), u.pin))) { await slow(1000); return ack({ ok: false, error: "Hozirgi PIN noto'g'ri" }); }
    u.pin = await hashPin(String(newPin));
    u.tokens = [];
    const token = issueToken(u);
    myToken = tokenHash(token);
    sockTok.set(socket.id, myToken);
    scheduleSave();
    kickDevices(me, socket.id, 'pin_changed');
    ack({ ok: true, token });
  });
  // Faqat admin: baza qancha to'lgani (bepul Neon — 1 GB; boshqa limit bo'lsa DB_LIMIT_MB)
  socket.on('db_usage', async (_ = null, ack = () => {}) => {
    if (!me || !ADMINS.includes(me)) return ack({ ok: false, error: "Ruxsat yo'q" });
    try {
      const u = await store.usage();
      ack({ ok: true, kind: store.kind, total: u.total, wp: u.wp, limit: u.limit || (Number(process.env.DB_LIMIT_MB) || 1024) * 1024 * 1024, dbs: u.dbs || null });
    } catch (err) {
      console.error("Baza hajmini o'qib bo'lmadi:", err.message);
      ack({ ok: false, error: "Bazaga ulanib bo'lmadi" });
    }
  });
  // Admin (ADMINS) PIN ni unutgan odamning PIN ini bekor qiladi: u keyingi kirishda yangisini o'ylaydi
  socket.on('reset_pin', ({ name } = {}, ack = () => {}) => {
    const u = users.get(name);
    if (!me || !ADMINS.includes(me) || !u) return ack({ ok: false, error: "Ruxsat yo'q" });
    delete u.pin;
    u.tokens = [];
    pinFails.delete(name);
    scheduleSave();
    kickDevices(name, name === me ? socket.id : null, 'pin_reset');
    ack({ ok: true });
  });

  // Admin sherikning ilovasini yopadi: hamma ochiq telefonida kalkulyator chiqadi.
  // Hozir ulanmagan telefon keyin ulanganda yopiladi (lockAt, register va lock_check).
  socket.on('lock_user', ({ name } = {}, ack = () => {}) => {
    const u = users.get(name);
    if (!me || !ADMINS.includes(me) || !u || name === me) return ack({ ok: false, error: "Ruxsat yo'q" });
    u.lockAt = Date.now();
    u.lockBy = me;
    scheduleSave();
    const ids = socketsOf(name);
    if (!ids.length) return ack({ ok: true, open: 0, done: 0 });
    const id = crypto.randomBytes(6).toString('hex'), wait = new Set(ids);
    const finish = () => {
      if (!lockAsks.delete(id)) return;
      clearTimeout(timer);
      ack({ ok: true, open: ids.length, done: ids.length - wait.size });
    };
    const timer = setTimeout(finish, LOCK_WAIT_MS);
    lockAsks.set(id, { wait, finish });
    io.to(ids).emit('lock_now', { id });
  });
  socket.on('lock_done', ({ id } = {}, ack = () => {}) => {
    ack({ ok: true });
    const ask = lockAsks.get(id);
    if (ask) { if (ask.wait.delete(socket.id) && !ask.wait.size) ask.finish(); }
    else if (me) emitTo([users.get(me)?.lockBy], 'lock_late', { name: me }); // kechikib yopildi: admin kutib o'tirmagan edi
  });
  // Uxlab qolgan telefon ekranga qaytdi: shu orada yopilganmi
  socket.on('lock_check', ({ openFor } = {}, ack = () => {}) => {
    const lock = !!me && mustLock(users.get(me), openFor);
    if (lock) emitTo([users.get(me).lockBy], 'lock_late', { name: me });
    ack({ lock });
  });
  // Faqat admin: necha daqiqa tegilmasa qulflanadi
  socket.on('set_auto_lock', ({ min } = {}, ack = () => {}) => {
    if (!me || !ADMINS.includes(me)) return ack({ ok: false, error: "Ruxsat yo'q" });
    if (!LOCK_CHOICES.includes(min)) return ack({ ok: false, error: "Noto'g'ri vaqt" });
    conf.lockMin = min;
    scheduleSave();
    emitTo([...devices.keys()], 'auto_lock', { min });
    ack({ ok: true });
  });

  socket.on('open_direct', (to, ack) => {
    if (!me || to === me || !users.has(to)) return ack({ ok: false });
    const id = directId(me, to);
    if (!chats.has(id)) {
      const chat = { id, type: 'direct', name: to, members: new Set([me, to]), messages: [] };
      chats.set(id, chat);
      scheduleSave();
      emitTo([me, to], 'chat_added', summary(chat));
    }
    ack({ ok: true, chat: summary(chats.get(id)) });
  });

  groups.attach(socket, () => me); // guruh yaratish, tahrirlash, a'zolar, adminlar, o'chirish

  // Tarix bo'lib-bo'lib beriladi. So'rov: { chatId, limit } — oxirgilari; before: { id, time } — undan eskilari;
  // from: id — shu xabardan oxirigacha (before gacha); fromTime — shu vaqtdan oxirigacha.
  // after: { id } — undan keyingilari. Javobda more: bundan eskisi ham bor; newer: bundan yangisi ham bor. (Eski ilova nusxasi faqat chat id'sini yuboradi.)
  socket.on('history', async (arg, ack = () => {}) => {
    const q = typeof arg === 'string' ? { chatId: arg, limit: 200 } : arg || {};
    const c = chats.get(q.chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false, messages: [] });
    const h = histOf(c), name = me;
    const older = () => h.more && !(c.messages.length && c.messages[0].time <= clearedAt(c, name));
    const limit = Math.max(1, Math.min(200, Math.round(Number(q.limit)) || 60));
    try {
      let from = typeof q.from === 'string' ? q.from : null;
      if (q.after && typeof q.after === 'object') { // eski joydan pastga surish
        await findMsg(c, q.after.id);
        const list = messagesFor(c, name);
        let i = list.findIndex((m) => m.id === q.after.id) + 1;
        if (!i) { i = list.findIndex((m) => m.time > (Number(q.after.time) || 0)); if (i < 0) i = list.length; }
        const messages = await Promise.all(list.slice(i, i + limit).map((m) => viewOf(c, m)));
        return ack({ ok: true, messages, newer: i + limit < list.length });
      }
      if (from) await findMsg(c, from);
      const fromTime = Number(q.fromTime) || 0;
      if (fromTime && h.more && idAt(fromTime) < h.min) await extendBack(c, { from: idAt(fromTime) });
      let list, start, end;
      for (;;) {
        list = messagesFor(c, name);
        end = list.length;
        if (q.before && typeof q.before === 'object') {
          const i = list.findIndex((m) => m.id === q.before.id);
          end = i >= 0 ? i : list.findIndex((m) => m.time >= (Number(q.before.time) || 0));
          if (end < 0) end = list.length;
        }
        if (from) {
          const i = list.findIndex((m) => m.id === from);
          if (i < 0) { from = null; if (q.before) return ack({ ok: true, messages: [], more: true, missing: true }); continue; }
          start = Math.min(i, end) - 15;
        } else if (fromTime) {
          const i = list.findIndex((m) => m.time >= fromTime);
          start = i < 0 ? end - limit : Math.min(i, end - limit);
        } else start = end - limit;
        if (start >= 0 || !older()) break;
        await extendBack(c);
      }
      const newer = !!from && end - Math.max(0, start) > GAP_MAX;
      if (newer) end = Math.max(0, start) + 2 * limit;
      start = Math.max(0, start, end - 5000);
      const messages = await Promise.all(list.slice(start, end).map((m) => viewOf(c, m)));
      ack({ ok: true, messages, more: start > 0 || !!older(), ...(newer ? { newer } : {}), ...(q.from && !from ? { missing: true } : {}) });
    } catch (err) {
      console.error("Tarixni o'qib bo'lmadi:", err.message);
      ack({ ok: false, messages: [], error: "Eski xabarlarni o'qib bo'lmadi. Qayta urinib ko'ring." });
    }
  });

  // Chatni ro'yxat tepasiga mahkamlash (top) va ovozini o'chirish (mute): faqat o'zim uchun, hamma telefonlarimda
  socket.on('chat_pref', ({ chatId, top, mute } = {}, ack = () => {}) => {
    const u = me && users.get(me);
    const c = chats.get(chatId);
    if (!u || !c || !isMember(c, me)) return ack({ ok: false, error: 'Suhbat topilmadi' });
    const alive = (list) => (list || []).filter((id) => id !== chatId && chats.has(id));
    if (typeof top === 'boolean') {
      const rest = alive(u.tops);
      if (top && rest.length >= MAX_TOPS) return ack({ ok: false, error: `Ko'pi bilan ${MAX_TOPS} ta chatni mahkamlash mumkin` });
      u.tops = top ? [chatId, ...rest] : rest; // oxirgi mahkamlangani eng tepada
    }
    if (typeof mute === 'boolean') u.mutes = mute ? [chatId, ...alive(u.mutes)] : alive(u.mutes);
    scheduleSave();
    const state = { tops: u.tops || [], mutes: u.mutes || [] };
    emitTo([me], 'chat_prefs', state);
    ack({ ok: true, ...state });
  });

  socket.on('send_message', async (m = {}, ack = () => {}) => {
    if (!me || !m) return ack({ ok: false, retry: true });
    const c = chats.get(m.chatId) || ensureChat({ ...m.chat, id: m.chatId }, me);
    if (!c || !isMember(c, me)) return ack({ ok: false, error: 'Suhbat topilmadi' });
    if (!groups.can(c, me, 'send')) return ack({ ok: false, error: groups.ERR.send });
    // Javob yozilayotgan xabar eski bo'lsa, avval bazadan o'qiladi
    const target = typeof m.replyTo === 'string' ? (c.messages.find((x) => x.id === m.replyTo) || await findMsg(c, m.replyTo)) : null;
    // Kutish paytida guruh o'chirilgan yoki yozish taqiqlangan bo'lishi mumkin
    if (chats.get(c.id) !== c || !isMember(c, me) || !groups.can(c, me, 'send')) return ack({ ok: false, error: 'Suhbat topilmadi' });
    // Aloqa uzilib qayta yuborilgan xabar ikki marta chiqmasin
    const cid = typeof m.cid === 'string' && MSG_ID_RE.test(m.cid) ? m.cid : null;
    if (cid && c.messages.some((x) => x.cid === cid && x.from === me)) return ack({ ok: true });
    const content = buildContent(m);
    if (!content) return ack({ ok: false, error: "Noto'g'ri xabar" });

    const msg = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      chatId: c.id,
      from: me,
      time: Date.now(),
      kind: m.kind,
      ...content,
      ...(cid ? { cid } : {}),
      readBy: [], // xabarni o'qiganlar ro'yxati
    };
    // Javob: nusxa olinadi (asl xabar keyin o'chsa ham ko'rinishi uchun)
    if (target) msg.reply = { id: target.id, from: target.from, preview: previewOf(target) };
    // Uzatilgan (forward) xabar: asl muallif ismi saqlanadi
    if (typeof m.fwd === 'string' && m.fwd.trim()) msg.fwd = m.fwd.trim().slice(0, 24);
    c.messages.push(msg);
    trimFile(c);
    scheduleSave();

    const recipients = [...c.members];
    emitTo(recipients, 'message', { chatId: c.id, msg });
    ack({ ok: true });
    for (const n of recipients) if (n !== me) pushTo(n, c);
  });

  // Xabar xotirada yo'q, lekin bazadagi eski qismga tegishli (telefondan so'rash kerak emas)
  const inOlder = (c, id) => { const h = histOf(c); return h.more && id < h.min; };
  // Telefondagi nusxa bilan solishtirish: serverda yo'q xabarlar so'raladi
  socket.on('sync', (data, ack = () => {}) => {
    if (!me) return ack({ ok: false });
    const { chats: list, gone: goneList, hidden } = data || {};
    for (const id of (Array.isArray(goneList) ? goneList : []).slice(0, 2000)) if (MSG_ID_RE.test(id) && !gone.has(id)) gone.set(id, Date.now());
    if (!hiddenIds.has(me)) hiddenIds.set(me, new Set());
    const mine = hiddenIds.get(me);
    for (const id of (Array.isArray(hidden) ? hidden : []).slice(0, 2000)) if (MSG_ID_RE.test(id)) mine.add(id);
    // Boshqa telefon oldinroq qaytarib qo'ygan bo'lsa ham, o'chirilganlari o'chirilganicha qoladi
    for (const c of chats.values()) {
      if (!isMember(c, me)) continue;
      const before = c.messages.length;
      c.messages = c.messages.filter((m) => !(m.from === me && gone.has(m.id)));
      let changed = c.messages.length !== before;
      for (const m of c.messages) if (mine.has(m.id) && visibleTo(m, me)) { m.hiddenFor = [...(m.hiddenFor || []), me]; changed = true; }
      if (changed) { scheduleSave(); refreshChat(c); }
    }
    const want = {}, wantBg = [], wantAva = [], left = [];
    for (const info of (Array.isArray(list) ? list : []).slice(0, 200)) {
      const c = ensureChat(info, me);
      if (!c && info && (goneChats.has(info.id) || chats.has(info.id))) left.push(info.id); // guruh o'chirilgan yoki men unda endi yo'qman
      if (!c) continue;
      const have = new Set(c.messages.map((m) => m.id));
      const ids = (Array.isArray(info.ids) ? info.ids : []).slice(0, SYNC_IDS)
        .filter((id) => MSG_ID_RE.test(id) && !have.has(id) && !gone.has(id) && !inOlder(c, id) && idTime(id) > (c.clearedAll || 0));
      if (ids.length) want[c.id] = ids;
      if (!c.bgv && info.bgv) wantBg.push(c.id);
      if (c.type === 'group' && (Number(info.av) || 0) > (c.av || 0)) wantAva.push(c.id);
    }
    ack({ ok: true, want, wantBg, wantAva, left });
  });
  socket.on('restore_message', ({ chatId, msg } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    const now = Date.now();
    if (!me || !c || !isMember(c, me) || !msg || !MSG_ID_RE.test(msg.id) || gone.has(msg.id) || !validName(msg.from)
      || !c.members.has(msg.from) || !groups.can(c, me, 'send')
      || !(msg.time > now - SYNC_MS && msg.time < now + 60000)
      || msg.time <= (c.clearedAll || 0) || inOlder(c, msg.id)
      || c.messages.some((x) => x.id === msg.id || (msg.cid && x.cid === msg.cid && x.from === msg.from))) return ack({ ok: false });
    const content = buildContent(msg, true);
    if (!content) return ack({ ok: false });
    const names = (v) => (Array.isArray(v) ? [...new Set(v.filter(validName))].slice(0, 50) : []);
    const out = { id: msg.id, chatId: c.id, from: msg.from, time: msg.time, kind: msg.kind, ...content, readBy: names(msg.readBy) };
    if (typeof msg.cid === 'string' && MSG_ID_RE.test(msg.cid)) out.cid = msg.cid;
    if (msg.edited) out.edited = true;
    if (typeof msg.fwd === 'string') out.fwd = msg.fwd.slice(0, 24);
    if (msg.reply && typeof msg.reply === 'object') {
      out.reply = { id: String(msg.reply.id || '').slice(0, 24), from: String(msg.reply.from || '').slice(0, 24), preview: String(msg.reply.preview || '').slice(0, 120) };
    }
    const reactions = {};
    for (const e of REACTIONS) { const n = names(msg.reactions?.[e]); if (n.length) reactions[e] = n; }
    if (Object.keys(reactions).length) out.reactions = reactions;
    const hiddenFor = [...hiddenIds].filter(([, ids]) => ids.has(msg.id)).map(([n]) => n);
    if (hiddenFor.length) out.hiddenFor = hiddenFor;
    const at = c.messages.findIndex((x) => x.time > out.time);
    c.messages.splice(at < 0 ? c.messages.length : at, 0, out);
    trimFile(c);
    scheduleSave();
    refreshChat(c);
    ack({ ok: true });
  });

  // Chatni o'qish: boshqalarning xabarlariga "o'qildi" belgisini qo'yamiz
  socket.on('mark_read', ({ chatId } = {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return;
    const ids = [];
    for (const msg of c.messages) {
      if (msg.from === me) continue;
      if (!Array.isArray(msg.readBy)) msg.readBy = [];
      if (!msg.readBy.includes(me)) {
        msg.readBy.push(me);
        ids.push(msg.id);
      }
    }
    if (ids.length === 0) return;
    scheduleSave();
    const recipients = [...c.members];
    emitTo(recipients, 'messages_read', { chatId: c.id, reader: me, ids });
  });

  socket.on('get_library', (data, ack = () => {}) => ack(me ? allSets() : []));

  // ---- Foydalanuvchi stiker to'plamini yuklashi (bittadan fayl) ----
  socket.on('set_start', (data, ack = () => {}) => {
    const name = String((data || {}).name || '').trim().slice(0, 40);
    if (!me || !name) return ack({ ok: false, error: "To'plam nomi kerak" });
    // replace: shu foydalanuvchining eski to'plami — yangisi to'liq yuklangach, eskisining o'rniga qo'yiladi
    const replace = (data || {}).replace ? String(data.replace) : null;
    if (replace && !userSets.some((s) => s.id === replace && s.owner === me)) return ack({ ok: false, error: "Almashtiriladigan to'plam topilmadi" });
    if (!replace && userSets.length >= MAX_USER_SETS) return ack({ ok: false, error: "To'plamlar soni chegaraga yetdi" });
    dropUpload();
    upload = { dir: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, replace, files: [], bytes: 0, next: 0, reserved: 0 };
    fs.mkdirSync(path.join(LIB_DIR, upload.dir), { recursive: true });
    ack({ ok: true });
  });
  socket.on('set_file', async (data, ack = () => {}) => {
    const { ext, bytes } = data || {};
    if (!upload || !Buffer.isBuffer(bytes) || !Object.hasOwn(SIGNATURES, ext)) return ack({ ok: false });
    if (upload.next >= MAX_SET_STICKERS || bytes.length > MAX_UPLOAD_BYTES
      || userBytes() + upload.bytes + upload.reserved + bytes.length > MAX_USER_BYTES || !SIGNATURES[ext](bytes)) return ack({ ok: false });
    const file = `${String(++upload.next).padStart(3, '0')}.${ext}`; // nomni server beradi
    const up = upload;
    fs.writeFileSync(path.join(LIB_DIR, up.dir, file), bytes);
    // Disk server qayta ishga tushganda o'chadi: nusxa bazaga ham yoziladi
    try { await store.putBlob(`f:${up.dir}/${file}`, ['b64'], bytes.toString('base64')); } catch (err) {
      console.error('Stiker bazaga yozilmadi:', err.message);
      return ack({ ok: false });
    }
    if (upload !== up) return ack({ ok: false });
    upload.files.push(`/lib/${upload.dir}/${file}`);
    upload.bytes += bytes.length;
    ack({ ok: true });
  });
  // Bir nechta faylni bir yo'la qabul qiladi (yuklash tezroq: har fayl uchun alohida kutilmaydi, bazaga bitta so'rov)
  socket.on('set_files', async (data, ack = () => {}) => {
    const list = Array.isArray(data?.files) ? data.files.slice(0, 10) : []; // socket.io bitta xabarda 10 tagacha fayl
    const up = upload;
    if (!up || !list.length) return ack({ ok: false, results: [] });
    const results = list.map(() => false);
    const rows = [];
    for (let i = 0; i < list.length; i++) {
      const { ext, bytes } = list[i] || {};
      if (!Buffer.isBuffer(bytes) || !Object.hasOwn(SIGNATURES, ext) || !SIGNATURES[ext](bytes) || bytes.length > MAX_UPLOAD_BYTES) continue;
      if (up.next >= MAX_SET_STICKERS || userBytes() + up.bytes + up.reserved + bytes.length > MAX_USER_BYTES) continue;
      up.next++;
      up.reserved += bytes.length;
      const file = `${String(up.next).padStart(3, '0')}.${ext}`; // nomni server beradi, tartib saqlanadi
      rows.push({ i, file, bytes });
    }
    try {
      await Promise.all(rows.map((r) => fs.promises.writeFile(path.join(LIB_DIR, up.dir, r.file), r.bytes)));
      // Disk server qayta ishga tushganda o'chadi: nusxa bazaga ham yoziladi
      await store.putBlobs(rows.map((r) => [`f:${up.dir}/${r.file}`, ['b64'], r.bytes.toString('base64')]));
    } catch (err) {
      console.error('Stikerlar saqlanmadi:', err.message);
      for (const r of rows) up.reserved -= r.bytes.length;
      return ack({ ok: false, results });
    }
    for (const r of rows) {
      up.reserved -= r.bytes.length;
      if (upload !== up) continue;
      up.files.push(`/lib/${up.dir}/${r.file}`);
      up.bytes += r.bytes.length;
      results[r.i] = true;
    }
    ack({ ok: upload === up, results });
  });
  // ---- ZIP ni serverga yuborish ----
  socket.on('zip_start', (data, ack = () => {}) => {
    if (!me) return ack({ ok: false, error: 'Avval kiring' });
    const size = Math.floor(Number(data?.size) || 0);
    if (size < (Array.isArray(data?.parts) ? 1 : 22) || size > MAX_ZIP_BYTES) return ack({ ok: false, error: 'ZIP juda katta (300 MB gacha)' });
    const plan = (Array.isArray(data?.plan) ? data.plan : []).slice(0, MAX_USER_SETS).map((g) => ({
      name: String(g?.name || '').trim().slice(0, 40),
      replace: g?.replace && userSets.some((x) => x.id === g.replace && x.owner === me) ? String(g.replace) : null,
      files: (Array.isArray(g?.files) ? g.files : []).filter((n) => Number.isInteger(n) && n >= 0 && n < 100000).slice(0, MAX_SET_STICKERS),
    })).filter((g) => g.name && g.files.length);
    // Yangi telefonlar: faqat kerakli fayllarning siqilgan baytlari (parts), ketma-ket
    let parts = null;
    if (Array.isArray(data?.parts)) {
      if (data.parts.length > MAX_USER_SETS * MAX_SET_STICKERS) return ack({ ok: false, error: "Fayllar juda ko'p" });
      parts = [];
      let o = 0;
      for (const p of data.parts) {
        const m = Number(p?.m), c = Number(p?.c), u = Number(p?.u), x = String(p?.x || '').toLowerCase();
        if (![0, 8].includes(m) || !Number.isInteger(c) || !Number.isInteger(u) || c < 0 || u < 0 || u > MAX_UPLOAD_BYTES || c > MAX_UPLOAD_BYTES * 2 || !ZIP_EXT[x]) return ack({ ok: false, error: "Yuklab bo'lmadi" });
        parts.push({ m, c, u, x, o });
        o += c;
      }
      if (o !== size) return ack({ ok: false, error: "Yuklab bo'lmadi" });
      if (plan.some((g) => g.files.some((n) => n >= parts.length))) return ack({ ok: false, error: "Yuklab bo'lmadi" });
    }
    if (!plan.length) return ack({ ok: false, error: 'Stiker fayli topilmadi' });
    const mine = [...zipJobs.values()].filter((x) => x.owner === me && ['receiving', 'queued', 'working'].includes(x.state));
    for (const x of mine) if (x.state === 'receiving') { zipJobs.delete(x.id); fs.rm(zipFile(x.id), { force: true }, () => {}); } // eski, tugamagan yuborish
    const id = 'z' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
    const j = { id, key: crypto.randomBytes(16).toString('hex'), owner: me, name: String(data?.name || 'ZIP').slice(0, 80), size, received: 0,
      state: 'receiving', plan, files: plan.reduce((n, g) => n + g.files.length, 0), doneFiles: 0, made: 0, replaced: 0,
      skipped: Math.max(0, Math.floor(Number(data?.skipped) || 0)), big: Math.max(0, Math.floor(Number(data?.big) || 0)), at: Date.now() };
    fs.rmSync(zipFile(id), { force: true });
    if (parts) { j.parts = parts; j.got = []; fs.mkdirSync(ZIP_DIR, { recursive: true }); fs.writeFileSync(zipFile(id), ''); }
    zipJobs.set(id, j);
    scheduleSave();
    ack({ ok: true, id, key: j.key });
  });
  socket.on('zip_status', (data, ack = () => {}) => {
    const j = zipJobs.get(String(data?.id || ''));
    ack(j && j.owner === me ? { ok: true, ...zipPublic(j) } : { ok: false });
  });
  // Natijasi hali aytilmagan va davom etayotgan ishlar (ilova qayta ochilganda)
  socket.on('zip_jobs', (data, ack = () => {}) => {
    ack(me ? [...zipJobs.values()].filter((j) => j.owner === me && !j.seen && j.state !== 'receiving').map(zipPublic) : []);
  });
  socket.on('zip_seen', (data, ack = () => {}) => {
    const j = zipJobs.get(String(data?.id || ''));
    if (j && j.owner === me && ['done', 'failed', 'lost'].includes(j.state)) { j.seen = true; scheduleSave(); }
    ack({ ok: true });
  });
  socket.on('set_finish', (data, ack = () => {}) => {
    if (!upload || upload.files.length === 0) {
      dropUpload();
      return ack({ ok: false, error: 'Yaroqli stiker fayli topilmadi' });
    }
    const set = { id: `lib:${upload.dir}`, name: upload.name, owner: me, stickers: [...upload.files].sort(), bytes: upload.bytes, next: upload.next };
    const old = upload.replace && userSets.find((s) => s.id === upload.replace && s.owner === me);
    upload = null;
    if (old) { // eski to'plam o'rnida (ro'yxatdagi joyi saqlanadi), fayllari o'chiriladi
      userSets[userSets.indexOf(old)] = set;
      removeSetFiles(old);
      renameSetInPrefs(old.id, set.id);
    } else userSets.push(set);
    saveUserSets();
    ack({ ok: true, id: set.id, replaced: old ? old.id : null });
  });
  // ---- To'plamni tahrirlash: faqat egasi (nomi, stiker qo'shish, stiker o'chirish) ----
  const mySet = (id) => (me ? userSets.find((s) => s.id === id && s.owner === me) : null);
  socket.on('set_rename', (data, ack = () => {}) => {
    const set = mySet(data?.id);
    if (!set) return ack({ ok: false, error: "To'plam topilmadi yoki sizniki emas" });
    const name = String(data.name || '').trim().slice(0, 40);
    if (!name) return ack({ ok: false, error: "To'plam nomini yozing" });
    if (allSets().some((s) => s !== set && setNameKey(s.name) === setNameKey(name))) return ack({ ok: false, error: "Bunday nomli to'plam bor. Boshqa nom yozing" });
    set.name = name;
    saveUserSets();
    ack({ ok: true, name });
  });
  // Bor to'plamga fayl qo'shadi (bitta xabarda 10 tagacha). more: true — davomi bor, ro'yxat oxirida yangilanadi
  socket.on('set_add', async (data, ack = () => {}) => {
    const set = mySet(data?.id);
    const list = Array.isArray(data?.files) ? data.files.slice(0, 10) : [];
    const results = list.map(() => false);
    if (!set) return ack({ ok: false, results, error: "To'plam topilmadi yoki sizniki emas" });
    const dir = setDir(set);
    // O'chirilgan stikerning raqami qayta berilmaydi: telefonlar faylni saqlab qoladi va eski xabarlar unga qaraydi.
    // Raqami saqlanmagan eski to'plamlarda 120 tagacha bo'lgani uchun 121 dan davom etadi.
    if (!set.next) set.next = Math.max(MAX_SET_STICKERS, ...set.stickers.map(fileNo));
    const rows = [];
    let bytes = 0, error = null;
    list.forEach((f, i) => {
      const { ext, bytes: buf } = f || {};
      if (!Buffer.isBuffer(buf) || !Object.hasOwn(SIGNATURES, ext) || !SIGNATURES[ext](buf) || buf.length > MAX_UPLOAD_BYTES) return;
      if (set.stickers.length + rows.length >= MAX_SET_STICKERS) { error = SET_FULL; return; }
      if (set.next >= 999 || userBytes() + bytes + buf.length > MAX_USER_BYTES) { error = 'Joy tugadi'; return; }
      bytes += buf.length;
      rows.push({ i, file: `${String(++set.next).padStart(3, '0')}.${ext}`, bytes: buf });
    });
    set.bytes = (set.bytes || 0) + bytes; // joy oldindan band qilinadi
    try {
      await fs.promises.mkdir(path.join(LIB_DIR, dir), { recursive: true });
      await Promise.all(rows.map((r) => fs.promises.writeFile(path.join(LIB_DIR, dir, r.file), r.bytes)));
      await store.putBlobs(rows.map((r) => [`f:${dir}/${r.file}`, ['b64'], r.bytes.toString('base64')]));
    } catch (err) {
      console.error("To'plamga stiker qo'shilmadi:", err.message);
      set.bytes -= bytes;
      for (const r of rows) deleteStickerFile(`/lib/${dir}/${r.file}`);
      return ack({ ok: false, results, error: "Saqlab bo'lmadi, qayta urinib ko'ring" });
    }
    const alive = userSets.includes(set); // yozilayotganda to'plam o'chirilgan bo'lishi mumkin
    for (const r of rows) {
      const p = `/lib/${dir}/${r.file}`;
      if (alive && set.stickers.length < MAX_SET_STICKERS) { set.stickers.push(p); results[r.i] = true; }
      else { set.bytes -= r.bytes.length; deleteStickerFile(p); if (alive) error = SET_FULL; }
    }
    if (alive) { set.stickers.sort(); saveUserSets(data.more === true); }
    ack({ ok: alive, results, error });
  });
  // Egasi to'plamdan ayrim stikerlarni o'chiradi; hech narsa qolmasa, to'plam ham o'chadi
  socket.on('set_remove', (data, ack = () => {}) => {
    const { id, stickers } = data || {};
    const set = mySet(id);
    if (!set || !Array.isArray(stickers)) return ack({ ok: false });
    const gone = set.stickers.filter((p) => stickers.includes(p)); // faqat shu to'plam fayllari
    const average = Math.round((set.bytes || 0) / set.stickers.length);
    if (!set.next) set.next = Math.max(MAX_SET_STICKERS, ...set.stickers.map(fileNo));
    for (const p of gone) {
      let size = average; // server qayta ishga tushgan bo'lsa, fayl diskda emas, faqat bazada turadi
      try { size = fs.statSync(path.join(LIB_DIR, setDir(set), path.basename(p))).size; } catch { /* diskda yo'q */ }
      set.bytes = Math.max(0, (set.bytes || 0) - size);
      delete sharedTags[p];
      if (stickerInUse(p)) keptFiles[p] = Date.now(); // chatda yuborilgan: xabarda ko'rinib tursin
      else deleteStickerFile(p);
    }
    set.stickers = set.stickers.filter((p) => !gone.includes(p));
    if (set.stickers.length === 0) userSets = userSets.filter((s) => s !== set);
    saveUserSets();
    ack({ ok: true });
  });
  socket.on('set_delete', (data, ack = () => {}) => {
    const set = userSets.find((s) => s.id === (data || {}).id && s.owner === me);
    if (!me || !set) return ack({ ok: false });
    removeSetFiles(set);
    userSets = userSets.filter((s) => s !== set);
    saveUserSets();
    ack({ ok: true });
  });

  // ---- Stiker to'plamlari ----
  // To'plam serverda bor-yo'qligini tekshiradi (bor bo'lsa qayta yuklanmaydi)
  socket.on('has_pack', (data, ack = () => {}) => {
    const { id, sig } = data || {};
    const p = me && packStore.get(String(id));
    if (!p || p.sig !== sig) return ack({ exists: false });
    p.at = Date.now();
    savePackStore();
    ack({ exists: true });
  });
  socket.on('save_pack', (data, ack = () => {}) => {
    if (!me) return ack({ ok: false });
    const set = cleanSet(data, MAX_SET_STICKERS);
    if (!set) return ack({ ok: false, error: "Noto'g'ri to'plam" });
    const old = packStore.get(set.id);
    if (!old || old.owner === me) { // boshqa odamning to'plamini o'zgartirmaymiz
      dropRec('p:' + set.id);
      packStore.set(set.id, { ...set, owner: me, sig: setSig(set.stickers), at: Date.now() });
      savePackStore();
    }
    ack({ ok: true });
  });
  socket.on('get_pack', async (data, ack = () => {}) => {
    const p = me && packStore.get(String((data || {}).id));
    const full = p && await filled('p:' + p.id, p);
    ack(p ? { ok: true, pack: { id: p.id, name: p.name, stickers: full.stickers } } : { ok: false });
  });

  // ---- Stiker sozlamalarini sinxronlash (sevimlilar, oxirgilar, tartib, emoji) ----
  socket.on('stk_get', (data, ack = () => {}) => {
    if (!me) return ack({ ok: false });
    const st = stickerState.get(me);
    ack({ ok: true, state: st ? { favs: st.favs, recent: st.recent, prefs: st.prefs, tags: st.tags, at: st.at } : null, shared: sharedTags });
  });
  // Qaysi rasmlar serverda yo'q
  socket.on('stk_has', (data, ack = () => {}) => {
    const list = Array.isArray(data?.hashes) ? data.hashes.slice(0, 300) : [];
    ack({ missing: me ? list.filter((h) => typeof h === 'string' && !stickerData.has(h)) : list });
  });
  socket.on('stk_put', (data, ack = () => {}) => {
    const d = data?.data;
    if (!me || typeof d !== 'string' || d.length > MAX_IMAGE_CHARS || !STICKER_RE.test(d)) return ack({ ok: false });
    const h = stickerHash(d);
    if (!stickerData.has(h)) { stickerData.set(h, { h, d, at: Date.now() }); scheduleSave(); }
    ack({ ok: true, h });
  });
  socket.on('stk_data', async (data, ack = () => {}) => {
    const list = Array.isArray(data?.hashes) ? data.hashes.slice(0, 40) : [];
    const out = {};
    if (me) {
      for (const h of list) {
        const e = stickerData.get(h);
        if (!e) continue;
        if (isPlaceholder(e.d)) await hydrate('sd:' + h);
        if (!isPlaceholder(e.d)) out[h] = e.d;
      }
    }
    ack(out);
  });
  socket.on('stk_set', (data, ack = () => {}) => {
    if (!me || !data || typeof data !== 'object') return ack({ ok: false });
    const st = stickerState.get(me) || { favs: [], recent: [], prefs: {}, tags: {} };
    if ('favs' in data) st.favs = cleanIds(data.favs, MAX_FAVS);
    if ('recent' in data) st.recent = cleanIds(data.recent, MAX_RECENT);
    if ('prefs' in data) {
      const p = data.prefs || {};
      st.prefs = {
        hiddenSets: cleanStrList(p.hiddenSets, 300), addedSets: cleanStrList(p.addedSets, 300),
        hiddenStickers: cleanStrList(p.hiddenStickers, 3000).filter((x) => LIB_FILE_RE.test(x)), order: cleanStrList(p.order, 300),
      };
    }
    if ('tags' in data) st.tags = cleanTags(data.tags, (id) => LIB_FILE_RE.test(id) || HASH_RE.test(id));
    st.at = Date.now();
    stickerState.set(me, st);
    scheduleSave();
    for (const sid of socketsOf(me)) if (sid !== socket.id) io.to(sid).emit('stk_changed');
    ack({ ok: true, at: st.at });
  });
  // Hamma uchun emoji: o'z to'plamining egasi, tayyor to'plamlarda esa admin qo'yadi
  socket.on('stk_tag_shared', (data, ack = () => {}) => {
    const id = String(data?.id || '');
    const set = me && allSets().find((x) => x.stickers.includes(id));
    if (!set || !(set.owner ? set.owner === me : ADMINS.includes(me))) return ack({ ok: false, error: "Ruxsat yo'q" });
    const e = cleanEmoji(data.emoji);
    if (e) sharedTags[id] = e; else delete sharedTags[id];
    scheduleSave();
    io.emit('tags_changed', { id, emoji: e });
    ack({ ok: true });
  });

  // Faqat o'zi yozgan matnli xabarni tahrirlash mumkin
  socket.on('edit_message', async ({ chatId, msgId, text } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = await findMsg(c, msgId);
    if (!msg || msg.from !== me || msg.kind !== 'text') {
      return ack({ ok: false, error: "Bu xabarni tahrirlab bo'lmaydi" });
    }
    const newText = String(text || '').trim().slice(0, 4000);
    if (!newText) return ack({ ok: false, error: "Matn bo'sh bo'lmasin" });
    msg.text = newText;
    msg.edited = true;
    // Shu xabarga javoblarda ko'rinadigan nusxani ham yangilaymiz
    for (const x of c.messages) {
      if (x.reply && x.reply.id === msg.id) x.reply.preview = previewOf(msg);
    }
    scheduleSave();
    const recipients = [...c.members];
    emitTo(recipients, 'message_edited', { chatId: c.id, id: msg.id, text: newText });
    if (c.pinned?.id === msg.id) setPinned(c, { ...c.pinned, preview: previewOf(msg) });
    ack({ ok: true });
  });

  // Xabarni chat tepasida mahkamlash (msgId: null — olib tashlash). Guruhda — ruxsati bor a'zolar.
  socket.on('pin_message', async ({ chatId, msgId } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    if (!groups.can(c, me, 'pin')) return ack({ ok: false, error: groups.ERR.admin });
    if (msgId === null) {
      if (!c.pinned) return ack({ ok: true });
      setPinned(c, null, me);
      return ack({ ok: true });
    }
    const msg = await findMsg(c, msgId);
    if (!msg || msg.kind === 'sys' || !visibleTo(msg, me) || msg.time <= clearedAt(c, me)) return ack({ ok: false, error: 'Xabar topilmadi' });
    setPinned(c, { id: msg.id, from: msg.from, kind: msg.kind, preview: previewOf(msg) || '…', time: msg.time, by: me, at: Date.now() }, me);
    ack({ ok: true });
  });

  // Chatni tozalash. forAll — shaxsiy chatda ikkala tomondan ham (xabarlar serverdan o'chadi);
  // aks holda faqat o'zimdan: shu paytgacha bo'lgan xabarlar menga ko'rinmaydi, boshqalarda qoladi.
  socket.on('clear_chat', ({ chatId, forAll } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false, error: 'Suhbat topilmadi' });
    const at = Date.now();
    if (forAll) {
      if (c.type !== 'direct') return ack({ ok: false, error: "Guruhni faqat o'zingiz uchun tozalash mumkin" });
      for (const m of c.messages) if (m.time > at - SYNC_MS) gone.set(m.id, at);
      c.messages = [];
      c.clearedAll = at;
      if (c.pinned) setPinned(c, null);
      emitTo(recipientsOf(c), 'chat_cleared', { chatId: c.id, at, all: true, by: me });
    } else {
      c.cleared = { ...(c.cleared || {}), [me]: at };
      // Hamma a'zo tozalagan xabarlar endi hech kimga kerak emas: serverdan ham o'chiriladi
      const minAt = Math.min(...[...c.members].map((n) => clearedAt(c, n)));
      if (minAt > (c.clearedAll || 0)) {
        const keep = [];
        for (const m of c.messages) {
          if (m.time > minAt || m.id === c.pinned?.id) keep.push(m);
          else if (m.time > at - SYNC_MS) gone.set(m.id, at);
        }
        c.messages = keep;
        c.clearedAll = minAt;
        if (c.type === 'saved' && c.pinned) setPinned(c, null);
      }
      emitTo([me], 'chat_cleared', { chatId: c.id, at, all: false, by: me });
    }
    scheduleSave();
    refreshChat(c);
    ack({ ok: true, at });
    dropCleared(c).catch((err) => console.error("Eski xabarlarni o'chirib bo'lmadi:", err.message)); // 12 soat ichida qayta uriniladi
  });

  // Bildirishnoma: telefon obuna bo'ladi. Faqat taniqli push xizmatlariga yuboriladi.
  socket.on('push_key', (_ = null, ack = () => {}) => ack(me && pushState.pub ? { ok: true, key: pushState.pub } : { ok: false }));
  socket.on('push_sub', ({ sub } = {}, ack = () => {}) => {
    if (!me || !myToken || !pushState.pub) return ack({ ok: false });
    const endpoint = String(sub?.endpoint || '');
    const keys = { p256dh: String(sub?.keys?.p256dh || ''), auth: String(sub?.keys?.auth || '') };
    if (!okPushEndpoint(endpoint) || !/^[A-Za-z0-9_-]{40,120}$/.test(keys.p256dh) || !/^[A-Za-z0-9_-]{10,40}$/.test(keys.auth)) {
      return ack({ ok: false, error: "Bu brauzer bildirishnomasini qo'llab bo'lmadi" });
    }
    if (goneSubs.has(endpoint)) return ack({ ok: false, gone: true });
    // Bitta telefon bitta egaga: boshqa ism bilan kirgan bo'lsa, eskisidan olib tashlanadi
    for (const n of Object.keys(pushState.subs)) dropSub(n, endpoint);
    const list = (pushState.subs[me] || []).filter((s) => s.tok !== myToken).slice(-(MAX_SUBS - 1)); // shu telefonning eski obunasi o'rniga
    list.push({ endpoint, keys, tok: myToken, at: Date.now() });
    pushState.subs[me] = list;
    scheduleSave();
    ack({ ok: true });
  });
  socket.on('push_unsub', ({ endpoint } = {}, ack = () => {}) => {
    if (me && dropSub(me, String(endpoint || ''))) scheduleSave();
    ack({ ok: true });
  });

  // Sinov: bildirishnoma faqat so'ragan telefonning o'ziga boradi. later — ilovani yopishga ulgurish uchun 15 soniyadan keyin
  let testAt = 0, testTimer = null;
  socket.on('push_test', async ({ endpoint, later } = {}, ack = () => {}) => {
    const sub = me && (pushState.subs[me] || []).find((s) => s.endpoint === endpoint && s.tok === myToken);
    if (!sub) return ack({ ok: false, none: true });
    if (Date.now() - testAt < 2000) return ack({ ok: false, error: 'Biroz kuting' });
    testAt = Date.now();
    if (!later) return ack(await sendPush(me, sub, 60));
    const name = me;
    clearTimeout(testTimer);
    testTimer = setTimeout(() => sendPush(name, sub, 600), Number(process.env.PUSH_TEST_MS) || 15000);
    ack({ ok: true });
  });

  // "Yozmoqda..." — chatdagi boshqalarga xabar beriladi (saqlanmaydi)
  socket.on('typing', ({ chatId } = {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return;
    emitTo(recipientsOf(c).filter((n) => n !== me), 'typing', { chatId: c.id, from: me });
  });

  // Xabarni o'chirish: hamma uchun (faqat o'z xabari) yoki faqat o'zim uchun
  // Guruhda admin istalgan xabarni o'chiradi; xizmat yozuvini faqat admin
  const mayRemove = (c, msg) => (c.type === 'group' && groups.isAdmin(c, me)) || (msg.from === me && msg.kind !== 'sys');
  function removeMsg(c, msg, forAll) {
    if (forAll) {
      c.messages = c.messages.filter((x) => x !== msg);
      gone.set(msg.id, Date.now());
      dropRec(`m:${c.id}:${msg.id}`);
      if (c.pinned?.id === msg.id) setPinned(c, null);
      for (const x of c.messages) {
        if (x.reply && x.reply.id === msg.id) x.reply.preview = "🗑 O'chirilgan xabar";
      }
      for (const n of recipientsOf(c)) emitTo([n], 'message_deleted', { chatId: c.id, id: msg.id, forAll: true, last: summaryFor(c, n).last });
    } else {
      msg.hiddenFor = [...new Set([...(msg.hiddenFor || []), me])];
      emitTo([me], 'message_deleted', { chatId: c.id, id: msg.id, last: summaryFor(c, me).last });
    }
    scheduleSave();
  }
  socket.on('delete_message', async ({ chatId, msgId, forAll } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = await findMsg(c, msgId);
    if (!msg) return ack({ ok: false, error: 'Xabar topilmadi' });
    if (forAll && !mayRemove(c, msg)) return ack({ ok: false, error: "Faqat o'z xabaringizni hamma uchun o'chirish mumkin" });
    removeMsg(c, msg, !!forAll);
    ack({ ok: true });
  });
  // Bir nechta tanlangan xabarni birga o'chirish
  socket.on('delete_messages', async ({ chatId, ids, forAll } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me) || !Array.isArray(ids)) return ack({ ok: false });
    const list = [];
    for (const id of [...new Set(ids)].slice(0, 100)) { const m = await findMsg(c, id); if (m) list.push(m); }
    if (forAll && !list.every((m) => mayRemove(c, m))) return ack({ ok: false, error: "Faqat o'z xabarlaringizni hamma uchun o'chirish mumkin" });
    for (const m of list) removeMsg(c, m, !!forAll);
    ack({ ok: true, count: list.length });
  });

  // Reaksiya: har kim bitta reaksiya qo'yadi; o'sha reaksiyani qayta bossa — olib tashlanadi
  socket.on('react', async ({ chatId, msgId, emoji } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = await findMsg(c, msgId);
    if (!msg || msg.kind === 'sys' || !REACTIONS.includes(emoji)) return ack({ ok: false });
    const had = (msg.reactions?.[emoji] || []).includes(me);
    const next = {};
    for (const [e, names] of Object.entries(msg.reactions || {})) {
      const left = names.filter((n) => n !== me);
      if (left.length) next[e] = left;
    }
    if (!had) next[emoji] = [...(next[emoji] || []), me];
    msg.reactions = next;
    scheduleSave();
    emitTo(recipientsOf(c), 'message_reacted', { chatId: c.id, id: msg.id, reactions: next });
    ack({ ok: true });
  });

  // Barcha chatlarim ichidan matnli xabarlarni qidirish
  socket.on('search', async ({ q } = {}, ack = () => {}) => {
    const query = String(q || '').trim().toLowerCase().slice(0, 100);
    if (!me || query.length < 2) return ack({ ok: true, results: [] });
    const results = [];
    for (const c of chats.values()) {
      if (!isMember(c, me)) continue;
      for (const m of messagesFor(c, me)) {
        if (m.kind === 'text' && m.text.toLowerCase().includes(query)) {
          results.push({ chatId: c.id, id: m.id, from: m.from, time: m.time, text: m.text.slice(0, 160) });
        }
      }
    }
    // Xotirada yo'q eski xabarlar bazaning o'zida qidiriladi
    const older = [...chats.values()].filter((c) => isMember(c, me) && histOf(c).more).map((c) => [c.id, histOf(c).min]);
    if (older.length) {
      try {
        const have = new Set(results.map((r) => r.id));
        for (const m of await store.searchOlder(older, query)) {
          const c = chats.get(m.chatId);
          if (c && !have.has(m.id) && m.kind === 'text' && m.time > clearedAt(c, me) && visibleTo(m, me)) {
            results.push({ chatId: c.id, id: m.id, from: m.from, time: m.time, text: m.text.slice(0, 160) });
          }
        }
      } catch (err) { console.error('Eski xabarlardan qidirib bo\'lmadi:', err.message); }
    }
    results.sort((a, b) => b.time - a.time);
    ack({ ok: true, results: results.slice(0, 60) });
  });

  // Fonda turgan eski rasm yangi fon qo'yilganda yo'qolmaydi: yuklangan fon rasmlari ro'yxatiga (c.wp) o'tadi
  async function keepOldPicture(c) {
    if (c.bg?.id !== 'img') return;
    if (hasPlaceholder(c.bg)) await hydrate('c:' + c.id);
    const old = c.bg, image = old?.image;
    if (old?.id !== 'img' || !image) return;
    if (isPlaceholder(image)) throw new Error("rasm bazadan o'qilmadi");
    const id = crypto.randomBytes(6).toString('hex');
    if (store.kind === 'postgres') await store.putBlob(`w:${c.id}:${id}`, ['image'], image);
    if (c.bg !== old || !chats.has(c.id)) { store.delBlobs(`w:${c.id}:${id}`).catch(() => {}); return; } // shu orada boshqasi almashtirgan
    wpImages.set(`${c.id}/${id}`, { chatId: c.id, id, image: store.kind === 'postgres' ? sigOf(image) : image });
    (c.wp ||= []).push({ id, by: me, at: Date.now() });
    c.bg = null;
  }
  // Chat foni: chatdagi hammaga ko'rinadi. Rang, bitta stiker yoki to'plam
  socket.on('set_chat_bg', async ({ chatId, bg, restore } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (restore && c?.bgv) return ack({ ok: true }); // tiklash yangi fonni bosib ketmasin
    if (!me || !c || !isMember(c, me) || !bg || typeof bg !== 'object') return ack({ ok: false });
    if (!CHAT_BGS.includes(bg.id)) return ack({ ok: false, error: bg.id === 'img' || bg.id === 'album' ? NO_PICTURE_BG : undefined });
    const clean = { id: bg.id, dim: Math.max(0, Math.min(85, Math.round(Number(bg.dim) || 0))) };
    if (bg.id === 'stk') { // fon o'rnida stiker (animatsiyali ham): kutubxonadagi manzil yoki kichik stiker fayli
      const s = bg.sticker;
      const ok = typeof s === 'string' && ((LIB_FILE_RE.test(s) && libPaths.has(s)) || (s.length <= MAX_IMAGE_CHARS && STICKER_RE.test(s)));
      if (!ok) return ack({ ok: false, error: "Bu stikerni fon qilib bo'lmaydi" });
      clean.sticker = s;
    }
    if (bg.id === 'stkset') { // tanlangan to'plam stikerlari fonda navbat bilan (har daqiqada) almashadi
      const set = typeof bg.set === 'string' && allSets().find((x) => x.id === bg.set);
      if (!set || !set.stickers.length) return ack({ ok: false, error: "To'plam topilmadi" });
      if (!set.stickers.some((x) => ANIM_RE.test(x))) return ack({ ok: false, error: "Bu to'plamda animatsiyali stiker topilmadi" });
      clean.set = set.id;
    }
    try { await keepOldPicture(c); } catch (err) {
      console.error("Eski fon rasmini olib qo'yib bo'lmadi:", err.message);
      return ack({ ok: false, error: "Fonni saqlab bo'lmadi, qayta urinib ko'ring" });
    }
    if (!chats.has(c.id) || !isMember(c, me)) return ack({ ok: false });
    c.bg = clean;
    c.bgv = Date.now();
    scheduleSave();
    emitTo(recipientsOf(c), 'chat_bg', { chatId: c.id, bg: clean, bgv: c.bgv, by: me, quiet: !!restore });
    ack({ ok: true });
  });
  // Almashinadigan fon rasmlari olib tashlangan. Avval yuklanganlari o'chirilmaydi, yangisi qabul qilinmaydi (eski ilova yuborsa)
  const sendWp = (c) => emitTo(recipientsOf(c), 'chat_wp', { chatId: c.id, wp: c.wp.map((w) => w.id), by: me });
  socket.on('wp_add', (data, ack = () => {}) => ack({ ok: false, error: NO_PICTURE_BG }));
  socket.on('wp_delete', ({ chatId, id } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me) || !(c.wp || []).some((w) => w.id === id)) return ack({ ok: false });
    c.wp = c.wp.filter((w) => w.id !== id);
    wpImages.delete(`${c.id}/${id}`);
    store.delBlobs(`w:${c.id}:${id}`).catch(() => {}); // hali saqlanmagan bo'lsa ham bazada qolib ketmasin
    scheduleSave();
    sendWp(c);
    ack({ ok: true });
  });
  socket.on('get_chat_bg', async ({ chatId } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    if (c.bg && !CHAT_BGS.includes(c.bg.id)) return ack({ ok: true, bg: { id: 'std', dim: 0 }, bgv: c.bgv || 0 }); // eski rasm fon ko'rsatilmaydi
    if (hasPlaceholder(c.bg)) await hydrate('c:' + c.id);
    ack({ ok: true, bg: c.bg || null, bgv: c.bgv || 0 });
  });

  // Profil rasmi (kichik rasm, data URL). null — o'chirish.
  socket.on('set_avatar', ({ image } = {}, ack = () => {}) => {
    const u = me && users.get(me);
    if (!u) return ack({ ok: false });
    if (image !== null && !(typeof image === 'string' && image.length <= MAX_AVATAR_CHARS
      && /^data:image\/(webp|jpeg|png);base64,/.test(image))) return ack({ ok: false, error: "Rasm juda katta yoki noto'g'ri" });
    u.avatar = image;
    u.av = Date.now();
    scheduleSave();
    broadcastUsers();
    ack({ ok: true });
  });

  // ---- Qo'ng'iroq signalizatsiyasi (WebRTC) ----
  // Ilova ekranda turibdimi yoki fonga o'tdimi
  socket.on('presence', ({ active } = {}) => {
    const u = me && users.get(me);
    const mine = devices.get(me);
    if (!u || !mine?.has(socket.id) || mine.get(socket.id) === !!active) return;
    mine.set(socket.id, !!active);
    if (active) for (const s of pushState.subs[me] || []) if (s.tok === myToken) lastPush.delete(s.endpoint); // ilovani ochib ko'rdi: keyingi xabar yana jiringlaydi
    u.lastSeen = Date.now();
    scheduleSave();
    broadcastUsers();
  });
  socket.on('get_ice', async (data, ack = () => {}) => ack(me ? await iceServers() : []));
  socket.on('call_invite', ({ to, video } = {}, ack = () => {}) => {
    if (!me || to === me || !users.has(to)) return ack({ ok: false, error: 'Foydalanuvchi topilmadi' });
    if (!socketsOf(to).length) {
      logCall({ from: me, to, video }, 'missed'); // oflayn bo'lsa ham, kirganda kim qo'ng'iroq qilganini ko'radi
      return ack({ ok: false, error: 'Foydalanuvchi hozir oflayn' });
    }
    const old = inCall.get(me);
    if (old?.lost) { // ilovasi qayta ochilgan: uzilib qolgan eski qo'ng'iroq yangisiga xalaqit bermasin
      emitCall(old.peer, 'call_ended', { from: me, reason: 'lost' });
      endCall(me, old.peer, 'lost');
    }
    if (inCall.has(me) || inCall.has(to)) return ack({ ok: false, error: 'Chiziq band' });
    const call = { from: me, to, video: !!video, at: Date.now() };
    inCall.set(me, { peer: to, sid: socket.id, call });
    inCall.set(to, { peer: me, sid: null, call });
    call.ring = setTimeout(() => {
      if (call.acceptedAt || call.done) return;
      emitCall(me, 'call_ended', { from: to, reason: 'timeout' });
      emitCall(to, 'call_ended', { from: me, reason: 'timeout' });
      endCall(me, to, 'timeout');
    }, RING_MS);
    emitTo([to], 'call_incoming', { from: me, video: !!video });
    ack({ ok: true });
  });
  socket.on('call_accept', ({ to } = {}) => {
    const mine = inCall.get(me);
    if (!me || mine?.peer !== to || mine.sid) return;
    mine.sid = socket.id;
    mine.call.acceptedAt = Date.now();
    clearTimeout(mine.call.ring);
    for (const sid of socketsOf(me)) if (sid !== socket.id) io.to(sid).emit('call_taken'); // boshqa qurilmalar jiringlamasin
    emitCall(to, 'call_accepted', { from: me });
  });
  socket.on('call_reject', ({ to } = {}) => {
    const mine = inCall.get(me);
    if (!me || mine?.peer !== to || mine.sid) return;
    emitCall(to, 'call_rejected', { from: me });
    for (const sid of socketsOf(me)) if (sid !== socket.id) io.to(sid).emit('call_taken');
    endCall(me, to, 'reject');
  });
  // Tarmoq almashganda (Wi-Fi -> mobil) telefon yangi ulanish bilan keladi, eskisi o'lganini esa server bir daqiqagacha
  // bilmaydi. Kaliti (token) bir xil bo'lsa — o'sha telefon. Faqat yangiroq ulanish eskisining o'rnini oladi: o'lik ulanishda
  // qolib ketgan kechikkan so'rov suhbatni tortib olmasin.
  const issued = (sid) => io.sockets.sockets.get(sid)?.handshake.issued || 0;
  const sameDevice = (mine) => mine.lost || mine.sid === socket.id
    || (!!mine.sid && sockTok.get(mine.sid) === myToken && socket.handshake.issued > issued(mine.sid));
  socket.on('call_end', ({ to, ago } = {}) => {
    const mine = inCall.get(me);
    if (!me || mine?.peer !== to || (mine.sid && !sameDevice(mine))) return;
    if (ago >= 0 && mine.call.at > Date.now() - ago) return; // go'shak aloqa yo'q paytda bosilgan, bu esa undan keyingi yangi qo'ng'iroq
    emitCall(to, 'call_ended', { from: me });
    if (!mine.sid) for (const sid of socketsOf(me)) if (sid !== socket.id) io.to(sid).emit('call_taken'); // boshqa qurilmasi jiringlab qolmasin
    endCall(me, to);
  });
  // Qayta ulangan qurilma qo'ng'iroqni davom ettiradi: internet uzilgan, tarmoq almashgan yoki server qayta yongan
  socket.on('call_resume', ({ to, ...info } = {}, ack = () => {}) => {
    if (!me || typeof to !== 'string') return ack({ ok: false });
    const known = inCall.get(me), mine = known || restoreCall(me, to, info);
    if (mine?.peer !== to || !mine.call.acceptedAt || !sameDevice(mine)) return ack({ ok: false });
    if (known && known.call.unsure !== me) known.call.unsure = null; // ikkinchi telefon tasdiqladi
    if (mine.sid !== socket.id || mine.lost) {
      clearTimeout(mine.resume);
      mine.lost = false;
      mine.sid = socket.id;
      emitCall(to, 'call_peer_back', { from: me });
    }
    ack({ ok: true });
  });
  socket.on('call_signal', ({ to, data } = {}) => {
    const mine = inCall.get(me);
    if (me && mine?.peer === to && mine.sid === socket.id) emitCall(to, 'call_signal', { from: me, data });
  });

  socket.on('disconnect', (reason) => {
    dropUpload();
    sockTok.delete(socket.id);
    if (!me) return;
    const u = users.get(me);
    const mine = devices.get(me);
    if (!u || !mine?.has(socket.id)) return;
    const wasOpen = mine.get(socket.id);
    if (wasOpen) u.lastSeen = Date.now();
    mine.delete(socket.id);
    if (!mine.size) devices.delete(me);
    if (wasOpen && reason === 'ping timeout') pushMissed(me, 75000); // jim uzilish 70 soniyagacha bilinmaydi
    scheduleSave();
    const callNow = inCall.get(me);
    if (callNow?.sid === socket.id && callNow.call.acceptedAt) {
      emitCall(callNow.peer, 'call_peer_lost', { from: me });
      holdCall(me, callNow);
    } else if (callNow && !callNow.lost && (callNow.sid === socket.id || (!callNow.sid && !devices.has(me)))) {
      emitCall(callNow.peer, 'call_ended', { from: me });
      endCall(me, callNow.peer);
    }
    broadcastUsers();
  });
});

// Avval ma'lumot yuklanadi, keyin server ulanishlarni qabul qiladi
load().then(() => {
  pruneOldMessages();
  // Ma'lumot to'liq o'qilgandan keyin (mahkamlangan xabarlar ro'yxati kerak)
  setTimeout(pruneOlder, Number(process.env.PRUNE_DELAY_MS) || 60 * 1000).unref();
  setInterval(pruneOlder, 12 * 60 * 60 * 1000).unref();
  server.listen(PORT, () => { upAt = Date.now(); console.log(`Server ishga tushdi: http://localhost:${PORT} (saqlash: ${store.kind === 'postgres' ? (store.count > 1 ? `${store.count} ta baza` : 'baza') : 'fayl'})`); });
}).catch((err) => {
  console.error('Server ishga tushmadi:', err.message);
  process.exit(1);
});
// Render server uxlatish yoki yangilashdan oldin SIGTERM yuboradi: oxirgi o'zgarishlar saqlab qolinadi
let closing = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    await runSave();
    await store.end().catch(() => {});
    process.exit(0);
  });
}
