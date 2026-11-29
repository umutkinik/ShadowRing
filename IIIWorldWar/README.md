# III World War

Gerçek zamanlı küresel strateji (Real-Time Grand Strategy) — **Tauri v2 + Rust + Three.js**.
Hedef platformlar: Windows x64, macOS (Apple Silicon & Intel). Dağıtım: Steam.

> Durum: **Faz 4** — yetkili sunuculu çok oyunculu (LAN keşfi + IP ile katılma), adanmış sunucu,
> Steam köprüsü (isteğe bağlı), üretken müzik ve ses efektleri, paketleme iş akışı.
> Oynanış: diplomasi (paktlar, ittifak, garanti, savaş gerekçesi), eğitim kuyruğu, otomatik komuta.
> (Faz 3: 2 300+ birim, A*, çatışma, ikmal, Utility-AI, Fog of War · Faz 2: ekonomi, kayıt, modlar ·
> Faz 1: 3D harita, ayarlar, 5 dil.)

## Hızlı başlangıç

```bash
npm install
npm run tauri:dev        # masaüstü uygulaması (Rust + WebView)
npm run dev              # yalnızca tarayıcı önizlemesi (http://localhost:1420)
npm run check:rust       # cargo check + cargo test (tüm workspace)
npm run build:wasm       # ww3-core → WebAssembly (tarayıcı önizlemesi; çıktı repoda hazır)
npm run data:countries   # data/countries.json + blocs.json'ı World Bank'tan yeniden üret
npm run build            # tsc + vite üretim derlemesi
npm run tauri:build      # .msi/.exe (Windows) · .dmg/.app (macOS)
```

Gereken: Node 22+, Rust 1.92+.

### Çok oyunculu

Ana menü → **Çok oyunculu**. "Oyun kur" bu bilgisayarda sunucuyu başlatır (TCP 47625) ve aynı ağdaki
oyunculara otomatik görünür (UDP 47624). İnternet üzerinden oynamak için ev sahibi 47625 TCP portunu
yönlendirir, diğerleri adresle katılır. Oyun hızı ve duraklatma ev sahibindedir.

```bash
cargo run --release -p ww3-server -- --data data --name "Sunucum"   # adanmış sunucu
cargo test --release -p ww3-server                                  # uçtan uca ağ testi
```

### Steam

```bash
npm run tauri build -- --features steam
```

