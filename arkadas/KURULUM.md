# Notita arkadaşlar sunucusu: kurulum

Küçük bir Cloudflare Worker ve D1 veritabanı (ücretsiz plan yeter). Uygulama buraya yalnız paylaşımı açan kişinin eserlerini gönderir; kurallar `SOZLESME.md`'de. `notita-mcp` ile ilgisi yoktur, Drive'a erişmez.

Bu klasörde, sırayla:

1. `npm install`
2. `npx wrangler d1 create notita-arkadas` → çıkan `database_id` değerini `wrangler.jsonc` içine yaz.
3. `npx wrangler d1 migrations apply notita-arkadas --remote`
4. `npx wrangler secret put SETUP_CODE` → yalnız büyük harf ve rakamdan oluşan, en az 16 karakterlik rastgele bir metin (telefon klavyesi küçük harfi bozabilir). Bu, sunucu sahibinin kendi hesabını açma kodudur; parola gibi sakla.
5. `npx wrangler deploy` → adres `https://notita-arkadas.spor-defteri.workers.dev` olmalı (`js/friends-sync.js` ve `gizlilik.html` ile aynı).

Sonra Notita → Kütüphane → Arkadaşlar: ad ve `SETUP_CODE`. Arkadaşlar yalnız uygulamadan üretilen 8 harfli kodla katılır; kodsuz hesap açılamaz.

## Yerel deneme

`.dev.vars` dosyasına `SETUP_CODE=...` ve `ORIGINS=http://127.0.0.1:8081` yaz, `npm run dev`. Uygulamayı 127.0.0.1'den aç ve konsolda `localStorage.setItem('notita.friends.server', 'http://127.0.0.1:8788')`.

Testler: `npm test` (yetki) ve kökte `E2E_ONLY=24 node tools/e2e/takvim-e2e.mjs` (iki tarayıcı profili).
