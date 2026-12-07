import { create } from 'zustand';
import type { GameEvent, LayersFrame, SimFrame, UnitsFrame } from '../sim/frame';
import type { Speed } from '../sim/backend';

/** menu: ana menü · pick: yeni oyun, ülke seçimi · playing: oyun */
export type GamePhase = 'menu' | 'pick' | 'playing';

export interface Cinematic {
  kind: 'airRaid' | 'nuke';
  nonce: number;
  by: number;
  target: number;
  cell: number;
  /** Saldıranın geldiği yön için kaynak nokta [boylam, enlem] */
  from: [number, number];
  /** Sahnedeki uçak sayısı (hava harekâtı ya da bombardıman uçağıyla atış) */
  planes: number;
  /** Nükleer başlığı taşıyan araç */
  delivery: 'ballistic' | 'hypersonic' | 'bomber';
  intercepted: boolean;
  /** Altyazı: başlık ve envanter satırı */
  title: string;
  line: string;
  detail: string;
}

export interface SimState {
  backend: 'native' | 'wasm' | null;
  phase: GamePhase;
  tick: number;
  speed: Speed;
  paused: boolean;
  /** 0 tabanlı ülke indeksi (harita ID − 1) ya da −1 */
  player: number;
  revision: number;
  prices: Float32Array | null;
  /** Dünya gerilimi (0–100): 25 gergin · 50 kriz · 75 dünya savaşı */
  tension: number;
  fieldCount: number;
  /** Son tam karedeki ülke verisi (ülke-öncelikli). */
  data: Float32Array | null;
  /** Diplomasi haritası için ilişki satırı */
  relations: { index: number; row: Int8Array } | null;
  pauseMenuOpen: boolean;
  saveDialog: 'save' | 'load' | null;
  toast: { text: string; kind: 'info' | 'error'; at: number } | null;
  // ---- Faz 3 ----
  /** Son birim karesi (Fog of War uygulanmış) */
  units: UnitsFrame | null;
  /** Kontrol (işgal) + ikmal katmanı */
  layers: LayersFrame | null;
  /** Seçili kendi birimlerinin kimlikleri */
  selectedUnits: number[];
  /** Son olaylar (en yeni başta) */
  eventLog: { event: GameEvent; tick: number }[];
  /** Savaş ilanı onayı bekleyen hedef ülke indeksi */
  confirmWar: number | null;
  /** Oyuncunun savaşta olduğu ülkeler */
  playerWars: number[];
  /** Savaş paneli: düşman başına cephe özeti */
  warSummary: import('../sim/types').WarFront[];
  /** Oyuncu ülkesinin ayrıntısı ve diplomasi özeti (uyarılar, üst çubuk) */
  playerDetail: import('../sim/types').CountryDetail | null;
  diploOverview: import('../sim/types').DiploOverview | null;
  objectives: import('../sim/types').ObjectivesView | null;
  endScreen: 'victory' | 'defeat' | null;
  /** Nükleer hedefleme kipi / onay bekleyen hedef / son patlama (canlandırma) */
  nukeTargeting: boolean;
  nukeTarget: { cell: number; lon: number; lat: number } | null;
  blast: { cell: number; nonce: number } | null;
  researchOpen: boolean;
  /** Dünya gündemi (en yeni başta), panel durumu ve son okunan haber */
  news: import('../sim/news').NewsItem[];
  newsOpen: boolean;
  newsSeen: number;
  /** Oynayan sinematik sahne (hava harekâtı / nükleer saldırı) */
  cinematic: Cinematic | null;
  /** Açık cephe görünümü (muharebenin konumu) ve son ateş desteği (sahne efekti) */
  front: { lon: number; lat: number } | null;
  frontFx: { air: boolean; nonce: number } | null;

  applyFrame: (f: SimFrame) => void;
}

export const useSim = create<SimState>()((set) => ({
  backend: null,
  phase: 'menu',
  tick: 0,
  speed: 1,
  paused: true,
  player: -1,
  revision: 0,
  prices: null,
  tension: 0,
  fieldCount: 0,
  data: null,
  relations: null,
  pauseMenuOpen: false,
  saveDialog: null,
  toast: null,
  units: null,
  layers: null,
  selectedUnits: [],
  eventLog: [],
  confirmWar: null,
  playerWars: [],
  warSummary: [],
  playerDetail: null,
  diploOverview: null,
  objectives: null,
  endScreen: null,
  nukeTargeting: false,
  nukeTarget: null,
  blast: null,
  researchOpen: false,
  news: [],
  newsOpen: false,
  newsSeen: 0,
  cinematic: null,
  front: null,
  frontFx: null,

  applyFrame: (f) =>
    set(() => ({
      tick: f.tick,
      speed: f.speed,
      paused: f.paused,
      player: f.player,
      prices: f.prices,
      tension: f.tension,
      ...(f.countries ? { data: f.countries, fieldCount: f.fieldCount, revision: f.revision } : {}),
    })),
}));

/** Bir ülkenin canlı alan değeri (veri yoksa NaN). */
export function field(s: Pick<SimState, 'data' | 'fieldCount'>, index: number, f: number): number {
  if (!s.data || index < 0) return NaN;
  return s.data[index * s.fieldCount + f] ?? NaN;
}

export function toast(text: string, kind: 'info' | 'error' = 'info') {
  useSim.setState({ toast: { text, kind, at: performance.now() } });
}
