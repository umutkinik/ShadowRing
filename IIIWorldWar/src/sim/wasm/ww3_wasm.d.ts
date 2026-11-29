/* tslint:disable */
/* eslint-disable */
export class WasmSim {
  free(): void;
  /**
   * Katman sürümü (kontrol rev ‖ ikmal rev) — değişince `layers()` yeniden çekilir.
   */
  layersKey(): number;
  /**
   * Oyuncu hedefleri (JSON) ya da boş dize.
   */
  objectives(player: number): string;
  /**
   * Kayıt başlığı (JSON), gövdeyi açmadan.
   */
  static saveHeader(bytes: Uint8Array): string;
  /**
   * `WW3E` olay karesi ya da boş dizi.
   */
  takeEvents(): Uint8Array;
  /**
   * Oyuncunun savaş özeti (JSON dizi).
   */
  warSummary(player: number): string;
  flushCommands(): void;
  nuclearPreview(player: number, cell: number): string;
  diplomacyOverview(player: number): string;
  /**
   * `meta_json`: harita ülke listesi (CountryMeta[]), diğerleri data/ dosyalarının içeriği.
   * `ids`: ülke ID raster'ı (tarayıcıda zaten çözülmüş olan), `terrain`: data/terrain.bin.
   */
  constructor(meta_json: string, countries_json: string, blocs_json: string, ids: Uint16Array, id_width: number, id_height: number, terrain: Uint8Array, cities_json: string);
  load(bytes: Uint8Array): void;
  save(name: string, now_ms: number): Uint8Array;
  tick(): number;
  /**
   * `WW3U` birim karesi; Fog of War oyuncunun gözünden.
   */
  units(): Uint8Array;
  /**
   * Ülke ayrıntısı (JSON) ya da boş dize.
   */
  detail(index: number): string;
  /**
   * `WW3L` kontrol + ikmal katmanı.
   */
  layers(): Uint8Array;
  advance(ticks: number): void;
  /**
   * JSON komut (bkz. `Command`), örn. `{"type":"setTaxRate","country":3,"rate":0.2}`.
   */
  command(json: string): void;
  /**
   * Yeni oyun (aynı verilerle).
   */
  newGame(): void;
  revision(): number;
  /**
   * `WW3F` ikili kare. speed: 1/2/4.
   */
  snapshot(speed: number, paused: boolean, with_countries: boolean): Uint8Array;
  /**
   * Diplomasi ekranı (JSON) ya da boş dize.
   */
  diplomacy(player: number, target: number): string;
  /**
   * İlişki satırı (i8 → u8 olarak; JS tarafında Int8Array ile okunur).
   */
  relations(index: number): Uint8Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_wasmsim_free: (a: number, b: number) => void;
  readonly wasmsim_advance: (a: number, b: number) => void;
  readonly wasmsim_command: (a: number, b: number, c: number, d: number) => void;
  readonly wasmsim_detail: (a: number, b: number, c: number) => void;
  readonly wasmsim_diplomacy: (a: number, b: number, c: number, d: number) => void;
  readonly wasmsim_diplomacyOverview: (a: number, b: number, c: number) => void;
  readonly wasmsim_flushCommands: (a: number) => void;
  readonly wasmsim_layers: (a: number, b: number) => void;
  readonly wasmsim_layersKey: (a: number) => number;
  readonly wasmsim_load: (a: number, b: number, c: number, d: number) => void;
  readonly wasmsim_new: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => void;
  readonly wasmsim_newGame: (a: number) => void;
  readonly wasmsim_nuclearPreview: (a: number, b: number, c: number, d: number) => void;
  readonly wasmsim_objectives: (a: number, b: number, c: number) => void;
  readonly wasmsim_relations: (a: number, b: number, c: number) => void;
  readonly wasmsim_revision: (a: number) => number;
  readonly wasmsim_save: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly wasmsim_saveHeader: (a: number, b: number, c: number) => void;
  readonly wasmsim_snapshot: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly wasmsim_takeEvents: (a: number, b: number) => void;
  readonly wasmsim_tick: (a: number) => number;
  readonly wasmsim_units: (a: number, b: number) => void;
  readonly wasmsim_warSummary: (a: number, b: number, c: number) => void;
  readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
  readonly __wbindgen_export_0: (a: number, b: number, c: number) => void;
  readonly __wbindgen_export_1: (a: number, b: number) => number;
  readonly __wbindgen_export_2: (a: number, b: number, c: number, d: number) => number;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
