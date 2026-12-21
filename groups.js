// ---- Guruh boshqaruvi (Telegram'dagi kabi) ----
// Rollar: egasi (c.owner), adminlar (c.admins) va oddiy a'zolar. Hamma tekshiruv shu yerda, serverda:
// telefondagi tugma yashirilgani yetarli emas.
//   egasi  — hammasi: admin tayinlash, egalikni topshirish, guruhni o'chirish
//   admin  — nom/rasm/tavsif, a'zo qo'shish va chiqarish, ruxsatlar, istalgan xabarni o'chirish
//   a'zo   — faqat c.perms da ruxsat berilgan ishlar
const MAX_MEMBERS = 200;
const MAX_NAME = 40;
const MAX_DESC = 255;
const MAX_GONE = 2000;
// history: yangi a'zo o'zi qo'shilguncha yozilgan xabarlarni ko'radimi
const DEFAULT_PERMS = { send: true, add: true, pin: true, info: false, history: false };
const PERM_KEYS = Object.keys(DEFAULT_PERMS);
const ERR = {
  owner: "Buni faqat guruh egasi qila oladi",
  admin: "Buni faqat guruh adminlari qila oladi",
  send: 'Bu guruhda faqat adminlar yozadi',
};

module.exports = ({ chats, users, goneChats, emitTo, scheduleSave, summaryFor, avatarUrl, okAvatar, addMessage, purge }) => {
  const isOwner = (c, name) => c.owner === name;
  const isAdmin = (c, name) => c.members.has(name) && (c.owner === name || (c.admins || []).includes(name));
  const permsOf = (c) => ({ ...DEFAULT_PERMS, ...(c.perms || {}) });
  // Guruh bo'lmagan chatda cheklov yo'q
  const can = (c, name, what) => c.type !== 'group' || isAdmin(c, name) || !!permsOf(c)[what];
  const info = (c) => ({ owner: c.owner || null, admins: c.admins || [], desc: c.desc || '', perms: permsOf(c) });

  // Egasi chiqib ketsa: birinchi tayinlangan admin, admin bo'lmasa eng oldin qo'shilgan a'zo egasi bo'ladi.
  // Bu yangilanishdan oldingi guruhlarda ham shu qoida: a'zolar ro'yxatining boshida guruhni yaratgan odam turadi.
  const nextOwner = (c) => (c.admins || []).find((n) => c.members.has(n)) || [...c.members][0] || null;
  // Guruhda doim bitta egasi bor va adminlar ro'yxatida faqat a'zolar turadi
  function normalize(c) {
    if (c.type !== 'group' || !c.members.size) return false;
    const before = JSON.stringify([c.owner, c.admins]);
    if (!c.owner || !c.members.has(c.owner)) c.owner = nextOwner(c);
    c.admins = [...new Set(c.admins || [])].filter((n) => c.members.has(n) && n !== c.owner);
    return JSON.stringify([c.owner, c.admins]) !== before;
  }

  // Chatdagi xizmat yozuvi ("Ali guruhga qo'shdi: Vali"). Hamma uchun o'qilgan: o'qilmaganlar soniga kirmaydi
  const service = (c, from, act, text) => addMessage(c, { from, kind: 'sys', act, text, readBy: [...c.members] });
  function changed(c) {
    scheduleSave();
    emitTo([...c.members], 'chat_update', { id: c.id, name: c.name, members: [...c.members], ...info(c) });
  }

  function destroy(c, by) {
    const names = [...c.members];
    chats.delete(c.id);
    // Telefonlardagi nusxadan qayta tiklanib qolmasin
    goneChats.set(c.id, { at: Date.now(), clean: false });
    for (const id of goneChats.keys()) { if (goneChats.size <= MAX_GONE) break; if (goneChats.get(id).clean) goneChats.delete(id); }
    scheduleSave();
    emitTo(names, 'chat_removed', { chatId: c.id, name: c.name, reason: 'deleted', by });
    purge(c);
  }
  function dropMember(c, name) {
    c.members.delete(name);
    c.admins = (c.admins || []).filter((n) => n !== name);
    if (c.cleared) delete c.cleared[name];
  }
  const cleanNames = (list) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && users.has(n)))];

  function attach(socket, who) {
    // need: 'owner' | 'admin' | ruxsat nomi (perms) | null
    const on = (ev, need, fn) => socket.on(ev, (data, reply) => {
      const ack = typeof reply === 'function' ? reply : () => {};
      const d = data && typeof data === 'object' ? data : {};
      const me = who();
      const c = me && chats.get(d.chatId);
      if (!c || c.type !== 'group' || !c.members.has(me)) return ack({ ok: false, error: 'Guruh topilmadi' });
      const ok = !need || (need === 'owner' ? isOwner(c, me) : need === 'admin' ? isAdmin(c, me) : can(c, me, need));
      if (!ok) return ack({ ok: false, error: ERR[need] || ERR.admin });
      return ack(fn(c, d, me) || { ok: true });
    });
    const fail = (error) => ({ ok: false, error });

    socket.on('create_group', (data, reply) => {
      const ack = typeof reply === 'function' ? reply : () => {};
      const d = data && typeof data === 'object' ? data : {};
      const me = who();
      if (!me) return ack(fail('Avval kiring'));
      const name = String(d.name || '').trim().slice(0, MAX_NAME);
      if (!name) return ack(fail('Guruh nomi kerak'));
      if (d.image && !okAvatar(d.image)) return ack(fail("Rasm juda katta yoki noto'g'ri"));
      const members = [me, ...cleanNames(d.members).filter((n) => n !== me)].slice(0, MAX_MEMBERS);
      const c = {
        id: 'g:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        type: 'group', name, members: new Set(members), messages: [],
        owner: me, admins: [], desc: String(d.desc || '').trim().slice(0, MAX_DESC), perms: { ...DEFAULT_PERMS },
        ...(d.image ? { avatar: d.image, av: Date.now() } : {}),
      };
      chats.set(c.id, c);
      for (const n of members) emitTo([n], 'chat_added', summaryFor(c, n));
      service(c, me, 'create', `${me} guruhni yaratdi`);
      scheduleSave();
      ack({ ok: true, chat: summaryFor(c, me) });
    });

    on('group_edit', 'info', (c, d, me) => {
      const next = { name: c.name, desc: c.desc || '' };
      if (typeof d.name === 'string') next.name = d.name.trim().slice(0, MAX_NAME);
      if (typeof d.desc === 'string') next.desc = d.desc.trim().slice(0, MAX_DESC);
      if (!next.name) return fail("Guruh nomi bo'sh bo'lmasin");
      const nameNew = next.name !== c.name, descNew = next.desc !== (c.desc || '');
      if (!nameNew && !descNew) return null;
      Object.assign(c, next);
      changed(c);
      if (nameNew) service(c, me, 'name', `${me} guruh nomini o'zgartirdi: «${c.name}»`);
      if (descNew) service(c, me, 'desc', c.desc ? `${me} guruh tavsifini o'zgartirdi` : `${me} guruh tavsifini olib tashladi`);
      return null;
    });

    on('group_perms', 'admin', (c, d) => {
      const p = d.perms && typeof d.perms === 'object' ? d.perms : {};
      const next = permsOf(c);
      for (const k of PERM_KEYS) if (typeof p[k] === 'boolean') next[k] = p[k];
      c.perms = next;
      changed(c);
      return null;
    });

    on('group_add', 'add', (c, d, me) => {
      const fresh = cleanNames(d.members).filter((n) => !c.members.has(n));
      if (!fresh.length) return fail("Qo'shiladigan odam tanlanmadi");
      if (c.members.size + fresh.length > MAX_MEMBERS) return fail(`Guruhda ko'pi bilan ${MAX_MEMBERS} ta a'zo bo'ladi`);
      const at = Date.now() - 1; // qo'shilgani haqidagi yozuvning o'zi ko'rinsin
      const cleared = { ...(c.cleared || {}) };
      for (const n of fresh) {
        c.members.add(n);
        if (permsOf(c).history) delete cleared[n]; else cleared[n] = at;
      }
      c.cleared = cleared;
      changed(c);
      for (const n of fresh) emitTo([n], 'chat_added', summaryFor(c, n));
      service(c, me, 'add', `${me} guruhga qo'shdi: ${fresh.join(', ')}`);
      return { ok: true, added: fresh };
    });

    on('group_remove', 'admin', (c, d, me) => {
      const name = d.name;
      if (typeof name !== 'string' || !c.members.has(name) || name === me) return fail("A'zo topilmadi");
      if (isOwner(c, name)) return fail("Guruh egasini chiqarib bo'lmaydi");
      if (isAdmin(c, name) && !isOwner(c, me)) return fail('Adminni faqat guruh egasi chiqaradi');
      dropMember(c, name);
      emitTo([name], 'chat_removed', { chatId: c.id, name: c.name, reason: 'removed', by: me });
      changed(c);
      service(c, me, 'remove', `${me} guruhdan chiqardi: ${name}`);
      return null;
    });

    on('group_leave', null, (c, d, me) => {
      if (c.members.size === 1) { destroy(c, me); return null; } // oxirgi a'zo: bo'sh guruh qolmasin
      const wasOwner = isOwner(c, me);
      dropMember(c, me);
      if (wasOwner) c.owner = null;
      normalize(c);
      emitTo([me], 'chat_removed', { chatId: c.id, name: c.name, reason: 'left', by: me });
      changed(c);
      service(c, me, 'leave', `${me} guruhdan chiqdi`);
      if (wasOwner) service(c, me, 'owner', `Guruhning yangi egasi: ${c.owner}`);
      return null;
    });

    on('group_admin', 'owner', (c, d, me) => {
      const name = d.name;
      if (typeof name !== 'string' || !c.members.has(name) || isOwner(c, name)) return fail("A'zo topilmadi");
      const had = isAdmin(c, name);
      if (had === !!d.on) return null;
      c.admins = d.on ? [...(c.admins || []), name] : c.admins.filter((n) => n !== name);
      changed(c);
      service(c, me, 'admin', d.on ? `${me} admin qildi: ${name}` : `${me} adminlikdan oldi: ${name}`);
      return null;
    });

    on('group_owner', 'owner', (c, d, me) => {
      const name = d.name;
      if (typeof name !== 'string' || !c.members.has(name) || name === me) return fail("A'zo topilmadi");
      c.owner = name;
      c.admins = [me, ...(c.admins || []).filter((n) => n !== name && n !== me)]; // oldingi egasi admin bo'lib qoladi
      changed(c);
      service(c, me, 'owner', `${me} guruh egaligini topshirdi: ${name}`);
      return null;
    });

    on('group_delete', 'owner', (c, d, me) => { destroy(c, me); return null; });

    // Guruh rasmi. restore — server bazasiz ishlab, rasmni unutganda telefondagi nusxadan qaytarish:
    // faqat hozirgina telefondan tiklangan guruhda (aks holda oddiy a'zo shu yo'l bilan rasmni almashtirib qo'yardi)
    on('set_chat_avatar', null, (c, d, me) => {
      const { image, av, restore } = d;
      if (image !== null && !okAvatar(image)) return fail("Rasm juda katta yoki noto'g'ri");
      if (restore && (c.av || 0) >= (Number(av) || 0)) return null;
      if (restore ? !(Date.now() - (c.restored || 0) < 24 * 3600 * 1000) : !can(c, me, 'info')) return fail(ERR.admin);
      if (!image && !c.avatar) return null;
      c.avatar = image;
      c.av = restore ? Math.min(Number(av) || Date.now(), Date.now()) : Date.now();
      scheduleSave();
      emitTo([...c.members], 'chat_avatar', { chatId: c.id, avatar: avatarUrl(c), av: c.av, by: me, quiet: !!restore });
      if (!restore) service(c, me, 'photo', image ? `${me} guruh rasmini yangiladi` : `${me} guruh rasmini olib tashladi`);
      return null;
    });
  }

  return { attach, can, isAdmin, info, normalize, ERR, MAX_MEMBERS };
};
