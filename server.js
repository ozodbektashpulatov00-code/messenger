const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const APP_PASSWORD = process.env.APP_PASSWORD || ''; // bo'sh bo'lsa parolsiz kiriladi
// "Videolar" bo'limi: havola faqat muhit o'zgaruvchisida turadi (kodda yo'q).
// VIDEO_USERS bo'sh bo'lsa — hammaga, aks holda vergul bilan berilgan ismlarga ko'rinadi.
const VIDEO_URL = /^https:\/\/\S+$/.test(process.env.VIDEO_URL || '') ? process.env.VIDEO_URL : '';
const VIDEO_USERS = (process.env.VIDEO_USERS || '').split(',').map((s) => s.trim()).filter(Boolean);
const videoFor = (name) => (VIDEO_URL && (!VIDEO_USERS.length || VIDEO_USERS.includes(name)) ? VIDEO_URL : null);
// Ilova fayllari o'zgarganini telefon bilishi uchun (eski nusxa saqlanib qolmasin)
const APP_VERSION = crypto.createHash('sha1')
  .update(['index.html', 'calc.js', 'sw.js'].map((f) => fs.readFileSync(path.join(__dirname, 'public', f))).join('\n'))
  .digest('hex').slice(0, 12);
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 12 * 1024 * 1024, // video/ovoz uchun
  pingTimeout: 45000, // sekin internetda katta video yuborilayotganda ulanish uzilmasin
});

app.use(require('compression')()); // HTML/JS 3-4 barobar kichikroq yuklanadi
// sw.js har doim yangisi tekshirilsin (ilova yangilansa, telefondagi nusxa ham yangilanadi)
app.get('/sw.js', (req, res, next) => { res.setHeader('Cache-Control', 'no-cache'); next(); });
app.use(express.static(path.join(__dirname, 'public')));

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
  const m = /^data:(image\/(?:webp|jpeg|png));base64,(.+)$/.exec(data || '');
  if (!m) return res.sendStatus(404);
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.send(Buffer.from(m[2], 'base64'));
}
app.get('/lib/_ava/:name', (req, res) => sendDataUrl(res, users.get(req.params.name)?.avatar));
app.get('/lib/_gava/:id', (req, res) => sendDataUrl(res, chats.get(req.params.id)?.avatar));
app.use('/lib', express.static(LIB_DIR, { maxAge: '30d', setHeaders: (res) => res.setHeader('Cache-Control', 'private, max-age=2592000') }));

const MAX_UPLOAD_BYTES = 1024 * 1024;       // bitta stiker
const MAX_USER_BYTES = 300 * 1024 * 1024;   // barcha yuklangan to'plamlar
const MAX_USER_SETS = 100;
// Fayl turi ichidagi bayt belgisi bo'yicha tekshiriladi
const SIGNATURES = {
  tgs: (b) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b,
  webm: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3,
  webp: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  png: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47,
};
const userBytes = () => userSets.reduce((n, s) => n + (s.bytes || 0), 0);
function saveUserSets() {
  fs.mkdirSync(LIB_DIR, { recursive: true });
  fs.writeFileSync(USER_SETS_FILE, JSON.stringify(userSets));
  refreshLibPaths();
  io.emit('library_changed');
}

const users = new Map();    // name -> { name, lastSeen, avatar }
const devices = new Map();  // name -> Map(socketId -> ekranda turibdimi); bir ism bir nechta qurilmada ochiq bo'lishi mumkin
const chats = new Map();    // chatId -> { id, type, name, members:Set, messages:[] }
const inCall = new Map();   // name -> { peer, sid }; sid — qo'ng'iroqdagi qurilma (javob berilguncha null)

const gone = new Map();     // hamma uchun o'chirilgan xabar id -> vaqt (tiklanib qolmasin)

