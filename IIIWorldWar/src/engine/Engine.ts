// Görsel motorun kökü: renderer, sahne, post-processing, girdi ve render döngüsü.
// React'ten bağımsızdır; durum alışverişi yalnızca Zustand store üzerinden yapılır.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { CountryMeta, GameSettings, IdRaster } from '../ipc/types';
import { useGame } from '../store/gameStore';
import { field, useSim } from '../store/simStore';
import { F } from '../sim/frame';
import { buildPalette, cssColor, economyColor, politicalColor, relationColor } from './palette';
import { normalizeLanguage } from '../i18n';
import type { HeightField } from './assets';
import { worldToLonLat } from './geo';
import { LabelLayer } from './LabelLayer';
import { StrategyCamera } from './StrategyCamera';
import { WorldMap } from './WorldMap';
import { RiverLayer } from './RiverLayer';
import { NukeLayer } from './NukeLayer';
import { CinematicLayer } from './CinematicLayer';
import { DetailLayer } from './DetailLayer';
import { audio } from '../audio/audio';
import { lonLatToCell } from '../sim/types';
import { UnitLayer, type FlagAtlas } from './UnitLayer';
import { loadUnitModels } from './unitModels';
import { U, UF, VISION } from '../sim/frame';
import { NAV_H, NAV_W } from '../sim/types';
import { sim } from '../sim/controller';

export interface EngineAssets {
  raster: IdRaster;
  heights: HeightField;
  normalTex: THREE.Texture;
  countries: CountryMeta[];
  flags: FlagAtlas | null;
}

const DRAG_THRESHOLD_PX = 4;
/** Hava kanadı birim türü (UNIT_KINDS sırası) */
const AIR_KIND = 4;
const CINE_DISTANCE = 9;
const CINE_TILT = THREE.MathUtils.degToRad(61);
const EDGE_PAN_PX = 6;

export class Engine {
  private readonly rivers: RiverLayer;
  private readonly nukes: NukeLayer;
  private readonly cine: CinematicLayer;
  private readonly detail: DetailLayer;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cam: StrategyCamera;
  private readonly map: WorldMap;
  private readonly labels: LabelLayer;
  private composer!: EffectComposer;
  private bloom: UnrealBloomPass | null = null;

  private settings: GameSettings;
  private raf = 0;
  private lastFrame = 0;
  private lastRendered = 0;
  private fpsAccum = { frames: 0, time: 0, cpu: 0 };
  private readonly timer = new THREE.Timer();
  private width = 1;
  private height = 1;

  // Girdi durumu
  private readonly keys = new Set<string>();
  private readonly pointerNdc = new THREE.Vector2(0, 0);
  private pointerPx: [number, number] | null = null;
  private pointerDirty = false;
  private drag: { button: number; box: boolean; startX: number; startY: number; lastNdc: THREE.Vector2; moved: boolean } | null =
    null;
  private readonly pickRay = new THREE.Raycaster();
  private readonly pickPoint = new THREE.Vector3();
  private labelsDirty = true;
  private lastFocusNonce = 0;

