// Simülasyon arka uçları. İkisi de AYNI Rust kodunu (ww3-core) çalıştırır:
//  - TauriBackend: simülasyon masaüstü sürecinde, ayrı bir Rust iş parçacığında;
//    kareler `Channel` üzerinden ikili gelir.
//  - WasmBackend:  tarayıcı önizlemesi; ww3-core WebAssembly'ye derlenmiştir (crates/ww3-wasm),
//    gerçek zaman döngüsü burada (TS) sürülür. Kayıtlar localStorage'da tutulur.

import { Channel, invoke } from '@tauri-apps/api/core';
import { inTauri } from '../ipc/bridge';
import { loadTerrain } from './terrain';
import type { CountryMeta, IdRaster } from '../ipc/types';
import type { CountryDetail, DiploOverview, DiploView, ModInfo, ObjectivesView, StrikePreview, SaveHeader, SaveInfo, SimCommand, WarFront } from './types';

export type Speed = 1 | 2 | 4;

export interface SimBackend {
  readonly kind: 'native' | 'wasm';
  subscribe(onFrame: (buf: ArrayBuffer) => void): Promise<void>;
  newGame(): Promise<void>;
  setSpeed(speed: Speed): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  command(cmd: SimCommand): Promise<void>;
  detail(index: number): Promise<CountryDetail | null>;
  relations(index: number): Promise<Int8Array>;
  warSummary(player: number): Promise<WarFront[]>;
  diplomacy(player: number, target: number): Promise<DiploView | null>;
  diplomacyOverview(player: number): Promise<DiploOverview | null>;
  objectives(player: number): Promise<ObjectivesView | null>;
  nuclearPreview(player: number, cell: number): Promise<StrikePreview | null>;
  save(name: string): Promise<SaveInfo>;
  listSaves(): Promise<SaveInfo[]>;
  load(id: string): Promise<void>;
  deleteSave(id: string): Promise<void>;
  listMods(): Promise<ModInfo[]>;
}

// ------------------------------------------------------------------ Tauri (yerel)

class TauriBackend implements SimBackend {
  readonly kind = 'native' as const;
  /** Channel GC tarafından toplanmasın diye referans tutulur. */
  channel: Channel<ArrayBuffer> | null = null;

  async subscribe(onFrame: (buf: ArrayBuffer) => void) {
    const ch = new Channel<ArrayBuffer>();
    ch.onmessage = onFrame;
    this.channel = ch; // GC'ye karşı referansı tut
    await invoke('sim_subscribe', { onFrame: ch });
  }
  newGame = () => invoke<void>('sim_new_game');
  setSpeed = (speed: Speed) => invoke<void>('sim_set_speed', { speed });
  setPaused = (paused: boolean) => invoke<void>('sim_set_paused', { paused });
  command = (command: SimCommand) => invoke<void>('sim_command', { command });
  detail = (index: number) => invoke<CountryDetail | null>('sim_detail', { index });
  relations = async (index: number) => new Int8Array(await invoke<ArrayBuffer>('sim_relations', { index }));
  warSummary = (player: number) => invoke<WarFront[]>('sim_war_summary', { player });
  diplomacy = (player: number, target: number) => invoke<DiploView | null>('sim_diplomacy', { player, target });
  diplomacyOverview = (player: number) => invoke<DiploOverview | null>('sim_diplomacy_overview', { player });
  objectives = (player: number) => invoke<ObjectivesView | null>('sim_objectives', { player });
  nuclearPreview = (player: number, cell: number) => invoke<StrikePreview | null>('sim_nuclear_preview', { player, cell });
  save = (name: string) => invoke<SaveInfo>('save_game', { name });
  listSaves = () => invoke<SaveInfo[]>('list_saves');
  load = (id: string) => invoke<void>('load_game', { id });
  deleteSave = (id: string) => invoke<void>('delete_save', { id });
  listMods = () => invoke<ModInfo[]>('list_mods');
}

// ------------------------------------------------------------------ WASM (tarayıcı)

const SAVE_PREFIX = 'ww3.save.';
const TPS: Record<Speed, number> = { 1: 6, 2: 12, 4: 24 }; // Rust Speed::ticks_per_second ile aynı

type WasmModule = typeof import('./wasm/ww3_wasm');

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Kayıt adı → depolama anahtarı (Rust `save::sanitize_name` ile aynı kural, basitleştirilmiş). */
const saveId = (name: string) =>
  name.trim().replace(/[^\p{L}\p{N} \-_.()]/gu, '_').replace(/^\.+|\.+$/g, '').slice(0, 64) || 'save';

class WasmBackend implements SimBackend {
  readonly kind = 'wasm' as const;
  private speed: Speed = 1;
  private paused = true;
  private onFrame: ((buf: ArrayBuffer) => void) | null = null;
  private lastRevision = -1;
  private lastTick = -1;
  private lastFlags = '';
  private lastUnitsTick = -1;
  private lastUnitsAt = 0;
  private lastLayersKey = -1;
  private lastLayersAt = 0;
  private carry = 0;
  private last = performance.now();

  private constructor(
    private readonly mod: WasmModule,
    private sim: InstanceType<WasmModule['WasmSim']>,
  ) {
    setInterval(() => this.loop(), 1000 / 30);
  }

