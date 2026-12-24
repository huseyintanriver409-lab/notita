# Arkadaşlar ve ortak listeler: plan

**Durum (2026-12-24):** yayında (v54: ortak liste Kütüphane'nin içinde, kapak ve kişi başına not); sunucu Cloudflare'de kurulu, gerçek telefonda henüz denenmedi. Sunucu `arkadas/` (sözleşme `SOZLESME.md`, kurulum `KURULUM.md`), arayüz `js/friends*.js`. İkinci cihaz tek kullanımlık cihaz koduyla bağlanır; hesap yalnız kodla açılır. İstek arch'tan ve arkadaşından; yakın gelecekte 2 kişi kullanacak.

## İstenen (arch'ın anlatımı)

Spotify'daki gibi:

1. Herkesin kendi kütüphanesi vardır; arkadaşlar birbirinin kütüphanesini ve puanlarını görür.
2. Arkadaş, paylaşılan bir kodla eklenir.
3. Arkadaşlarla ortak listeler açılır ("Birlikte izlenecekler" gibi, birden çok olabilir).
4. Listeden rastgele seçme olur.

"Tek ortak oda" fikri önerildi, arch bunun yerine yukarıdaki arkadaş + liste modelini istedi.

## Ekranlar

- **Kütüphane → Arkadaşlar:** arkadaş satırları ve "Arkadaş ekle" (kod göster / kod gir).
- **Arkadaşın kütüphanesi:** salt okunur; aynı kapaklar, tür ve durum süzgeci, onun puanı ve varsa benimki yan yana. "Listeme ekle" eseri kendi kütüphaneme alır.
- **Ortak liste:** ad, üyeler, eserler. İki taraf da ekler ve çıkarır. Eserde kimin eklediği ve herkesin puanı görünür.
- **Rastgele seç:** ortak listede ve kendi kütüphanemde. Varsayılan havuz: hiçbirimizin bitirmediği eserler. Tür süzgeci ve "Başka seç" (aynı turda aynı eser yeniden çıkmaz).
- Sade tasarım: yeni alt sekme yok, süslü çark/animasyon yok.

## Gizlilik (değişmez)

- Sunucuya yalnız eserler gider: ad, tür, durum, puan. Alanlar izin listesiyle seçilir; yeni bir alan kendiliğinden gitmez.
- Notlar, linkler, tarifler, takvim, görev, rutin ve hatırlatıcılar **asla** gitmez. Bunun testi olmalı (`isMedia` olmayan hiçbir kayıt yüklenmez).
- Eserin `text` alanı kişisel not taşıyabilir: gönderilmez.
- Eleştiri varsayılan olarak kapalı; kişi isterse açar. Tek eser gizlenebilir.
- Kullanıcının kendi yüklediği kapak (`data:`) gönderilmez; kapağı karşı cihaz `js/covers.js` ile kendisi bulur.
- Arkadaşlıktan çıkınca iki taraf da erişimi kaybeder. "Paylaşımı kapat ve verimi sil" sunucudaki her şeyi siler. `gizlilik.html` güncellenir.

## Teknik öneri

- **Ayrı Cloudflare Worker ve D1 veritabanı.** `notita-mcp`'ye eklenmez: orada Drive erişimi ve 10 ms işlemci sınırı var, dışarıya açık yeni uçlar o riski büyütmesin. Ücretsiz sınırlar başlamadan resmi belgeden doğrulanır.
- **Kimlik:** paylaşımı açınca sunucu rastgele bir gizli anahtar verir (sunucuda yalnız özeti durur). Google girişi istenmez, arkadaşın Drive bağlaması gerekmez.
- **Aynı kişinin ikinci cihazı:** anahtarın telefon ve bilgisayar arasında nasıl taşınacağı ilk karardır (Drive eşitlemesiyle ya da cihaz ekleme koduyla). Anahtar yedek dosyasına düz yazılmamalı.
- **Arkadaş kodu:** tek kullanımlık, kısa ömürlü, tahmin denemesine karşı sınırlı. Kodu giren istek gönderir, kod sahibi onaylar.
- **Yetki her istekte sunucuda denetlenir:** arkadaş değilse kütüphane, üye değilse liste okunamaz.
- **Kütüphane yayını:** değişince tek parça anlık görüntü yüklenir; notlardaki birleştirme mantığı burada gerekmez.
- **Liste öğeleri:** her öğe ayrı satırdır; iki kişi aynı anda eklerse ikisi de kalır.
- **Aynı eser farklı ad:** "Pan'ın Labirenti (El laberinto del fauno)" ile "Pan's Labyrinth". Önce ad normalleştirme (parantez içi ad, yıl, `coverQueries`), eşleşmezse kullanıcı elle eşler. Yanlış birleştirmek, birleştirmemekten kötüdür.
- Çevrimdışıyken son görülen hâl gösterilir. Paylaşım kapalıyken uygulama bu sunucuya hiç istek atmaz.

## Tuzaklar

- v50 ve öncesi, `deleted` içinde tanımadığı depo adı görünce Drive eşitlemesini tümden keser; v51 de yeni bir depo adı için aynısını yapar. Yeni yerel veri Drive'a girecekse `js/alarms.js`'teki `removed` satırı yolu izlenir.
- Eserler `notes` deposunda, `isMedia(kind)` ile ayrılır; özel türler `kinds` deposundadır (karşı tarafta tür adı ve simgesi de gerekir).
- Her sürümde `?v=` ve `sw.js` CACHE artar; yeni dosyalar `SHELL` listesine girer.

## Sıra

1. Sunucu ve yetki testleri (yerel, `wrangler dev`).
2. Arkadaş ekleme ve arkadaşın kütüphanesi.
3. Ortak listeler ve rastgele seçme.
4. Bağımsız güvenlik denetimi, iki tarayıcı profiliyle uçtan uca deneme (örnek veriyle).
5. **arch onayıyla:** D1 veritabanını açma, Worker'ı yükleme, push, APK.

Kendi kütüphanesinde rastgele seçme sunucu istemez; istenirse tek başına önce yayınlanabilir.
