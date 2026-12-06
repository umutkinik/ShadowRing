// Dünya gündemi: simülasyon olaylarını oyuncunun izleyebileceği haberlere dönüştürür.
// Bildirimler (toast) dar tutulur; burada ise dünyada olan her önemli şey kayda geçer.

import type { GameEvent } from './frame';

export type NewsCategory = 'war' | 'diplomacy' | 'crisis' | 'economy';

export interface NewsItem {
  id: number;
  tick: number;
  event: GameEvent;
  category: NewsCategory;
  /** 3 = dünya çapında büyük olay · 2 = önemli · 1 = ayrıntı */
  weight: 1 | 2 | 3;
  /** İlgili ülkeler (ilk sıradaki haberin öznesi) */
  countries: number[];
  /** Oyuncuyu doğrudan ilgilendiriyor */
  mine: boolean;
  /** Haritada gösterilecek hücre (varsa) */
  cell?: number;
}

let nextId = 1;

/** Olayı habere çevirir; dünya gündemine girmeyecek olaylar için `null`. */
export function toNews(e: GameEvent, tick: number, player: number, wars: number[]): NewsItem | null {
  const mk = (category: NewsCategory, weight: 1 | 2 | 3, countries: number[], cell?: number): NewsItem => ({
    id: nextId++,
    tick,
    event: e,
    category,
    weight,
    countries,
    mine: player >= 0 && (countries.includes(player) || countries.some((c) => wars.includes(c)) && weight >= 2),
    cell,
  });
  const own = (c: number) => c === player;
  switch (e.type) {
    case 'warDeclared':
      return mk('war', 3, [e.attacker, e.defender, ...e.joined]);
    case 'peaceSigned':
      return mk('war', 3, [e.a, e.b]);
    case 'capitulated':
      return mk('war', 3, [e.country]);
    case 'capitalCaptured':
      return mk('war', 3, [e.by, e.country]);
    case 'cityCaptured':
      return mk('war', 1, [e.by, e.country], e.city);
    case 'peaceConference':
      return mk('war', 2, [e.victor, e.loser]);
    case 'peaceSettled':
      return mk('war', 3, [e.victor, e.loser]);
    case 'intervention':
      return mk('war', 3, [e.country, e.with, e.against]);
    case 'landing':
      return mk('war', 2, [e.country], e.cell);
    case 'airRaid':
      return mk('war', 1, [e.by, e.target], e.cell);
    case 'blockade':
      return mk('war', 2, [e.country]);
    case 'nuclearStrike':
      return mk('crisis', 3, [e.by, e.target], e.cell);
    case 'tensionLevel':
      return mk('crisis', 3, []);
    case 'warThreat':
      return mk('crisis', 2, [e.from, e.to]);
    case 'sanctionImposed':
      return mk('economy', 2, [e.from, e.to]);
    case 'armsSent':
      return mk('economy', 1, [e.from, e.to]);
    case 'pactSigned':
      return mk('diplomacy', 2, [e.a, e.b]);
    case 'pactBroken':
      return mk('diplomacy', 2, [e.a, e.b]);
    case 'victory':
      return mk('war', 3, [e.country]);
    // Yalnızca oyuncunun kendi işleri
    case 'diploAccepted':
    case 'diploRejected':
      return own(e.from) ? mk('diplomacy', 1, [e.from, e.to]) : null;
    case 'peaceOffered':
      return own(e.to) || own(e.from) ? mk('diplomacy', 2, [e.from, e.to]) : null;
    case 'peaceRejected':
      return own(e.from) ? mk('diplomacy', 1, [e.from, e.to]) : null;
    case 'offerReceived':
      return own(e.to) ? mk('diplomacy', 2, [e.from, e.to]) : null;
    case 'justificationReady':
      return own(e.country) ? mk('diplomacy', 2, [e.country, e.target]) : null;
    case 'researchDone':
      return own(e.country) ? mk('economy', 1, [e.country]) : null;
    case 'objectiveCompleted':
      return own(e.country) ? mk('economy', 2, [e.country]) : null;
    case 'amphibiousLaunched':
      return own(e.country) ? mk('war', 1, [e.country], e.cell) : null;
    case 'landingFailed':
      return own(e.country) ? mk('war', 2, [e.country], e.cell) : null;
    default:
      return null; // eğitim, emir hataları, karar ekranları gündem değildir
  }
}

export const NEWS_LIMIT = 400;

// ---- kayıt: gündem kayıt dosyasına değil, kayıt kimliğiyle tarayıcı deposuna yazılır
// (kayıt biçimini değiştirmemek için). Kayıt başına son 200 haber tutulur.

const KEY = (saveId: string) => `ww3.news.${saveId}`;

export function storeNews(saveId: string, news: NewsItem[]) {
  try {
    localStorage.setItem(KEY(saveId), JSON.stringify(news.slice(0, 200)));
  } catch {
    // depo dolu / kapalı: gündem bu kayıtla saklanmaz
  }
}

export function restoreNews(saveId: string): NewsItem[] {
  try {
    const raw = localStorage.getItem(KEY(saveId));
    const items = raw ? (JSON.parse(raw) as NewsItem[]) : [];
    if (!Array.isArray(items)) return [];
    for (const n of items) nextId = Math.max(nextId, n.id + 1);
    return items;
  } catch {
    return [];
  }
}