const GENERAL_ID = 'general';
const MAX_MESSAGES = 1000;
const MAX_IMAGE_CHARS = 700000;
const MAX_PHOTO_CHARS = 3000000;
const MAX_PACK_STICKERS = 120;
const MAX_PACK_CHARS = 9000000;
// Stiker turlari: rasm, animatsiyali (.tgs) va video (.webm)
const STICKER_RE = /^data:(image\/(png|webp|gif|jpeg)|application\/x-tgsticker|video\/webm);base64,/;
const MAX_SET_STICKERS = 120; // bitta to'plamda (Telegram'dagi kabi)

// Stiker to'plamlari: stikerni bosganda butun to'plam ko'rinishi uchun (24 soat saqlanadi)
const PACKS_FILE = DATA_FILE.replace(/\.json$/, '') + '-packs.json';
const packStore = new Map(); // id -> { id, name, stickers, owner, sig, at }
try {
  for (const p of JSON.parse(fs.readFileSync(PACKS_FILE, 'utf8'))) packStore.set(p.id, p);
} catch { /* fayl yo'q bo'lsa — bo'sh */ }
let packTimer = null;
function savePackStore() {
  clearTimeout(packTimer);
  packTimer = setTimeout(() => {
    fs.writeFile(PACKS_FILE, JSON.stringify([...packStore.values()]), (err) => err && console.error('Saqlashda xato:', err));
  }, 500);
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

// ---- Saqlash: data.json (server qayta ishga tushsa ham chatlar qoladi) ----
function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const c of raw.chats || []) chats.set(c.id, { ...c, members: new Set(c.members || []) });
    for (const u of raw.users || []) users.set(u.name, { name: u.name, lastSeen: u.lastSeen, avatar: u.avatar || null, av: u.av || 1 });
    // Eski ma'lumotda vaqt yo'q: oxirgi xabar vaqti olinadi
    for (const c of chats.values()) for (const m of c.messages) {
      const u = users.get(m.from) || { name: m.from, lastSeen: 0 };
      u.lastSeen = Math.max(u.lastSeen || 0, m.time);
      users.set(m.from, u);
    }
  } catch { /* fayl yo'q bo'lsa — yangi boshlanadi */ }
  if (!chats.has(GENERAL_ID)) {
    chats.set(GENERAL_ID, { id: GENERAL_ID, type: 'group', name: 'Umumiy', members: new Set(), messages: [] });
  }
}
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = { chats: [...chats.values()].map((c) => ({ ...c, members: [...c.members] })),
      users: [...users.values()].map(({ name, lastSeen, avatar, av }) => ({ name, lastSeen, avatar: avatar || null, av: av || 1 })) };
    fs.writeFile(DATA_FILE, JSON.stringify(out), (err) => err && console.error('Saqlashda xato:', err));
  }, 500);
}
load();

// ---- 24 soatdan eski xabarlarni avtomatik o'chirish (chatlarning o'zi qoladi) ----
const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
function pruneOldMessages() {
  const cutoff = Date.now() - MESSAGE_TTL_MS;
  let changed = false;
  for (const c of chats.values()) {
    const kept = c.messages.filter((m) => m.time >= cutoff);
    if (kept.length !== c.messages.length) {
      c.messages = kept;
      changed = true;
    }
  }
  if (changed) scheduleSave();
  for (const [id, at] of gone) if (at < cutoff) gone.delete(id);
  let packsChanged = false;
  for (const [id, p] of packStore) {
    if (p.at < cutoff) {
      packStore.delete(id);
      packsChanged = true;
    }
  }
  if (packsChanged) savePackStore();
}
pruneOldMessages();
setInterval(pruneOldMessages, 10 * 60 * 1000).unref();

const directId = (a, b) => 'd:' + [a, b].sort().join('|');
const isMember = (c, name) => c.id === GENERAL_ID || c.members.has(name);
const avaUrl = (u) => (u?.avatar ? `/lib/_ava/${encodeURIComponent(u.name)}?v=${u.av || 1}` : null);
const groupAvaUrl = (c) => (c.avatar ? `/lib/_gava/${encodeURIComponent(c.id)}?v=${c.av || 1}` : null);
const summary = (c) => ({ id: c.id, type: c.type, name: c.name, members: c.id === GENERAL_ID ? [] : [...c.members], bgv: c.bgv || 0,
  avatar: groupAvaUrl(c), av: c.av || 0 });
