// Kararlı olay ekranı: kriz ya da fırsat, iki seçenek. Açılınca oyun durur.

import { useEffect } from 'react';
import { audio } from '../audio/audio';
import { countryName, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const ICON: Record<string, GameIconName> = {
  energyCrisis: 'oil-drum',
  coupAttempt: 'broken-shield',
  protests: 'megaphone',
  warBonds: 'money-stack',
  refugeeWave: 'meeple-group',
  armsDealer: 'artillery-shell',
  generalStrike: 'fist',
  breakthrough: 'atom',
  disaster: 'hazard-sign',
  spyScandal: 'spy',
};

export function DecisionModal() {
  const t = useT();
  const lang = useLang();
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const ev = useSim((s) => (s.playerDetail?.index === s.player ? s.playerDetail.pendingEvent : null));
  // Başka bir karar ekranı (barış konferansı) açıksa sırasını bekler
  const busy = useSim((s) => (s.playerDetail?.conferences.length ?? 0) > 0 || s.endScreen !== null);
  const other = useGame((g) => (ev?.other !== null && ev?.other !== undefined ? g.countries[ev.other] : undefined));
  const key = ev?.kind;
  useEffect(() => {
    if (key) {
      void sim.setPaused(true);
      audio.play('alert');
    }
  }, [key]);
  if (phase !== 'playing' || !ev || busy) return null;
  const b = other ? countryName(other, lang) : '';
  const choose = (option: number) => sim.command({ type: 'chooseEvent', country: player, option });
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="hud-panel w-[34rem] overflow-hidden" data-testid="decision">
        <h2 className="hud-ribbon hud-title flex items-center gap-3 px-4 py-2 text-xl">
          <Icon name={ICON[ev.kind] ?? 'hazard-sign'} className="h-6 w-6 text-brass-300" />
          {t(`evt.${ev.kind}.title` as MessageKey)}
        </h2>
        <p className="px-4 pt-3 text-sm leading-relaxed text-ink-100">{t(`evt.${ev.kind}.body` as MessageKey, { b })}</p>
        <div className="space-y-2 p-4">
          {[0, 1].map((o) => (
            <button
              key={o}
              className="hud-well block w-full p-3 text-start hover:brightness-125"
              data-testid={`decision-${o}`}
              onClick={() => choose(o)}
            >
              <span className="block text-base font-bold text-ink-100">{t(`evt.${ev.kind}.${o}` as MessageKey)}</span>
              <span className="block text-sm leading-snug text-olive-400">{t(`evt.${ev.kind}.${o}.fx` as MessageKey, { b })}</span>
            </button>
          ))}
        </div>
        <p className="px-4 pb-3 text-xs text-ink-600">{t('evt.deadline', { n: ev.daysLeft })}</p>
      </div>
    </div>
  );
}
