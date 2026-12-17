# Takvim: haftalık gösterim ve Google Takvim özellikleri

İstek (arch, 2026-12-16): haftalık gösterim olsun; Google Takvim'de olup Notita'ya uyan hiçbir özellik eksik kalmasın.
Günlük gösterim çok beğenildi: görünüşü ve davranışı korunur, yeni görünümler ondan türetilir.

## Kapsam

| Google Takvim | Notita'da |
| --- | --- |
| Ay, gün | Var; ay + seçili günün saatlik şeridi ("Ay" görünümü) aynen kalır |
| Hafta, 3 gün, gün | Yeni: ortak saatlik ızgara, 7 / 3 / 1 sütun |
| Program (ajanda) | Yeni: bugünden ileri doğru gün gün liste |
| Yıl | Yeni: 12 küçük ay, dokununca o ay |
| Tüm gün etkinliği | Yeni gösterim: saati olmayan tarihli not, ızgaranın üstündeki "tüm gün" şeridinde |
| Çok günlü ve gece yarısını aşan etkinlik | Yeni: `endDate` |
| Tekrar (gün/hafta/ay/yıl, aralık, haftanın günleri, bitiş tarihi, kez sayısı) | Yeni: `repeat` |
| Tekrarda "yalnız bu / bu ve sonrakiler / tümü" | Yeni: düzenleme, taşıma ve silmede |
| Konum ve harita | Yeni: `location`, Google Haritalar bağlantısı |
| Etkinlik rengi | Yeni: `color`; boşsa grubun rengi |
| Etkinlikten önce hatırlatma | Yeni: `remindBefore` (dakika) |
| Sürükleyerek oluşturma, taşıma, süre değiştirme | Yeni |
| Doğal dille hızlı ekleme ("yarın 15:00 dişçi") | Yeni |
| Takvimleri göster/gizle | Yeni: grup süzgeci |
| Resmî tatiller | Yeni: Türkiye, cihazda sabit liste |
| Tarihe git, bugün, hafta numarası, hafta sonunu gizle | Yeni |
| Çoğalt, silmeyi geri al | Yeni |
| Klavye kısayolları | Yeni |
| .ics içe ve dışa aktarma | Yeni |
| Geçmiş etkinlikleri soluklaştırma | Yeni |
| Etkinlik arama | Var (Notlar'daki arama, sonuç kartı tarihi gösterir; takvimde `/` açar) |

**Bilerek dışarıda:** davetli, yanıt, Meet, paylaşılan takvim, randevu sayfası, çalışma yeri, oda: tek kişilik uygulamada karşılığı yok.
Bildirim: arch'ın kararıyla (2026-12-14) sarmalayıcı uygulama aşamasına bırakıldı. Birden çok hatırlatma da bildirimle anlam kazanır; o aşamada eklenir.

## Veri modeli (yeni alanlar isteğe bağlı; yedek şeması 5, IndexedDB sürümü aynı kalır)

Notun var olan alanları: `date` ('YYYY-AA-GG'), `event` ({start,end} 'SS:DD'), `remindAt`, `remindDone`.

- `endDate`: 'YYYY-AA-GG' | null. `date`'ten büyükse geçerlidir, değilse null. Dahil olan son gün. En çok 366 gün.
  `event` ile birlikteyse `event.end` son günün saatidir ve `start`'tan küçük olabilir. `endDate` yokken bugünkü kural sürer (end > start).
- `repeat`: null | `{ freq: 'day'|'week'|'month'|'year', interval: 1–99, days: [0–6], until: tarih|null, count: 1–999|null, except: [tarih…] }`.
  - `days` yalnız `week` için, 0 = Pazar (rutinlerle aynı); boşsa başlangıç gününün haftası günü. Hafta Pazartesi başlar.
  - `month`: ayın aynı günü; ayda o gün yoksa atlanır (Google gibi). `monthBy: 'weekday'` ise "ayın n. X günü" (5. hafta = son).
  - `year`: 29 Şubat yalnız artık yıllarda.
  - `until` ile `count` birlikte olmaz. `count` istisna günlerini de sayar. `except` başlangıç günleridir, sıralı ve tekil.
  - `date` her zaman ilk gündür; `date` yoksa `repeat` null olur.
- `location`: en çok 200 karakter, boş ''.
- `color`: `groupColors` içinden ya da null.
- `remindBefore`: null | tam sayı dakika, -1440…40320. Etkinlik başlangıcından (tüm günde 00:00'dan) geriye. Negatif: tüm gün etkinliğinde aynı gün saat (−540 = 09:00).
  Doluysa `remindAt` bundan hesaplanır: bugünden itibaren ilk gelecek hatırlatma. "Tamam" denince tekrarlı kayıtta `remindDone` olmaz, `remindAt` sonraki tekrara geçer; tekrar kalmadıysa `remindDone`.

Saf işlevler (`js/recurrence.js`, DOM yok, sunucu da kullanır):
- `normalizeRepeat(repeat, date)`, `normalizeEndDate(date, endDate)`
- `occurrences(note, from, to)`: aralığa değen tekrarlar `[{ note, date, endDate }]` (çok günlü olay aralığın başından önce başlamış olabilir). Uzak tarihlerde de hızlı: başlangıçtan gün gün yürümez (count olan kural hariç; o da sınırlı).
- `nextOccurrence(note, from)`
- `splitOccurrence(note, date, scope, changes)`: scope 'this' | 'following' | 'all'. Dönen: `{ update: not|null, create: not|null, remove: id|null }`.
  'this': özgün nota `except` eklenir, değişiklik tekrarsız yeni not olur. 'following': özgünün `until`'i önceki gün olur (count azaltılır), yeni not kalan kuralla başlar. İlk tekrarda 'following' = 'all'.
  Hiç tekrar kalmazsa özgün silinir. `changes: null` silme demektir.
- `repeatText(note)`: "Her hafta Sal, Per · 12 Ocak'a kadar" gibi kısa Türkçe metin.

Korunacak: 90 günlük silme izleri, `updatedAt` kuralı (`nextUpdatedAt`), `mergeArchives`, Drive doğrulaması. Eski kayıtlar ve eski yedekler aynen açılır.

## Görünümler

Takvim başlığında ay adının yanında görünüm seçici: **Program · Gün · 3 Gün · Hafta · Ay · Yıl**. Telefonda (< 900 px) uygulama her açılışta **Gün** sayfasıyla başlar (arch, 2026-12-17): üstte noktalı küçük ay, altında seçili günün çizelgesi. Telefonda **Ay**, kayıt adlarını gösteren tam aydır; güne dokununca Gün sayfası açılır. Geniş ekranda Gün saatlik ızgara, Ay adlı ay ile gün çizelgesinin yan yana hâlidir ve son seçim hatırlanır (`localStorage`; ilk açılışta Ay).
Telefonda (320–430 px) tek satıra sığan, dokunması kolay (en az 44 px) bir menü; "Bugün" düğmesi her görünümde.

**Saatlik ızgara (Gün / 3 Gün / Hafta)**
- Üstte gün başlıkları (kısa gün + numara, bugün vurgulu) ve "tüm gün" şeridi sabit kalır; çok günlü olay şeritte günler boyunca tek çubuk. Üç satırdan fazlası "+2" ile açılır.
- 00–24 arası kaydırılır, açılışta şu anki saate (bugün görünmüyorsa 08:00'e) gelir. Solda saatler, kırmızı "şimdi" çizgisi.
- Bloklar günlük şeritteki görünüşle aynı: grup rengi, sol çizgi, çakışanlar yan yana. Dar sütunda yalnız ad; taşma yok.
- Yana kaydırma ve oklar görünüm kadar ilerler; başlığa dokununca günü açar.
- Hafta numarası küçük yazıyla; "hafta sonunu gizle" seçeneği.
- Rutin tikleri ızgarada görünmez, "tüm gün" şeridinde küçük tik satırı olur.

**Ay**: bugünkü görünüm. Geniş ekranda (≥ 900 px) hücrelerde en çok 3 etkinlik adı ve "+N".
**Program**: boş günler atlanır; gün başlığı + satırlar (saat, ad, grup rengi, konum, tekrar işareti). Aşağı indikçe devamı gelir, yukarıda "önceki günler".
**Yıl**: 12 ay, etkinlik olan günlerde nokta.

Tatiller gün başlığında ve tüm gün şeridinde sakin renkte yazar; kapatılabilir.

## Etkileşim

- Boş yere dokunma: o saatten 1 saatlik yeni kayıt (bugünkü yakalama alanı açılır). Fareyle sürükleme: seçilen aralık.
- Bloğa basılı tutup sürükleme (farede doğrudan): 15 dakikalık adımlarla taşıma, yan güne de. Alt kenardan süre değiştirme. Kaydırmayı ve sekme kaydırmasını bozmaz. Sonra "Taşındı · Geri al".
- Klavyeyle de aynı iş: blok odaktayken Alt+oklar taşır, Alt+Shift+yukarı/aşağı süreyi değiştirir.
- Tekrarlı kayıtta taşıma, kaydetme ve silme önce "Yalnız bu · Bu ve sonrakiler · Tümü" sorar (`<dialog>`).
- Kısayollar (yazı alanında değilken, takvim sekmesinde): b bugün, g gün, 3, h hafta, a ay, y yıl, p program, sol/sağ ok, n yeni, / ara, ? liste.
- Düzenleyicide tarih varken: tüm gün / saat, bitiş günü, tekrar, konum (harita bağlantısı), renk, hatırlatma (önceden seçenekler ya da özel gün-saat), çoğalt. Az kullanılanlar "Daha fazla" altında; ekran sade kalır.
- Hızlı ekleme: yakalama alanındaki metinde tarih/saat bulunursa altında tek dokunuşla uygulanan öneri: "Yarın 15:00 → takvime". Kendiliğinden uygulanmaz.

Doğal dil (`js/quickdate.js`, saf): bugün, yarın, öbür gün, haftaya, gün adları (bu/gelecek), "12 ocak", "12.01", "12 ocak 2027", "3 gün sonra", saat "15:00", "15.30", "saat 3'te", "akşam 8", "14-16", "14:00–15:30", "her gün / her salı / her ay / her yıl / hafta içi". Dönen `{ date, event, repeat, title }` ya da null. Belirsizse öneri vermez ("5 elma", "3 kişi" tarih değildir).

## Aktarma

`js/ics.js` (saf): `toIcs(notes, groups)` ve `fromIcs(text)`. VEVENT: UID, DTSTART/DTEND (DATE ve DATE-TIME; Z ve TZID → yerel saat), SUMMARY, DESCRIPTION, LOCATION, RRULE, EXDATE, RECURRENCE-ID, VALARM TRIGGER. Satır katlama ve kaçış. DTEND tüm günde dışlayıcıdır.
Desteklenmeyen RRULE'da kayıt ilk günüyle alınır ve kaç kayıtta böyle olduğu söylenir. Aynı UID ikinci kez eklenmez (`icsUid` alanı). Menüde "Takvim dosyası içe aktar (.ics)" ve "dışa aktar".

## Tatiller

`js/holidays.js` (saf): `holidaysFor(year)` → `[{ date, name, half }]`. Sabit tatiller her yıl; dini bayramlar Diyanet takviminden doğrulanmış tablo (2025–2027), tablo dışındaki yılda gösterilmez.

## Kalite ölçütleri

- 900 kayıt ve 100 tekrarlı kuralla görünüm değişimi telefonda akıcı: hafta çizimi 4x yavaşlatılmış işlemcide 50 ms'nin altında.
- 320, 390, 768, 1280 px; açık ve koyu tema; yatay taşma yok. Metin karşıtlığı AA. Klavye ve ekran okuyucu yolu her işte var. `prefers-reduced-motion`.
- Takvim modülleri tembel yüklenir; açılış süresi artmaz. Yeni dosyalar `sw.js` SHELL'e girer.
- Bağımlılık yok, vanilla ES modülleri, var olan yardımcılar kullanılır. Arayüz metni Türkçe ve kısa.
- Yollar göreli; IndexedDB ve `fetch` dışında platforma özgü şey yok (Capacitor/Tauri hedefi).

## İkinci denetimden sonra eklenenler (2026-12-16)

- Ay ızgarasında sürükleyerek taşıma, çok günlü kayıt açma ve çubuğun ucundan uzatma (geniş ekran); aynısı tüm gün şeridinde (`js/day-drag.js`).
- Ayda çok günlü kayıt tek kesintisiz çubuk (`weekRows`).
- Delete/Backspace ile silme, Ctrl+C / Ctrl+V, Ctrl (ya da Alt) ile sürükleyerek kopyalama.
- Haftanın ilk günü: Pazartesi, Pazar, Cumartesi.
- Bilerek yok: etkinlik başına saat dilimi (saatler duvar saatidir; .ics içe aktarırken çevrilir).
- Dinî bayram tablosu 2027'de biter; 2028 öncesi `js/holidays.js` güncellenmeli.