`src-tauri/steam_appid.txt` geliştirme içindir (480 = Valve test kimliği; kendi App ID'nizle değiştirin).
Başarım API adları: `FIRST_WAR`, `FIRST_VICTORY`, `FIRST_ALLIANCE`, `FIRST_MULTIPLAYER`. Steam istemcisi
çalışmıyorsa oyun Steam'siz açılır. Paketler: `.github/workflows/ww3-release.yml` (elle ya da `ww3-v*` etiketi).

Linux'ta geliştirme için Tauri ön koşulları: `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev`.

## Klasör yapısı

```
IIIWorldWar/
├── Cargo.toml                 # Cargo workspace (resolver 3, edition 2024)
├── package.json · vite.config.ts · tsconfig.json · index.html
│
├── crates/
│   ├── ww3-core/              # ✅ Headless simülasyon motoru (saf Rust, grafik/IO yok)
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── country.rs     #   CountryId, CountryMeta (çok dilli adlar)
│   │   │   ├── map.rs         #   WorldMap: ülke ID raster'ı + WW3M ikili format
│   │   │   ├── geo/           #   GeoJSON okuyucu, eşdikdörtgen projeksiyon, rayon rasterleştirici
│   │   │   ├── data.rs        #   countries.json / blocs.json + mod yamaları (derin birleştirme)
│   │   │   ├── state.rs       #   GameState (kayda yazılan her şey), tarih
│   │   │   ├── economy.rs     #   bütçe, enflasyon, kaynaklar, dünya piyasası, askeri üretim
│   │   │   ├── sim.rs         #   sabit tick döngüsü, komutlar, ekonomik oto-pilot
│   │   │   ├── snapshot.rs    #   WW3F ikili kare (ön yüze akış)
│   │   │   ├── save.rs        #   .ww3save = başlık JSON + zstd(bincode(GameState))
│   │   │   ├── nav.rs         #   720×360 ızgara + paralel A*
│   │   │   ├── military.rs    #   birim türleri, envanterden kuruluş, takviye
│   │   │   ├── combat.rs      #   hareket + muharebe + ele geçirme
│   │   │   ├── logistics.rs   #   ikmal BFS, takviye, yakıt
│   │   │   ├── war.rs         #   savaş/ittifak/ateşkes/teslimiyet
│   │   │   └── ai.rs          #   Utility-AI
│   │   ├── examples/bake_map.rs   # tarayıcı önizlemesi için haritayı önceden pişirir
│   │   └── tests/natural_earth.rs # gerçek veriyle uçtan uca test
│   ├── ww3-wasm/              # ✅ ww3-core'un WebAssembly bağlaması (tarayıcı önizlemesi)
│   └── ww3-server/            # Faz 4: yetkili sunucu + istemci + LAN keşfi (std TCP/UDP), `ww3-server` ikilisi
│
├── src-tauri/                 # ✅ Masaüstü kabuğu
│   ├── src/
│   │   ├── lib.rs             #   Builder, setup, arka planda harita üretimi
│   │   ├── commands.rs        #   IPC komutları (JSON küçük veri · ikili büyük veri)
│   │   ├── settings.rs        #   settings.json, pencere modu, dil doğrulama
│   │   ├── world.rs           #   WorldMap + GameData önbelleği
│   │   ├── sim_host.rs        #   simülasyon iş parçacığı + Channel ile ikili kare akışı
│   │   ├── saves.rs           #   <app_data>/saves/*.ww3save
│   │   └── mods.rs            #   <app_data>/mods/<mod>/ (Workshop uyumlu)
│   │   # Faz 4: steam.rs (steamworks-rs), lan.rs (mdns-sd)
│   ├── capabilities/default.json
│   ├── icons/                 #   `npx tauri icon assets/branding/app-icon.png` ile üretildi
│   └── tauri.conf.json
│
├── src/                       # ✅ Görsel motor + HUD (TypeScript)
│   ├── engine/                #   Three.js — React'ten bağımsız
│   │   ├── Engine.ts          #     renderer, post-FX (FXAA/SMAA/Bloom), girdi, döngü
│   │   ├── WorldMap.ts        #     kabartmalı arazi + ID/palet dokuları + raycast
│   │   ├── StrategyCamera.ts  #     pan / imlece zoom / otomatik eğim
│   │   ├── LabelLayer.ts      #     çok dilli ülke etiketleri (2D canvas)
│   │   ├── palette.ts         #     harita modu paletleri
│   │   └── shaders/           #     terrain.vert/frag.glsl (GLSL 3.00)
│   ├── hud/                   #   React + Tailwind askeri HUD
│   ├── i18n/                  #   tipli sözlükler: en (kaynak), tr, ru, zh, ar
│   ├── ipc/                   #   Rust köprüsü + paylaşılan tipler
│   ├── sim/                   #   simülasyon arka uçları (Tauri / WASM), kare çözücü, denetleyici
│   ├── store/                 #   Zustand
│   └── boot.ts
│
├── data/
│   ├── geo/countries_50m.geojson   # Natural Earth 1:50m (inceltilmiş, 5 dilde adlar)
│   ├── countries.json         # ekonomi / kaynak / askeri başlangıç verisi
│   └── blocs.json             # NATO, AB, BRICS, KGAÖ, ŞİÖ, KİK, ASEAN + ikili ilişkiler
├── public/
│   ├── textures/heightmap.png · normalmap.webp   # gerçek topografya (4096×2048)
│   └── map/                   # bake_map çıktısı (yalnızca tarayıcı önizlemesi)
├── tools/
│   ├── geo/slim_countries.py
│   ├── data/build_countries.py
│   └── topography/build_heightmap.py
└── scripts/build-wasm.sh
```

## Mimari notları

**Ülke ID raster'ı.** Sınırlar Rust'ta (`ww3-core`) 4096×2048 `u16` raster'a çevrilir (paralel,
~60–120 ms). Raster ikili olarak (`tauri::ipc::Response` → `ArrayBuffer`, JSON yok) ön yüze gelir ve
GPU'ya `R16UI` doku olarak yüklenir. Siyasi renkler, sınırlar, kıyılar, fare-üstü ve seçim
vurgusu tamamen fragment shader'da ID → palet aramasıyla çizilir; harita modu değiştirmek yalnızca
palet dokusunu/uniform'u güncellemektir. Yakın zoom'da sınırlar bilineer "bölge üyeliği" alanıyla
pürüzsüzleştirilir (piksel merdiveni yok, sabit ekran kalınlığı).

