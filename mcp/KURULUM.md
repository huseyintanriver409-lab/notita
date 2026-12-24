# Notita Claude bağlayıcısı: kurulum

Claude araçları çağırır. Bu küçük sunucu (Cloudflare Workers, ücretsiz plan) senin Google hesabınla Drive'daki gizli Notita dosyasını okur ve değiştirir. Notita açılınca değişiklikleri Drive'dan alır. Notların sunucuda saklanmaz.

| Araç | Ne yapar |
| --- | --- |
| `ozet` | Bugün, bu hafta, hatırlatmalar, rutinler, hatırlatıcılar, gelen kutusu, gruplar, türler |
| `ara`, `getir` | Kayıt bulur, tamamını okur |
| `ekle`, `guncelle`, `sil` | Not, link, tarif, eser, saatli etkinlik ve tikli görev |
| `grup_kaydet` | Grup ekler, adını ya da rengini değiştirir |
| `rutin_tikle` | Rutin tiki koyar ya da kaldırır |
| `hatirlatici_kaydet` | İlaç, takviye gibi günlük mini alarm kurar, değiştirir, kapatır, siler |

Kurulum bir kez yapılır. Girişleri, izinleri ve gizli anahtarları yalnız sen girersin. Anahtarı sohbete yapıştırma.

## 1. Google istemcisi (sen)

1. https://console.cloud.google.com/auth/clients?project=spor-defteri-513413 adresini aç, **İstemci oluştur**'a bas.
2. Uygulama türü **Web uygulaması**, ad **Notita web**.
3. **Yetkili JavaScript kaynakları**: `https://huseyintanriver409-lab.github.io`
4. **Yetkili yönlendirme URI'leri**: `https://huseyintanriver409-lab.github.io/notita/baglayici.html`
5. **Oluştur**'a bas. İki değer çıkar:
   - **İstemci kimliği** (`….apps.googleusercontent.com`): gizli değil, 2. adımda kullanılır.
   - **İstemci gizli anahtarı**: yalnız 3. adımda terminale yapıştırılır. Pencereyi o ana kadar açık tut.
6. https://console.cloud.google.com/auth/audience?project=spor-defteri-513413 sayfasında yayın durumuna bak. **Test** yazıyorsa **Uygulamayı yayınla**'ya bas; yoksa Google izni 7 günde bir düşer.

Proje ortak olduğu için Google'ın izin ekranında ad olarak "Spor Defteri" yazabilir.

## 2. Kimliği yazma ve yayınlama (sen)

Notita klasöründe, sondaki örnek kimliğin yerine 1. adımdaki **istemci kimliğini** koyup çalıştır. Komut kimliği uygulamaya ve sunucuya yazar, uygulama sürümünü artırır:

```powershell
node tools/google-istemcisi.mjs KIMLIK.apps.googleusercontent.com
```

```powershell
git commit -am "Google istemci kimliği"
```

Sonra yayınla (GitHub Pages birkaç dakikada güncellenir):

```powershell
git push
```

`baglayici.html` yayında olmadan Claude girişi tamamlanmaz. İstersen kimliği Claude'a ver; bu adımı o yapar, yayınlamadan önce onayını alır.

## 3. Cloudflare (sen)

2. adım bittikten sonra `mcp` klasörüne geç:

```powershell
cd C:\Users\Hüseyin\Documents\Notita\mcp
```

Cloudflare'e giriş yap:

```powershell
npx.cmd wrangler login
```

Tarayıcıda **Spor Defteri sunucusunun bulunduğu Cloudflare hesabıyla** izin ver. Sonra sunucuyu yükle:

```powershell
npx.cmd wrangler deploy
```

Çıkan adres `https://notita-mcp.spor-defteri.workers.dev` olmalı. Farklıysa Claude'a söyle: `baglayici.html` bu adresi kullanıyor.

Gizli değerleri gir. Komut sorunca yapıştırıp Enter'a bas:

```powershell
npx.cmd wrangler secret put GOOGLE_CLIENT_SECRET
```

```powershell
npx.cmd wrangler secret put ALLOWED_EMAILS
```

İkincisine Notita'yı eşitlediğin Google hesabının e-postasını yaz. Bu liste boşken kimse bağlanamaz.

## 4. Telefonda eşitleme (sen)

Notita'da **••• → Google Drive ile eşitle**. Google hesabını seç, Drive iznini işaretli bırak. "Eşitlendi" yazınca Drive'daki dosya oluşmuştur.

## 5. Claude (sen)

1. claude.ai → **Ayarlar → Bağlayıcılar → Özel bağlayıcı ekle**.
2. Ad **Notita**, adres `https://notita-mcp.spor-defteri.workers.dev/mcp`.
3. **Bağlan** → Notita sayfasında **İzin ver** → 4. adımdaki Google hesabı. Google "doğrulanmadı" uyarısı verirse **Gelişmiş** üzerinden devam et.
4. Claude'a yaz: "Notita'da bugün ne var?" Telefondaki Claude aynı bağlayıcıyı görür.

## Site girişi

Notita sitesi de bu sunucudan giriş yapar (`src/web.js`, `/site/giris` ve `/site/oturum`): `ALLOWED_EMAILS` listesindeki hesap bir kez bağlanır, izni sunucu yeniler. Listede olmayan hesap siteyi kullanabilir ama saatte bir yeniden bağlanır.

## Güncelleme ve sorunlar

- **Kod değişince** (`mcp/src` ya da sunucunun kullandığı `js/` dosyaları): `npx.cmd wrangler deploy`.
- **Testler:** `npm.cmd test`. Google ve Drive taklit edilir, hiçbir şey yüklenmez.
- **"Kurulum bitmedi":** 2. ya da 3. adımdaki bir değer eksik.
- **"Bu hesap izinli değil":** `ALLOWED_EMAILS` değerini yeniden gir.
- **"Drive'da Notita verisi yok":** 4. adım yapılmamış ya da başka Google hesabıyla yapılmış.
- **"Google izni geçersiz":** Claude'da bağlayıcının bağlantısını kesip yeniden bağlan.
- **Hata kayıtları:** `npx.cmd wrangler tail`. "Exceeded CPU" görünürse ücretsiz planın işlemci sınırı aşılmıştır.
- **Bağlantıyı tamamen kesmek:** Claude'da bağlayıcıyı kaldır ve https://myaccount.google.com/permissions sayfasından izni sil.
