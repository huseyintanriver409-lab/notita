# Notita Android uygulaması

Web uygulamasının aynısı, Capacitor ile paketlenir: yazı tipleri ve kod uygulamanın içindedir, internetsiz açılır.
Ek olarak telefon bildirimi, paylaş menüsü, geri tuşu, İndirilenler'e yedek ve Google'ın yerel izin ekranı vardır.

- `hazirla.mjs`: web dosyalarını `www/` klasörüne kopyalar, yazı tiplerini ekler.
- `apk.ps1`: derler, imzalar, `C:\Android\apk\Notita.apk` olarak bırakır. Sürüm `sw.js` içindeki numaradır.
- `android/.../NotitaPlugin.java`: paylaşım, dosya, yazdırma, tema, Google izni. Web karşılığı `js/native.js`.
- `js/alerts.js`: hangi hatırlatmanın ne zaman çalacağı. Saatsiz hatırlatma 09:00'da bildirilir.
- Hatırlatıcılar (ilaç, takviye; `js/alarms.js`): bildirim telefonda her gün kendiliğinden yinelenir, uygulamanın açılması gerekmez. Ayrı bildirim kanalı: `alarm`.

```powershell
npm.cmd ci
```

```powershell
npm.cmd run apk
```

## İmza

Anahtar ve parolası `C:\Android\anahtar\notita.keystore` ve `notita.properties` dosyalarındadır, depoya girmez.
İkisi de yedeklenmeli: kaybolursa uygulama güncellenemez, silip yeniden kurmak gerekir.

## Google Drive eşitlemesi (bir kez)

https://console.cloud.google.com/auth/clients?project=spor-defteri-513413 → **İstemci oluştur** → **Android**

- Ad: `Notita Android`
- Paket adı: `io.github.huseyintanriver409lab.notita`
- SHA-1: `3E:89:B2:71:C9:9D:07:16:E6:48:2B:0A:AF:BE:00:94:C6:36:36:9E`

Kimlik uygulamaya yazılmaz; Google uygulamayı paket adı ve imzadan tanır. Uygulamanın yeniden derlenmesi gerekmez.