**Simülasyon (Faz 2).** 1 tick = 1 oyun saati, ekonomi günde bir güncellenir (242 ülke ≈ 0,1 ms/gün,
rayon ile paralel). Gerçek zamana bağlama sürücünün işidir: masaüstünde Tauri sürecindeki bir Rust
iş parçacığı, tarayıcıda aynı kodun WASM derlemesi, Faz 4'te yetkili sunucu. Oyuncu eylemleri
`Command` olarak kuyruğa girer ve bir sonraki tick'te uygulanır → simülasyon deterministiktir
(testler: aynı girdiler → aynı durum; kaydet/yükle sonrası gelecek birebir aynı). Kareler `WW3F`
ikili formatında akar: saat ilerlerken 64 baytlık başlık, ülke verisi (~31 KB) yalnızca günlük
güncellemede.

**Askeri sistem (Faz 3).** Dünya 0,5°'lik (≈55 km) 720×360 yol bulma ızgarasına bölünür
(`data/terrain.bin`: düz/tepelik/dağlık/yüksek dağ/kutup, gerçek yükseklik haritasından). Birimler
(piyade, mekanize, zırhlı, topçu, hava kanadı, filo) ülkenin teçhizat envanterinden kurulur ve
kayıplar envanterden takviye edilir. Saatlik döngü: yapay zekâ planı → **rayon ile paralel toplu A\*** →
hareket → muharebe (güç × moral × ikmal × arazi; çözülen savunan çekilir, çekilemeyen kuşatılıp yok
olur) → toprak ele geçirme. Günlük: ikmal BFS'i (kendi + müttefik çekirdek topraktan dost hat
boyunca), takviye, yakıt tüketimi, savaş yorgunluğu, teslimiyet (toprağın ≥%75'i işgalde),
seferberlik. Savaş ilanında hedefin askeri blok müttefikleri savunmaya katılır.
Fog of War sunucu tarafında uygulanır: görülmeyen düşman birimleri ön yüze hiç gönderilmez.

**Utility-AI.** 6 saatte bir her boşta birim için aday eylemler puanlanır: saldırı
(değer × üstünlük ÷ mesafe ÷ kalabalık), geri çekilme (moral/güç düşük), hava desteği, deniz
avı. Günlük stratejik kararlar: sınır komşusuna savaş (ilişki ≤ −90, güç oranı ≥ 1,3,
`ai_aggression`), yorgun tarafların barışı, ateşkes tekliflerinin değerlendirilmesi.

**Birim görselleri.** `WW3U` kareleri ~12 Hz gelir, konumlar enterpole edilir. Sayaçlar ekran
uzayında ülke bazında kümelenir (yakınlaştıkça ayrışır): koyu plaka + gerçek bayrak
(`public/textures/flags.png`, flag-icons MIT) + NATO sembolü + sayı + güç/moral çubukları, tek
draw call. Yakın planda boyalı düşük poligonlu 3B modeller. Uzak zoom'da tarafsız birimler gizlenir.

**3B birim modelleri (Meshy).** `tools/meshy/units.py`, `prompts/units.json` içindeki tariflerden
Meshy text-to-3D ile dokulu modeller üretir (preview → refine/PBR), `gltf-transform` ile sıkıştırır
(meshopt + 512px WebP; ~10 MB → ~200 KB) ve `public/models/units/` altına yazar. Oyun açılışta
`manifest.json`'u okur; her GLB tek geometriye birleştirilip normalize edilir (ön yüz +X, taban
y=0) ve InstancedMesh'e takılır. Model yoksa kodla üretilen yedek modeller kullanılır. Ters duran
model için manifest'teki `yaw` değeri değiştirilir. API anahtarı `MESHY_API_KEY` ortam değişkeni ya da
(commit edilmeyen) `tools/meshy/.env` dosyasından okunur.

**Arayüz.** HOI4 tarzı savaş odası teması: dokulu, kabartmalı paneller (`.hud-panel`, `.hud-ribbon`,
`.hud-well`, `.hud-btn`), bayraklı üst çubuk ve ikonlu kaynak şeridi. İkonlar game-icons.net
setinden yalnızca kullanılanlar ayıklanarak gömülür (`npm run assets:icons`).

