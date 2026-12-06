import { useEffect, useState, type ReactNode } from 'react';
import { cssColor, politicalColor } from '../engine/palette';
import {
  countryName,
  formatCompact,
  formatNumber,
  formatPercent,
  formatUsd,
  formatUsdCompact,
  relationKey,
  tData,
  useLang,
  useT,
  type MessageKey,
} from '../i18n';
import { sim } from '../sim/controller';
import { F, RESOURCES, UNIT_KINDS } from '../sim/frame';
import { MIL_RANGE, TAX_RANGE, type CountryDetail, type Equipment, type FactoryKind } from '../sim/types';
import { useGame } from '../store/gameStore';
import { Flag, Icon } from './Icon';
import { KIND_ICON } from './MilitaryHud';
import type { GameIconName } from './gameIcons';
import { field, useSim } from '../store/simStore';
import { DiplomacyTab } from './Diplomacy';
import { ProductionSection } from './Production';

type Tab = 'overview' | 'diplomacy' | 'economy' | 'military';

function Row({ label, value, mono, tone }: { label: string; value: ReactNode; mono?: boolean; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-black/40 py-1 shadow-[0_1px_0_rgba(255,255,255,0.05)]">
      <span className="hud-label">{label}</span>
      <span
        className={`${mono ? 'font-mono text-sm' : 'text-end text-base font-semibold'} ${
          tone === 'good' ? 'text-radar-400' : tone === 'bad' ? 'text-alert-500' : ''
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <div className="hud-ribbon -mx-3 mb-1.5 px-3 py-0.5 text-xs font-bold tracking-wide text-brass-300 uppercase">{title}</div>
      {children}
    </div>
  );
}

/** Seçili ülke için ayrıntıyı (teçhizat, bütçe, inşaat) çeker; her günlük revizyonda yeniler. */
function useDetail(index: number): CountryDetail | null {
  const revision = useSim((s) => s.revision);
  const [detail, setDetail] = useState<CountryDetail | null>(null);
  useEffect(() => {
    let live = true;
    if (index < 0 || !sim.backend) {
      setDetail(null);
      return;
    }
    void sim.detail(index).then((d) => live && setDetail(d));
    return () => {
      live = false;
    };
  }, [index, revision]);
  return detail?.index === index ? detail : null;
}

function PolicySlider({
  label,
  value,
  range,
  base,
  onCommit,
}: {
  label: string;
  value: number;
  range: [number, number];
  base: number;
  onCommit: (v: number) => void;
}) {
  const lang = useLang();
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [value]);
  const v = draft ?? value;
  return (
    <div className="border-b border-ink-700/70 py-1.5">
      <div className="flex justify-between">
        <span className="hud-label">{label}</span>
        <span className="font-mono text-sm text-brass-300">
          {formatPercent(v, lang)}
          <span className="ms-2 text-[calc(0.75rem*var(--text-scale,1))] text-ink-600">({formatPercent(base, lang)})</span>
        </span>
      </div>
      <input
        type="range"
        min={range[0]}
        max={range[1]}
        step={0.0025}
        value={v}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={() => draft !== null && onCommit(draft)}
        onKeyUp={() => draft !== null && onCommit(draft)}
        className="mt-1 w-full accent-[var(--color-brass-400)]"
      />
    </div>
  );
}

function Overview({ index, detail }: { index: number; detail: CountryDetail | null }) {
  const t = useT();
  const lang = useLang();
  const country = useGame((g) => g.countries[index]);
  const player = useSim((s) => s.player);
  const relations = useSim((s) => s.relations);
  useSim((s) => s.revision);
  const s = useSim.getState();
  const v = (f: number) => field(s, index, f);
  const gdp = v(F.GDP_BN) * 1e9;
  const pop = v(F.POPULATION_M) * 1e6;
  const all = useGame((g) => g.countries);
  const nameOf = (i: number) => (all[i] ? countryName(all[i], lang) : '?');
  const relToPlayer =
    player >= 0 && player !== index && relations?.index === index ? relations.row[player] : undefined;

  return (
    <>
      <Row label={t('country.continent')} value={tData(lang, 'continent', country.continent)} />
      <Row label={t('country.subregion')} value={tData(lang, 'subregion', country.subregion)} />
      <Row label={t('country.population')} value={formatCompact(pop, lang)} />
      <Row label={t('country.gdp')} value={formatUsdCompact(gdp, lang)} />
      <Row label={t('country.perCapita')} value={formatUsd(gdp / pop, lang)} mono />
      <Row
        label={t('player.stability')}
        value={formatPercent(v(F.STABILITY), lang, 0)}
        tone={v(F.STABILITY) < 0.45 ? 'bad' : undefined}
      />
      {player === index ? (
        <Row label={t('country.relation')} value={t('country.you')} tone="good" />
      ) : relToPlayer !== undefined ? (
        <Row
          label={t('country.relation')}
          value={`${t(relationKey(relToPlayer))} (${relToPlayer > 0 ? '+' : ''}${relToPlayer})`}
          tone={relToPlayer >= 15 ? 'good' : relToPlayer <= -15 ? 'bad' : undefined}
        />
      ) : null}
      {detail && detail.blockade > 0.05 && (
        <Row label={t('blockade.row')} value={formatPercent(detail.blockade, lang, 0)} tone="bad" />
      )}
      {detail && detail.sanctioners.length > 0 && (
        <Row
          label={t('sanction.row')}
          value={t('sanction.value', { n: detail.sanctioners.length, x: formatPercent(detail.sanctionPressure * 0.08, lang, 1) })}
          tone="bad"
        />
      )}
      {detail && detail.annexedBy !== null && (
        <Row label={t('peace.status')} value={t('peace.annexedBy', { a: nameOf(detail.annexedBy) })} tone="bad" />
      )}
      {detail && detail.puppetOf !== null && (
        <Row label={t('peace.status')} value={t('peace.puppetOf', { a: nameOf(detail.puppetOf) })} />
      )}
      {detail && (detail.atWarWith.length > 0 || detail.capitulated) && (
        <Section title={t('war.atWarWith')}>
          {detail.capitulated && <div className="font-semibold text-alert-500">{t('war.capitulated')}</div>}
          <div className="flex flex-wrap gap-1">
            {detail.atWarWith.map((e) => (
              <WarTag key={e} index={e} />
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono text-xs text-olive-400">
            <span>
              {t('war.weariness')}: {formatPercent(detail.warWeariness, lang, 0)}
            </span>
            <span>
              {t('war.casualties')}: {formatCompact(detail.casualties, lang)}
            </span>
          </div>
        </Section>
      )}
      <Section title={t('country.blocs')}>
        <div className="flex flex-wrap gap-1">
          {detail?.blocs.length ? (
            detail.blocs.map((b) => (
              <span key={b} className="border border-brass-400/30 bg-ink-800 px-2 py-0.5 text-xs font-semibold">
                {t(`bloc.${b}` as MessageKey)}
              </span>
            ))
          ) : (
            <span className="text-sm text-ink-600">—</span>
          )}
        </div>
      </Section>
    </>
  );
}

function Economy({ index, detail, isPlayer }: { index: number; detail: CountryDetail | null; isPlayer: boolean }) {
  const t = useT();
  const lang = useLang();
  useSim((s) => s.revision);
  const s = useSim.getState();
  const v = (f: number) => field(s, index, f);
  const command = sim.command;

  const budgetRows: [MessageKey, number, 1 | -1][] = detail
    ? [
        ['budget.tax_income', detail.budget.tax_income, 1],
        ['budget.exports', detail.budget.exports, 1],
        ['budget.military', detail.budget.military, -1],
        ['budget.social', detail.budget.social, -1],
        ['budget.imports', detail.budget.imports, -1],
        ['budget.interest', detail.budget.interest, -1],
        ['budget.construction', detail.budget.construction, -1],
      ]
    : [];

  return (
    <>
      <Row label={t('player.treasury')} value={formatUsdCompact(v(F.TREASURY_BN) * 1e9, lang)} />
      <Row label={t('econ.debt')} value={formatUsdCompact(v(F.DEBT_BN) * 1e9, lang)} />
      <Row label={t('player.growth')} value={formatPercent(v(F.GROWTH), lang)} tone={v(F.GROWTH) < 0 ? 'bad' : 'good'} />
      <Row
        label={t('player.inflation')}
        value={formatPercent(v(F.INFLATION), lang)}
        tone={v(F.INFLATION) > 0.1 ? 'bad' : undefined}
      />

      {isPlayer && detail ? (
        <>
          <PolicySlider
            label={t('econ.taxRate')}
            value={v(F.TAX_RATE)}
            base={detail.baseTaxRate}
            range={TAX_RANGE}
            onCommit={(rate) => command({ type: 'setTaxRate', country: index, rate })}
          />
          <PolicySlider
            label={t('econ.milBudget')}
            value={v(F.MILITARY_BUDGET)}
            base={detail.baseMilitaryBudget}
            range={MIL_RANGE}
            onCommit={(pct) => command({ type: 'setMilitaryBudget', country: index, pct })}
          />
        </>
      ) : (
        <>
          <Row label={t('econ.taxRate')} value={formatPercent(v(F.TAX_RATE), lang)} mono />
          <Row label={t('econ.milBudget')} value={formatPercent(v(F.MILITARY_BUDGET), lang)} mono />
        </>
      )}

      <Section title={t('econ.factories')}>
        <div className="flex justify-between font-mono text-sm">
          <span>
            {t('econ.civilian')}: <b className="text-brass-300">{formatNumber(v(F.CIV_FACTORIES), lang)}</b>
          </span>
          <span>
            {t('econ.military')}: <b className="text-brass-300">{formatNumber(v(F.MIL_FACTORIES), lang)}</b>
          </span>
        </div>
        {isPlayer && detail && (
          <>
            <div className="mt-2 flex gap-1">
              {(['civilian', 'military'] as FactoryKind[]).map((kind, k) => (
                <button
                  key={kind}
                  className="hud-btn flex flex-1 flex-col items-center !px-1 text-xs"
                  disabled={detail.construction.length >= detail.constructionSlots}
                  onClick={() => command({ type: 'buildFactory', country: index, kind })}
                >
                  <span>{t('econ.build', { kind: t(kind === 'civilian' ? 'econ.civilian' : 'econ.military') })}</span>
                  <span className="font-mono text-[calc(0.72rem*var(--text-scale,1))] text-olive-400">
                    {t('econ.cost', {
                      cost: formatUsdCompact(detail.factoryCosts[k], lang),
                      days: detail.factoryDays[k],
                    })}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-1 text-end font-mono text-[calc(0.72rem*var(--text-scale,1))] text-ink-600">
              {t('econ.slots', { used: detail.construction.length, max: detail.constructionSlots })}
            </div>
          </>
        )}
        {detail?.construction.map((c, i) => (
          <div key={i} className="mt-1 flex items-center gap-2 text-xs">
            <span className="w-16">{t(c.kind === 'civilian' ? 'econ.civilian' : 'econ.military')}</span>
            <div className="h-1.5 flex-1 bg-ink-800">
              <div
                className="h-full bg-brass-400"
                style={{ width: `${100 - (c.days_left / detail.factoryDays[c.kind === 'civilian' ? 0 : 1]) * 100}%` }}
              />
            </div>
            <span className="w-14 text-end font-mono">{t('econ.daysLeft', { n: c.days_left })}</span>
            {isPlayer && (
              <button
                className="text-ink-600 hover:text-alert-500"
                title={t('econ.cancel')}
                onClick={() => command({ type: 'cancelConstruction', country: index, index: i })}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </Section>

      <Section title={t('econ.resources')}>
        <table className="w-full font-mono text-xs">
          <thead>
            <tr className="text-ink-600">
              <th className="text-start font-normal" />
              <th className="text-end font-normal">{t('econ.production')}</th>
              <th className="text-end font-normal">{t('econ.consumption')}</th>
              <th className="text-end font-normal">{t('econ.stock')}</th>
            </tr>
          </thead>
          <tbody>
            {RESOURCES.map((r, k) => {
              const prod = v(F.PRODUCTION + k);
              const cons = v(F.CONSUMPTION + k);
              const days = cons > 0 ? v(F.STOCK + k) / cons : NaN;
              return (
                <tr key={r} className="border-b border-ink-700/50">
                  <td className="py-0.5 font-display text-sm">{t(`res.${r}`)}</td>
                  <td className={`text-end ${prod >= cons ? 'text-radar-400' : ''}`}>{formatCompact(prod, lang)}</td>
                  <td className="text-end">{formatCompact(cons, lang)}</td>
                  <td className={`text-end ${days < 15 ? 'text-alert-500' : ''}`}>
                    {Number.isFinite(days) ? t('econ.stockDays', { n: Math.round(days) }) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      {detail && (
        <Section title={t('econ.budget')}>
          {budgetRows.map(([k, val, sign]) => (
            <div key={k} className="flex justify-between font-mono text-xs">
              <span className="font-display text-sm">{t(k)}</span>
              <span className={sign > 0 ? 'text-radar-400' : 'text-alert-500/90'}>
                {sign > 0 ? '+' : '−'}
                {formatUsdCompact(val, lang)}
              </span>
            </div>
          ))}
          <div className="mt-1 flex justify-between border-t border-ink-600 pt-1 font-mono text-sm">
            <span className="font-display">{t('player.balance')}</span>
            <span className={v(F.BALANCE_BN) >= 0 ? 'text-radar-400' : 'text-alert-500'}>
              {formatUsdCompact(v(F.BALANCE_BN) * 1e9, lang)}
            </span>
          </div>
        </Section>
      )}
      {!isPlayer && <div className="mt-2 text-[calc(0.75rem*var(--text-scale,1))] text-ink-600">{t('econ.playerOnly')}</div>}
    </>
  );
}

const EQ_GROUPS: [MessageKey, (keyof Equipment)[]][] = [
  ['mil.land', ['tanks', 'afv', 'artillery']],
  ['mil.air', ['fighters', 'attack_helicopters', 'drones', 'air_defense']],
  ['mil.naval', ['carriers', 'destroyers', 'frigates', 'submarines']],
  ['mil.strategic', ['ballistic_missiles', 'hypersonic', 'nuclear_warheads']],
];

function WarTag({ index }: { index: number }) {
  const lang = useLang();
  const c = useGame((g) => g.countries[index]);
  const focusCountry = useGame((g) => g.focusCountry);
  return (
    <button
      className="border border-alert-500/50 bg-alert-500/10 px-2 py-0.5 text-xs font-semibold text-alert-500"
      onClick={() => focusCountry(index + 1)}
    >
      {c ? countryName(c, lang) : index}
    </button>
  );
}


function Military({ index, detail, isPlayer }: { index: number; detail: CountryDetail | null; isPlayer: boolean }) {
  const t = useT();
  const lang = useLang();
  useSim((s) => s.revision);
  const s0 = useSim.getState();
  if (!detail) return null;
  return (
    <>
      <Row label={t('mil.personnel')} value={formatNumber(detail.militaryPersonnel, lang)} mono />
      <Row label={t('player.manpower')} value={formatNumber(field(s0, index, F.MANPOWER_K) * 1e3, lang)} mono />
      <Row label={t('mil.power')} value={formatNumber(field(s0, index, F.MILITARY_POWER), lang)} mono />
      <Row label={t('mil.cyber')} value={`${Math.round(detail.cyber)} / 100`} mono />
      <Section title={t('mil.units')}>
        <div className="grid grid-cols-2 gap-x-4 text-sm">
          {UNIT_KINDS.map((k, i) => (
            <div key={k} className="flex justify-between">
              <span>
                <Icon name={KIND_ICON[i]} className="me-1 h-4 w-4 text-brass-400" />
                {t(`unit.${k}` as MessageKey)}
              </span>
              <span className="font-mono">{detail.units[i]}</span>
            </div>
          ))}
        </div>
      </Section>
      {isPlayer && <ProductionSection index={index} detail={detail} manpower={field(s0, index, F.MANPOWER_K) * 1e3} />}
      {EQ_GROUPS.map(([title, keys]) => (
        <Section key={title} title={t(title)}>
          {keys.map((k) => (
            <div key={k} className="flex justify-between text-sm">
              <span>{t(`eq.${k}` as MessageKey)}</span>
              <span className="font-mono">{formatNumber(Math.floor(detail.equipment[k]), lang)}</span>
            </div>
          ))}
        </Section>
      ))}
    </>
  );
}

export function CountryPanel() {
  const t = useT();
  const lang = useLang();
  const selectedId = useGame((s) => s.selectedId);
  const country = useGame((s) => (s.selectedId ? s.countries[s.selectedId - 1] : undefined));
  const select = useGame((s) => s.select);
  const focusCountry = useGame((s) => s.focusCountry);
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const tab = useGame((s) => s.panelTab);
  const setTab = (panelTab: Tab) => useGame.setState({ panelTab });
  const index = selectedId - 1;
  const detail = useDetail(index);
  const mapMode = useGame((s) => s.mapMode);
  useEffect(() => {
    if (mapMode === 'diplomacy' && selectedId) useGame.setState({ panelTab: 'diplomacy' });
  }, [mapMode, selectedId]);
  if (!country) return null;

  const name = countryName(country, lang);
  const isPlayer = player === index;
  const tabs: [Tab, GameIconName][] = [
    ['overview', 'globe'],
    ['diplomacy', 'shaking-hands'],
    ['economy', 'two-coins'],
    ['military', 'crossed-swords'],
  ];

  return (
    <aside
      className="hud-panel pointer-events-auto absolute start-2 top-16 flex max-h-[calc(100vh-9.9rem)] w-[min(calc(25rem*var(--panel-scale,1)),44vw)] flex-col overflow-hidden"
      data-testid="country-panel"
    >
      {/* Başlık şeridi: bayrak + ad */}
      <div className="hud-ribbon flex items-center gap-3 px-3 py-2">
        <Flag iso2={country.iso2} className="h-11" />
        <div className="min-w-0 flex-1">
          <h2 className="hud-title truncate text-xl leading-tight">{name}</h2>
          <div className="truncate text-xs font-semibold text-[#d9c99a]/80">
            {t(isPlayer ? 'country.you' : 'country.target')} · {country.iso3}
            {country.name_long !== name ? ` · ${country.name_long}` : ''}
          </div>
        </div>
        <button className="hud-btn hud-icon-btn !h-7 !w-7 text-lg leading-none" onClick={() => select(0)} title={t('country.close')}>
          ×
        </button>
      </div>
      <div className="h-1 w-full shrink-0" style={{ background: cssColor(politicalColor(country)) }} />

      <div className="flex shrink-0 gap-1 px-3 pt-2">
        {tabs.map(([id, icon]) => (
          <button
            key={id}
            className="hud-btn flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 !px-0.5 !py-1 text-[calc(0.62rem*var(--text-scale,1))] leading-tight !tracking-normal"
            data-active={tab === id}
            data-tab={id}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} className="h-5 w-5 shrink-0" />
            <span className="max-w-full truncate">{t(`tab.${id}`)}</span>
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-1">
        {tab === 'overview' && <Overview index={index} detail={detail} />}
        {tab === 'diplomacy' && <DiplomacyTab index={index} isPlayer={isPlayer} capitulated={!!detail?.capitulated} />}
        {tab === 'economy' && <Economy index={index} detail={detail} isPlayer={isPlayer} />}
        {tab === 'military' && <Military index={index} detail={detail} isPlayer={isPlayer} />}
      </div>

      <div className="flex shrink-0 gap-2 p-3">
        <button className="hud-btn flex-1 text-sm" onClick={() => focusCountry(selectedId)}>
          {t('country.focus')}
        </button>
        {phase === 'pick' && (
          <button
            className="hud-btn flex-1 text-sm"
            data-active="true"
            data-testid="play-as"
            onClick={() => sim.playAs(index)}
          >
            {t('country.playAs')}
          </button>
        )}
      </div>
    </aside>
  );
}
