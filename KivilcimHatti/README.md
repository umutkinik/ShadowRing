# Kıvılcım Hattı / Sparkline Express (çalışma adı)

Mobilde yatay oynanan, çevrimdışı tek oyunculu 2D arcade aksiyon. Bu klasör, depodaki Gölgehalka'dan bağımsızdır.

## `proto/` — Kapanan Liman gri kutu prototipi

Bağımlılıksız HTML5 (derleme adımı yok). `proto/index.html` dosyasını tarayıcıda aç; telefonda yatay tut.
Amaç ilk tasarım kapısını sınamak: kontroller, enerji seçimi (Maki / çatı / servis yolu) ve Kanca-9 birlikte çalışıyor mu.
Hedef motor Unity 6'dır; bu prototip his ve bölüm ayarlarını ucuza denemek içindir, yayın kodu değildir.

| Dosya | İçerik |
|---|---|
| `js/data.js` | Tüm his ayarları (hız, zıplama, düşman süreleri, boss). Önce burayı değiştir. |
| `js/level.js` | Oda şablonu derleyicisi: yerel koordinatlı odaları uç uca ekler. |
| `js/level-liman.js` | Bölüm 1'in beş odası (iskele, konteyner, depo ve rotalar, birleşme, rıhtım). |
| `js/strings.js` | 6 dil anahtar tablosu. RU / zh-Hans / AR / ES deneme çevirisidir. |
| `js/platform.js` | Kayıt (sürümlü), dil, ses, titreşim, giriş, yerel olay günlüğü. |
| `js/game.js` | Simülasyon (120 Hz sabit adım) ve çizim. |
| `js/ui.js` | Menü, ayarlar, telsiz altyazısı, sonuç ekranı. |

```bash
node tools/smoke.mjs          # bot üç rotayı da baştan sona oynar (Playwright gerekir)
node tools/build-single.mjs   # dist/kivilcim-hatti.html: tek dosyalık sürüm
```

Prototipte olmayanlar: Rami, Travers düşmanı, reklam/satın alma servisleri, nihai sanat ve ses.
