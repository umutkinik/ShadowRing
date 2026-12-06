// Dünya gündemi: sol altta son başlığı gösteren şerit ve tıklayınca açılan haber akışı.
// Oyuncu dünyadaki savaşları, paktları, yaptırımları ve krizleri buradan izler.

import { useEffect, useMemo, useState } from 'react';
import { formatGameDate, useLang, useT, type MessageKey } from '../i18n';
import { describeEvent } from '../sim/controller';
import { tickToDate } from '../sim/frame';
import type { NewsCategory, NewsItem } from '../sim/news';
import { cellCenter } from '../engine/NukeLayer';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';
import type { GameIconName } from './gameIcons';
import { Flag, Icon } from './Icon';

const CAT_ICON: Record<NewsCategory, GameIconName> = {
  war: 'crossed-swords',
  diplomacy: 'shaking-hands',
  crisis: 'hazard-sign',
  economy: 'two-coins',
};
const CAT_COLOR: Record<NewsCategory, string> = {
  war: 'text-alert-500',
  diplomacy: 'text-brass-300',
  crisis: 'text-[#ffb347]',
  economy: 'text-[#9fd08a]',
};
type Filter = 'major' | 'all' | 'mine' | NewsCategory;
const FILTERS: Filter[] = ['major', 'all', 'mine', 'war', 'diplomacy', 'crisis', 'economy'];

function matches(n: NewsItem, f: Filter) {
  if (f === 'all') return true;
  if (f === 'major') return n.weight >= 2 || n.mine;
  if (f === 'mine') return n.mine;
  return n.category === f;
}

/** Haberin geçtiği yere git: hücre varsa oraya, yoksa haberin öznesi olan ülkeye. */
function goTo(n: NewsItem) {
  const g = useGame.getState();
  if (n.cell !== undefined) {
    const [lon, lat] = cellCenter(n.cell);
    useGame.setState({ focusRequest: { bbox: [lon - 5, lat - 3.5, lon + 5, lat + 3.5], nonce: performance.now() } });
  } else if (n.countries.length) {
    // Oyuncunun kendisi değil, karşı taraf daha ilgi çekicidir
    const p = useSim.getState().player;
    const c = n.countries.find((x) => x !== p) ?? n.countries[0];
    g.focusCountry(c + 1);
  }
}

function Row({ n, compact }: { n: NewsItem; compact?: boolean }) {
  const lang = useLang();
  const countries = useGame((s) => s.countries);
  return (
    <>
      <Icon name={CAT_ICON[n.category]} className={`h-4 w-4 ${CAT_COLOR[n.category]}`} />
      <span className="flex shrink-0 gap-0.5">
        {n.countries.slice(0, compact ? 2 : 3).map((c, i) => (
          <Flag key={`${c}-${i}`} iso2={countries[c]?.iso2} className="h-3.5" />
        ))}
      </span>
      <span className={`min-w-0 flex-1 ${compact ? 'truncate' : ''} ${n.weight === 3 ? 'font-bold text-ink-100' : ''}`}>
        {describeEvent(n.event)}
      </span>
      {!compact && (
        <span className="shrink-0 font-mono text-[calc(0.66rem*var(--text-scale,1))] text-ink-600">
          {formatGameDate(tickToDate(n.tick), lang)}
        </span>
      )}
    </>
  );
}

/** Sol alt şerit: son önemli başlık + okunmamış sayısı. */
export function NewsTicker() {
  const t = useT();
  const phase = useSim((s) => s.phase);
  const news = useSim((s) => s.news);
  const seen = useSim((s) => s.newsSeen);
  const open = useSim((s) => s.newsOpen);
  const latest = useMemo(() => news.find((n) => n.weight >= 2 || n.mine) ?? news[0], [news]);
  const unread = useMemo(() => news.filter((n) => n.id > seen && (n.weight >= 2 || n.mine)).length, [news, seen]);
  if (phase !== 'playing') return null;
  return (
    <button
      className="hud-panel pointer-events-auto absolute start-2 bottom-12 flex w-[min(calc(25rem*var(--panel-scale,1)),44vw)] items-center gap-2 px-2.5 py-1.5 text-start text-[calc(0.76rem*var(--text-scale,1))] text-olive-400 hover:brightness-125"
      data-testid="news-ticker"
      onClick={() => useSim.setState({ newsOpen: !open, newsSeen: news[0]?.id ?? seen })}
    >
      <Icon name="globe" className="h-4 w-4 shrink-0 text-brass-300" />
      {latest ? (
        <Row key={latest.id} n={latest} compact />
      ) : (
        <span className="min-w-0 flex-1 truncate">{t('news.empty')}</span>
      )}
      {unread > 0 && (
        <span className="hud-chip !px-1.5 !py-0 text-[calc(0.68rem*var(--text-scale,1))]" data-tone="warn" data-testid="news-unread">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
}

/** Haber akışı paneli (sol): süzgeçler + tarihli liste; habere tıklamak haritada oraya götürür. */
export function NewsPanel() {
  const t = useT();
  const open = useSim((s) => s.newsOpen);
  const phase = useSim((s) => s.phase);
  const news = useSim((s) => s.news);
  const [filter, setFilter] = useState<Filter>('major');
  // Panel açıkken gelen haberler okunmuş sayılır
  useEffect(() => {
    if (open && news[0]) useSim.setState({ newsSeen: news[0].id });
  }, [open, news]);
  const rows = useMemo(() => news.filter((n) => matches(n, filter)).slice(0, 120), [news, filter]);
  if (!open || phase !== 'playing') return null;
  return (
    <aside
      className="hud-panel pointer-events-auto absolute start-2 top-16 bottom-[5.6rem] z-30 flex w-[min(calc(30rem*var(--panel-scale,1)),48vw)] flex-col overflow-hidden"
      data-testid="news-panel"
    >
      <div className="hud-ribbon flex items-center gap-2 px-3 py-1.5">
        <Icon name="globe" className="h-5 w-5 text-brass-300" />
        <span className="hud-title flex-1 text-base">{t('news.title')}</span>
        <button className="hud-btn !px-2 text-xs" onClick={() => useSim.setState({ newsOpen: false })}>
          {t('news.close')}
        </button>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-white/10 p-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            className={`hud-btn !px-2 !py-0.5 text-[calc(0.72rem*var(--text-scale,1))] ${filter === f ? '!border-brass-300 !text-brass-300' : ''}`}
            data-testid={`news-filter-${f}`}
            onClick={() => setFilter(f)}
          >
            {t(`news.filter.${f}` as MessageKey)}
          </button>
        ))}
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {rows.length === 0 && <li className="p-2 text-sm text-ink-600">{t('news.none')}</li>}
        {rows.map((n) => (
          <li key={n.id}>
            <button
              className={`hud-well flex w-full items-start gap-2 px-2 py-1.5 text-start text-[calc(0.78rem*var(--text-scale,1))] leading-snug text-olive-400 hover:brightness-125 ${
                n.mine ? '!border-brass-300/60' : ''
              }`}
              title={t('news.goTo')}
              onClick={() => goTo(n)}
            >
              <Row n={n} />
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
