# Notita arkadaşlar sunucusu: sözleşme

Ayrı Cloudflare Worker + D1. Küçük (birkaç kişi), ama internete açık. Bağımlılıksız düz JavaScript (ESM), çerçeve yok. Ücretsiz plan: istek başına 10 ms işlemci, 50 sorgu, sorgu başına 100 bağlı değer, satır 2 MB.

## İlkeler
- Her istek JSON; hata biçimi `{ "error": "<kod>" }`. Kimlik: `Authorization: Bearer <anahtar>`. Anahtar 32 rastgele bayt (base64url); D1'de yalnız SHA-256 özeti durur. Çerez yok.
- **Yetki SQL'in kendisinde** denetlenir (ör. `INSERT ... SELECT ... WHERE EXISTS(üyelik)`, `DELETE ... WHERE ... AND EXISTS`), önce oku sonra yaz yarışı bırakılmaz. Arkadaş/üye olmayana var olmayan kayıtla aynı cevap: 404 `yok`.
- İçerik, ad, kod, anahtar asla günlüğe yazılmaz. Beklenmeyen hata: 500 `hata`, ayrıntı sızmaz.
- Bütün cevaplarda `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. CORS yalnız izinli kökenlere: `ORIGINS` değişkenindeki virgüllü liste (yayın: `https://huseyintanriver409-lab.github.io,https://localhost`); eşleşen kökeni geri yazar, `Vary: Origin`. OPTIONS desteklenir (Authorization, Content-Type; GET, POST, PUT, DELETE).
- Gövde boyutu akışta sayılarak sınırlanır (Content-Length'e güvenilmez): `/library` 1 MB, ötekiler 16 KB. Aşan 413 `buyuk`. Bozuk JSON / alan: 400 `gecersiz`.
- Alanlar izin listesiyle okunur; tanınmayan alan saklanmaz.

## Kişi, cihaz, kod
- Kayıt herkese açık DEĞİL: hesap yalnız kodla açılır. Kod ya `SETUP_CODE` gizli değeridir (sunucu sahibi, tekrar kullanılabilir; tanımsızsa ya da 16 karakterden kısaysa hiç kabul edilmez; sabit zamanlı karşılaştır) ya da bir arkadaş kodu.
- Kod: 8 karakter, `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (31 harf) içinden yansız rastgele, tek kullanımlık, 15 dakika. D1'de yalnız özeti. Girişte boşluk/tire atılır, büyük harfe çevrilir. Kullanım atomik olmalı (iki eşzamanlı giriş aynı kodu iki kez kullanamaz) ve hesap açma/istek yazma ile birlikte ya hep ya hiç.
- Türü `friend` ya da `device`. Aynı kişinin aynı türdeki yeni kodu eskisini geçersiz kılar.
- **Güvenilen kişi:** `SETUP_CODE` ile açılmış ya da en az bir kabul edilmiş arkadaşı olan. Güvenilmeyen kişi yalnız: GET /state, POST /request, DELETE /me, POST /signout, cihaz işlemleri. Ötekilerde 403 `onay`.
- Başarısız kod denemesi: IP başına saatte 20, ayrıca kişi başına saatte 20; aşınca 429 `bekle` (doğru kod da reddedilir). IP düz yazılmaz: `HMAC(SETUP_CODE, ip)` özeti (IPv6'da /64), bir saatten eskiler sonraki isteklerde silinir. Sınır aşıldıktan sonra yazma yapılmaz.
- Sınırlar: kişi başına 50 arkadaş (bekleyenler dahil), 10 cihaz, 50 liste; liste başına 20 üye, 500 eser; bir kişinin listelere eklediği toplam 2000 eser. Aşan 409 `dolu`.

## Uçlar
| Uç | Gövde → cevap |
|---|---|
| POST /join | `{code, as:'new'\|'device', name?}` → 201 `{token, me:{id,name}}`. `new`: kurulum ya da arkadaş kodu + ad; arkadaş koduyla hesap açılır ve kod sahibine bekleyen istek yazılır. `device`: yalnız cihaz kodu; aynı kişiye yeni anahtar. Tür uymazsa 400 `kod` ve kod TÜKENMEZ (ama başarısız deneme sayılır). |
| GET /state | `{me:{id,name,reviews,trusted,hidden:[k],libraryAt,devices:n}, friends:[{id,name,libraryAt}], requests:[{id,name}], sent:[{id}], lists:[{id,name,owner,average,members:[{id,name}],items:[{id,kind,title,custom,addedBy,addedAt}]}]}`. `requests` bana gelen bekleyenler; `sent` benim gönderdiklerim, adı AÇIKLAMADAN. Sorgu sayısı liste sayısından bağımsız olsun. |
| POST /code | `{kind:'friend'\|'device'}` → `{code, expiresAt}` |
| POST /request | `{code}` arkadaş kodu → `{ok:true}`. Kendi kodum: 400 `kendi` (tükenmez). Zaten arkadaş ya da benim bekleyen isteğim varsa ok, çiftlenmez. Karşı taraf bana zaten istek göndermişse doğrudan arkadaş olunur. |
| POST /requests/:id | `{accept:boolean}`; yalnız isteğin gönderildiği kişi |
| DELETE /requests/:id | gönderen kendi bekleyen isteğini geri alır |
| DELETE /friends/:id | iki yönlü biter. Ayrıca: benim kurduğum listelerden o, onun kurduklarından ben çıkarılırız. Tek batch. |
| GET /library/:id | arkadaşın (ya da kendimin) yayını, saklanan JSON metni AYRIŞTIRILMADAN döner: `{works,kinds}`; yayın yoksa `{"works":[],"kinds":[]}` |
| PUT /library | `{works:[{k,title,kind,status,score,review?}], kinds:[{id,name,icon,verb}]}` → `{libraryAt}` (içerik aynıysa değişmez). k: `^[a-f0-9]{16}$`, tekil; title 1–300; kind `^[a-z0-9-]{1,64}$` ama `not`,`link`,`tarif`,`all` yasak; status `todo`/`done`/null; score 1–100 tam sayı/null; review ≤ 5000, YALNIZ kişinin `reviews` ayarı açıksa saklanır. En çok 5000 eser, 100 tür; tür: id aynı desen, name 1–24, icon `^[a-z]{1,20}$`, verb izle/oku/dinle/oyna/gez. Geçersiz satır tüm isteği 400 yapar. `hidden` içindeki k'lar sunucuda da elenir. |
| POST /settings | `{name?, reviews?, hide?:[k], show?:[k]}` → `{ok:true}`. `reviews:false` ve `hide` saklanan yayından eleştirileri / eseri HEMEN siler (aynı batch; eşzamanlı PUT ile yarışta gizli olan geri gelmemeli — ör. sürüm sütunuyla koşullu yazma ve yeniden deneme). En çok 5000 gizli. |
| POST /lists | `{name, members:[id], average?}` → 201 `{id}`; üyeler arkadaşım olmalı, değilse 404 ve liste oluşmaz |
| POST /lists/:id | `{name?, average?}` (en az biri) adı ve ortalama puan ayarını değiştirir; her üye. `average` doğru/yanlış, varsayılan yanlış; yalnız gösterim ayarıdır, ortalamayı istemci hesaplar |
| DELETE /lists/:id | yalnız kuran; kuran olmayan üye 403 `kuran`, üye olmayan 404 |
| POST /lists/:id/members | `{id}` yalnız kuran, yalnız kendi arkadaşını |
| DELETE /lists/:id/members/:userId | üye kendini, kuran başkasını çıkarır; kuran kendini çıkaramaz (400) |
| POST /lists/:id/items | `{title, kind, custom?:{name,icon,verb}}` → `{id}`. Aynı listede aynı tür + aynı katlanmış ad bir kez durur (UNIQUE); ikinci ekleyen var olanın kimliğini alır. Katlama: NFKD, küçük harf, ı→i, birleşen işaretler ve kesme silinir, noktalama→boşluk, boşluklar tek. Katlanınca boş kalan ad için kırpılmış özgün ad kullanılır. |
| POST /lists/:id/items/:itemId | `{title+kind, custom?, cover?, remark?}` (en az biri) → `{ok:true}`; her üye. `title` ve `kind` birlikte gelir, eserin adını ve türünü düzeltir; listede aynısı varsa 409 `var`. `cover`: `null` otomatik, `'none'` kapaksız ya da tanınan dört görsel sunucusundan birinin https adresi. `remark`: kişinin KENDİ notu, kırpılmış en çok 1000 karakter, boşsa silinir; kişi başına en çok 2000 not (409 `dolu`). `GET /state` içinde eser `cover` ve `remarks:[{id,text,at}]` taşır. Listeden çıkanın, çıkarılanın ve arkadaşlığı bitip listeden düşenin o listedeki notları silinir. |
| DELETE /lists/:id/items/:itemId | her üye; esere yazılmış bütün notlar da gider |
| POST /signout | bu cihazın anahtarını siler; son cihazsa 409 `son` (hesap sahipsiz kalmasın, `DELETE /me` kullanılır) |
| POST /devices/clear | bu cihaz dışındaki bütün anahtarları ve bekleyen cihaz kodunu siler |
| DELETE /me | kişinin sunucudaki HER ŞEYİ: kişi, cihazlar, kodlar, arkadaşlıklar, yayın, gizliler, kurduğu listeler (herkesten), başka listelere eklediği eserler, üyelikler, deneme sayaçları |

Ad: kırpılmış, 1–40 karakter, denetim karakteri yok. Liste adı 1–60. Kimlikler `crypto.randomUUID()`. Zamanlar ISO metni.