// Ro'yxat uchun: oxirgi xabar va shu odam o'qimagan xabarlar soni
// "Faqat o'zim uchun" o'chirilgan xabarlar shu odamga ko'rinmaydi
const visibleTo = (m, name) => !(m.hiddenFor || []).includes(name);
const messagesFor = (c, name) => c.messages.filter((m) => visibleTo(m, name));
const summaryFor = (c, name) => {
  const list = messagesFor(c, name);
  const last = list[list.length - 1];
  return {
    ...summary(c),
    last: last ? { from: last.from, preview: previewOf(last), time: last.time } : null,
    unread: list.filter((m) => m.from !== name && !(m.readBy || []).includes(name)).length,
  };
};
const publicUsers = () => [...users.values()].map((u) => ({
  name: u.name, online: [...(devices.get(u.name)?.values() || [])].some(Boolean), lastSeen: u.lastSeen || null, avatar: avaUrl(u),
}));
const recipientsOf = (c) => (c.id === GENERAL_ID ? [...users.keys()] : [...c.members]);
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🙏'];
const MAX_AVATAR_CHARS = 200000;
const CHAT_BGS = ['std', 'tong', 'oqshom', 'bog', 'img'];
const MAX_BG_CHARS = 3000000;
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

// ---- Server qayta ishga tushganda suhbatlarni tiklash ----
// Bepul xostingda disk o'chib ketadi, shuning uchun telefonlar oxirgi 24 soatlik nusxani saqlab,
// qayta ulanganda serverda yo'q xabarlarni qaytaradi.
const hiddenIds = new Map(); // ism -> Set(faqat o'zidan o'chirgan xabarlar)
const MSG_ID_RE = /^[a-z0-9]{6,24}$/;
const validName = (n) => typeof n === 'string' && n.trim() === n && n.length >= 2 && n.length <= 24;
function ensureChat(info, me) {
  if (!info || typeof info.id !== 'string') return null;
  const old = chats.get(info.id);
  if (old) return isMember(old, me) ? old : null;
  const members = Array.isArray(info.members) ? [...new Set(info.members)].slice(0, 50) : [];
  if (!members.includes(me) || !members.every(validName)) return null;
  const direct = info.type === 'direct' && members.length === 2 && directId(...members) === info.id;
  const name = String(info.name || '').trim().slice(0, 40);
  if (!direct && !(info.type === 'group' && /^g:[a-z0-9]{6,24}$/.test(info.id) && name)) return null;
  for (const n of members) if (!users.has(n)) users.set(n, { name: n, lastSeen: null, avatar: null });
  const chat = { id: info.id, type: direct ? 'direct' : 'group', name: direct ? members.find((n) => n !== me) : name, members: new Set(members), messages: [] };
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
const RING_MS = 45000;   // javob berilmasa, qo'ng'iroq shuncha vaqtdan keyin tugaydi
const RESUME_MS = 15000; // internet uzilib qolsa, qo'ng'iroq darhol uzilmaydi: shuncha kutiladi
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
  if (c.messages.length > MAX_MESSAGES) c.messages.shift();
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
  logCall(call, call.acceptedAt ? 'done' : reason === 'reject' ? 'rejected' : 'missed');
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
        const fromLibrary = libPaths.has(m.image);
        if (!fromLibrary && (!STICKER_RE.test(m.image) || m.image.length > MAX_IMAGE_CHARS)) return null;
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

io.on('connection', (socket) => {
  let me = null;
  let wrongTries = 0;
  let upload = null; // yuklanayotgan stiker to'plami
  const dropUpload = () => {
    if (upload) fs.rmSync(path.join(LIB_DIR, upload.dir), { recursive: true, force: true });
    upload = null;
  };

  socket.on('register', async (data, ack = () => {}) => {
    const { name: rawName, password } = data && typeof data === 'object' ? data : { name: data };
    const name = String(rawName || '').trim().slice(0, 24).trim();
    if (name.length < 2) return ack({ ok: false, error: "Ism kamida 2 harf bo'lsin" });
    if (!passwordOk(password)) {
      wrongTries++;
      await new Promise((r) => setTimeout(r, password ? 1000 : 0)); // terib topishni sekinlashtiradi
      ack({ ok: false, needPassword: true, error: password ? "Parol noto'g'ri" : 'Suhbat parolini kiriting' });
      if (wrongTries >= 8) socket.disconnect(true);
      return;
    }
    // Qayta ulanish (server qayta ishga tushishi, internet uzilishi) uchun ismni qayta olishga ruxsat beramiz.
    // Suhbat paroli umumiy, shuning uchun ism egaligi alohida tekshirilmaydi.
    if (me && me !== name) devices.get(me)?.delete(socket.id);
    users.set(name, { ...users.get(name), name, lastSeen: Date.now(), avatar: users.get(name)?.avatar || null });
    if (!devices.has(name)) devices.set(name, new Map());
    devices.get(name).set(socket.id, true);
    scheduleSave();
    me = name;
    broadcastUsers();
    ack({
      ok: true,
      name,
      chats: [...chats.values()].filter((c) => isMember(c, name)).map((c) => summaryFor(c, name)),
      users: publicUsers(),
      fileKey: FILE_KEY,
      videoUrl: videoFor(name),
      appVersion: APP_VERSION,
    });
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

  socket.on('create_group', ({ name, members } = {}, ack) => {
    if (!me) return ack({ ok: false });
    const title = String(name || '').trim().slice(0, 40);
    if (!title) return ack({ ok: false, error: 'Guruh nomi kerak' });
    const set = new Set([me, ...(Array.isArray(members) ? members : []).filter((m) => users.has(m))]);
    const id = 'g:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const chat = { id, type: 'group', name: title, members: set, messages: [] };
    chats.set(id, chat);
    scheduleSave();
    emitTo([...set], 'chat_added', summary(chat));
    ack({ ok: true, chat: summary(chat) });
  });

  socket.on('history', (chatId, ack) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false, messages: [] });
    pruneOldMessages();
    ack({ ok: true, messages: messagesFor(c, me) });
  });

  socket.on('send_message', (m = {}, ack = () => {}) => {
    if (!me || !m) return ack({ ok: false, retry: true });
    const c = chats.get(m.chatId) || ensureChat({ ...m.chat, id: m.chatId }, me);
    if (!c || !isMember(c, me)) return ack({ ok: false, error: 'Suhbat topilmadi' });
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
    if (typeof m.replyTo === 'string') {
      const target = c.messages.find((x) => x.id === m.replyTo);
      if (target) msg.reply = { id: target.id, from: target.from, preview: previewOf(target) };
    }
    // Uzatilgan (forward) xabar: asl muallif ismi saqlanadi
    if (typeof m.fwd === 'string' && m.fwd.trim()) msg.fwd = m.fwd.trim().slice(0, 24);
    c.messages.push(msg);
    if (c.messages.length > MAX_MESSAGES) c.messages.shift();
    scheduleSave();

    const recipients = c.id === GENERAL_ID ? [...users.keys()] : [...c.members];
    emitTo(recipients, 'message', { chatId: c.id, msg });
    ack({ ok: true });
  });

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
    const want = {}, wantBg = [], wantAva = [];
    for (const info of (Array.isArray(list) ? list : []).slice(0, 200)) {
      const c = ensureChat(info, me);
      if (!c) continue;
      const have = new Set(c.messages.map((m) => m.id));
      const ids = (Array.isArray(info.ids) ? info.ids : []).slice(0, MAX_MESSAGES)
        .filter((id) => MSG_ID_RE.test(id) && !have.has(id) && !gone.has(id));
      if (ids.length) want[c.id] = ids;
      if (!c.bgv && info.bgv) wantBg.push(c.id);
      if (c.type === 'group' && (Number(info.av) || 0) > (c.av || 0)) wantAva.push(c.id);
    }
    ack({ ok: true, want, wantBg, wantAva });
  });
  socket.on('restore_message', ({ chatId, msg } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    const now = Date.now();
    if (!me || !c || !isMember(c, me) || !msg || !MSG_ID_RE.test(msg.id) || gone.has(msg.id) || !validName(msg.from)
      || (c.id !== GENERAL_ID && !c.members.has(msg.from))
      || !(msg.time > now - MESSAGE_TTL_MS && msg.time < now + 60000)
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
    if (c.messages.length > MAX_MESSAGES) c.messages.shift();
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
    const recipients = c.id === GENERAL_ID ? [...users.keys()] : [...c.members];
    emitTo(recipients, 'messages_read', { chatId: c.id, reader: me, ids });
  });

  socket.on('get_library', (data, ack = () => {}) => ack(me ? allSets() : []));

  // ---- Foydalanuvchi stiker to'plamini yuklashi (bittadan fayl) ----
  socket.on('set_start', (data, ack = () => {}) => {
    const name = String((data || {}).name || '').trim().slice(0, 40);
    if (!me || !name) return ack({ ok: false, error: "To'plam nomi kerak" });
    if (userSets.length >= MAX_USER_SETS) return ack({ ok: false, error: "To'plamlar soni chegaraga yetdi" });
    dropUpload();
    upload = { dir: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, files: [], bytes: 0 };
    fs.mkdirSync(path.join(LIB_DIR, upload.dir), { recursive: true });
    ack({ ok: true });
  });
  socket.on('set_file', (data, ack = () => {}) => {
    const { ext, bytes } = data || {};
    if (!upload || !Buffer.isBuffer(bytes) || !Object.hasOwn(SIGNATURES, ext)) return ack({ ok: false });
    if (upload.files.length >= MAX_SET_STICKERS || bytes.length > MAX_UPLOAD_BYTES
      || userBytes() + upload.bytes + bytes.length > MAX_USER_BYTES || !SIGNATURES[ext](bytes)) return ack({ ok: false });
    const file = `${String(upload.files.length + 1).padStart(3, '0')}.${ext}`; // nomni server beradi
    fs.writeFileSync(path.join(LIB_DIR, upload.dir, file), bytes);
    upload.files.push(`/lib/${upload.dir}/${file}`);
    upload.bytes += bytes.length;
    ack({ ok: true });
  });
  socket.on('set_finish', (data, ack = () => {}) => {
    if (!upload || upload.files.length === 0) {
      dropUpload();
      return ack({ ok: false, error: 'Yaroqli stiker fayli topilmadi' });
    }
    const set = { id: `lib:${upload.dir}`, name: upload.name, owner: me, stickers: upload.files, bytes: upload.bytes };
    userSets.push(set);
    upload = null;
    saveUserSets();
    ack({ ok: true, id: set.id });
  });
  // Egasi to'plamdan ayrim stikerlarni o'chiradi; hech narsa qolmasa, to'plam ham o'chadi
  socket.on('set_remove', (data, ack = () => {}) => {
    const { id, stickers } = data || {};
    const set = userSets.find((s) => s.id === id && s.owner === me);
    if (!me || !set || !Array.isArray(stickers)) return ack({ ok: false });
    const gone = set.stickers.filter((p) => stickers.includes(p)); // faqat shu to'plam fayllari
    for (const p of gone) {
      const file = path.join(LIB_DIR, set.id.slice(4), path.basename(p));
      try { set.bytes -= fs.statSync(file).size; } catch { /* fayl allaqachon yo'q */ }
      fs.rmSync(file, { force: true });
    }
    set.stickers = set.stickers.filter((p) => !gone.includes(p));
    if (set.stickers.length === 0) {
      fs.rmSync(path.join(LIB_DIR, set.id.slice(4)), { recursive: true, force: true });
      userSets = userSets.filter((s) => s !== set);
    }
    saveUserSets();
    ack({ ok: true });
  });
  socket.on('set_delete', (data, ack = () => {}) => {
    const set = userSets.find((s) => s.id === (data || {}).id && s.owner === me);
    if (!me || !set) return ack({ ok: false });
    fs.rmSync(path.join(LIB_DIR, set.id.slice(4)), { recursive: true, force: true });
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
      packStore.set(set.id, { ...set, owner: me, sig: setSig(set.stickers), at: Date.now() });
      savePackStore();
    }
    ack({ ok: true });
  });
  socket.on('get_pack', (data, ack = () => {}) => {
    const p = me && packStore.get(String((data || {}).id));
    ack(p ? { ok: true, pack: { id: p.id, name: p.name, stickers: p.stickers } } : { ok: false });
  });

  // Faqat o'zi yozgan matnli xabarni tahrirlash mumkin
  socket.on('edit_message', ({ chatId, msgId, text } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = c.messages.find((x) => x.id === msgId);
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
    const recipients = c.id === GENERAL_ID ? [...users.keys()] : [...c.members];
    emitTo(recipients, 'message_edited', { chatId: c.id, id: msg.id, text: newText });
    ack({ ok: true });
  });

  // "Yozmoqda..." — chatdagi boshqalarga xabar beriladi (saqlanmaydi)
  socket.on('typing', ({ chatId } = {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return;
    emitTo(recipientsOf(c).filter((n) => n !== me), 'typing', { chatId: c.id, from: me });
  });

  // Xabarni o'chirish: hamma uchun (faqat o'z xabari) yoki faqat o'zim uchun
  socket.on('delete_message', ({ chatId, msgId, forAll } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = c.messages.find((x) => x.id === msgId);
    if (!msg) return ack({ ok: false, error: 'Xabar topilmadi' });
    if (forAll) {
      if (msg.from !== me) return ack({ ok: false, error: "Faqat o'z xabaringizni hamma uchun o'chirish mumkin" });
      c.messages = c.messages.filter((x) => x !== msg);
      gone.set(msg.id, Date.now());
      for (const x of c.messages) {
        if (x.reply && x.reply.id === msg.id) x.reply.preview = "🗑 O'chirilgan xabar";
      }
      emitTo(recipientsOf(c), 'message_deleted', { chatId: c.id, id: msg.id, forAll: true });
    } else {
      msg.hiddenFor = [...new Set([...(msg.hiddenFor || []), me])];
      emitTo([me], 'message_deleted', { chatId: c.id, id: msg.id });
    }
    scheduleSave();
    ack({ ok: true });
  });

  // Reaksiya: har kim bitta reaksiya qo'yadi; o'sha reaksiyani qayta bossa — olib tashlanadi
  socket.on('react', ({ chatId, msgId, emoji } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
    const msg = c.messages.find((x) => x.id === msgId);
    if (!msg || !REACTIONS.includes(emoji)) return ack({ ok: false });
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
  socket.on('search', ({ q } = {}, ack = () => {}) => {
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
    results.sort((a, b) => b.time - a.time);
    ack({ ok: true, results: results.slice(0, 60) });
  });

  // Chat foni: chatdagi hammaga ko'rinadi. Rasm bo'lsa data URL (1600px gacha).
  socket.on('set_chat_bg', ({ chatId, bg, restore } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (restore && c?.bgv) return ack({ ok: true }); // tiklash yangi fonni bosib ketmasin
    if (!me || !c || !isMember(c, me) || !bg || typeof bg !== 'object') return ack({ ok: false });
    if (!CHAT_BGS.includes(bg.id)) return ack({ ok: false });
    const clean = { id: bg.id, dim: Math.max(0, Math.min(85, Math.round(Number(bg.dim) || 0))) };
    if (bg.id === 'img') {
      if (!(typeof bg.image === 'string' && bg.image.length <= MAX_BG_CHARS
        && /^data:image\/(webp|jpeg|png);base64,/.test(bg.image))) return ack({ ok: false, error: "Rasm juda katta yoki noto'g'ri" });
      clean.image = bg.image;
    }
    c.bg = clean;
    c.bgv = Date.now();
    scheduleSave();
    emitTo(recipientsOf(c), 'chat_bg', { chatId: c.id, bg: clean, bgv: c.bgv, by: me, quiet: !!restore });
    ack({ ok: true });
  });
  socket.on('get_chat_bg', ({ chatId } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || !isMember(c, me)) return ack({ ok: false });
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

  // Guruh rasmi: guruh a'zolaridan istalgani qo'yadi yoki olib tashlaydi.
  // restore — server qayta ishga tushib rasm yo'qolganda telefondagi nusxadan qaytarish (yangisini bosib ketmaydi)
  socket.on('set_chat_avatar', ({ chatId, image, av, restore } = {}, ack = () => {}) => {
    const c = chats.get(chatId);
    if (!me || !c || c.type !== 'group' || !isMember(c, me)) return ack({ ok: false });
    if (image !== null && !(typeof image === 'string' && image.length <= MAX_AVATAR_CHARS
      && /^data:image\/(webp|jpeg|png);base64,/.test(image))) return ack({ ok: false, error: "Rasm juda katta yoki noto'g'ri" });
    if (restore && (c.av || 0) >= (Number(av) || 0)) return ack({ ok: true });
    c.avatar = image;
    c.av = restore ? Math.min(Number(av) || Date.now(), Date.now()) : Date.now();
    scheduleSave();
    emitTo(recipientsOf(c), 'chat_avatar', { chatId: c.id, avatar: groupAvaUrl(c), av: c.av, by: me, quiet: !!restore });
    ack({ ok: true });
  });

  // ---- Qo'ng'iroq signalizatsiyasi (WebRTC) ----
  // Ilova ekranda turibdimi yoki fonga o'tdimi
  socket.on('presence', ({ active } = {}) => {
    const u = me && users.get(me);
    const mine = devices.get(me);
    if (!u || !mine?.has(socket.id) || mine.get(socket.id) === !!active) return;
    mine.set(socket.id, !!active);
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
  socket.on('call_end', ({ to } = {}) => {
    const mine = inCall.get(me);
    if (!me || mine?.peer !== to || (mine.sid && mine.sid !== socket.id && !mine.lost)) return;
    emitCall(to, 'call_ended', { from: me });
    endCall(me, to);
  });
  // Internet uzilib, qayta ulangan qurilma qo'ng'iroqni davom ettiradi
  socket.on('call_resume', ({ to } = {}, ack = () => {}) => {
    const mine = inCall.get(me);
    if (!me || mine?.peer !== to || !mine.lost) return ack({ ok: false });
    clearTimeout(mine.resume);
    mine.lost = false;
    mine.sid = socket.id;
    emitCall(to, 'call_peer_back', { from: me });
    ack({ ok: true });
  });
  socket.on('call_signal', ({ to, data } = {}) => {
    const mine = inCall.get(me);
    if (me && mine?.peer === to && mine.sid === socket.id) emitCall(to, 'call_signal', { from: me, data });
  });

  socket.on('disconnect', () => {
    dropUpload();
    if (!me) return;
    const u = users.get(me);
    const mine = devices.get(me);
    if (!u || !mine?.has(socket.id)) return;
    if (mine.get(socket.id)) u.lastSeen = Date.now();
    mine.delete(socket.id);
    if (!mine.size) devices.delete(me);
    scheduleSave();
    const callNow = inCall.get(me);
    if (callNow?.sid === socket.id && callNow.call.acceptedAt) {
      // Gaplashayotgan qurilma uzildi: biroz kutamiz, internet qaytsa qo'ng'iroq davom etadi
      callNow.lost = true;
      emitCall(callNow.peer, 'call_peer_lost', { from: me });
      const peer = callNow.peer;
      callNow.resume = setTimeout(() => {
        if (inCall.get(me) !== callNow) return;
        emitCall(peer, 'call_ended', { from: me, reason: 'lost' });
        endCall(me, peer, 'lost');
      }, RESUME_MS);
    } else if (callNow && (callNow.sid === socket.id || (!callNow.sid && !devices.has(me)))) {
      emitCall(callNow.peer, 'call_ended', { from: me });
      endCall(me, callNow.peer);
    }
    broadcastUsers();
  });
});

server.listen(PORT, () => console.log(`Server ishga tushdi: http://localhost:${PORT}`));
