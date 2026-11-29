// Nükleer saldırı: hedefleme ipucu ve sonuçlarını gösteren onay penceresi.

import { useEffect, useState } from 'react';
import { countryName, formatCompact, formatPercent, useLang, useT, type MessageKey } from '../i18n';
import { cityName, cityNear } from '../sim/cities';
import { sim } from '../sim/controller';
import type { StrikePreview } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Icon } from './Icon';

export function NuclearUi() {
  const t = useT();
  const lang = useLang();
  const targeting = useSim((s) => s.nukeTargeting);
  const target = useSim((s) => s.nukeTarget);
  const player = useSim((s) => s.player);
  const countries = useGame((g) => g.countries);
  const [preview, setPreview] = useState<StrikePreview | null>(null);

  useEffect(() => {
    setPreview(null);
    if (!target || player < 0) return;
    let live = true;
    void sim.nuclearPreview(player, target.cell).then((p) => live && setPreview(p));
    return () => {
      live = false;
    };
  }, [target, player]);

  if (targeting) {
    return (
      <div
        className="hud-panel pointer-events-auto absolute start-1/2 top-28 flex -translate-x-1/2 items-center gap-3 border-alert-500/60 px-4 py-2 rtl:translate-x-1/2"
        data-testid="nuke-hint"
      >
        <Icon name="nuclear" className="h-6 w-6 text-alert-500" />
        <span className="text-sm font-bold text-alert-500">{t('nuke.targeting')}</span>
        <button className="hud-btn text-xs" onClick={() => useSim.setState({ nukeTargeting: false })}>
          {t('war.cancel')}
        </button>
      </div>
    );
  }
  if (!target || !preview) return null;
  const close = () => useSim.setState({ nukeTarget: null });
  const victim = preview.target !== null ? countries[preview.target] : undefined;
  const city = victim ? cityNear(target.cell, victim.iso3) : undefined;
  const cityHere = preview.city && city ? cityName(city, lang) : null;
  const line = (label: string, value: string, bad?: boolean) => (
    <div className="flex justify-between border-b border-white/10 py-1 text-sm">
      <span className="text-olive-400">{label}</span>
      <span className={`font-bold ${bad ? 'text-alert-500' : 'text-ink-100'}`}>{value}</span>
    </div>
  );
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/70">
      <div className="hud-panel w-[32rem] overflow-hidden border-alert-500/60" data-testid="nuke-confirm">
        <h2 className="hud-ribbon hud-title flex items-center gap-3 px-4 py-2 text-xl !text-alert-500">
          <Icon name="nuclear" className="h-6 w-6" />
          {t('nuke.title')}
        </h2>
        <div className="p-4">
          {preview.blocked ? (
            <p className="text-sm font-semibold text-alert-500">{t(`nuke.blocked.${preview.blocked}` as MessageKey)}</p>
          ) : (
            <>
              {line(t('nuke.target'), `${victim ? countryName(victim, lang) : '?'}${cityHere ? ` · ${cityHere}` : ''}`)}
              {line(t('nuke.units'), String(preview.enemyUnits))}
              {preview.ownUnits > 0 && line(t('nuke.ownUnits'), String(preview.ownUnits), true)}
              {preview.city && line(t('nuke.deaths'), formatCompact(preview.deaths, lang), true)}
              {line(t('nuke.intercept'), formatPercent(preview.interceptChance, lang, 0))}
              {line(t('nuke.retaliation'), t(preview.retaliation ? 'nuke.yes' : 'nuke.no'), preview.retaliation)}
              {line(t('nuke.warheads'), String(Math.floor(preview.warheads)))}
              <p className="mt-3 text-sm leading-snug text-alert-500">
                {t(preview.firstUse ? 'nuke.costFirst' : 'nuke.cost')}
              </p>
            </>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button className="hud-btn text-sm" onClick={close}>
              {t('war.cancel')}
            </button>
            {!preview.blocked && (
              <button
                className="hud-btn text-sm !border-alert-500 !text-alert-500"
                data-testid="nuke-launch"
                onClick={() => {
                  void sim.command({ type: 'nuclearStrike', country: player, cell: target.cell });
                  close();
                }}
              >
                {t('nuke.launch')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Patlama anında ekranı kaplayan beyaz parlama ve kısa sarsıntı. */
export function BlastFlash() {
  const blast = useSim((s) => s.blast);
  useEffect(() => {
    if (!blast) return;
    const root = document.querySelector('main');
    root?.classList.remove('nuke-shake');
    void (root as HTMLElement | null)?.offsetWidth; // animasyonu yeniden başlat
    root?.classList.add('nuke-shake');
    const id = window.setTimeout(() => root?.classList.remove('nuke-shake'), 1600);
    return () => window.clearTimeout(id);
  }, [blast]);
  if (!blast) return null;
  return <div key={blast.nonce} className="nuke-flash pointer-events-none absolute inset-0 z-[60]" />;
}