**Veri.** `data/countries.json`, World Bank göstergelerinden (GSYİH, nüfus, büyüme, enflasyon, vergi,
borç, askeri harcama/personel, sanayi payları, petrol/gaz rantları, ekilebilir arazi) ve elle
derlenmiş yaklaşık tablolardan (SIPRI nükleer başlıklar, worldsteel çelik, USGS nadir toprak,
petrol/gaz üretimi, büyük orduların teçhizatı) üretilir. Eksik alanları motor türetir. Başlangıçta
dünya kaynak tüketimi üretime kalibre edilir; fiyatlar talep/arz oranına göre değişir.

**Mod'lar.** `<app_data>/mods/<mod>/` altına `mod.json` + kısmi `countries.json` / `blocs.json`.
Örnek: `{"countries": {"TUR": {"military": {"tanks": 3000}}}}` yalnızca o değeri değiştirir.
Bozuk mod oyunu açılmaz hale getirmez; Ayarlar → Modlar'da hata olarak görünür.

**Seçim (raycast).** Işın, yükseklik haritasıyla iteratif olarak kesiştirilir; ülke, CPU'daki aynı
ID raster'ından okunur — GPU okuma (readPixels) gerekmez.

**Topografya.** AWS Terrain Tiles (SRTM/GMTED/ETOPO, açık veri) → eşdikdörtgen projeksiyon →
8-bit yükseklik (kara/deniz ayrık eğri) + normal haritası. Bkz. `tools/topography/`.

**i18n.** `src/i18n/locales/en.ts` kaynak dildir; diğer diller `Messages` tipini uygulamak
zorundadır (eksik anahtar = derleme hatası). Arapça `dir="rtl"` ile tüm HUD'ı aynalar (Tailwind
mantıksal sınıfları: `start-*`, `end-*`, `ms-*`). Ülke adları Natural Earth `NAME_xx` alanlarından
gelir. Desteklenen dil listesi Rust tarafında `settings.rs → SUPPORTED_LANGUAGES` ile eşlenir.
Yazı tipleri: Rajdhani (Latin) + Roboto Condensed (Kiril) + Noto Sans Arabic paketlenir; Çince
sistem fontuyla (PingFang SC / Microsoft YaHei) gösterilir.

**Jeopolitik veri notu.** Natural Earth'ün varsayılan "de facto" sınırları kullanılır (ör. Kırım,
Kuzey Kıbrıs, Somaliland, Kosova ayrı/de facto gösterilir). NE ülkeye özel "worldview" varyantları
sunar; gerekirse `slim_countries.py` kaynağı değiştirilerek seçilebilir.

## Kontroller

| Girdi | Eylem |
|---|---|
| Sol tık | Ülke seç (denize tık = seçimi kaldır) |
| Teker | İmlece doğru yakınlaş/uzaklaş |
| Çift tık | Ülkeye odaklan |
| WASD / oklar · R/F | Kaydır · yakınlaş/uzaklaş |
| F1–F7 | Siyasi / Arazi / Bölgesel / Ekonomi / Diplomasi / İkmal / İstihbarat |
| Sürükle | Haritayı kaydır (birlik seçiliyken sol sürükleme kutu seçimi yapar; sağ/orta sürükleme kaydırır) |
| Sol tık · Shift+sürükle | Ülke/birlik seç · birlik kutu seçimi |
| Birlik seçiliyken sol tık (ya da sağ tık) | Hareket / saldırı emri · Esc: seçimi kaldır |
| Boşluk · 1 / 2 / 3 | Duraklat/devam · hız 1x / 2x / 4x |
| Ctrl+S | Hızlı kayıt |
| Esc | Seçimi kaldır → duraklatma menüsü (kaydet / yükle / ayarlar) |
| Home | Kamerayı sıfırla |

## Veri lisansları

- Natural Earth — kamu malı.
- Bayraklar: flag-icons (MIT).
- Arayüz ikonları: game-icons.net — Lorc, Delapouite ve katkıda bulunanlar (**CC BY 3.0**; oyunun
  "Emeği geçenler" ekranında atıf verilmelidir).
- Birim modelleri: Meshy ile üretilmiştir; ticari kullanım hakkı Meshy abonelik planına bağlıdır.
- World Bank Open Data — CC BY 4.0. SIPRI / worldsteel / USGS / EIA değerleri yuvarlanmış atıflı tahminlerdir.
- AWS Terrain Tiles (Mapzen/Tilezen) — SRTM, GMTED2010, ETOPO1 vb. açık kaynaklar; atıf: Mapzen.
- Yazı tipleri (Rajdhani, JetBrains Mono, Roboto Condensed, Noto Sans Arabic) — SIL OFL.
