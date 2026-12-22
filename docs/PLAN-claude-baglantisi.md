# Notita ↔ Claude bağlantısı: plan

**Durum (2026-12-16):** 1. ve 2. aşamanın kodu yazıldı ve denetlendi. Gerçek Google ve Cloudflare ile denenmedi. Kalan adımlar: [mcp/KURULUM.md](../mcp/KURULUM.md).

## Amaç

Telefondaki Claude uygulamasından (ve claude.ai'dan) Notita'yı okuyup değiştirebilmek:
"Solaris'e 85 ver", "cumartesi 14:00 Dersler grubuna ders ekle", "bu haftaki notlarımı özetle",
"Yemek planı grubundaki tarifleri listele" gibi.

## Neden doğrudan olmuyor

Notita'nın bütün verisi telefonun tarayıcı hafızasında (IndexedDB) duruyor. Claude oraya ulaşamaz.
Verinin, Claude'un da erişebildiği bir yerde, senin hesabında durması gerekiyor.

## Önerilen yol (Spor Defteri'nde çalışan yapı)

```
 Telefon / bilgisayar                 Google Drive (senin hesabın)          Cloudflare (ücretsiz)
 ┌──────────────┐   eşitleme   ┌───────────────────────────┐   okur/yazar  ┌────────────────────┐   MCP   ┌────────┐
 │ Notita (PWA) │ ◄──────────► │ gizli uygulama klasörü:   │ ◄───────────► │ notita-mcp sunucusu │ ◄─────► │ Claude │
 │  IndexedDB   │              │ notita.json               │               │ (Worker)            │         └────────┘
 └──────────────┘              └───────────────────────────┘               └────────────────────┘
```

- **Drive'daki gizli klasör (appDataFolder):** Drive listende görünmez. Yalnız Notita'nın Google istemcisi görür.
  Notita'ya verilen izin yalnız bu klasöre: öteki Drive dosyalarını göremez.
- **Önemli kısıt:** bu klasör Google istemcisine bağlı. Bu yüzden Notita ile sunucu **aynı Google istemcisini** kullanmalı.
- Veri Cloudflare'de saklanmaz. Sunucuda yalnız Claude'a verilen erişim anahtarı ve Google yenileme anahtarı durur, şifreli olarak.

## 1. aşama: Notita ↔ Drive eşitlemesi

### Drive'daki dosya

`notita.json` dosyası bugünkü dışa aktarma biçimini kullanır (`schema 4`: notlar, gruplar, rutinler, tikler). Üstüne iki alan eklenir:

- `deleted`: silme izleri (`{ store, id, deletedAt }`). Silinen bir kaydın öteki cihazdan geri gelmesini önler. 90 günden eski izler atılır.
- `rev` ve `writtenBy`: son yazan cihaz ya da sunucu. Hata ayıklamak için.

### Birleştirme kuralları

| Ne | Kural |
| --- | --- |
| Not, eser, grup, rutin | Kayıt kayıt karşılaştırılır; `updatedAt` daha yeni olan kazanır |
| Silme | Silme izi, kaydın `updatedAt` değerinden yeniyse kayıt silinir; kayıt sonradan düzenlendiyse kayıt kazanır |
| Rutin tikleri | İki tarafın birleşimi, silme izleriyle çıkarılır |
| Grubu silinmiş not | Grupsuz kalır (bugünkü davranış) |
| Gelen kutusu, hatırlatıcı, etkinlik | Notun alanları; notla birlikte taşınır |

Bu, tek kullanıcı ve birkaç cihaz için yeterli. Aynı notu iki cihazda aynı dakikada düzenlersen son kaydeden kazanır.

### Ne zaman eşitler

- Uygulama açılınca ve sekmeye geri dönülünce
- Bir değişiklikten 2 saniye sonra (art arda değişiklikler tek seferde gider)
- Elle: ••• menüsünde "Şimdi eşitle"
- İnternet yoksa sessizce bekler; bağlantı gelince dener. Uygulama çevrimdışı çalışmaya devam eder.

### Giriş

- ••• menüsüne **Google Drive ile eşitle** eklenir. İlk açılışta Google girişi ve izin ekranı gelir.
- Kapsam yalnız `drive.appdata`. Erişim anahtarı yalnız bellekte tutulur, kalıcı olarak saklanmaz. Süresi dolunca sessizce yenilenir. Olmazsa "yeniden bağlan" uyarısı çıkar.
- Eşitleme kapalıyken Notita bugünkü gibi çalışır.

### Kod değişiklikleri (tahmini)

- `js/sync.js` (yeni, tembel yüklenir): Drive okuma ve yazma, birleştirme, zamanlama.
- `js/model.js`: saf `mergeArchives(local, remote)` fonksiyonu; birim testleri burada yoğunlaşır.
- `js/db.js`: silme izleri için yeni `deleted` deposu (IndexedDB sürüm 5). Silme yolları (not, grup, rutin, tik) iz bırakır.
- `index.html`, `js/app.js`: menü düğmesi ve durum satırı ("Eşitlendi 14:05").
- Testler: birleştirme kuralları için birim testleri. Sahte Drive ile iki ayrı tarayıcı sekmesi arasında uçtan uca senaryo: ekle, düzenle, sil, çakışma.

## 2. aşama: Claude bağlayıcısı (`mcp/` klasörü)

Spor Defteri'nin `mcp/` sunucusu örnek alınır: Cloudflare Worker, `@cloudflare/workers-oauth-provider`, Google girişi PKCE ile.

### Claude'un araçları

| Araç | Ne yapar |
| --- | --- |
| `ozet` | Bugün, bu hafta, hatırlatıcılar, rutin serileri, izlenecekler |
| `ara` | Metin, tür, grup, tarih ve durumla arar |
| `getir` | Bir kaydın tamamı |
| `ekle` | Not, link, tarif, film, anime ya da kitap ekler (grup, tarih, saat, hatırlatıcı, puan, eleştiri) |
| `guncelle` | Alanları değiştirir; puan, İzlendi, grup, etkinlik saati vb. |
| `sil` | Siler, silme izi bırakır |
| `grup_kaydet` | Grup ekler, renk ya da ad değiştirir (liste `ozet`'te) |
| `rutin_tikle` | Bir günün rutin tikini koyar ya da kaldırır |

- Her yazma işlemi Drive'daki dosyayı okur, birleştirir ve geri yazar. 1. aşamadaki birleştirme kodu iki tarafta da aynı (`model.js`'ten paylaşılır).
- Güvenlik: yalnız `ALLOWED_EMAILS` listesindeki hesap bağlanabilir. Gizli anahtarlar `wrangler secret` ile girilir, depoya yazılmaz.
- Google'ın dönüş sayfası GitHub Pages'te `baglayici.html` olur (Spor Defteri'ndeki gibi). Gizlilik sayfası da eklenir; Google bunu istiyor.

## Senin yapacakların (bir kez, yaklaşık 15–20 dakika)

Güncel ve ayrıntılı sıra: [mcp/KURULUM.md](../mcp/KURULUM.md).

1. **Google Cloud:** Spor Defteri projesinde (`spor-defteri-513413`) yeni bir **Notita web** OAuth istemcisi aç.
   Kaynak olarak `https://huseyintanriver409-lab.github.io` ekle. Yönlendirme adresini ben söyleyeceğim. İstemci gizli anahtarını kopyala.
2. **Cloudflare:** `mcp` klasöründe `npx wrangler login`, ardından `npx wrangler secret put GOOGLE_CLIENT_SECRET` (anahtarı sen yapıştırırsın), `npx wrangler secret put ALLOWED_EMAILS` ve `npx wrangler deploy`.
3. **Claude:** claude.ai → Ayarlar → Bağlayıcılar → Özel bağlayıcı ekle → `https://notita-mcp.<adın>.workers.dev/mcp`. Telefondaki Claude aynı hesapla bağlayıcıyı görür.
4. **Telefonda Notita:** ••• → Google Drive ile eşitle.

Parolalara, anahtarlara ve izin ekranlarına ben dokunmam; adımları tek tek yazarım.

## Karar bekleyenler

1. **Google istemcisi:** Önerim Spor Defteri projesinde ayrı bir "Notita web" istemcisi.
   Spor Defteri'nin kendi istemcisi de olur, ama o zaman iki uygulama aynı gizli klasörü paylaşır. İzinler de birbirine karışır.
2. **7 günlük izin sorunu:** Google, test modundaki uygulamanın iznini 7 günde bir düşürür. Çözüm: uygulamayı "yayınla" ve yalnız kendi e-postana izin ver.
   Spor Defteri'nde de aynı durum var. Proje ortak olduğu için tek seferde ikisi birden çözülür.
3. **Bilgisayardan da kullanım:** Eşitleme açılınca bilgisayardaki Notita da aynı veriyi görür. Bunu istiyor musun, yoksa yalnız telefon mu?

## Sıra, iş bölümü ve doğrulama

| Adım | Kim | Bitti sayılması için |
| --- | --- | --- |
| 1a. Birleştirme fonksiyonu ve birim testleri | Codex (gpt-6.2-astra) | Ekle, düzenle, sil, çakışma ve silme izi senaryoları geçer |
| 1b. Drive istemcisi, IndexedDB v5, menü | Codex | Sahte Drive ile iki sekmeli uçtan uca test geçer; eski veri kaybolmaz |
| 1c. Denetim | elestirmen (Sonnet) | Veri kaybı yolu yok |
| — Senin adımın: Google istemcisi | arch | İstemci kimliği elimde |
| 1d. Gerçek Drive ile deneme | arch + ben | Telefon ve bilgisayar aynı veriyi görür |
| 2a. MCP sunucusu ve araçlar | Claude (Codex limiti doluydu) | Worker birim testleri; araçlar sahte Drive'da doğru yazar |
| 2b. Denetim | elestirmen | Güvenlik: yalnız izinli e-posta, anahtarlar depoda değil |
| — Senin adımın: Cloudflare ve Claude | arch | Claude'dan "ozet" çalışır |
| 2c. Uçtan uca | arch + ben | Telefondaki Claude'dan eklenen not, Notita açılınca görünür |

Ben (Opus) işi bölerim, Codex'e verilecek görevleri yazarım ve sonuçları test ederim. Yayına almadan önce senden onay alırım.

## Son hedef: telefon uygulaması ve bilgisayar programı

**Karar (arch, 2026-12-14):** proje bitince Notita normal bir uygulamaya (Android) ve bilgisayar programına (Windows) dönüştürülecek.
Kod web tabanında kalır, üstüne sarmalayıcı eklenir:

- Android: Capacitor (Spor Defteri APK'sındaki yol). Gerçek bildirim, ana ekran widget'ı ve arka plan eşitlemesi buradan gelir.
- Windows: Tauri (küçük, hızlı) ya da Electron.

Bu kararın eşitleme tasarımına etkisi, şimdiden uyulacak kurallar:

- **Google girişi tek bir yere toplanır** (`js/sync.js` içinde küçük bir "giriş sağlayıcı" arayüzü). Web'de Google Identity Services kullanılır. Sarmalanmış uygulamada aynı arayüze yerel Google girişi eklenir; GitHub Pages'e dönen yönlendirme sayfası orada çalışmaz.
- **Drive erişimi `fetch` ile REST üzerinden yapılır.** Tarayıcıya özgü bir kütüphaneye bağlanılmaz; böylece üç ortamda da aynı kod çalışır.
- **Depolama IndexedDB'de kalır.** Capacitor ve Tauri ikisi de IndexedDB'yi destekler. Veriyi taşımak için bugünkü dışa ve içe aktarma yeterli.
- **Kütüphane afişleri cihazda hazır durur (arch, 2026-12-22).** Web'de Notita açıkken önceden iner (`js/covers.js`, `warmCovers`); sarmalanmış uygulamada kapalıyken de arka planda inmeli, Kütüphane hiç beklemeden açılmalı.
- **Bildirim ve arka plan işi şimdilik yazılmaz.** Bunlar sarmalayıcı aşamasında yerel eklentilerle eklenir.
- **Yollar göreli kalır** (`./js/...`). Uygulama `file://` ya da özel bir şemadan açılsa da bozulmaz.

## Riskler

- **Eşitleme hatası veri kaybettirebilir.** Bu yüzden ilk eşitlemeden önce Notita otomatik bir yerel yedek (JSON) indirir. Birleştirme kuralları da en çok testi alan parça olur.
- **Google izni düşerse** Claude bağlayıcısı "yeniden bağlan" der. Notita kendi başına çalışmaya devam eder.
- **Bakım:** Cloudflare Worker ve Google istemcisi, Spor Defteri'ndeki gibi ara sıra güncelleme isteyebilir.