  private readonly unsubs: Array<() => void> = [];
  private readonly countries: CountryMeta[];
  private readonly units: UnitLayer;
  /** Hücre başına asıl sahip (ID raster'ından, Rust NavGrid ile aynı örnekleme) */
  private readonly navHome: Uint16Array;
  /** Bölge görünürlüğü (dost toprak + 1 hücre); katman değişince yeniden kurulur */
  private territoryVis: Uint8Array | null = null;
  private readonly fog = new Uint8Array(NAV_W * NAV_H);
  private readonly sides = new Uint8Array(NAV_W * NAV_H * 2);
  private fogDirty = true;
  private boxEl: HTMLDivElement;
  private readonly resizeObs: ResizeObserver;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    labelCanvas: HTMLCanvasElement,
    assets: EngineAssets,
    settings: GameSettings,
  ) {
    this.settings = settings;
    this.countries = assets.countries;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x05080c);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const rect = canvas.getBoundingClientRect();
    this.cam = new StrategyCamera(rect.width / Math.max(rect.height, 1));

    this.map = new WorldMap(
      assets.raster,
      assets.heights,
      assets.normalTex,
      assets.countries,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    this.scene.add(this.map.mesh);
    this.rivers = new RiverLayer((x, z) => this.map.heightAt(x, z));
    this.scene.add(this.rivers.mesh);
    this.detail = new DetailLayer((x, z) => this.map.heightAt(x, z));
    this.scene.add(this.detail.group);
    this.nukes = new NukeLayer((x, z) => this.map.heightAt(x, z));
    this.scene.add(this.nukes.group);
    // Birim modelleri için ışık (arazi kendi shader'ında aydınlatılır)
    this.scene.add(new THREE.HemisphereLight(0xdfe8f0, 0x3a3428, 1.6));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.8);
    sun.position.set(-0.45, 0.75, -0.5);
    this.scene.add(sun);
    this.units = new UnitLayer(assets.countries, assets.flags, (x, z) => this.map.heightAt(x, z));
    this.scene.add(this.units.group);
    // Meshy modelleri (varsa) açılışı bekletmeden arka planda yüklenip takılır.
    this.cine = new CinematicLayer((x, z) => this.map.heightAt(x, z));
    this.scene.add(this.cine.group);
    void loadUnitModels().then((models) => {
      for (const [kind, m] of models) this.units.setModel(kind, m.geometry, m.material);
      const air = models.get(AIR_KIND);
      if (air) this.cine.setPlaneModel(air.geometry, air.material, Math.PI / 2);
      if (models.size) console.info(`birim modelleri: ${models.size} Meshy modeli yüklendi`);
    });
    this.navHome = new Uint16Array(NAV_W * NAV_H);
    const { width: rw, height: rh, ids } = assets.raster;
    for (let y = 0; y < NAV_H; y++) {
      for (let x = 0; x < NAV_W; x++) {
        const px = Math.floor(((x + 0.5) / NAV_W) * rw);
        const py = Math.floor(((y + 0.5) / NAV_H) * rh);
        this.navHome[y * NAV_W + x] = ids[py * rw + px];
      }
    }
    this.boxEl = document.createElement('div');
    this.boxEl.className = 'pointer-events-none absolute hidden border border-brass-300 bg-brass-300/10';
    canvas.parentElement?.appendChild(this.boxEl);
    this.labels = new LabelLayer(labelCanvas, assets.countries, (x, z) => this.map.heightAt(x, z));
    // Şehir işareti: hücreyi kontrol eden ülkenin siyasi rengi (işgal / ilhak hemen görünür)
    const byIso = new Map(assets.countries.map((c) => [c.iso3, c]));
    this.labels.cityColor = (city) => {
      const occ = useSim.getState().layers?.controller[city.cell] ?? 0;
      const owner = occ ? assets.countries[(occ & 0x7fff) - 1] : byIso.get(city.iso3);
      return owner ? cssColor(politicalColor(owner)) : '#d8d2c0';
    };

    this.applySettings(settings);
    this.bindInput();
    this.bindStore();

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas.parentElement ?? canvas);
    this.resize();
    // Shader'ları ilk karede takılma olmasın diye önceden derle.
    this.renderer.compile(this.scene, this.cam.camera);
    this.raf = requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ ayarlar

  applySettings(s: GameSettings) {
    const prev = this.settings;
    this.settings = s;
    const g = s.graphics;
    this.labels.textScale = this.units.textScale = s.interface.textScale || 1;
    this.map.setQuality(g.terrainQuality);
    this.map.setExaggeration(g.terrainExaggeration);
    this.rivers.rebuild();
    this.detail.rebuild();
    if (!this.composer || prev.graphics.antialiasing !== g.antialiasing || prev.graphics.bloom !== g.bloom) {
      this.buildComposer();
    }
    this.resize();
    this.labelsDirty = true;
  }

  private buildComposer() {
    this.composer?.dispose();
    const g = this.settings.graphics;
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.cam.camera));
    this.bloom = null;
    if (g.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.38, 0.22, 0.9);
      composer.addPass(this.bloom);
    }
    if (g.antialiasing === 'smaa') composer.addPass(new SMAAPass());
    composer.addPass(new OutputPass());
    if (g.antialiasing === 'fxaa') composer.addPass(new FXAAPass());
    this.composer = composer;
  }

  private resize() {
    const host = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const pr = dpr * this.settings.graphics.renderScale;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.cam.setAspect(w / h);
    this.labels.resize(w, h, dpr);
    this.labelsDirty = true;
  }

  // ------------------------------------------------------------------ store

  private bindStore() {
    this.unsubs.push(
      useSim.subscribe((st, prev) => {
        if (st.revision !== prev.revision || st.relations !== prev.relations) this.updateLivePalette();
        if (st.revision !== prev.revision && st.data) {
          // İlhak edilen ülkelerin etiketi gizlenir (alan −1 ile işaretlenir)
          const hidden = new Set<number>();
          const owners = new Map<number, number>();
          const n = st.data.length / st.fieldCount;
          for (let i = 0; i < n; i++) {
            const v = field(st, i, F.CONSTRUCTION);
            if (v < 0) {
              hidden.add(i + 1);
              owners.set(i + 1, -v); // −(galip indeksi + 1) → galip ID
            }
          }
          if (hidden.size !== this.labels.hidden.size) {
            this.labels.hidden = hidden;
            this.labelsDirty = true;
            this.map.setOwners(owners);
            this.updateLivePalette();
          }
        }
        if (st.playerDetail !== prev.playerDetail && st.playerDetail) this.nukes.setScars(st.playerDetail.nuked);
        if (st.blast !== prev.blast && st.blast) this.nukes.blast(st.blast.cell, performance.now() / 1000);
        if (st.cinematic !== prev.cinematic) {
          this.fogDirty = true;
          this.units.setCountersVisible(!st.cinematic);
          if (st.cinematic) {
            this.cine.begin(st.cinematic, performance.now() / 1000);
            // Nükleer sahnede mantar bulutu kadraja sığsın diye daha uzaktan, hedef alt yarıda
            const nuke = st.cinematic.kind === 'nuke';
            this.cam.cinematic(this.cine.focus.x, this.cine.focus.y - (nuke ? 2.4 : 0.5), nuke ? 15 : CINE_DISTANCE, CINE_TILT);
            this.keys.clear();
            this.drag = null;
            audio.play(st.cinematic.planes > 0 ? 'jet' : 'alert');
          } else {
            // Bitti ya da atlandı: patlama henüz gösterilmediyse şimdi göster
            const c = prev.cinematic;
            if (c && c.kind === 'nuke' && !c.intercepted && !this.cine.detonated) this.detonate(c.cell);
            this.cine.end();
            this.cam.endCinematic();
          }
        }
        if (st.nukeTargeting !== prev.nukeTargeting) this.canvas.style.cursor = st.nukeTargeting ? 'crosshair' : '';
        if (st.units !== prev.units && st.units) {
          this.units.setFrame(st.units);
          this.fogDirty = true;
        }
        if (st.layers !== prev.layers && st.layers) {
          this.map.setOccupation(st.layers.controller);
          this.labelsDirty = true; // şehir işaretlerinin rengi (kontrol) değişmiş olabilir
          this.map.setSupply(st.layers.supply);
          this.territoryVis = null;
          this.fogDirty = true;
        }
        if (st.phase !== prev.phase || st.player !== prev.player || st.playerWars !== prev.playerWars) {
          this.territoryVis = null;
          this.fogDirty = true;
        }
      }),
    );
    const s = useGame.getState();
    this.labels.setLanguage(normalizeLanguage(s.settings.interface.language));
    this.map.setMapMode(s.mapMode);
    this.map.setSelected(s.selectedId);
    this.unsubs.push(
      useGame.subscribe((st, prev) => {
        if (st.mapMode !== prev.mapMode) {
          this.map.setMapMode(st.mapMode);
          this.updateLivePalette();
          this.labels.enabled = st.mapMode !== 'terrain';
          this.labelsDirty = true;
        }
        if (st.selectedId !== prev.selectedId) {
          this.map.setSelected(st.selectedId);
          this.labelsDirty = true;
        }
        if (st.settings !== prev.settings) this.applySettings(st.settings);
        if (st.settings.interface.language !== prev.settings.interface.language) {
          this.labels.setLanguage(normalizeLanguage(st.settings.interface.language));
          this.labelsDirty = true;
        }
        if (st.focusRequest && st.focusRequest.nonce !== this.lastFocusNonce) {
          this.lastFocusNonce = st.focusRequest.nonce;
          const c = st.countries[st.selectedId - 1];
          this.cam.flyTo(st.focusRequest.bbox, c?.label);
        }
      }),
    );
  }

  /** Canlı veri modları: simülasyon revizyonu / ilişki satırı değişince paleti yeniden kur. */
  private updateLivePalette() {
    const mode = useGame.getState().mapMode;
    const s = useSim.getState();
    if (mode === 'economy') {
      this.map.setPalette(
        buildPalette(this.countries, (c) => {
          const i = c.id - 1;
          return economyColor((field(s, i, F.GDP_BN) * 1e9) / (field(s, i, F.POPULATION_M) * 1e6));
        }),
        0.85,
      );
    } else if (mode === 'diplomacy') {
      const r = s.relations;
      this.map.setPalette(
        buildPalette(this.countries, (c) =>
          r ? relationColor(r.row[c.id - 1], c.id - 1 === r.index) : [95, 100, 108],
        ),
        0.85,
      );
    }
  }

  /**
   * İstemci tarafı sis dokusu: dost toprak (+1 hücre radar) + dost birimlerin görüş yarıçapı.
   * Düşman birimleri zaten sunucu tarafında (Rust) filtrelenir; bu yalnızca görsel karartmadır.
   */
  private updateFog() {
    this.fogDirty = false;
    const s = useSim.getState();
    if (s.phase !== 'playing' || s.player < 0) {
      this.map.setFog(null);
      this.map.setSides(this.sides.fill(0));
      return;
    }
    const friendly = new Set<number>([s.player]);
    const u = s.units;
    if (u) for (let i = 0; i < u.count; i++) if ((u.data[i * U.STRIDE + U.FLAGS] | 0) & UF.FRIENDLY) friendly.add(u.data[i * U.STRIDE + U.OWNER]);
    if (!this.territoryVis) {
      const occ = s.layers?.controller;
      const enemies = new Set<number>(s.playerWars);
      const base = new Uint8Array(NAV_W * NAV_H);
      this.sides.fill(0);
      for (let c = 0; c < base.length; c++) {
        const home = this.navHome[c];
        if (!home) continue;
        const ctrl = occ && occ[c] ? occ[c] & 0x7fff : home;
        if (friendly.has(ctrl - 1)) {
          base[c] = 1;
          this.sides[c * 2] = 255;
        } else if (enemies.has(ctrl - 1)) {
          this.sides[c * 2 + 1] = 255;
        }
      }
      this.map.setSides(this.sides);
      const vis = new Uint8Array(NAV_W * NAV_H);
      for (let y = 0; y < NAV_H; y++) {
        for (let x = 0; x < NAV_W; x++) {
          if (!base[y * NAV_W + x]) continue;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= NAV_H) continue;
            for (let dx = -1; dx <= 1; dx++) vis[yy * NAV_W + ((x + dx + NAV_W) % NAV_W)] = 255;
          }
        }
      }
      this.territoryVis = vis;
    }
    this.fog.set(this.territoryVis);
    if (u) {
      for (let i = 0; i < u.count; i++) {
        const o = i * U.STRIDE;
        if (!((u.data[o + U.FLAGS] | 0) & UF.FRIENDLY)) continue;
        const r = VISION[u.data[o + U.KIND] | 0] ?? 2;
        const cx = Math.floor(((u.data[o + U.LON] + 180) / 360) * NAV_W);
        const cy = Math.floor(((90 - u.data[o + U.LAT]) / 180) * NAV_H);
        for (let dy = -r; dy <= r; dy++) {
          const yy = cy + dy;
          if (yy < 0 || yy >= NAV_H) continue;
          for (let dx = -r; dx <= r; dx++) {
            if (dx * dx + dy * dy > r * r + r) continue;
            this.fog[yy * NAV_W + (((cx + dx) % NAV_W) + NAV_W) % NAV_W] = 255;
          }
        }
      }
    }
    // Sinematik sahnede hedef bölge sisin altında kalmasın
    this.map.setFog(s.cinematic ? null : this.fog);
  }

  /** Birim komutları oyuncu oynarken etkindir. */
  private commanding() {
    const s = useSim.getState();
    return s.phase === 'playing' && s.player >= 0;
  }

  // ------------------------------------------------------------------ girdi

  private toNdc(clientX: number, clientY: number, out: THREE.Vector2) {
    const r = this.canvas.getBoundingClientRect();
    return out.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  private bindInput() {
    const c = this.canvas;
    const onDown = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      this.drag = {
        // macOS: Ctrl+tık = sağ tık
        button: e.button === 0 && e.ctrlKey ? 2 : e.button,
        // Sol sürükleme = kutu seçimi; Shift + sol sürükleme = haritayı kaydır.
        // (Komuta edilecek birlik yokken — ülke seçimi, izleme — sol sürükleme haritayı kaydırır.)
        box: e.button === 0 && !e.ctrlKey && !e.shiftKey && this.commanding(),
        startX: e.clientX,
        startY: e.clientY,
        lastNdc: this.toNdc(e.clientX, e.clientY, new THREE.Vector2()),
        moved: false,
      };
    };
    const onMove = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      this.pointerPx = [e.clientX - r.left, e.clientY - r.top];
      this.toNdc(e.clientX, e.clientY, this.pointerNdc);
      this.pointerDirty = true;
      const d = this.drag;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > DRAG_THRESHOLD_PX) d.moved = true;
      if (!d.moved) return;
      // Sol sürükle = kutu seçimi; Shift + sol sürükle (ya da sağ / orta sürükle) = haritayı kaydır.
      if (d.box && this.commanding()) {
        const r = c.getBoundingClientRect();
        const [x0, y0] = [d.startX - r.left, d.startY - r.top];
        const [x1, y1] = this.pointerPx;
        Object.assign(this.boxEl.style, {
          left: `${Math.min(x0, x1)}px`,
          top: `${Math.min(y0, y1)}px`,
          width: `${Math.abs(x1 - x0)}px`,
          height: `${Math.abs(y1 - y0)}px`,
        });
        this.boxEl.classList.remove('hidden');
        return;
      }
      this.cam.dragPan(d.lastNdc, this.pointerNdc);
      d.lastNdc.copy(this.pointerNdc);
      c.style.cursor = 'grabbing';
    };
    const onUp = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      c.style.cursor = '';
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      this.boxEl.classList.add('hidden');
      if (!d) return;
      const r = c.getBoundingClientRect();
      const [sx, sy] = [e.clientX - r.left, e.clientY - r.top];
      const commanding = this.commanding();
      if (d.box && d.moved && commanding) {
        // Kutu seçimi
        const ids = this.units.pickRect(d.startX - r.left, d.startY - r.top, sx, sy);
        useSim.setState({ selectedUnits: ids });
        return;
      }
      if (d.moved) return;
      if (d.button === 0 && useSim.getState().nukeTargeting) {
        // Nükleer hedefleme: tıklanan nokta onay penceresine gider
        this.pickRay.setFromCamera(this.toNdc(e.clientX, e.clientY, new THREE.Vector2()), this.cam.camera);
        const p = this.map.intersect(this.pickRay.ray, this.pickPoint);
        if (p) useSim.setState({ nukeTarget: { cell: lonLatToCell(p.x, -p.z), lon: p.x, lat: -p.z }, nukeTargeting: false });
        return;
      }
      if (d.button === 0) {
        const group = commanding ? this.units.pickAt(sx, sy) : null;
        if (group) {
          const prev = useSim.getState().selectedUnits;
          useSim.setState({ selectedUnits: e.shiftKey ? [...new Set([...prev, ...group])] : group });
          return;
        }
        // Birlik seçiliyken boş haritaya sol tık = hareket / saldırı emri (seçim korunur)
        if (commanding && useSim.getState().selectedUnits.length > 0) {
          this.pickRay.setFromCamera(this.toNdc(e.clientX, e.clientY, new THREE.Vector2()), this.cam.camera);
          const p = this.map.intersect(this.pickRay.ray, this.pickPoint);
          if (p) void sim.orderMove(p.x, -p.z);
          return;
        }
        const id = this.pick(e.clientX, e.clientY);
        useGame.getState().select(id);
      } else if (d.button === 2 && commanding && useSim.getState().selectedUnits.length) {
        // Sağ tık: seçili birimlere hareket / saldırı emri
        this.pickRay.setFromCamera(this.toNdc(e.clientX, e.clientY, new THREE.Vector2()), this.cam.camera);
        const p = this.map.intersect(this.pickRay.ray, this.pickPoint);
        if (p) void sim.orderMove(p.x, -p.z);
      }
    };
    const onLeave = () => {
      this.pointerPx = null;
      useGame.getState().setHovered(0, null);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.cam.zoomAt(this.toNdc(e.clientX, e.clientY, new THREE.Vector2()), Math.exp(delta * 0.0015));
    };
    const onDbl = (e: MouseEvent) => {
      const id = this.pick(e.clientX, e.clientY);
      if (id) useGame.getState().focusCountry(id);
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.type === 'keydown') {
        if (e.ctrlKey || e.metaKey) return; // Ctrl/⌘ kısayolları (metin boyutu, hızlı kayıt) kamerayı oynatmasın
        this.keys.add(e.code);
        if (e.code === 'Home') this.cam.reset();
      } else this.keys.delete(e.code);
    };
    const onBlur = () => this.keys.clear();

    c.addEventListener('pointerdown', onDown);
    c.addEventListener('pointermove', onMove);
    c.addEventListener('pointerup', onUp);
    c.addEventListener('pointerleave', onLeave);
    c.addEventListener('wheel', onWheel, { passive: false });
    c.addEventListener('dblclick', onDbl);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    this.unsubs.push(() => {
      c.removeEventListener('pointerdown', onDown);
      c.removeEventListener('pointermove', onMove);
      c.removeEventListener('pointerup', onUp);
      c.removeEventListener('pointerleave', onLeave);
      c.removeEventListener('wheel', onWheel);
      c.removeEventListener('dblclick', onDbl);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
    });
  }

  /** Ekran noktasındaki ülke ID'si (raycast + CPU ID raster araması). */
  private pick(clientX: number, clientY: number): number {
    const ndc = this.toNdc(clientX, clientY, new THREE.Vector2());
    return this.pickNdc(ndc)?.id ?? 0;
  }

  private pickNdc(ndc: THREE.Vector2): { id: number; lonLat: [number, number] } | null {
    this.pickRay.setFromCamera(ndc, this.cam.camera);
    const p = this.map.intersect(this.pickRay.ray, this.pickPoint);
    if (!p) return null;
    return { id: this.map.idAt(p.x, p.z), lonLat: worldToLonLat(p.x, p.z) };
  }

  private detonate(cell: number) {
    useSim.setState({ blast: { cell, nonce: performance.now() } });
    audio.play('nuke');
  }

  private handleContinuousInput(dt: number) {
    if (this.cam.inCinematic) return;
    const k = this.keys;
    let dx = 0;
    let dz = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) dz -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) dz += 1;
    if (this.settings.interface.edgePan && this.pointerPx && !this.drag) {
      const [x, y] = this.pointerPx;
      if (x < EDGE_PAN_PX) dx -= 1;
      if (x > this.width - EDGE_PAN_PX) dx += 1;
      if (y < EDGE_PAN_PX) dz -= 1;
      if (y > this.height - EDGE_PAN_PX) dz += 1;
    }
    if (dx || dz) {
      const len = Math.hypot(dx, dz);
      this.cam.panBy(dx / len, dz / len, dt * this.settings.interface.cameraPanSpeed);
    }
    if (k.has('Equal') || k.has('NumpadAdd') || k.has('KeyR')) this.cam.zoomBy(Math.exp(-dt * 2));
    if (k.has('Minus') || k.has('NumpadSubtract') || k.has('KeyF')) this.cam.zoomBy(Math.exp(dt * 2));
  }

  // ------------------------------------------------------------------ döngü

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const limit = this.settings.graphics.fpsLimit;
    if (limit > 0 && now - this.lastRendered < 1000 / limit - 0.5) return;
    this.lastRendered = now;

    const dt = Math.min((now - (this.lastFrame || now)) / 1000, 0.1);
    this.lastFrame = now;

    const cpuStart = performance.now();
    this.handleContinuousInput(dt);
    this.cam.update(dt);

    // Fare-üstü seçimi: kare başına en fazla bir raycast.
    if (this.pointerPx && (this.pointerDirty || this.cam.moved) && !this.drag?.moved) {
      this.pointerDirty = false;
      const hit = this.pickNdc(this.pointerNdc);
      const id = hit?.id ?? 0;
      this.map.setHovered(id);
      useGame.getState().setHovered(id, hit?.lonLat ?? null);
    }

    this.timer.update(now);
    this.map.tick(this.timer.getElapsed());
    if (this.fogDirty) this.updateFog();
    this.rivers.update(this.cam.distance, useGame.getState().mapMode === 'terrain');
    const mode = useGame.getState().mapMode;
    this.detail.update(this.cam.centerX, this.cam.centerZ, this.cam.distance, mode === 'political' || mode === 'terrain');
    this.nukes.update(now / 1000, this.cam.distance);
    if (this.cine.active) {
      const c = useSim.getState().cinematic;
      const tick = this.cine.update(performance.now() / 1000, this.cam.camera);
      if (tick.impact && c) this.detonate(c.cell);
      if (tick.boom) audio.play('bomb');
      if (tick.done) useSim.setState({ cinematic: null });
    }
    this.units.update(
      this.cam.camera,
      this.cam.distance,
      this.width,
      this.height,
      this.timer.getElapsed(),
      new Set(useSim.getState().selectedUnits),
      useSim.getState().player >= 0 && useSim.getState().phase === 'playing',
    );
    this.composer.render(dt);

    if (this.cam.moved || this.labelsDirty) {
      this.labels.distance = this.cam.distance;
      this.labels.draw(this.cam.camera, useGame.getState().selectedId);
      this.labelsDirty = false;
    }

    if (this.settings.graphics.showFps) {
      this.fpsAccum.frames++;
      this.fpsAccum.time += dt;
      this.fpsAccum.cpu += performance.now() - cpuStart;
      if (this.fpsAccum.time >= 0.5) {
        useGame.setState({
          fps: Math.round(this.fpsAccum.frames / this.fpsAccum.time),
          frameCpuMs: this.fpsAccum.cpu / this.fpsAccum.frames,
        });
        this.fpsAccum = { frames: 0, time: 0, cpu: 0 };
      }
    }
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.unsubs.forEach((u) => u());
    this.composer.dispose();
    this.map.dispose();
    this.units.dispose();
    this.cine.dispose();
    this.detail.dispose();
    this.boxEl.remove();
    this.renderer.dispose();
  }
}
