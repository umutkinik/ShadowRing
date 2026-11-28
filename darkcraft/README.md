# DarkCraft

Slot makinesiyle ordu kurulan roguelite savunma oyunu. three.js ile yazılır, Electron ile
Windows / macOS masaüstü uygulaması olarak paketlenir (Steam hedefi).

Ad geçicidir: `src/data.js` → `GAME_NAME`, `index.html` başlığı ve `package.json` → `productName`.

## Oynanış

- Her savaştan önce 3×3 rün çarkını çevir. Her kahraman rünü bir birlik çağırır; aynı rünün 3'lü
  hattı (satır, sütun, köşegen) ek birlik verir. Altın rünleri altın, boş rünler hiçbir şey vermez.
- Rünlere dokunup saklayabilir, kalanları yeniden çevirebilirsin (savaş başına 2 hak, sonrası altınla).
- 3 aynı birlik birleşip bir üst yıldıza (★2, ★3) çıkar. Ordu sınırı 12.
- Ordu kalenin önünde dizilir, Boşluk dalgaları otomatik savaşla karşılanır. Sızan düşmanlar kaleye vurur.
- Savaş başlayınca oyuncu **birinci şahıs komutan** olarak sahaya iner: WASD yürü, fare bak, sol tık kılıç,
  sağ tık ateş topu, E şok dalgası, Shift koş. V tuşu taktik (yukarıdan) görünüme geçirir. Komutan düşerse
  6 saniye sonra kalede yeniden doğar.
- Savaş sonrası: 3 ödülden biri (yeni rün, kalıntı, arınma) + tüccar. 12 savaş, 3 perde, her perde sonunda boss.

## Geliştirme

```bash
cd darkcraft
npm install
npm run dev        # tarayıcıda: http://localhost:5173
npm run desktop    # Electron penceresinde
```

Modeller, sesler ve dokular web sürümüyle ortaktır (`../web/public`). Oyun kendi deposuna
taşınırken bu klasör `public/` olarak kopyalanıp `vite.config.js` içindeki `publicDir` kaldırılır.

## Masaüstü paketleri

```bash
npm run dist:win   # release/win-unpacked + zip (Windows, Mac veya Linux'tan üretilebilir)
npm run dist:mac   # release/mac-universal + zip (yalnızca Mac'te)
```

GitHub'da Actions → "DarkCraft masaüstü" → Run workflow: Windows ve macOS paketlerini üretip
çalıştırma sayfasına indirilebilir dosya olarak ekler (imzasız deneme paketleri).

### macOS imzalama

Steam dışından dağıtım ve sorunsuz açılış için uygulamanın "Developer ID Application" sertifikasıyla
imzalanıp Apple'a onaylatılması (notarization) gerekir. Mac'te Xcode → Settings → Accounts'tan
sertifikayı oluşturduktan sonra:

```bash
APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=... npm run dist:mac
```

## Steam'e çıkış (yapılacaklar)

1. partner.steamgames.com → Steam Direct ücreti (oyun başına 100 $), vergi ve banka bilgileri.
2. Uygulama kimliği (App ID) alındıktan sonra `steamworks.js` ile başarımlar ve bulut kayıt eklenecek.
3. Mağaza sayfası: kapsül görselleri, ekran görüntüleri, fragman, açıklama, yaş derecelendirmesi.
4. SteamPipe ile `release/win-unpacked` ve `release/mac-universal` klasörleri depo (depot) olarak yüklenir.

## Durum

İlk oynanabilir sürüm. Kahramanlar boss'ların iskelet yürüyüşünü paylaşır; iskeletsiz düşmanların bacak/kanat
hareketi gölgelendiricide üretilir (daha doğal sonuç için bu modellerin rig'lenmesi gerekir). Eksikler: Steam entegrasyonu, kayıtlı sefer (yarıda bırakıp devam), ayrıntılı
ayarlar (ses seviyeleri, tuş atamaları), oyun kumandası desteği, daha fazla düşman/kalıntı/olay çeşitliliği.
