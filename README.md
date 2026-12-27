# Messenger — loyiha tavsifi

O'z dizayniga ega suhbat **veb-ilovasi** (telefonda bosh ekranga qo'shsa bo'ladi): kichik guruh yoki ikki kishi uchun. Interfeys o'zbek tilida.

## Texnologiyalar
- **Server:** Node.js (v26 da sinovdan o'tgan, 18+ ishlashi kerak), Express, Socket.IO. Bitta fayl: `server.js`.
- **Klient:** bitta fayl `public/index.html` (HTML + CSS + oddiy JavaScript, framework yo'q).
- **Qo'ng'iroq:** WebRTC, STUN `stun.l.google.com:19302` (TURN yo'q).
- **Animatsiyali stikerlar:** `.tgs` (gzip + Lottie JSON), `public/vendor/lottie_light.min.js`.
- **Saqlash:** `DATABASE_URL` berilsa — PostgreSQL bazasi (bepul Neon), aks holda `data.json` fayli. Kod: `store.js`. Matnlar doimiy saqlanadi; rasm, video va ovozli xabarlar 30 kundan keyin o'chadi (pastda "Tarix"). Brauzerda IndexedDB (`messenger-store`: `mystickers`, `packs`, `installedPacks`), ism `localStorage`da.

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
- Ism va shaxsiy PIN bilan kirish, onlayn/oflayn holati (pastda "Shaxsiy PIN" bo'limi)
- Xabarni mahkamlash: xabarni bosib turing → "📌 Mahkamlash". Xabar chat tepasida turadi, bossa o'sha xabarga o'tadi, ✕ olib tashlaydi. Shaxsiy chatda ikkalasi, guruhda ruxsati bor a'zolar mahkamlaydi; bir chatda bitta. Mahkamlangan rasm yoki video 30 kundan keyin ham o'chmaydi
- Shaxsiy chat va guruh
- Saqlangan xabarlar: har kimning faqat o'zi ko'radigan chati (`me:<ism>`, `type: 'saved'`). Yozib qo'yish mumkin yoki istalgan xabarni bosib "🔖 Saqlash". Bu chatdagi rasm va videolar ham o'chmaydi
- Chatlar ro'yxati: chatni bosib turing → "📌 Tepaga mahkamlash" (20 tagacha) yoki "🔕 Ovozini o'chirish" (shu chatdan bildirishnoma kelmaydi, raqami kulrang; qo'ng'iroq jiringlayveradi). Faqat o'zingizga tegishli, hamma telefonlaringizda bir xil (`chat_pref`, foydalanuvchi yozuvida `tops`, `mutes`)
- Bir nechta xabarni tanlash: xabarni bosing → "☑️ Tanlash", keyin boshqalarini bosing (100 tagacha). Pastda: nusxa, saqlash, uzatish, o'chirish (`delete_messages`)
- Matndagi havolalar bosiladi (https://, www. va sayt.uz ko'rinishidagilar), yangi oynada ochiladi
- Ovozli xabar tezligi: yonidagi tugma 1x → 1.5x → 2x, tanlov eslab qolinadi
- Chatda kun belgilari (Bugun, Kecha, 5-dekabr); ↓ tugmasi oxirgi xabarlarga qaytaradi
- Matn (ko'p qatorli: Shift+Enter), javob (reply), tahrirlash, o'qildi belgisi (✓ / ✓✓)
- Emoji; stikerlar: rasm, animatsiyali `.tgs`, video `.webm`; tayyor to'plamlar; o'z guruhlarim; stikerni bosganda to'plam ochiladi
- Ovozli xabar, dumaloq video xabar, galereyadan rasm va video (video 480px gacha kichraytiriladi, 60 soniya). MP4 yozolmagan telefon keyingi safar WebM yozadi (`noMp4`)
- Ovozli va video qo'ng'iroq (faqat shaxsiy chatda). 45 soniyada javob bo'lmasa tugaydi; gaplashayotganda internet uzilsa, 15 soniya kutadi va ulanish qaytsa davom etadi (`call_resume`). Tarmoq almashsa (Wi-Fi → mobil), telefon kaliti (token) bir xil bo'lgani uchun yangi ulanish eskisining o'rnini oladi; server yangilansa, qo'ng'iroqni birinchi qaytgan telefon ma'lumotidan tiklaydi (`restoreCall`, server yonganidan keyingi 5 daqiqada: Render eski serverni yangisi ishga tushgandan 60 soniya keyin o'chiradi). Kamera ochilmasa ovozli davom etadi: chaqirganda kamera bo'lmasa, suhbatdoshga ham ovozli bo'lib jiringlaydi, javob berganda bo'lmasa, u chaqirganni ko'raveradi, chaqirganda esa uning rasmi turadi; telefon ovozni o'zi yoqmasa "🔊 Ovozni yoqish" tugmasi chiqadi; 40 soniyada ulanmasa sababi aytiladi; qo'ng'iroq boshlansa yoki unga javob berilsa, yozilayotgan ovozli yoki video xabar bekor bo'ladi (suhbat yozilib ketmasin); kamera o'chirilgan bo'lsa, old/orqa kamera almashganda ham o'chiq qoladi
- Qo'ng'iroq tarixi chatda: "📞 Chiquvchi qo'ng'iroq · 2:31", "O'tkazib yuborilgan qo'ng'iroq" (yozuvni faqat server yaratadi, `kind: 'call'`); yozuvni bosib qayta qo'ng'iroq qilish mumkin
- Dumaloq video yozishda chapdagi 🔄 tugmasi old va orqa kamerani almashtiradi, yozuv va ovoz uzilmaydi (`flipVNote`): kamera kadrlari canvas'ga chiziladi va canvas yoziladi, chunki `MediaRecorder` trek almashsa to'xtaydi. Bitta kamerali qurilmada tugma chiqmaydi
- Dumaloq video yozishda ⚡ tugmasi: ekran oppoq bo'lib, qorong'ida yuzni yoritadi (`setVnLight`; APK'da `AndroidApp.light` yorqinlikni ham oshiradi)
- Kalkulyatordan chatga o'tishda yurakcha ichida O va Z animatsiyasi (`playIntro`, ekranga tegilsa o'tib ketadi). Animatsiya sahifa ekranga chiqqan paytda boshlanadi (APK sahifani orqada yuklasa ham o'tib ketmaydi); telefonda "animatsiyalarni o'chirish" yoqilgan bo'lsa, yurak va harflar harakatsiz, sekin paydo bo'ladi
- "Yozmoqda..." belgisi (chat sarlavhasida va ro'yxatda)
- Xabarni o'chirish: hamma uchun (faqat o'z xabari) yoki faqat o'zim uchun
- Chatni tozalash: chatlar ro'yxatida chatni bosib turing (kompyuterda o'ng tugma) yoki chat sarlavhasini bosing → "🧹 Chatni tozalash". Shaxsiy chatda "Faqat o'zim uchun" (suhbatdoshda qoladi) yoki "Menda ham, unda ham" (xabarlar serverdan o'chadi, telefonlardan ham qaytmaydi). Guruhda faqat o'zim uchun. "Faqat o'zim uchun" — serverda chatga `cleared[ism] = vaqt` yoziladi, shu vaqtgacha bo'lgan xabarlar o'sha odamga ko'rinmaydi; chatdagi hamma tozalagan xabarlar serverdan ham o'chadi (`clear_chat`, `chat_cleared`)
- Chatga kirmasdan o'qildi: ro'yxatda chatni bosib turing → "✓ O'qildi deb belgilash" (yuborganga ✓✓ ko'rinadi)
- Bildirishnoma: Sozlamalar → "🔔 Bildirishnoma" → Yoqish. Xabar kelganda telefonda faqat "Kalkulyator — Hisoblashni bajaring" chiqadi: matn ham, kim yozgani ham ko'rinmaydi (push xizmatiga ham yuborilmaydi). Ilova ekranda ochiq turganda chiqmaydi; ketma-ket xabarlarda 15 soniyada bir marta jiringlaydi. Bosilsa kalkulyator ochiladi. Boshqa qurilmada (masalan, kompyuterda) ochiq bo'lsa, 10 soniya kutiladi va o'qilmasa telefonga ham boradi. Yoqilmagan bo'lsa chatlar ro'yxati tepasida eslatma turadi. "🧪 Sinab ko'rish" (`push_test`) shu telefonning o'ziga sinov yuboradi: avval ilova ochiq holda, keyin 15 soniyadan so'ng yopiq holda; kelmasa sababi yoziladi
- Reaksiyalar: 👍 ❤️ 😂 😮 😢 🔥 👏 🙏 (har kim bittadan, qayta bossa olib tashlanadi)
- Qidiruv: chat va odam nomi bo'yicha, hamda barcha chatlardagi matnli xabarlar ichidan; natijani bossa o'sha xabarga o'tadi
- Xabarni boshqa chatga uzatish (forward), "Uzatildi: <ism>" belgisi bilan
- Chat foni: chat ochiq turganda tanlangan fon (rang, animatsiyali stiker yoki to'plam) chatdagi hammaga ko'rinadi va serverda saqlanadi; chat ochilmaganda tanlangan rang faqat shu brauzerda, umumiy fon qo'yilmagan chatlar uchun. Aloqa uzilib qayta ulansa, ochiq chatning foni qayta tekshiriladi; ochilmagan stiker o'zi qayta yuklanadi
- Fonga rasm qo'yilmaydi (Dec 2026 dan), faqat animatsiyali stiker: `.tgs`, `.webm`, `.gif` (bitta stiker bo'lsa, harakatli `.webp` ham). To'plamdagi harakatsiz stikerlar navbatga kirmaydi. Avval yuklangan fon rasmlari bazada qoladi (`w:<chat>:<id>` yozuvlari, ro'yxati `c.wp`), ilovada ko'rsatilmaydi
- Profil rasmi: chap tepadagi ismingizni bosing (yoki Sozlamalar → Profil rasmi); 320px kvadrat, `data.json`da saqlanadi. Rasm `/lib/_ava/<ism>?v=` manzilida beriladi, ro'yxatga faqat manzil yoziladi
- Guruh boshqaruvi (`groups.js`, sarlavhani bosing): nom, rasm, tavsif (255 belgi), a'zolar va rollar.
  - Rollar: egasi (`c.owner`, bitta), adminlar (`c.admins`), oddiy a'zo. Egasi: admin tayinlash, egalikni topshirish, guruhni o'chirish. Admin: nom/rasm/tavsif, a'zo qo'shish va chiqarish, ruxsatlar, istalgan xabarni hamma uchun o'chirish. Tekshiruv serverda.
  - Ruxsatlar (`c.perms`), oddiy a'zolar uchun: xabar yozish, a'zo qo'shish, mahkamlash (yoqilgan), nom/rasm/tavsifni o'zgartirish (o'chirilgan). "Eski xabarlarni ko'radi" o'chiq bo'lsa, yangi a'zo faqat qo'shilganidan keyingi xabarlarni ko'radi (`c.cleared[ism]`).
  - Egasi yozilmagan eski guruhda egasi — ro'yxatdagi birinchi a'zo (guruhni yaratgan odam). Egasi chiqsa: birinchi admin, admin bo'lmasa eng oldin qo'shilgan a'zo egasi bo'ladi. Oxirgi a'zo chiqsa, guruh o'chadi.
  - O'zgarishlar chatda xizmat yozuvi bo'lib chiqadi (`kind: 'sys'`, faqat server yaratadi, o'qilmagan sanalmaydi).
  - O'chirish: xabarlar, media va fon rasmlari hamma bazalardan o'chadi (`store.dropChat`); id `goneChats` yozuvida qoladi, shuning uchun telefondagi nusxadan qayta tiklanmaydi. Yarmida to'xtasa, keyingi ishga tushishda davom etadi.
- Guruh rasmi `/lib/_gava/<id>?v=` manzilida beriladi. Bazasiz rejimda server rasmni unutsa, a'zolarning telefonidagi nusxadan qaytariladi
- Chat sarlavhasini bosganda profil oynasi: katta rasm, holati, qo'ng'iroq tugmalari; guruhda a'zolar ro'yxati

## Tarix
- Matn, stiker va qo'ng'iroq yozuvlari o'chmaydi. Rasm, video, dumaloq video, ovozli xabar va ichida o'z fayli bor stikerlar 30 kundan keyin o'chadi (`MEDIA_TTL_MS`). O'chmaydiganlari: mahkamlangan xabar va "Saqlangan xabarlar" chatidagilar.
- Server ishga tushganda har chatning faqat oxirgi 200 ta xabarini o'qiydi (`HOT_MESSAGES`); eskilari surilganda, qidirilganda yoki o'sha xabarga o'tilganda bazadan o'qiladi (`loadOlder`, `searchOlder`). Xotirada har chatning oxirgi, uzluksiz qismi turadi (`hist`). Bir yillik tarixda ham (70 000 xabar) server tez uyg'onadi va bepul bazaning trafigi tejaladi.
- Telefon tarixni 60 tadan oladi (`history`: `before`, `from`, `after`, `fromTime`). Rasm, video va ovoz o'rnida manzil keladi: `/lib/_m/<chat>/<xabar>?k=<imzo>`; fayl ekranga yaqinlashganda bir marta yuklanadi. Server katta fayllarni bazaga yozgach xotirada saqlamaydi.
- Xabar id'si vaqt bilan boshlanadi (36-likda 8 ta belgi): eski xabarlarni topish shunga tayanadi, id ko'rinishini o'zgartirmang.
- `DATABASE_URL` bo'lmasa, tarix `data.json` faylida turadi (chatda 5000 tagacha xabar) va disk o'chsa yo'qoladi.
- Hamma uchun tozalangan chatda `clearedAll` vaqti qoladi: undan oldingi xabarlar ko'rinmaydi va telefonlardan qaytmaydi.

## Shaxsiy PIN
- Har kim o'z ismi va 4–8 raqamli PIN bilan kiradi. Birinchi kirishda (yangi ism yoki PIN qo'ymagan eski foydalanuvchi) suhbat paroli (APP_PASSWORD) va yangi PIN so'raladi.
- PIN serverda ochiq saqlanmaydi (scrypt izi). Kirgan telefon kalit (`tok`, localStorage) oladi va keyingi safar PINsiz kiradi. "Chiqish" shu kalitni bekor qiladi.
- 5 marta noto'g'ri PIN — shu ism 15 daqiqa bloklanadi.
- Sozlamalar → "🔑 PIN kodni o'zgartirish": boshqa qurilmalar chiqarib yuboriladi.
- PIN unutilsa: `ADMINS` ro'yxatidagi odam o'sha odam bilan shaxsiy chatda sarlavhani bosib, "🔑 PIN ni bekor qilish" ni bosadi. U keyingi kirishda yangi PIN o'ylaydi.
- Eski foydalanuvchilar: PIN qo'yilmaguncha ism bo'sh hisoblanadi va suhbat parolini bilgan kishi uni egallay oladi. Shuning uchun yangilanishdan keyin hamma tezroq kirib, PIN qo'ysin (admin birinchi bo'lib).

## Doimiy baza (Neon)
- `DATABASE_URL` bo'lsa, chatlar, xabarlar, rasm/ovoz/videolar, profil va guruh rasmlari, PIN kodlar va ilova ichida yuklangan stiker to'plamlari PostgreSQL'da saqlanadi. Render serveri uxlab qolsa yoki yangilansa ham yo'qolmaydi.
- Jadvallar o'zi yaratiladi: `kv` (chat, xabar, foydalanuvchi yozuvlari) va `blobs` (katta fayllar). Server uyg'onganda faqat oxirgi matnlar o'qiladi; rasm va videolar ko'rilganda o'qiladi (bepul tarifdagi oylik 5 GB trafik tejaladi).
- Server to'xtashdan oldin (SIGTERM) oxirgi o'zgarishlarni saqlaydi.
- Baza bo'sh bo'lib, diskda eski `data.json` bo'lsa, u bazaga ko'chiriladi. Render'da disk har yangilanishda o'chadi, shuning uchun oxirgi 24 soat xabarlari telefonlardan qaytariladi (pastdagi `sync`).

Neon'ni ulash:
1. https://neon.com saytida ro'yxatdan o'ting (bepul tarif), yangi loyiha yarating, region: Europe (Frankfurt).
2. Loyiha sahifasida "Connect" → ulanish satrini nusxalang (`postgresql://...neon.tech/neondb?sslmode=require...`).
3. Render → `kalkulyator` → Environment → `DATABASE_URL` qo'shib, shu satrni qo'ying. `ADMINS` ga o'z ismingizni yozing. Saqlang — server qayta ishga tushadi.
4. Ilovaga birinchi bo'lib kirib, o'zingizga PIN qo'ying.

### Baza to'lsa: qo'shimcha bepul bazalar
- Bepul Neon loyihasi 1 GB. Joy ko'p kerak bo'lsa, o'sha Neon hisobida yana loyiha oching va uning satrini Render'ga `DATABASE_URL_2`, `DATABASE_URL_3`, ... deb qo'shing (yoki hammasini `DATABASE_URLS` ga vergul bilan).
- Asosiy baza (`DATABASE_URL`) chatlar, xabarlar matni va PIN kodlarni saqlaydi; katta fayllar (rasm, ovoz, video, stiker, fon) ham avval shu yerga yoziladi. Asosiy baza 80% ga yetsa, yangi fayllar 2-bazaga, u 95% ga yetsa 3-bazaga o'zi o'tadi. Neon "joy tugadi" xatosini bersa ham server keyingi bazaga o'tadi.
- Qaysi fayl qaysi bazada ekanini server ishga tushganda qo'shimcha bazalardan o'qiydi, shuning uchun ularning tartibini o'zgartirsa bo'ladi. Lekin qo'shimcha bazani o'chirsangiz yoki satrini olib tashlasangiz, undagi fayllar yo'qoladi. Asosiy `DATABASE_URL` ni almashtirmang.
- Qo'shimcha baza ulanmasa ham server ishlaydi va uni har daqiqada qayta ulashga urinadi.
- Admin Sozlamalarda har bir bazaning to'lganini ko'radi. Chegarani `DB_LIMIT_MB` bilan o'zgartirsa bo'ladi (har bir baza uchun, odatda 1024).

## Xabarlar yo'qolmasligi
- Yuborilgan xabar avval telefonda navbatda turadi (🕓, IndexedDB `messenger-cache`), server qabul qilgach ketadi. Uzilishda o'zi qayta yuboriladi, `cid` takrorlanishning oldini oladi.
- Bepul xosting diskni o'chirib yuboradi, shuning uchun telefonlar oxirgi 24 soat nusxasini saqlab, qayta ulanganda serverga qaytaradi (`sync`, `restore_message`, `chat_refresh`). O'chirilgan xabarlar tiklanmaydi.
- Bir ism bir nechta qurilmada ochiq bo'lsa, xabar hammasiga boradi (`devices`).

## Kalkulyator
- Natijasi 2027 chiqadigan istalgan amal hisoblanganda (= bosilganda) suhbat ochiladi: masalan `2000+27`, `4054÷2`, `3000−973`. Faqat `2027` terib = bosish ochmaydi.
- Suhbatni ochadigan amal tarixga hech qachon yozilmaydi (`opensChat`), "=" ikki marta bosilib ketsa ham suhbat ochiladi.
- Imkoniyatlar: qavs, foiz (200+10% = 220), ± , jonli natija, tarix (oxirgi 100 ta, faqat shu qurilmada: `localStorage.calcHist`; misol yoki natijaga tegilsa qaytadi), nusxa olish, "=" ni takrorlash (5+3 = = → 11), f(x) tugmasida ilmiy panel (√, daraja, sin/cos/tan, ln/log, π, e, x!, Deg/Rad, 2nd) va xotira (M+, M−, MR, MC). Telefon yonboshlatilsa, ilmiy panel yonida turadi.
- Hisob o'nlik sonlarda (BigInt, 50 xona) bajariladi: 0.1+0.2 = 0.3, 1÷3 = ×3 = 1. Butun natija 21 xonagacha to'liq, qolganlari 15 xona.
- Kompyuterda: raqamlar, `+ - * / % ( ) ^ !`, Enter, Backspace, Esc (tozalash), Ctrl+C, Ctrl+V.
- Misol ichida har bir funksiya bitta belgi bilan saqlanadi (`FN`: `s` = `sin(`), shuning uchun ⌫ uni butunlay o'chiradi.
- Misoldagi raqamga tegilsa, kursor o'sha yerga qo'yiladi: ⌫ o'sha raqamni o'chiradi, yangi raqam o'sha yerga yoziladi. `calc.js` o'zgarsa, `index.html` va `sw.js` dagi `?v=` raqamini oshiring.
- `public/calc.js`: tugma barmoq tekkan zahoti ishlaydi, titraydi; ⌫ ni bosib tursa hammasi tozalanadi; uzun misolda shrift kichrayadi.
- `public/sw.js` (Service Worker): ilova fayllari telefonda saqlanadi, shuning uchun Render bepul tarifida server uxlab yotganda ham kalkulyator darhol ochiladi. Yangi versiya ochiq turgan ilovaga o'zi keladi: server har ulanishda versiyani aytadi, sahifa eskiroq bo'lsa, yangisini yuklab, odam hech narsa qilmayotgan lahzada o'zi qayta ochiladi (`updBlocked` — qo'ng'iroq, yozib olish, yuklash va yozish paytida kutadi; ochiq chat va yozilgan matn saqlanadi, qulflangan kalkulyator qulfligicha qoladi). Ilova fayllari ro'yxati o'zgarsa, `CACHE` nomini oshiring (`public/sw.js`).
- Server javoblari gzip bilan siqiladi (`compression`).

## Qulflash (chatdan kalkulyatorga qaytarish)
- **Admin tugmasi:** `ADMINS` ro'yxatidagi odam shaxsiy chat tepasidagi 🔒 ni bosib, sherigining ilovasini yopadi (`lock_user`, ruxsatni server tekshiradi). Sherikning hamma ochiq telefonida darhol kalkulyator chiqadi, qo'ng'iroq va yozib olish to'xtaydi. Telefon kalkulyator chiqqanini aytgandan keyingina adminga "yopildi" deb yoziladi. Javob bermagan telefon (ekrani o'chiq, interneti yo'q) aloqa tiklanganda yopiladi: server yopilgan vaqtni saqlaydi (`u.lockAt`), telefon esa chat qancha vaqtdan beri ochiqligini aytadi (`openFor`; soatlar solishtirilmaydi). Yopilgandan keyin qayta kirgan odam yana chiqarib yuborilmaydi.
- **O'zi qulflanish:** admin Sozlamalarda vaqtni tanlaydi (o'chiq, 1, 5, 10, 15 daqiqa), hammaga tegishli (`set_auto_lock`, `conf` yozuvi, dastlab o'chiq). Shuncha vaqt ekranga tegilmasa, kalkulyator chiqadi. Vaqt telefonning o'zida sanaladi, internet kerak emas; orqa fonda o'tgan vaqt ham hisob. Qo'ng'iroq, ovozli ijro va yozib olish harakat hisoblanadi; stiker yuklanayotganda ko'pi bilan yana 10 daqiqa, rasm tanlayotganda va server uyg'onayotganda kamida 5 daqiqa kutiladi.
- Qulflanganda (`lockNow`) avval kalkulyator hammasini to'sadi, keyin sahifa toza ochiladi: "orqaga" tugmasi chatni qaytarmaydi, ilova yangilanishi ham qulflangan chatni ochmaydi. Yozib yuborilmagan matn telefonda qoladi (`lockDraft`) va o'sha chatga kirganda qaytadi.
- 30 soniyadan uzoq orqada turgan ilova ekranga qaytganda, server javobigacha (ko'pi bilan 2 soniya) chat ko'rsatilmaydi (`askLocked`).

## Stiker kutubxonasi
`library/library.json`:
```json
[{ "id": "lib:s016", "name": "To'plam nomi", "stickers": ["/lib/s016/001.tgs", "..."] }]
```
Fayllar `library/<papka>/` ichida (`.tgs`, `.webm`, `.webp`). Server ularni `/lib/...` da beradi. Yangi to'plam: papka qo'shing va `library.json`ga yozing, serverni qayta ishga tushiring.

Foydalanuvchi ilovadagi **"＋ To'plam yuklash"** tugmasi bilan ham to'plam qo'sha oladi (bitta to'plamning `.tgs/.webm/.webp/.png` fayllarini tanlaydi, 120 tagacha, har biri 1 MB gacha). Ular `library/u…/` va `library/user-sets.json`da saqlanadi, egasi o'chira oladi.

Stiker paneli (Telegram namunasida): yuqorida 🔍 qidiruv, ⭐ sevimlilar, 👤 mening stikerlarim, to'plamlar, ＋ yuklash va ⚙ to'plamlarni boshqarish. Stikerni bosib turish yoki o'ng tugma katta ko'rinishni ochadi (yuborish, sevimli, emoji biriktirish). Bosib turgan barmoqni surganda ostidagi stiker katta ko'rinadi, qo'yib yuborilganda o'sha stikerning tugmalari chiqadi (`startSlide`, `slideTo`, `endSlide`).

- **To'plamni tahrirlash (faqat egasi):** paneldagi ✏️ yoki ⚙ ro'yxatida to'plam nomi. Nomini o'zgartirish (`set_rename`), fayldan yoki rasmdan yasab stiker qo'shish (`set_add`, 120 tagacha), belgilab o'chirish (`set_remove`; hammasi o'chirilsa to'plam ham o'chadi). O'chirilgan stikerning raqami qayta berilmaydi (`next`). Chatda yuborilgan yoki fonda turgan stiker to'plamdan o'chirilsa ham fayli qoladi (`kept` yozuvi: `sent` — yuborilganlari, `files` — saqlab qolinganlari); to'plamning o'zi o'chirilganda ular ham o'chadi.
- **Serverda saqlash:** sevimlilar, oxirgilar, to'plamlar tartibi/yashirilganlari va shaxsiy emojilar har foydalanuvchi uchun serverda (`s:<ism>` yozuvi) turadi, telefonda esa nusxasi (IndexedDB). Yangi telefonga kirganda o'zi tiklanadi, bir telefonda o'zgarsa boshqasiga ham keladi (`stk_get`, `stk_set`, `stk_changed`). O'zi yuklagan rasm-stikerlar bir marta, sha256 izi bilan saqlanadi (`sd:<iz>`, `stk_put`, `stk_data`); hech kimning ro'yxatida qolmagani o'chiriladi. «Mening stikerlarim» hajmi katta bo'lgani uchun hali faqat telefonda.
- **Emoji:** stikerga emoji biriktiriladi. Tayyor to'plamlarda admin (`ADMINS`), o'z to'plamida egasi qo'ygani hammaga ko'rinadi (`stk_tag_shared`, `tags` yozuvi), boshqa hollarda faqat o'ziga. Xabar maydoniga bitta emoji yozilsa, mos stikerlar tepada chiqadi; 🔍 bo'limida emoji, so'z (kulgi, salom, rahmat...) yoki to'plam nomi bo'yicha qidiriladi.
- **To'plam yuklash (＋):** 🗜 ZIP (ichidagi har papka — alohida to'plam; brauzerning o'zida ochiladi), 📂 papka tanlash (kompyuterda; har ichki papka — alohida to'plam) yoki 📁 fayllar (bitta to'plam). .jpg/.gif va 1 MB dan katta rasmlar webp ga aylantiriladi; 120 tadan ortig'i keyingi to'plamga o'tadi.
- **⚙ To'plamlar:** ⬆⬇ tartib, 🙈 yashirish / 👁 qaytarish, 📤 do'stga yuborish (kartochka; do'st bir bosishda qo'shadi).
- **Fondagi stiker tiniqligi:** `public/sharp-bg.js` (stiker fon qo'yilganda yuklanadi): 512 pikselli rasm va video stiker butun ekranda xira ko'rinmasligi uchun WebGL2 da chetlari o'tkirlashtirib chiziladi. Haqiqiy tafsilot qo'shilmaydi. `.tgs` vektor bo'lgani uchun tegilmaydi. WebGL2 bo'lmasa yoki telefon kadrlarni ulgurmasa, o'zi oddiy ko'rinishga qaytadi.
- **Rasmdan stiker yasash:** `public/sticker-editor.js` (kerak bo'lganda yuklanadi): joylash, kattalashtirish, burish, oddiy fonni bir bosishda olib tashlash, o'chirg'ich/tiklash cho'tkasi, matn, oq hoshiya. Natija 512 px gacha shaffof webp. «Mening stikerlarim» ＋ tugmasidan yoki rasm xabarining menyusidan («✂️ Stiker yasash») ochiladi.

To'plamga ixtiyoriy icon maydoni berish mumkin.

## Socket hodisalari
Klient → server: `register` (`name`, `password`, `pin` yoki `newPin`, `token`, `v: 2`), `open_direct`, `create_group`, `history`, `send_message`, `edit_message`, `mark_read`, `get_library`, `set_start`, `set_file`, `set_files`, `set_finish`, `set_delete`, `set_rename` (`id`, `name`), `set_add` (`id`, `files`, `more`), `set_remove` (`id`, `stickers`), `has_pack`, `save_pack`, `get_pack`, `call_invite`, `call_accept`, `call_reject`, `call_end`, `call_signal`.

Klient → server (yangi): `history` (`{ chatId, limit, before | from | after | fromTime }`, javobda `more`, `newer`), `chat_pref` (`chatId`, `top`, `mute`), `delete_messages` (`chatId`, `ids`, `forAll`), `clear_chat` (`chatId`, `forAll`), `push_key`, `push_sub` (`sub`), `push_unsub` (`endpoint`), `logout`, `change_pin`, `reset_pin` (faqat ADMINS), `pin_message` (`msgId: null` — olib tashlash), `typing`, `delete_message`, `react`, `search`, `set_avatar`, `set_chat_bg`, `get_chat_bg`, `set_chat_avatar`, `call_resume`, `wp_add` (`chatId`, `image`), `wp_delete` (`chatId`, `id`).

Qulflash: klient → server `lock_user` (`name`, faqat ADMINS), `lock_done` (`id`), `lock_check` (`openFor`), `set_auto_lock` (`min`, faqat ADMINS); server → klient `lock_now` (`id`), `lock_late` (`name`), `auto_lock` (`min`). `register` da `openFor` yuboriladi, javobida `lock` va `lockMin` keladi.

Server → klient: `chat_prefs` (`tops`, `mutes`), `chat_cleared` (`chatId`, `at`, `all`, `by`), `users`, `chat_added`, `message`, `message_edited`, `message_deleted`, `message_reacted`, `typing`, `chat_bg`, `messages_read`, `library_changed`, `call_incoming`, `call_accepted`, `call_rejected`, `call_ended` (`reason`: `timeout`, `lost`), `call_signal`, `call_peer_lost`, `call_peer_back`, `chat_avatar`, `chat_wp` (`chatId`, `wp` — rasm id'lari tartib bilan), `message_pinned`, `session_ended` (`reason`: `pin_changed`, `pin_reset`).

`register` javobi: `needPassword`, `needPin` yoki `setPin` (qaysi maydon kerak), muvaffaqiyatda `token` (yangi kalit) va `admin`.

`register` javobida `appVersion` keladi: u o'zgarsa, telefon saqlangan ilova nusxasini yangilaydi (`checkVersion`).

`send_message` turlari (`kind`): `text`, `sticker` (`image` — data URL yoki `/lib/...`, `packRef`), `voice` (`audio`), `vnote` (`video`), `photo` (`image`), `video` (`video`), `pack` (`pack`), ixtiyoriy `replyTo`.

## Cheklovlar
- Suhbat paroli (APP_PASSWORD) umumiy: u faqat yangi ism ochish uchun kerak, keyin har kim o'z PIN kodi bilan kiradi. Bo'sh qoldirilsa, havolani bilgan har kim yangi ism ocha oladi.
- Har bir xabar va fayl server orqali o'tadi; shifrlanmagan (HTTPS faqat tunnel orqali).
- TURN kalitlari qo'yilmasa, mobil internetda qo'ng'iroq ulanmasligi mumkin.
- Bildirishnoma: Android'da Chrome orqali ishlaydi (ilova yopiq bo'lsa ham); APK ichida ishlamaydi (Android WebView'da push yo'q). Xiaomi/Redmi'da Chrome uchun avtomatik ishga tushirish yoqilgan, batareya cheklovsiz bo'lishi kerak. iPhone'da faqat iOS 16.4+ va sayt "Bosh ekranga qo'shish" orqali o'rnatilganda. Telefon quvvatni tejash rejimida bildirishnomani kechiktirishi mumkin.
- iPhone Safari'da qayta yozilgan videoda ovoz bo'lmasligi mumkin (sinovdan o'tmagan).

## Sozlamalar (muhit o'zgaruvchilari)
| Nomi | Vazifasi |
|---|---|
| APP_PASSWORD | Suhbat paroli (yangi ism ochish uchun) |
| DATABASE_URL | PostgreSQL ulanish satri (Neon). Bo'sh bo'lsa, `data.json` fayliga yoziladi |
| DATABASE_URL_2, DATABASE_URL_3, ... (yoki DATABASE_URLS) | Qo'shimcha bepul bazalar: asosiy baza to'la boshlasa, yangi fayllar shularga yoziladi |
| DB_LIMIT_MB | Har bir bazaning hajmi (MB), odatda 1024 |
| ADMINS | Boshqalarning PIN kodini bekor qila oladigan, ilovasini yopa oladigan va qulflanish vaqtini tanlaydiganlar (vergul bilan ismlar) |
| VIDEO_URL | "🔞 Videolar" tugmasi ochadigan havola (https). Bo'sh bo'lsa tugma chiqmaydi. Android Chrome'da telefonning o'z brauzeri (Mi Browser, Samsung Internet va boshqalar) taklif qilinadi, u bo'lmasa sayt Chrome'da ochiladi; APK telefonda tanlangan asosiy brauzerni ochadi |
| VIDEO_USERS | Ixtiyoriy: tugma kimlarga ko'rinadi (vergul bilan ismlar). Bo'sh bo'lsa — hammaga |
| CF_TURN_KEY_ID, CF_TURN_API_TOKEN | Cloudflare TURN (qo'ng'iroq mobil internetda ulanishi uchun) |
| TURN_URL, TURN_USERNAME, TURN_CREDENTIAL | Boshqa TURN server |
| VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY | Ixtiyoriy: bildirishnoma kalitlari. Bo'sh bo'lsa, server o'zi yaratib bazada saqlaydi (`push` yozuvi) |
| PORT, DATA_FILE, LIB_DIR | Port va fayllar joyi |

Render uchun render.yaml tayyor. Bepul tarifda disk vaqtinchalik, shuning uchun DATABASE_URL qo'ying (yuqoridagi "Doimiy baza"). Usiz server qayta ishga tushsa, xabarlar va ilova ichida yuklangan to'plamlar o'chadi.

## Keyingi ishlar uchun g'oyalar
TURN server, fayl yuborish (PDF, Word, musiqa), guruh a'zolarini boshqarish.
