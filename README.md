# Notita

Kişisel, özel not yakalama ve film/anime/kitap arşivi; bağımlılıksız PWA, veri tamamen cihazda (IndexedDB).

## Çalıştırma

Klasörde `py -3 -m http.server 8080` ya da `npx serve -l 8080` çalıştır, sonra http://localhost:8080 adresini aç.
Not: service worker için dosyayı doğrudan (file://) açma, sunucu gerekir.

## Yapı

- `index.html`: giriş sayfası
- `css/style.css`: stiller
- `js/app.js`: başlatma
- `js/db.js`: IndexedDB katmanı
- `js/model.js`: veri modeli, link/tür tespiti, içe/dışa aktarma
- `js/ui.js`: arayüz
- `manifest.webmanifest`: PWA tanımı
- `sw.js`: çevrimdışı önbellek
- `icons/`: uygulama simgeleri

## Veri

Her not alanları tek satırda: `id`, `createdAt`, `updatedAt`, `kind` (not | link | tarif | film | anime | kitap), `title`, `text`, `url`, `source`, `rating` (1-5 ya da null), `review`.

Dışa aktarma dosyası: `{ app: "notita", schema: 1, exportedAt, notes: [...] }`. İleride asistan bağlayıcısı bu düz JSON'u okuyup yazacak.

## Paylaş

Android'de uygulama yüklenince paylaş menüsünde görünür (manifest `share_target`, GET ile `title`, `text`, `url`).

## Güncelleme

`sw.js` içindeki `CACHE` sürümünü (`notita-v11`) her yayında artır.

Kabuk önbellek-önce açılır; yeni sürüm arka planda iner, bir sonraki açılışta görünür.
