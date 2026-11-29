# III World War

Gerçek zamanlı küresel strateji (Real-Time Grand Strategy) — **Tauri v2 + Rust + Three.js**.
Hedef platformlar: Windows x64, macOS (Apple Silicon & Intel). Dağıtım: Steam.

> Durum: **Faz 1 tamam** — workspace iskeleti, gerçek topografyalı 3D dünya haritası, ülke seçimi,
> ayarlar, askeri HUD, 5 dil (EN varsayılan · TR · RU · ZH · AR/RTL).

## Hızlı başlangıç

```bash
npm install
npm run tauri:dev        # masaüstü uygulaması (Rust + WebView)
npm run dev              # yalnızca tarayıcı önizlemesi (http://localhost:1420)
npm run check:rust       # cargo check + cargo test (tüm workspace)
npm run build            # tsc + vite üretim derlemesi
npm run tauri:build      # .msi/.exe (Windows) · .dmg/.app (macOS)
```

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
│   │   │   └── geo/           #   GeoJSON okuyucu, eşdikdörtgen projeksiyon, rayon rasterleştirici
│   │   │   # Faz 2: sim/ (tick döngüsü) · economy/ · data/ (countries.json) · save/ (.ww3save)
│   │   │   # Faz 3: military/ · pathfinding/ (A*) · logistics/ · ai/ (Utility-AI) · fow/
│   │   ├── examples/bake_map.rs   # tarayıcı önizlemesi için haritayı önceden pişirir
│   │   └── tests/natural_earth.rs # gerçek veriyle uçtan uca test
│   ├── ww3-net/               # Faz 4: ortak ağ protokolü (bincode mesajları)
│   └── ww3-server/            # Faz 4: yetkili (authoritative) sunucu — Axum/Tokio WS
│
├── src-tauri/                 # ✅ Masaüstü kabuğu
│   ├── src/
│   │   ├── lib.rs             #   Builder, setup, arka planda harita üretimi
│   │   ├── commands.rs        #   IPC komutları (JSON küçük veri · ikili büyük veri)
│   │   ├── settings.rs        #   settings.json, pencere modu, dil doğrulama
│   │   └── world.rs           #   WorldMap önbelleği
│   │   # Faz 2: save.rs, mods.rs, sim_bridge.rs (Channel akışı)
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
│   ├── store/                 #   Zustand
│   └── boot.ts
│
├── data/geo/countries_50m.geojson   # Natural Earth 1:50m (inceltilmiş, 5 dilde adlar)
├── public/
│   ├── textures/heightmap.png · normalmap.webp   # gerçek topografya (4096×2048)
│   └── map/                   # bake_map çıktısı (yalnızca tarayıcı önizlemesi)
├── tools/
│   ├── geo/slim_countries.py
│   └── topography/build_heightmap.py
└── mods/                      # Faz 2: Steam Workshop uyumlu JSON/TOML mod klasörü
```

## Mimari notları

**Ülke ID raster'ı.** Sınırlar Rust'ta (`ww3-core`) 4096×2048 `u16` raster'a çevrilir (paralel,
~60–120 ms). Raster ikili olarak (`tauri::ipc::Response` → `ArrayBuffer`, JSON yok) ön yüze gelir ve
GPU'ya `R16UI` doku olarak yüklenir. Siyasi renkler, sınırlar, kıyılar, fare-üstü ve seçim
vurgusu tamamen fragment shader'da ID → palet aramasıyla çizilir; harita modu değiştirmek yalnızca
palet dokusunu/uniform'u güncellemektir. Yakın zoom'da sınırlar bilineer "bölge üyeliği" alanıyla
pürüzsüzleştirilir (piksel merdiveni yok, sabit ekran kalınlığı).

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
| Sürükle (herhangi bir tuş) | Haritayı kaydır |
| Teker | İmlece doğru yakınlaş/uzaklaş |
| Çift tık | Ülkeye odaklan |
| WASD / oklar · R/F | Kaydır · yakınlaş/uzaklaş |
| F1–F3 | Siyasi / Arazi / Bölgesel harita modu |
| Esc | Seçimi kaldır → Ayarlar |
| Home | Kamerayı sıfırla |

## Veri lisansları

- Natural Earth — kamu malı.
- AWS Terrain Tiles (Mapzen/Tilezen) — SRTM, GMTED2010, ETOPO1 vb. açık kaynaklar; atıf: Mapzen.
- Yazı tipleri (Rajdhani, JetBrains Mono, Roboto Condensed, Noto Sans Arabic) — SIL OFL.
