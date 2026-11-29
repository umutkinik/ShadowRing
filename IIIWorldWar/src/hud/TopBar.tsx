import { useMemo, useRef, useState, type ReactNode } from 'react';
import { inTauri, quitApp } from '../ipc/bridge';
import { countryName, formatNumber, formatPercent, formatUsdCompact, useLang, useT } from '../i18n';
import { F } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { field, useSim } from '../store/simStore';
import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';
import { WarBadge } from './MilitaryHud';
import type { MessageKey } from '../i18n';
import { ResearchButton } from './Research';
import { SpeedControls } from './SimControls';

function CountrySearch() {
  const t = useT();
  const lang = useLang();
  const countries = useGame((s) => s.countries);
  const focusCountry = useGame((s) => s.focusCountry);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const n = q.trim().toLocaleLowerCase();
    if (!n) return [];
    // Her dilde ara: "Turkey", "Türkiye", "Турция", "土耳其" ya da "TUR"
    const hit = (s: string | undefined) => !!s && s.toLocaleLowerCase().includes(n);
    return countries
      .filter((c) => c.iso3.toLowerCase() === n || hit(c.name) || Object.values(c.names).some(hit))
      .sort((a, b) => b.pixel_count - a.pixel_count)
      .slice(0, 8);
  }, [q, countries]);

  const choose = (id: number) => {
    focusCountry(id);
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <div className="hud-well flex items-center gap-1.5 px-2">
        <Icon name="magnifying-glass" className="h-4 w-4 text-olive-500" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results[0]) choose(results[0].id);
            if (e.key === 'Escape') inputRef.current?.blur();
          }}
          placeholder={t('top.search')}
          className="w-24 bg-transparent py-1.5 text-sm font-semibold text-khaki outline-none placeholder:text-ink-600 2xl:w-40"
        />
      </div>
      {open && results.length > 0 && (
        <ul className="hud-panel absolute start-0 top-full z-30 mt-1 w-64 py-1">
          {results.map((c) => (
            <li key={c.id}>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.id)}
                className="flex w-full items-center gap-2 px-2 py-1 text-start hover:bg-white/10"
              >
                <Flag iso2={c.iso2} className="h-4" />
                <span className="flex-1 font-semibold">{countryName(c, lang)}</span>
                <span className="font-mono text-xs text-olive-500">{c.iso3}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `show`: dar üst çubukta gizlenme önceliği (kapsayıcı sorgusu sınıfı, ör. `hidden @[44rem]:flex`). */
function Chip({
  icon,
  label,
  children,
  tone,
  show = 'flex',
}: {
  icon: GameIconName;
  label: string;
  children: ReactNode;
  tone?: 'good' | 'bad';
  show?: string;
}) {
  return (
    <div className={`${show} shrink-0 items-center gap-1.5 px-1.5 whitespace-nowrap`} title={label}>
      <Icon name={icon} className="h-5 w-5 text-brass-400 drop-shadow-[0_1px_0_#000]" />
      <span
        className={`text-[calc(0.95rem*var(--text-scale,1))] font-bold tabular-nums drop-shadow-[0_1px_0_#000] ${
          tone === 'good' ? 'text-radar-400' : tone === 'bad' ? 'text-alert-500' : 'text-khaki'
        }`}
      >
        {children}
      </span>
    </div>
  );
}

/** Oyuncu ülkesinin kaynak şeridi (bayrak + ikonlu göstergeler). */
function PlayerStrip() {
  const t = useT();
  const lang = useLang();
  const player = useSim((s) => s.player);
  useSim((s) => s.revision);
  const s = useSim.getState();
  const country = useGame((g) => g.countries[player]);
  const focusCountry = useGame((g) => g.focusCountry);
  if (!country) return null;
  const v = (f: number) => field(s, player, f);
  const balance = v(F.BALANCE_BN) * 1e9;
  const oilDays = v(F.CONSUMPTION) > 0 ? v(F.STOCK) / v(F.CONSUMPTION) : NaN;
  const influence = useSim((x) => x.diploOverview?.influence);
  const open = (tab: 'overview' | 'diplomacy' | 'economy' | 'military') => {
    useGame.setState({ panelTab: tab });
    focusCountry(country.id);
  };

  return (
    // Kapsayıcı sorgusu: kalan genişliğe göre düşük öncelikli göstergeler gizlenir (taşma / satır kırılması olmaz)
    <div className="@container flex min-w-0 flex-1 items-center gap-1" data-testid="player-bar">
      <button className="flex shrink-0 items-center gap-2.5 pe-2" onClick={() => open('overview')}>
        <Flag iso2={country.iso2} className="h-10" />
        <span className="hud-title hidden max-w-36 truncate text-lg leading-none @[34rem]:block">{countryName(country, lang)}</span>
      </button>
      {/* Sığmayan son gösterge yarım kesilmek yerine yumuşakça solar */}
      <div
        className="hud-well flex min-w-0 items-center divide-x divide-white/10 overflow-hidden py-1"
        style={{ maskImage: 'linear-gradient(90deg, #000 calc(100% - 1.5rem), transparent)' }}
      >
        <button onClick={() => open('economy')} className="flex shrink-0">
          <Chip icon="two-coins" label={t('player.treasury')}>
            {formatUsdCompact(v(F.TREASURY_BN) * 1e9, lang)}
          </Chip>
          <Chip icon={balance >= 0 ? 'profit' : 'falling'} label={t('player.balance')} tone={balance >= 0 ? 'good' : 'bad'}>
            {balance >= 0 ? '+' : ''}
            {formatUsdCompact(balance, lang)}
          </Chip>
        </button>
        <Chip icon="scales" label={t('player.stability')} tone={v(F.STABILITY) < 0.45 ? 'bad' : undefined}>
          {formatPercent(v(F.STABILITY), lang, 0)}
        </Chip>
        <Chip icon="meeple-group" label={t('player.manpower')} show="hidden @[30rem]:flex">
          {formatNumber(v(F.MANPOWER_K), lang)}K
        </Chip>
        <Chip icon="factory" label={`${t('econ.factories')} · ${t('econ.civilian')}`} show="hidden @[46rem]:flex">
          {formatNumber(v(F.CIV_FACTORIES), lang)}
        </Chip>
        <Chip icon="anvil" label={`${t('econ.factories')} · ${t('econ.military')}`} show="hidden @[46rem]:flex">
          {formatNumber(v(F.MIL_FACTORIES), lang)}
        </Chip>
        <Chip icon="oil-drum" label={t('res.oil')} tone={oilDays < 15 ? 'bad' : undefined} show="hidden @[52rem]:flex">
          {Number.isFinite(oilDays) ? t('econ.stockDays', { n: Math.round(oilDays) }) : '—'}
        </Chip>
        <button onClick={() => open('diplomacy')} className="hidden shrink-0 @[36rem]:flex">
          <Chip icon="public-speaker" label={t('diplo.influence')}>
            {influence === undefined ? '—' : Math.floor(influence)}
          </Chip>
        </button>
        <button onClick={() => open('military')} className="hidden shrink-0 @[41rem]:flex">
          <Chip icon="crossed-swords" label={t('player.power')}>
            {formatNumber(v(F.MILITARY_POWER), lang)}
          </Chip>
        </button>
      </div>
    </div>
  );
}

/** Nükleer hedefleme düğmesi (yalnızca fırlatmaya hazır başlığı olan oyuncuda). */
function NukeButton() {
  const t = useT();
  const armed = useSim((s) => s.phase === 'playing' && !!s.playerDetail?.nuclearArmed && s.playerDetail.index === s.player);
  const targeting = useSim((s) => s.nukeTargeting);
  const player = useSim((s) => s.player);
  useSim((s) => s.revision);
  if (!armed) return null;
  const count = Math.floor(field(useSim.getState(), player, F.NUCLEAR_WARHEADS));
  return (
    <button
      className={`hud-btn flex items-center gap-1.5 !px-2 text-sm ${targeting ? '!border-alert-500 !text-alert-500' : ''}`}
      data-testid="nuke-button"
      title={t(targeting ? 'nuke.targeting' : 'nuke.button')}
      onClick={() => useSim.setState({ nukeTargeting: !targeting, nukeTarget: null })}
    >
      <Icon name="nuclear" className="h-4 w-4" />
      <span className="font-mono">{count}</span>
    </button>
  );
}

/** Dünya gerilimi: düzey yükseldikçe büyük güçler yaptırımdan müdahaleye tırmanır. */
function TensionGauge() {
  const t = useT();
  const tension = useSim((s) => s.tension);
  const lvl = tension >= 75 ? 3 : tension >= 50 ? 2 : tension >= 25 ? 1 : 0;
  const tone = ['#7fd08a', '#e6c777', '#e69a4c', '#e2705c'][lvl];
  return (
    <div
      className="hud-well group relative flex items-center gap-2 px-2 py-1"
      data-testid="tension"
      data-level={lvl}
    >
      <span style={{ color: tone }}>
        <Icon name="hazard-sign" className="h-5 w-5" />
      </span>
      <div className="leading-tight">
        <div className="hidden text-[calc(0.62rem*var(--text-scale,1))] font-bold tracking-wide whitespace-nowrap text-olive-400 uppercase 2xl:block">{t('tension.title')}</div>
        <div className="text-[calc(0.8rem*var(--text-scale,1))] font-bold whitespace-nowrap" style={{ color: tone }}>
          {t(`tension.level.${lvl}` as MessageKey)} · {Math.round(tension)}
        </div>
      </div>
      <div className="relative h-7 w-1.5 bg-ink-800">
        <div className="absolute inset-x-0 bottom-0 transition-[height] duration-700" style={{ height: `${Math.min(100, tension)}%`, background: tone }} />
      </div>
      <div className="hud-panel invisible absolute start-0 top-full z-30 mt-1 w-[min(calc(20rem*var(--panel-scale,1)),80vw)] p-2.5 text-[calc(0.78rem*var(--text-scale,1))] leading-snug font-normal whitespace-normal text-khaki group-hover:visible">
        {t('tension.hint')}
      </div>
    </div>
  );
}

export function TopBar() {
  const t = useT();
  const setSettingsOpen = useGame((s) => s.setSettingsOpen);
  const showFps = useGame((s) => s.settings.graphics.showFps);
  const fps = useGame((s) => s.fps);
  const cpu = useGame((s) => s.frameCpuMs);
  const playerWars = useSim((s) => s.playerWars);
  const phase = useSim((s) => s.phase);
  const hasPlayer = useSim((s) => s.player >= 0);
  const playing = phase === 'playing';

  return (
    <header className="hud-panel pointer-events-auto absolute inset-x-0 top-0 flex h-14 items-center gap-2 !rounded-none px-3 whitespace-nowrap [&>*]:shrink-0 [&>[data-testid=player-bar]]:shrink">
      {playing && hasPlayer ? (
        <PlayerStrip />
      ) : (
        <div className="flex min-w-0 !shrink flex-1 items-baseline gap-3 overflow-hidden ps-1">
          <span className="hud-title text-2xl tracking-[0.12em]">III World War</span>
          <span className="text-xs font-semibold text-olive-500 uppercase">{t('app.phase')}</span>
        </div>
      )}

      {showFps && (
        <span className="font-mono text-xs text-radar-400" data-testid="fps">
          {fps} FPS · {cpu.toFixed(1)} ms
        </span>
      )}
      {phase !== 'menu' && <TensionGauge />}
      <ResearchButton />
      <NukeButton />
      <WarBadge enemies={playerWars} />
      <CountrySearch />
      <SpeedControls />
      <button
        className="hud-btn hud-icon-btn"
        title={t('top.settings')}
        onClick={() => (playing ? useSim.setState({ pauseMenuOpen: true }) : setSettingsOpen(true))}
      >
        <Icon name="cog" />
      </button>
      {inTauri && !playing && (
        <button className="hud-btn hud-icon-btn" title={t('top.quit')} onClick={() => quitApp()}>
          <Icon name="exit-door" />
        </button>
      )}
    </header>
  );
}