  static async create(countries: CountryMeta[], raster: IdRaster): Promise<WasmBackend> {
    const [mod, wasmUrl, countriesJson, blocsJson, terrain, citiesJson] = await Promise.all([
      import('./wasm/ww3_wasm'),
      import('./wasm/ww3_wasm_bg.wasm?url').then((m) => m.default),
      import('../../data/countries.json?raw').then((m) => m.default),
      import('../../data/blocs.json?raw').then((m) => m.default),
      loadTerrain(),
      import('../../data/cities.json?raw').then((m) => m.default),
    ]);
    await mod.default({ module_or_path: wasmUrl });
    const sim = new mod.WasmSim(
      JSON.stringify(countries),
      countriesJson,
      blocsJson,
      raster.ids,
      raster.width,
      raster.height,
      terrain,
      citiesJson,
    );
    return new WasmBackend(mod, sim);
  }

  private loop() {
    const now = performance.now();
    if (!this.paused) {
      const due = ((now - this.last) / 1000) * TPS[this.speed] + this.carry;
      const ticks = Math.min(Math.floor(due), 48);
      this.carry = ticks === 48 ? 0 : due - ticks;
      if (ticks > 0) this.sim.advance(ticks);
    } else {
      this.carry = 0;
    }
    this.last = now;
    this.emit();
  }

  private emit(force = false) {
    if (!this.onFrame) return;
    const send = (bytes: Uint8Array) =>
      this.onFrame!(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const rev = this.sim.revision();
    const tick = this.sim.tick();
    const flags = `${this.speed}${this.paused}`;
    const full = force || rev !== this.lastRevision;
    if (full || tick !== this.lastTick || flags !== this.lastFlags) {
      send(this.sim.snapshot(this.speed, this.paused, full));
      this.lastRevision = rev;
      this.lastTick = tick;
      this.lastFlags = flags;
    }
    const events = this.sim.takeEvents();
    if (events.length) send(events);
    // Tauri sürücüsüyle aynı kısıtlar: birimler ≈12 Hz, katmanlar en fazla 2 Hz.
    const now = performance.now();
    if (force || (tick !== this.lastUnitsTick && now - this.lastUnitsAt >= 80)) {
      send(this.sim.units());
      this.lastUnitsTick = tick;
      this.lastUnitsAt = now;
    }
    const key = this.sim.layersKey();
    if (force || (key !== this.lastLayersKey && now - this.lastLayersAt >= 500)) {
      const l = this.sim.layers();
      if (l.length) send(l);
      this.lastLayersKey = key;
      this.lastLayersAt = now;
    }
  }

  async subscribe(onFrame: (buf: ArrayBuffer) => void) {
    this.onFrame = onFrame;
    this.emit(true);
  }
  async newGame() {
    this.sim.newGame();
    this.paused = true;
    this.emit(true);
  }
  async setSpeed(speed: Speed) {
    this.speed = speed;
  }
  async setPaused(paused: boolean) {
    this.paused = paused;
    this.last = performance.now();
  }
  async command(cmd: SimCommand) {
    this.sim.command(JSON.stringify(cmd));
    if (this.paused) {
      this.sim.flushCommands();
      this.emit(true);
    }
  }
  async detail(index: number) {
    const s = this.sim.detail(index);
    return s ? (JSON.parse(s) as CountryDetail) : null;
  }
  async relations(index: number) {
    const u = this.sim.relations(index);
    return new Int8Array(u.buffer, u.byteOffset, u.byteLength);
  }
  async warSummary(player: number) {
    return JSON.parse(this.sim.warSummary(player)) as WarFront[];
  }
  async diplomacy(player: number, target: number) {
    const s = this.sim.diplomacy(player, target);
    return s ? (JSON.parse(s) as DiploView) : null;
  }
  async nuclearPreview(player: number, cell: number) {
    const s = this.sim.nuclearPreview(player, cell);
    return s ? (JSON.parse(s) as StrikePreview) : null;
  }
  async objectives(player: number) {
    const s = this.sim.objectives(player);
    return s ? (JSON.parse(s) as ObjectivesView) : null;
  }
  async diplomacyOverview(player: number) {
    const s = this.sim.diplomacyOverview(player);
    return s ? (JSON.parse(s) as DiploOverview) : null;
  }
  async save(name: string): Promise<SaveInfo> {
    const bytes = this.sim.save(name, Date.now());
    const id = saveId(name);
    localStorage.setItem(SAVE_PREFIX + id, toB64(bytes));
    return { id, header: JSON.parse(this.mod.WasmSim.saveHeader(bytes)) as SaveHeader, size: bytes.length };
  }
  async listSaves(): Promise<SaveInfo[]> {
    const out: SaveInfo[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith(SAVE_PREFIX)) continue;
      try {
        const bytes = fromB64(localStorage.getItem(key)!);
        out.push({
          id: key.slice(SAVE_PREFIX.length),
          header: JSON.parse(this.mod.WasmSim.saveHeader(bytes)),
          size: bytes.length,
        });
      } catch {
        /* bozuk kayıt: atla */
      }
    }
    return out.sort((a, b) => b.header.savedAtMs - a.header.savedAtMs);
  }
  async load(id: string) {
    const b64 = localStorage.getItem(SAVE_PREFIX + id);
    if (!b64) throw new Error(`Kayıt bulunamadı: ${id}`);
    this.sim.load(fromB64(b64));
    this.paused = true;
    this.emit(true);
  }
  async deleteSave(id: string) {
    localStorage.removeItem(SAVE_PREFIX + id);
  }
  async listMods() {
    return [];
  }
}

export async function createBackend(countries: CountryMeta[], raster: IdRaster): Promise<SimBackend> {
  return inTauri ? new TauriBackend() : WasmBackend.create(countries, raster);
}
