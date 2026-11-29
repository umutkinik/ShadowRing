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
import { buildPalette, economyColor, relationColor } from './palette';
import { normalizeLanguage } from '../i18n';
import type { HeightField } from './assets';
import { worldToLonLat } from './geo';
import { LabelLayer } from './LabelLayer';
import { StrategyCamera } from './StrategyCamera';
import { WorldMap } from './WorldMap';

export interface EngineAssets {
  raster: IdRaster;
  heights: HeightField;
  normalTex: THREE.Texture;
  countries: CountryMeta[];
}

const DRAG_THRESHOLD_PX = 4;
const EDGE_PAN_PX = 6;

export class Engine {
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
  private fpsAccum = { frames: 0, time: 0 };
  private readonly timer = new THREE.Timer();
  private width = 1;
  private height = 1;

  // Girdi durumu
  private readonly keys = new Set<string>();
  private readonly pointerNdc = new THREE.Vector2(0, 0);
  private pointerPx: [number, number] | null = null;
  private pointerDirty = false;
  private drag: { button: number; startX: number; startY: number; lastNdc: THREE.Vector2; moved: boolean } | null =
    null;
  private readonly pickRay = new THREE.Raycaster();
  private readonly pickPoint = new THREE.Vector3();
  private labelsDirty = true;
  private lastFocusNonce = 0;

  private readonly unsubs: Array<() => void> = [];
  private readonly countries: CountryMeta[];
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
    this.labels = new LabelLayer(labelCanvas, assets.countries, (x, z) => this.map.heightAt(x, z));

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
    this.map.setQuality(g.terrainQuality);
    this.map.setExaggeration(g.terrainExaggeration);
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
        button: e.button,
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
      // Sol, orta veya sağ tuşla sürükleme haritayı kaydırır (sol tık-bırak = seçim).
      if (d.moved) {
        this.cam.dragPan(d.lastNdc, this.pointerNdc);
        d.lastNdc.copy(this.pointerNdc);
        c.style.cursor = 'grabbing';
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      c.style.cursor = '';
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      if (d && !d.moved && d.button === 0) {
        const id = this.pick(e.clientX, e.clientY);
        useGame.getState().select(id);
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

  private handleContinuousInput(dt: number) {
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
    this.composer.render(dt);

    if (this.cam.moved || this.labelsDirty) {
      this.labels.draw(this.cam.camera, useGame.getState().selectedId);
      this.labelsDirty = false;
    }

    if (this.settings.graphics.showFps) {
      this.fpsAccum.frames++;
      this.fpsAccum.time += dt;
      if (this.fpsAccum.time >= 0.5) {
        useGame.setState({ fps: Math.round(this.fpsAccum.frames / this.fpsAccum.time) });
        this.fpsAccum = { frames: 0, time: 0 };
      }
    }
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.unsubs.forEach((u) => u());
    this.composer.dispose();
    this.map.dispose();
    this.renderer.dispose();
  }
}
