import { countryName, formatGameDate, formatPercent, formatUsdCompact, formatNumber, useLang, useT } from '../i18n';
import { cssColor, politicalColor } from '../engine/palette';
import { sim } from '../sim/controller';
import { F, tickToDate } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { field, useSim } from '../store/simStore';

/** Tarih + duraklat / 1x / 2x / 4x */
export function SpeedControls() {
  const t = useT();
  const lang = useLang();
  const tick = useSim((s) => s.tick);
  const speed = useSim((s) => s.speed);
  const paused = useSim((s) => s.paused);
  const phase = useSim((s) => s.phase);
  const enabled = phase === 'playing';

  return (
    <div className="flex items-center gap-1">
      <span
        className={`me-2 min-w-44 font-mono text-sm ${paused ? 'text-alert-500' : 'text-brass-300'}`}
        data-testid="game-date"
      >
        {formatGameDate(tickToDate(tick), lang)}
      </span>
      <button
        className="hud-btn !px-2 !py-0.5 text-xs"
        data-active={paused}
        disabled={!enabled}
        title={t('speed.pause')}
        onClick={() => sim.togglePause()}
      >
        ❚❚
      </button>
      {([1, 2, 4] as const).map((s, i) => (
        <button
          key={s}
          className="hud-btn !px-2 !py-0.5 text-xs"
          data-active={!paused && speed === s}
          disabled={!enabled}
          title={t('speed.x', { n: s, key: i + 1 })}
          onClick={() => sim.setSpeed(s)}
        >
          {s}x
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex flex-col leading-tight">
      <span className="hud-label !text-[0.6rem]">{label}</span>
      <span
        className={`font-mono text-sm ${tone === 'good' ? 'text-radar-400' : tone === 'bad' ? 'text-alert-500' : 'text-[#e6e2d6]'}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Oyuncu ülkesinin canlı göstergeleri (üst çubuğun altında). */
export function PlayerBar() {
  const t = useT();
  const lang = useLang();
  const player = useSim((s) => s.player);
  const phase = useSim((s) => s.phase);
  useSim((s) => s.revision); // her günlük güncellemede yeniden çiz
  const s = useSim.getState();
  const country = useGame((g) => (player >= 0 ? g.countries[player] : undefined));
  const focusCountry = useGame((g) => g.focusCountry);
  if (phase !== 'playing' || !country) return null;

  const v = (f: number) => field(s, player, f);
  const balance = v(F.BALANCE_BN) * 1e9;
  const growth = v(F.GROWTH);
  const infl = v(F.INFLATION);
  const stab = v(F.STABILITY);

  return (
    <div
      className="hud-panel pointer-events-auto absolute start-1/2 top-[4.25rem] flex -translate-x-1/2 items-center gap-5 px-4 py-1.5 rtl:translate-x-1/2"
      data-testid="player-bar"
    >
      <button className="flex items-center gap-2" onClick={() => focusCountry(country.id)}>
        <span className="h-4 w-6 border border-black/60" style={{ background: cssColor(politicalColor(country)) }} />
        <span className="hud-title text-base">{countryName(country, lang)}</span>
      </button>
      <Stat label={t('player.treasury')} value={formatUsdCompact(v(F.TREASURY_BN) * 1e9, lang)} />
      <Stat
        label={t('player.balance')}
        value={`${balance >= 0 ? '+' : ''}${formatUsdCompact(balance, lang)}`}
        tone={balance >= 0 ? 'good' : 'bad'}
      />
      <Stat label={t('country.gdp')} value={formatUsdCompact(v(F.GDP_BN) * 1e9, lang)} />
      <Stat label={t('player.growth')} value={formatPercent(growth, lang)} tone={growth >= 0 ? 'good' : 'bad'} />
      <Stat label={t('player.inflation')} value={formatPercent(infl, lang)} tone={infl > 0.1 ? 'bad' : undefined} />
      <Stat label={t('player.stability')} value={formatPercent(stab, lang, 0)} tone={stab < 0.45 ? 'bad' : 'good'} />
      <Stat label={t('player.manpower')} value={formatNumber(v(F.MANPOWER_K) * 1e3, lang)} />
      <Stat label={t('player.power')} value={formatNumber(v(F.MILITARY_POWER), lang)} />
    </div>
  );
}
