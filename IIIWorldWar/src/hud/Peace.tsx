// Barış konferansı: teslim olan ülkenin kaderine galip (oyuncu) karar verir.

import { useEffect } from 'react';
import { countryName, formatPercent, formatUsdCompact, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import type { PeaceTermsKind } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const ICON: Record<PeaceTermsKind, GameIconName> = { annex: 'flag-objective', puppet: 'crown', liberate: 'dove' };

export function PeaceConference() {
  const t = useT();
  const lang = useLang();
  const player = useSim((s) => s.player);
  const conf = useSim((s) => (s.playerDetail?.index === s.player ? s.playerDetail.conferences[0] : undefined));
  const phase = useSim((s) => s.phase);
  const loser = useGame((g) => (conf ? g.countries[conf.loser] : undefined));
  // Önemli karar: konferans açılınca oyun durur (çok oyunculuda yalnızca ev sahibi durdurabilir)
  const key = conf?.loser;
  useEffect(() => {
    if (key !== undefined) void sim.setPaused(true);
  }, [key]);
  if (phase !== 'playing' || !conf || !loser) return null;
  const name = countryName(loser, lang);
  const detail: Record<PeaceTermsKind, string> = {
    annex: t('peace.annex.d', { x: formatPercent(conf.annexShare, lang, 0), y: formatUsdCompact(conf.annexGdp, lang) }),
    puppet: t('peace.puppet.d', { y: formatUsdCompact(conf.tributePerDay, lang) }),
    liberate: t('peace.liberate.d', { y: formatUsdCompact(conf.reparations, lang) }),
  };
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="hud-panel w-[36rem] overflow-hidden" data-testid="peace-conference">
        <h2 className="hud-ribbon hud-title flex items-center gap-3 px-4 py-2 text-xl">
          <Flag iso2={loser.iso2} className="h-7" />
          {t('peace.title', { b: name })}
        </h2>
        <p className="px-4 pt-3 text-sm text-olive-400">{t('peace.body', { b: name, n: conf.daysLeft })}</p>
        <div className="space-y-2 p-4">
          {(['annex', 'puppet', 'liberate'] as const).map((k) => (
            <button
              key={k}
              className="hud-well flex w-full items-start gap-3 p-3 text-start hover:brightness-125"
              data-testid={`peace-${k}`}
              onClick={() => sim.command({ type: 'peaceTerms', country: player, loser: conf.loser, terms: k })}
            >
              <Icon name={ICON[k]} className="mt-0.5 h-7 w-7 shrink-0 text-brass-300" />
              <span>
                <span className="block text-base font-bold text-ink-100">{t(`peace.${k}` as MessageKey)}</span>
                <span className="block text-sm leading-snug text-olive-400">{detail[k]}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
