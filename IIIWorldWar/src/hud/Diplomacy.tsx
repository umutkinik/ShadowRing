// Diplomasi sekmesi: ilişki göstergesi, nüfuz, paktlar ve gerekçeli eylemler.
// Her teklif için yapay zekânın yanıtı (kabul/ret + nedenleri) önceden gösterilir.

import { useEffect, useState } from 'react';
import { countryName, formatUsdCompact, relationKey, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import type { DiploAction, DiploView, JustView, PactView } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const ACTION_ICON: Record<DiploAction, GameIconName> = {
  improveRelations: 'shaking-hands',
  stopImproving: 'cancel',
  sendAid: 'receive-money',
  nonAggression: 'scroll-quill',
  cancelNonAggression: 'cancel',
  alliance: 'checked-shield',
  leaveAlliance: 'cancel',
  guarantee: 'shield',
  revokeGuarantee: 'cancel',
  justifyWar: 'megaphone',
  sanction: 'barbed-wire',
  liftSanction: 'cancel',
  sendArms: 'artillery-shell',
};

function useDiplo(player: number, target: number): DiploView | null {
  const revision = useSim((s) => s.revision);
  const [view, setView] = useState<{ key: string; v: DiploView | null }>({ key: '', v: null });
  const key = `${player}:${target}`;
  useEffect(() => {
    let live = true;
    if (player < 0 || target < 0 || player === target || !sim.backend) return;
    void sim.diplomacy(player, target).then((v) => live && setView({ key, v }));
    return () => {
      live = false;
    };
  }, [player, target, revision, key]);
  return view.key === key ? view.v : null;
}

function Title({ children }: { children: string }) {
  return (
    <div className="hud-ribbon -mx-3 mt-3 mb-1.5 px-3 py-0.5 text-xs font-bold tracking-wide text-brass-300 uppercase">
      {children}
    </div>
  );
}

/** −100…+100 ilişki cetveli. */
function RelationMeter({ value }: { value: number }) {
  const t = useT();
  const pct = ((value + 100) / 200) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-olive-400">{t('country.relation')}</span>
        <span
          className={`font-bold ${value >= 15 ? 'text-radar-400' : value <= -15 ? 'text-alert-500' : 'text-khaki'}`}
          data-testid="diplo-relation"
        >
          {t(relationKey(value))} ({value > 0 ? '+' : ''}
          {value})
        </span>
      </div>
      <div
        className="relative mt-1 h-2.5 border border-black/70"
        style={{ background: 'linear-gradient(90deg,#9a2e20 0%,#6b5a3a 50%,#3f8a4c 100%)' }}
      >
        <div
          className="absolute -top-1 h-[calc(100%+0.5rem)] w-1 -translate-x-1/2 bg-white shadow-[0_0_4px_#000]"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function Influence({ value, perDay }: { value: number; perDay: number }) {
  const t = useT();
  return (
    <div className="hud-well mt-2 flex items-center gap-2 px-2 py-1 text-sm" title={t('diplo.influenceHint')}>
      <Icon name="public-speaker" className="h-5 w-5 text-brass-300" />
      <span className="text-olive-400">{t('diplo.influence')}</span>
      <span className="ms-auto font-mono font-bold text-khaki" data-testid="diplo-influence">
        {Math.floor(value)}
      </span>
      <span className="font-mono text-xs text-radar-400">+{perDay.toFixed(1)}</span>
    </div>
  );
}

function Progress({ value, tone = 'brass' }: { value: number; tone?: 'brass' | 'red' | 'green' }) {
  const bg =
    tone === 'red'
      ? 'linear-gradient(#e2705c,#9a2e20)'
      : tone === 'green'
        ? 'linear-gradient(#7fd08a,#3f8a4c)'
        : 'linear-gradient(#e6c777,#9a7a2e)';
  return (
    <div className="hud-well h-2 overflow-hidden !p-0">
      <div className="h-full transition-[width] duration-500" style={{ width: `${Math.round(value * 100)}%`, background: bg }} />
    </div>
  );
}

function JustRow({ j, name }: { j: JustView; name?: string }) {
  const t = useT();
  return (
    <div className="mt-1">
      <div className="flex justify-between text-xs">
        <span className="text-olive-400">
          {t('diplo.justifying')}
          {name ? ` · ${name}` : ''}
        </span>
        <span className={j.ready ? 'font-bold text-radar-400' : 'font-mono text-khaki'}>
          {j.ready ? t('diplo.justReady') : t('diplo.daysLeft', { n: j.daysLeft })}
        </span>
      </div>
      <Progress value={j.progress} tone={j.ready ? 'green' : 'red'} />
    </div>
  );
}

function PactChip({ p, showName }: { p: PactView; showName?: boolean }) {
  const t = useT();
  const lang = useLang();
  const c = useGame((g) => g.countries[p.other]);
  const focusCountry = useGame((g) => g.focusCountry);
  const label =
    p.kind === 'guarantee' ? t(p.outgoing ? 'diplo.pact.guaranteeOut' : 'diplo.pact.guaranteeIn') : t(`diplo.pact.${p.kind}` as MessageKey);
  return (
    <button
      className="flex items-center gap-1.5 border border-brass-400/40 bg-ink-800 px-2 py-0.5 text-xs font-semibold text-khaki"
      onClick={() => showName && focusCountry(p.other + 1)}
    >
      {showName && <Flag iso2={c?.iso2} className="h-3" />}
      {showName && c ? `${countryName(c, lang)} · ` : ''}
      {label}
    </button>
  );
}

/** Oyuncunun kendi ülkesi: yürüyen diplomatik işler. */
function OwnOverview() {
  const t = useT();
  const lang = useLang();
  const ov = useSim((s) => s.diploOverview);
  const countries = useGame((g) => g.countries);
  const focusCountry = useGame((g) => g.focusCountry);
  if (!ov) return null;
  const name = (i: number) => (countries[i] ? countryName(countries[i], lang) : String(i));
  const empty = !ov.pacts.length && !ov.improving.length && !ov.justifications.length;
  return (
    <>
      <Influence value={ov.influence} perDay={ov.influencePerDay} />
      <p className="mt-2 text-sm text-olive-400">{t('diplo.ownHint')}</p>
      {empty && <p className="mt-3 text-sm text-ink-600">{t('diplo.nothing')}</p>}
      {ov.pacts.length > 0 && (
        <>
          <Title>{t('diplo.pacts')}</Title>
          <div className="flex flex-wrap gap-1">
            {ov.pacts.map((p, i) => (
              <PactChip key={i} p={p} showName />
            ))}
          </div>
        </>
      )}
      {ov.improving.length > 0 && (
        <>
          <Title>{t('diplo.act.improveRelations')}</Title>
          <div className="flex flex-wrap gap-1">
            {ov.improving.map((c) => (
              <button
                key={c}
                className="flex items-center gap-1.5 border border-radar-400/40 bg-ink-800 px-2 py-0.5 text-xs font-semibold text-radar-400"
                onClick={() => focusCountry(c + 1)}
              >
                <Flag iso2={countries[c]?.iso2} className="h-3" />
                {name(c)}
              </button>
            ))}
          </div>
        </>
      )}
      {ov.justifications.length > 0 && (
        <>
          <Title>{t('diplo.act.justifyWar')}</Title>
          {ov.justifications.map((j) => (
            <button key={j.target} className="block w-full text-start" onClick={() => focusCountry(j.target + 1)}>
              <JustRow j={j} name={name(j.target)} />
            </button>
          ))}
        </>
      )}
    </>
  );
}

function ActionRow({
  a,
  view,
  player,
  target,
}: {
  a: DiploView['actions'][number];
  view: DiploView;
  player: number;
  target: number;
}) {
  const t = useT();
  const lang = useLang();
  const blocked = a.blocked;
  const accept = a.eval ? a.eval.score >= 0 : null;
  const desc =
    a.action === 'sendAid'
      ? t('diplo.desc.sendAid', { x: formatUsdCompact(view.aidAmount, lang) })
      : a.action === 'justifyWar'
        ? t('diplo.desc.justifyWar', { n: view.justifyDays })
        : t(`diplo.desc.${a.action}` as MessageKey);
  return (
    <div className={`hud-well mt-1.5 p-2 ${blocked ? 'opacity-55' : ''}`}>
      <div className="flex items-center gap-2">
        <Icon name={ACTION_ICON[a.action]} className="h-6 w-6 shrink-0 text-brass-300" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-bold text-ink-100">{t(`diplo.act.${a.action}` as MessageKey)}</div>
          <div className="text-[calc(0.72rem*var(--text-scale,1))] leading-snug text-olive-400">{desc}</div>
        </div>
        <button
          className="hud-btn shrink-0 !px-2 text-xs"
          disabled={!!blocked}
          data-testid={`diplo-${a.action}`}
          onClick={() => sim.command({ type: 'diplo', country: player, target, action: a.action })}
        >
          {a.cost > 0 ? (
            <span className="flex items-center gap-1">
              <Icon name="public-speaker" className="h-3.5 w-3.5" />
              {a.cost}
            </span>
          ) : (
            t('diplo.do')
          )}
        </button>
      </div>
      {blocked && (
        <div className="mt-1 text-[calc(0.72rem*var(--text-scale,1))] font-semibold text-alert-500">
          {t(`diplo.blocked.${blocked}` as MessageKey)}
        </div>
      )}
      {!blocked && a.eval && (
        <div className="mt-1.5 border-t border-white/10 pt-1 text-[calc(0.72rem*var(--text-scale,1))]">
          <div className={`flex items-center gap-1 font-bold ${accept ? 'text-radar-400' : 'text-alert-500'}`}>
            <Icon name={accept ? 'check-mark' : 'cancel'} className="h-3.5 w-3.5" />
            {t(accept ? 'diplo.willAccept' : 'diplo.willReject')} ({a.eval.score > 0 ? '+' : ''}
            {a.eval.score})
          </div>
          {a.eval.reasons.map((r) => (
            <div key={r.key} className="flex justify-between text-olive-400">
              <span>{t(`diplo.reason.${r.key}` as MessageKey)}</span>
              <span className={`font-mono ${r.value >= 0 ? 'text-radar-400' : 'text-alert-500'}`}>
                {r.value > 0 ? '+' : ''}
                {r.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DiplomacyTab({ index, isPlayer, capitulated }: { index: number; isPlayer: boolean; capitulated: boolean }) {
  const t = useT();
  const player = useSim((s) => s.player);
  const view = useDiplo(player, index);
  if (player < 0) return <p className="mt-2 text-sm text-olive-400">{t('diplo.needPlayer')}</p>;
  if (isPlayer) return <OwnOverview />;
  if (!view) return null;
  return (
    <>
      <RelationMeter value={view.relation} />
      <Influence value={view.influence} perDay={view.influencePerDay} />
      {(view.atWar || view.blocAlly || view.pacts.length > 0 || view.improving) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {view.atWar && (
            <span className="border border-alert-500/50 bg-alert-500/10 px-2 py-0.5 text-xs font-bold text-alert-500">
              {t('diplo.status.atWar')}
            </span>
          )}
          {view.blocAlly && (
            <span className="border border-radar-400/40 bg-ink-800 px-2 py-0.5 text-xs font-semibold text-radar-400">
              {t('diplo.status.blocAlly')}
            </span>
          )}
          {view.improving && (
            <span className="border border-radar-400/40 bg-ink-800 px-2 py-0.5 text-xs font-semibold text-radar-400">
              {t('diplo.status.improving')}
            </span>
          )}
          {view.pacts.map((p, i) => (
            <PactChip key={i} p={p} />
          ))}
        </div>
      )}
      {view.justification && <JustRow j={view.justification} />}

      {!capitulated && (
        <>
          <Title>{t('diplo.actions')}</Title>
          {view.actions.map((a) => (
            <ActionRow key={a.action} a={a} view={view} player={player} target={index} />
          ))}

          <Title>{t('diplo.war')}</Title>
          {view.atWar ? (
            <button
              className="hud-btn w-full text-sm"
              data-testid="propose-peace"
              onClick={() => sim.command({ type: 'proposePeace', country: player, target: index })}
            >
              <Icon name="dove" className="me-1 h-4 w-4" />
              {t('war.peace')}
            </button>
          ) : (
            <>
              <button
                className="hud-btn w-full text-sm hover:!border-alert-500 hover:!text-alert-500"
                data-testid="declare-war"
                disabled={view.blocAlly || view.pacts.some((p) => p.kind !== 'guarantee')}
                onClick={() => useSim.setState({ confirmWar: index })}
              >
                <Icon name="crossed-swords" className="me-1 h-4 w-4" />
                {t('war.declare')}
              </button>
              <div
                className={`mt-1 text-[calc(0.72rem*var(--text-scale,1))] ${
                  view.justification?.ready ? 'text-radar-400' : 'text-olive-400'
                }`}
              >
                {view.blocAlly || view.pacts.some((p) => p.kind !== 'guarantee')
                  ? t('diplo.blocked.pact')
                  : view.justification?.ready
                    ? t('diplo.warJustified')
                    : t('diplo.warUnjustified')}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
