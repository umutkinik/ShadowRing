// Cephe görünümü için cephe kesimi çıkarımı: birim karesinden (WW3U), bir noktanın çevresindeki
// kendi ve düşman kara birliklerini toplar. Tek hücrelik muharebeler birkaç saatte bitip yeniden
// başladığından görünüm tek muharebeye değil, temas halindeki bütün kesime bağlanır.

import { U, UF, type UnitsFrame } from '../sim/frame';

export interface BattleUnit {
  id: number;
  kind: number;
  owner: number;
  strength: number;
  org: number;
  supply: number;
  /** 0 dengeli · 1 taarruz · 2 siper (yalnızca kendi birliklerimizde bilinir) */
  tactic: number;
  /** Ateş desteği hazır (yalnızca kendi birliklerimizde) */
  ready: boolean;
  own: boolean;
  engaged: boolean;
  lon: number;
  lat: number;
}

export interface Battle {
  /** Kesimin merkezi (iki tarafın ortası) */
  lon: number;
  lat: number;
  /** Ağırlıklı olarak kim saldırıyor */
  role: 'attack' | 'defend';
  /** Şu an çatışan birlik var mı (yoksa taraflar karşılıklı bekliyor) */
  hot: boolean;
  ours: BattleUnit[];
  theirs: BattleUnit[];
  /** Kesimdeki kendi topçularımız ve menzildeki hava kanatlarımız (ateş desteği) */
  artillery: BattleUnit[];
  air: BattleUnit[];
  enemy: number;
  /** Düşman kesiminin merkezi (taarruz emrinin hedefi) */
  enemyLon: number;
  enemyLat: number;
}

const LAND = (kind: number) => kind <= 3;
const ARTILLERY = 3;
const AIR = 4;
/** Kesim yarıçapı (derece) ve temas sayılacak en büyük uzaklık */
export const SECTOR = 1.6;
const CONTACT = 1.3;

function row(d: Float32Array, o: number): BattleUnit {
  const f = d[o + U.FLAGS] | 0;
  return {
    id: d[o + U.ID],
    kind: d[o + U.KIND] | 0,
    owner: d[o + U.OWNER] | 0,
    strength: d[o + U.STRENGTH],
    org: d[o + U.ORG],
    supply: d[o + U.SUPPLY],
    tactic: (f >> 16) & 3,
    ready: (f & (1 << 18)) !== 0,
    own: (f & UF.OWN) !== 0,
    engaged: (f & UF.ENGAGED) !== 0,
    lon: d[o + U.LON],
    lat: d[o + U.LAT],
  };
}

const near = (a: { lon: number; lat: number }, lon: number, lat: number, r: number) =>
  Math.abs(a.lon - lon) <= r && Math.abs(a.lat - lat) <= r;

/** Verilen noktanın çevresindeki cephe kesimi; iki taraftan biri yoksa `null`. */
export function sectorAt(units: UnitsFrame | null, lon: number, lat: number): Battle | null {
  if (!units) return null;
  const d = units.data;
  const ours: BattleUnit[] = [];
  const theirs: BattleUnit[] = [];
  const air: BattleUnit[] = [];
  for (let i = 0; i < units.count; i++) {
    const o = i * U.STRIDE;
    const f = d[o + U.FLAGS] | 0;
    const kind = d[o + U.KIND] | 0;
    const p = { lon: d[o + U.LON], lat: d[o + U.LAT] };
    if (kind === AIR && f & UF.OWN && !(f & UF.MOVING) && near(p, lon, lat, 13.5)) air.push(row(d, o));
    if (!LAND(kind) || !near(p, lon, lat, SECTOR)) continue;
    if (f & UF.ENEMY) theirs.push(row(d, o));
    else if (f & (UF.OWN | UF.FRIENDLY)) ours.push(row(d, o));
  }
  if (!ours.some((u) => u.own) || !theirs.length) return null;
  const mean = (list: BattleUnit[], k: 'lon' | 'lat') => list.reduce((a, u) => a + u[k], 0) / list.length;
  const [ox, oy, ex, ey] = [mean(ours, 'lon'), mean(ours, 'lat'), mean(theirs, 'lon'), mean(theirs, 'lat')];
  const weAttack = ours.filter((u) => u.engaged).length;
  const theyAttack = theirs.filter((u) => u.engaged).length;
  // En kalabalık düşman ülkesi
  const tally = new Map<number, number>();
  for (const u of theirs) tally.set(u.owner, (tally.get(u.owner) ?? 0) + 1);
  const enemy = [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return {
    lon: (ox + ex) / 2,
    lat: (oy + ey) / 2,
    role: weAttack >= theyAttack ? 'attack' : 'defend',
    hot: weAttack + theyAttack > 0,
    ours,
    theirs,
    artillery: ours.filter((u) => u.own && u.kind === ARTILLERY),
    air,
    enemy,
    enemyLon: ex,
    enemyLat: ey,
  };
}

/**
 * Oyuncunun düşmanla temas halinde olduğu kesimlerin merkezleri (çatışma olanlar önce).
 * Uyarı çubuğu ve "cepheye in" kısayolu için.
 */
export function findFronts(units: UnitsFrame | null): { lon: number; lat: number; hot: boolean; size: number }[] {
  if (!units) return [];
  const d = units.data;
  const own: BattleUnit[] = [];
  const foe: BattleUnit[] = [];
  for (let i = 0; i < units.count; i++) {
    const o = i * U.STRIDE;
    const f = d[o + U.FLAGS] | 0;
    if (!LAND(d[o + U.KIND] | 0)) continue;
    if (f & UF.OWN) own.push(row(d, o));
    else if (f & UF.ENEMY) foe.push(row(d, o));
  }
  if (!own.length || !foe.length) return [];
  // 2°'lik karelere göre grupla: temas = yakınında düşman olan kendi birliği
  const cells = new Map<string, { lon: number; lat: number; n: number; hot: boolean }>();
  for (const u of own) {
    const contact = foe.some((e) => near(e, u.lon, u.lat, CONTACT));
    if (!contact) continue;
    const key = `${Math.round(u.lon / 2)}:${Math.round(u.lat / 2)}`;
    const c = cells.get(key) ?? { lon: 0, lat: 0, n: 0, hot: false };
    c.lon += u.lon;
    c.lat += u.lat;
    c.n++;
    c.hot ||= u.engaged || foe.some((e) => e.engaged && near(e, u.lon, u.lat, 0.8));
    cells.set(key, c);
  }
  return [...cells.values()]
    .map((c) => ({ lon: c.lon / c.n, lat: c.lat / c.n, hot: c.hot, size: c.n }))
    .sort((a, b) => Number(b.hot) - Number(a.hot) || b.size - a.size);
}

// Temas kısa sürelerle kesilebilir (birlik hücre değiştirir, sis). Arayüz titremesin diye
// son görülen sonuç kısa bir süre daha geçerli sayılır.
const HOLD_MS = 4000;
type Fronts = ReturnType<typeof findFronts>;
let held: { fronts: Fronts; at: number; frame: UnitsFrame | null } = { fronts: [], at: 0, frame: null };

export function stickyFronts(units: UnitsFrame | null): Fronts {
  if (units === held.frame) return held.fronts;
  const now = performance.now();
  const found = findFronts(units);
  if (found.length || now - held.at > HOLD_MS) held = { fronts: found, at: found.length ? now : held.at, frame: units };
  else held = { ...held, frame: units };
  return held.fronts;
}
