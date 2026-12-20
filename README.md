# Messenger — loyiha tavsifi

O'z dizayniga ega suhbat **veb-ilovasi** (telefonda bosh ekranga qo'shsa bo'ladi): kichik guruh yoki ikki kishi uchun. Interfeys o'zbek tilida.

## Texnologiyalar
- **Server:** Node.js (v26 da sinovdan o'tgan, 18+ ishlashi kerak), Express, Socket.IO. Bitta fayl: `server.js`.
- **Klient:** bitta fayl `public/index.html` (HTML + CSS + oddiy JavaScript, framework yo'q).
- **Qo'ng'iroq:** WebRTC, STUN `stun.l.google.com:19302` (TURN yo'q).
- **Animatsiyali stikerlar:** `.tgs` (gzip + Lottie JSON), `public/vendor/lottie_light.min.js`.
- **Saqlash:** `data.json` (chat va xabarlar, 24 soatdan keyin o'chadi), `data-packs.json` (yuborilgan stiker to'plamlari, 24 soat). Brauzerda IndexedDB (`messenger-store`: `mystickers`, `packs`, `installedPacks`), ism `localStorage`da.

## Ishga tushirish
```
npm install
npm start            # http://localhost:3000  (PORT va DATA_FILE muhit o'zgaruvchilari bor)
```
Internetdan ochish (HTTPS kerak, aks holda mikrofon/kamera ishlamaydi):
```
cloudflared tunnel --url http://localhost:3000
```
Bu bepul tunnel manzili har safar o'zgaradi. Doimiy manzil uchun xosting (Render, Railway va h.k.) kerak.

## Funksiyalar
- Ism bilan kirish, onlayn/oflayn holati
- Shaxsiy chat, guruh, "Umumiy" chat
- Matn (ko'p qatorli: Shift+Enter), javob (reply), tahrirlash, o'qildi belgisi (✓ / ✓✓)
- Emoji; stikerlar: rasm, animatsiyali `.tgs`, video `.webm`; tayyor to'plamlar; o'z guruhlarim; stikerni bosganda to'plam ochiladi
- Ovozli xabar, dumaloq video xabar, galereyadan rasm va video (video 480px gacha kichraytiriladi, 60 soniya)
- Ovozli va video qo'ng'iroq (faqat shaxsiy chatda). 45 soniyada javob bo'lmasa tugaydi; gaplashayotganda internet uzilsa, 15 soniya kutadi va ulanish qaytsa davom etadi; kamera ochilmasa ovozli davom etadi; telefon ovozni o'zi yoqmasa "🔊 Ovozni yoqish" tugmasi chiqadi; 40 soniyada ulanmasa sababi aytiladi
- Qo'ng'iroq tarixi chatda: "📞 Chiquvchi qo'ng'iroq · 2:31", "O'tkazib yuborilgan qo'ng'iroq" (yozuvni faqat server yaratadi, `kind: 'call'`); yozuvni bosib qayta qo'ng'iroq qilish mumkin
- Dumaloq video yozishda ⚡ tugmasi: ekran oppoq bo'lib, qorong'ida yuzni yoritadi (`setVnLight`; APK'da `AndroidApp.light` yorqinlikni ham oshiradi)
- Kalkulyatordan chatga o'tishda yurakcha ichida O va Z animatsiyasi (`playIntro`, ekranga tegilsa o'tib ketadi). Animatsiya sahifa ekranga chiqqan paytda boshlanadi (APK sahifani orqada yuklasa ham o'tib ketmaydi); telefonda "animatsiyalarni o'chirish" yoqilgan bo'lsa, yurak va harflar harakatsiz, sekin paydo bo'ladi
- "Yozmoqda..." belgisi (chat sarlavhasida va ro'yxatda)
- Xabarni o'chirish: hamma uchun (faqat o'z xabari) yoki faqat o'zim uchun
- Reaksiyalar: 👍 ❤️ 😂 😮 😢 🔥 👏 🙏 (har kim bittadan, qayta bossa olib tashlanadi)
- Qidiruv: chat va odam nomi bo'yicha, hamda barcha chatlardagi matnli xabarlar ichidan; natijani bossa o'sha xabarga o'tadi
- Xabarni boshqa chatga uzatish (forward), "Uzatildi: <ism>" belgisi bilan
- Chat foni: chat ochiq turganda tanlangan fon (rang yoki rasm) chatdagi hammaga ko'rinadi va serverda (`data.json`) saqlanadi; chat ochilmaganda tanlangan fon faqat shu brauzerda, umumiy fon qo'yilmagan chatlar uchun
- Profil rasmi: chap tepadagi ismingizni bosing (yoki Sozlamalar → Profil rasmi); 320px kvadrat, `data.json`da saqlanadi. Rasm `/lib/_ava/<ism>?v=` manzilida beriladi, ro'yxatga faqat manzil yoziladi
- Guruh rasmi: guruh sarlavhasini bosing → "📷 Guruh rasmi" (`set_chat_avatar`, `/lib/_gava/<id>?v=`). Server qayta ishga tushib rasmni unutsa, a'zolarning telefonidagi nusxadan qaytariladi
- Chat sarlavhasini bosganda profil oynasi: katta rasm, holati, qo'ng'iroq tugmalari; guruhda a'zolar ro'yxati

## Xabarlar yo'qolmasligi
- Yuborilgan xabar avval telefonda navbatda turadi (🕓, IndexedDB `messenger-cache`), server qabul qilgach ketadi. Uzilishda o'zi qayta yuboriladi, `cid` takrorlanishning oldini oladi.
- Bepul xosting diskni o'chirib yuboradi, shuning uchun telefonlar oxirgi 24 soat nusxasini saqlab, qayta ulanganda serverga qaytaradi (`sync`, `restore_message`, `chat_refresh`). O'chirilgan xabarlar tiklanmaydi.
- Bir ism bir nechta qurilmada ochiq bo'lsa, xabar hammasiga boradi (`devices`).

## Kalkulyator
- Misoldagi raqamga tegilsa, kursor o'sha yerga qo'yiladi: ⌫ o'sha raqamni o'chiradi, yangi raqam o'sha yerga yoziladi. `calc.js` o'zgarsa, `index.html` va `sw.js` dagi `?v=` raqamini oshiring.
- `public/calc.js`: tugma barmoq tekkan zahoti ishlaydi, titraydi; ⌫ ni bosib tursa hammasi tozalanadi; uzun misolda shrift kichrayadi.
- `public/sw.js` (Service Worker): ilova fayllari telefonda saqlanadi, shuning uchun Render bepul tarifida server uxlab yotganda ham kalkulyator darhol ochiladi. Yangi versiya orqada yuklanadi va keyingi ochilishda ko'rinadi. Ilova fayllari ro'yxati o'zgarsa, `CACHE` nomini oshiring (`public/sw.js`).
- Server javoblari gzip bilan siqiladi (`compression`).

## Stiker kutubxonasi
`library/library.json`:
```json
[{ "id": "lib:s016", "name": "To'plam nomi", "stickers": ["/lib/s016/001.tgs", "..."] }]
```
Fayllar `library/<papka>/` ichida (`.tgs`, `.webm`, `.webp`). Server ularni `/lib/...` da beradi. Yangi to'plam: papka qo'shing va `library.json`ga yozing, serverni qayta ishga tushiring.

Foydalanuvchi ilovadagi **"＋ To'plam yuklash"** tugmasi bilan ham to'plam qo'sha oladi (bitta to'plamning `.tgs/.webm/.webp/.png` fayllarini tanlaydi, 120 tagacha, har biri 1 MB gacha). Ular `library/u…/` va `library/user-sets.json`da saqlanadi, egasi o'chira oladi.

Stiker paneli: yuqorida rasmli bo'limlar (⭐ sevimlilar, 👤 mening stikerlarim, to'plamlar, ＋ yuklash). Stikerni bosib turish yoki o'ng tugma katta ko'rinishni ochadi. Oxirgilar va sevimlilar brauzerda saqlanadi (IndexedDB: recentStickers, favStickers). To'plamga ixtiyoriy icon maydoni berish mumkin.

## Socket hodisalari
Klient → server: `register`, `open_direct`, `create_group`, `history`, `send_message`, `edit_message`, `mark_read`, `get_library`, `set_start`, `set_file`, `set_finish`, `set_delete`, `has_pack`, `save_pack`, `get_pack`, `call_invite`, `call_accept`, `call_reject`, `call_end`, `call_signal`.

Klient → server (yangi): `typing`, `delete_message`, `react`, `search`, `set_avatar`, `set_chat_bg`, `get_chat_bg`, `set_chat_avatar`, `call_resume`.

Server → klient: `users`, `chat_added`, `message`, `message_edited`, `message_deleted`, `message_reacted`, `typing`, `chat_bg`, `messages_read`, `library_changed`, `call_incoming`, `call_accepted`, `call_rejected`, `call_ended` (`reason`: `timeout`, `lost`), `call_signal`, `call_peer_lost`, `call_peer_back`, `chat_avatar`.

`register` javobida `appVersion` keladi: u o'zgarsa, telefon saqlangan ilova nusxasini yangilaydi (`checkVersion`).

`send_message` turlari (`kind`): `text`, `sticker` (`image` — data URL yoki `/lib/...`, `packRef`), `voice` (`audio`), `vnote` (`video`), `photo` (`image`), `video` (`video`), `pack` (`pack`), ixtiyoriy `replyTo`.

## Cheklovlar
- Suhbat paroli bitta va umumiy (APP_PASSWORD). Bo'sh qoldirilsa, havolani bilgan har kim kiradi.
- Har bir xabar va fayl server orqali o'tadi; shifrlanmagan (HTTPS faqat tunnel orqali).
- TURN kalitlari qo'yilmasa, mobil internetda qo'ng'iroq ulanmasligi mumkin.
- Bildirishnoma (push) yo'q.
- iPhone Safari'da qayta yozilgan videoda ovoz bo'lmasligi mumkin (sinovdan o'tmagan).

## Sozlamalar (muhit o'zgaruvchilari)
| Nomi | Vazifasi |
|---|---|
| APP_PASSWORD | Suhbat paroli |
| VIDEO_URL | "🔞 Videolar" tugmasi ochadigan havola (https). Bo'sh bo'lsa tugma chiqmaydi |
| VIDEO_USERS | Ixtiyoriy: tugma kimlarga ko'rinadi (vergul bilan ismlar). Bo'sh bo'lsa — hammaga |
| CF_TURN_KEY_ID, CF_TURN_API_TOKEN | Cloudflare TURN (qo'ng'iroq mobil internetda ulanishi uchun) |
| TURN_URL, TURN_USERNAME, TURN_CREDENTIAL | Boshqa TURN server |
| PORT, DATA_FILE, LIB_DIR | Port va fayllar joyi |

Render uchun render.yaml tayyor. Bepul tarifda disk vaqtinchalik: server qayta ishga tushsa, xabarlar va ilova ichida yuklangan to'plamlar o'chadi. Doimiy to'plamlarni library/ ga qo'shing.

## Keyingi ishlar uchun g'oyalar
Parol/PIN bilan kirish, doimiy xosting va ma'lumotlar bazasi, TURN server, push-bildirishnoma, xabarni o'chirish.
