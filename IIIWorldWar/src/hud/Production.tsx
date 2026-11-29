// Birim üretimi: eğitim kuyruğu (ilerleme çubuklu) + birim kartları (güç, maliyet, süre).

import { formatCompact, formatNumber, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import { UNIT_KINDS } from '../sim/frame';
import type { CountryDetail, Mobilization, ProductionFocus, UnitCard } from '../sim/types';
import type { GameIconName } from './gameIcons';

import { Icon } from './Icon';
import { KIND_ICON } from './MilitaryHud';

const kindIndex = (k: string) => Math.max(0, (UNIT_KINDS as readonly string[]).indexOf(k));

function Stat({ icon, value, label }: { icon: 'crossed-swords' | 'tank' | 'shield' | 'sprint'; value: string; label: string }) {
  return (
    <span className="flex items-center gap-0.5" title={label}>
      <Icon name={icon} className="h-3.5 w-3.5 text-brass-400" />
      <span className="font-mono text-ink-100">{value}</span>
    </span>
  );
}

function Card({ card, manpower, queueFull, index }: { card: UnitCard; manpower: number; queueFull: boolean; index: number }) {
  const t = useT();
  const lang = useLang();
  const i = kindIndex(card.kind);
  const menOk = manpower >= card.manpower;
  const can = card.affordable && !queueFull;
  return (
    <div className={`hud-well flex flex-col p-2 ${card.affordable ? '' : 'opacity-70'}`}>
      <div className="flex items-center gap-2">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center border border-brass-400/40 bg-gradient-to-b from-[#3a4630] to-[#1c2318]">
          <Icon name={KIND_ICON[i]} className="h-8 w-8 text-brass-300" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-ink-100">{t(`unit.${card.kind}` as MessageKey)}</div>
          <div className="text-[calc(0.68rem*var(--text-scale,1))] leading-tight text-olive-400">
            {t(`unit.role.${card.kind}` as MessageKey)}
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex justify-between text-[calc(0.72rem*var(--text-scale,1))]">
        <Stat icon="crossed-swords" value={String(Math.round(card.softAttack))} label={t('prod.soft')} />
        <Stat icon="tank" value={String(Math.round(card.hardAttack))} label={t('prod.hard')} />
        <Stat icon="shield" value={String(Math.round(card.defense))} label={t('prod.defense')} />
        <Stat
          icon="sprint"
          value={card.speedKmDay > 1000 ? '∞' : String(Math.round(card.speedKmDay))}
          label={t('prod.speed')}
        />
      </div>
      <div className="mt-1.5 space-y-0.5 border-t border-white/10 pt-1 text-[calc(0.7rem*var(--text-scale,1))]">
        <div className="flex justify-between">
          <span className="text-olive-400">{t('player.manpower')}</span>
          <span className={`font-mono ${menOk ? 'text-ink-100' : 'text-alert-500'}`}>{formatCompact(card.manpower, lang)}</span>
        </div>
        {card.equipment
          .filter(([key]) => key !== 'drones')
          .map(([key, need, have]) => (
            <div key={key} className="flex justify-between">
              <span className="truncate text-olive-400">{t(`prod.eq.${key}` as MessageKey)}</span>
              <span className={`font-mono ${have >= need ? 'text-ink-100' : 'text-alert-500'}`}>
                {formatNumber(need, lang)}
                <span className="text-ink-600"> / {formatCompact(Math.floor(have), lang)}</span>
              </span>
            </div>
          ))}
      </div>
      <button
        className="hud-btn mt-1.5 flex items-center justify-center gap-1 !py-1 text-xs"
        disabled={!can}
        data-testid={`recruit-${card.kind}`}
        onClick={() => sim.command({ type: 'recruit', country: index, kind: card.kind })}
      >
        <Icon name="sands-of-time" className="h-3.5 w-3.5" />
        {t('prod.train', { n: card.days })}
      </button>
    </div>
  );
}

const LEVELS: Mobilization[] = ['peace', 'partial', 'total'];
const FOCI: ProductionFocus[] = ['balanced', 'land', 'air', 'naval', 'strategic'];
const FOCUS_ICON: Record<ProductionFocus, GameIconName> = {
  balanced: 'scales',
  land: 'tank',
  air: 'jet-fighter',
  naval: 'battleship',
  strategic: 'nuclear',
};
const OUTPUT_KEYS = ['tanks', 'afv', 'artillery', 'fighters', 'drones', 'ships', 'missiles'] as const;

/** Savaş ekonomisi: seferberlik düzeyi, üretim önceliği ve aylık üretim. */
function WarEconomy({ index, detail, atWar }: { index: number; detail: CountryDetail; atWar: boolean }) {
  const t = useT();
  const lang = useLang();
  return (
    <>
      <div className="hud-ribbon -mx-3 mt-3 mb-1.5 px-3 py-0.5 text-xs font-bold tracking-wide text-brass-300 uppercase">
        {t('weco.title')}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {LEVELS.map((l) => (
          <button
            key={l}
            className="hud-btn !px-1 !py-1 text-[calc(0.74rem*var(--text-scale,1))]"
            data-active={detail.mobilization === l}
            data-testid={`mobilize-${l}`}
            disabled={l === 'total' && !atWar}
            title={l === 'total' && !atWar ? t('weco.totalNeedsWar') : undefined}
            onClick={() => sim.command({ type: 'setMobilization', country: index, level: l })}
          >
            {t(`weco.level.${l}` as MessageKey)}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[calc(0.72rem*var(--text-scale,1))] leading-snug text-olive-400">
        {t(`weco.effect.${detail.mobilization}` as MessageKey)}
      </p>
      <div className="mt-2 text-[calc(0.72rem*var(--text-scale,1))] font-bold tracking-wide text-olive-400 uppercase">{t('weco.focus')}</div>
      <div className="mt-1 grid grid-cols-5 gap-1">
        {FOCI.map((f) => (
          <button
            key={f}
            className="hud-btn flex flex-col items-center !px-0.5 !py-1 text-[calc(0.62rem*var(--text-scale,1))]"
            data-active={detail.focus === f}
            data-testid={`focus-${f}`}
            onClick={() => sim.command({ type: 'setProductionFocus', country: index, focus: f })}
          >
            <Icon name={FOCUS_ICON[f]} className="h-5 w-5 text-brass-300" />
            {t(`weco.focus.${f}` as MessageKey)}
          </button>
        ))}
      </div>
      <div className="hud-well mt-1.5 grid grid-cols-2 gap-x-3 px-2 py-1 text-[calc(0.72rem*var(--text-scale,1))]" data-testid="monthly-output">
        <div className="col-span-2 pb-0.5 text-olive-400">{t('weco.monthly')}</div>
        {OUTPUT_KEYS.map((k, i) => (
          <div key={k} className="flex justify-between">
            <span className="text-olive-400">{t(`weco.out.${k}` as MessageKey)}</span>
            <span className="font-mono text-ink-100">+{formatNumber(detail.monthlyOutput[i] ?? 0, lang, detail.monthlyOutput[i] < 10 ? 1 : 0)}</span>
          </div>
        ))}
      </div>
    </>
  );
}

export function ProductionSection({ index, detail, manpower }: { index: number; detail: CountryDetail; manpower: number }) {
  const t = useT();
  const queueFull = detail.training.length >= detail.trainingSlots;
  return (
    <>
      <WarEconomy index={index} detail={detail} atWar={detail.atWarWith.length > 0} />
      <div className="hud-ribbon -mx-3 mt-3 mb-1.5 flex justify-between px-3 py-0.5 text-xs font-bold tracking-wide text-brass-300 uppercase">
        <span>{t('prod.queue')}</span>
        <span className="font-mono">
          {detail.training.length} / {detail.trainingSlots}
        </span>
      </div>
      {detail.training.length === 0 ? (
        <p className="text-sm text-ink-600">{t('prod.queueEmpty')}</p>
      ) : (
        <div className="space-y-1" data-testid="training-queue">
          {detail.training.map((q, i) => (
            <div key={i} className="hud-well flex items-center gap-2 px-2 py-1">
              <Icon name={KIND_ICON[kindIndex(q.kind)]} className="h-5 w-5 shrink-0 text-brass-300" />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-ink-100">{t(`unit.${q.kind}` as MessageKey)}</span>
                  <span className="font-mono text-khaki">{t('diplo.daysLeft', { n: q.daysLeft })}</span>
                </div>
                <div className="mt-0.5 h-1.5 bg-ink-800">
                  <div
                    className="h-full transition-[width] duration-500"
                    style={{ width: `${Math.round(q.progress * 100)}%`, background: 'linear-gradient(#e6c777,#9a7a2e)' }}
                  />
                </div>
              </div>
              <button
                className="hud-btn hud-icon-btn !h-6 !w-6 text-sm leading-none"
                title={t('prod.cancel')}
                onClick={() => sim.command({ type: 'cancelTraining', country: index, index: i })}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="hud-ribbon -mx-3 mt-3 mb-1.5 px-3 py-0.5 text-xs font-bold tracking-wide text-brass-300 uppercase">
        {t('prod.title')}
      </div>
      <p className="mb-1.5 text-[calc(0.72rem*var(--text-scale,1))] text-olive-400">{t('prod.hint')}</p>
      <div className="grid grid-cols-2 gap-1.5">
        {detail.unitCards.map((c) => (
          <Card key={c.kind} card={c} manpower={manpower} queueFull={queueFull} index={index} />
        ))}
      </div>
    </>
  );
}
