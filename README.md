# Notita

Kişisel, özel not yakalama ve film/anime/kitap arşivi; bağımlılıksız PWA, veri tamamen cihazda (IndexedDB).

Takvim, uygulamanın kendi takvimidir; Google hesabı gerekmez. Ayın altında seçili günün saatlik şeridi durur. Boş bir saate dokununca o saatte bir saatlik etkinlik yazılır. Etkinliğe dokununca notu açılır; saat aralığı düzenleyicideki Saat alanından değişir. Bugün’ün etkinlikleri “Bugünün planı”nda görünür. Takvim’de güne not ekleyebilir, Bugün’de hatırlatıcıları ve geçmiş yılların notlarını görebilirsin. Rutin adına dokunarak seri sayılarını açabilir ve son 26 haftanın tiklerini düzenleyebilirsin.

## Çalıştırma

Klasörde `py -3 -m http.server 8080` ya da `npx serve -l 8080` çalıştır, sonra http://localhost:8080 adresini aç.
Not: service worker için dosyayı doğrudan (file://) açma, sunucu gerekir.

## Yapı

- `index.html`: giriş sayfası
- `css/style.css`: açılış yolundaki stiller; `css/calendar.css` ve `css/routines.css` ilk ihtiyaçta yüklenir
- `js/app.js`: başlatma, durum, yönlendirme (açılış yolu)
- `js/intro.js`: açılış animasyonu (yalnız sıfırdan açılışta)
- `js/profile.js`: ad ve profil fotoğrafı (yalnız bu cihazda)
- `js/sort.js`: Kütüphane ve ortak liste sıralaması
- `js/db.js`: IndexedDB katmanı
- `js/model.js`: veri modeli, tarih ve hatırlatıcı mantığı, link/tür tespiti
- `js/ui.js`: ortak arayüz parçaları
- `js/now.js`, `js/today.js`: Bugün ekranının saat mantığı (saf) ve çizimi; `js/drafts.js`: kaydedilmemiş düzenleyici yazıları
- `js/calendar.js`: Takvim sekmesi, ay ızgarası ve saatlik gün şeridi (tembel yüklenir)
- `js/routines.js`: rutin ayrıntısı ve rutin yönetimi (tembel)
- `js/editor.js`: not düzenleyici (tembel, açılıştan sonra boşta önceden getirilir)
- `js/backup.js`: içe/dışa aktarma ve yedek doğrulama (tembel)
- `tools/perf/bench.mjs`: ağ kısıtlı açılış ölçümü; `tools/e2e/takvim-e2e.mjs`: Chrome ile uçtan uca senaryolar (`node tools/e2e/takvim-e2e.mjs`)
- `manifest.webmanifest`: PWA tanımı
- `sw.js`: çevrimdışı önbellek
- `icons/`: uygulama simgeleri
- `js/friends.js`, `js/friends-core.js` (saf mantık), `js/friends-sync.js`, `js/friends-db.js`, `js/pick-dialog.js`: arkadaşlar, ortak listeler ve rastgele seçme (tembel); sunucusu `arkadas/`
- `mobil/`: Android uygulaması (Capacitor); `js/native.js`, `js/alerts.js` yalnız orada çalışır

## Veri

Her not alanları tek satırda: `id`, `createdAt`, `updatedAt`, `kind` (not | link | tarif | film | anime | kitap), `title`, `text`, `url`, `source`, `rating` (1-5 ya da null), `review`, `groupId`, `date` (seçilen gün, `YYYY-MM-DD` ya da null), `status` (todo | done ya da null), `doneAt` (izlendiği/bitirildiği an ya da null), `remindAt` (`YYYY-MM-DD` ya da yerel `YYYY-MM-DDTHH:MM`; ya da null), `remindDone` (boolean), `event` (`date` gününde `{ start: 'HH:MM', end: 'HH:MM' }` saat aralığı ya da null), `inbox` (boolean).

IndexedDB ve JSON yedeği şema 4 kullanır. Yedek notları, grupları, rutinleri ve tikleri içerir. Eski şema 1–3 yedekleri de içe aktarılabilir. Eski sürümün Google Takvim önbelleği (`gcal` deposu) açılışta boşaltılır; depo şema sürümü değişmesin diye durur.

## Paylaş

Android'de uygulama yüklenince paylaş menüsünde görünür (manifest `share_target`, GET ile `title`, `text`, `url`).

Paylaşılan kayıt grupsuz ve `inbox: true` olarak Bugün ekranındaki **Gelen** bölümüne düşer. Klasör düğmesi (`js/inbox.js`, tembel) hepsini tek ekranda gruplara ayırır; öneri `suggestGroup`: önce metinde geçen grup adı, sonra aynı siteden en çok kullanılan grup. Düzenleyicide gruba konan kayıt da Gelen'den çıkar. iOS Safari paylaşım hedefini desteklemez.

## Güncelleme

`sw.js` içindeki `CACHE` sürümünü (`notita-v55`) her yayında artır; `index.html` içindeki `app-version` de aynı sayıyı taşır.

Kabuk önbellek-önce açılır; yeni sürüm arka planda iner, bir sonraki açılışta görünür.
