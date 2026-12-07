// Uyarı şeridi: "şimdi ne yapmalıyım?" — her uyarı tıklanınca ilgili ekranı açar.

import { stickyFronts } from '../front/battle';
import { useMemo } from 'react';
import { countryName, useLang, useT } from '../i18n';
import { U, UF } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { toast, useSim } from '../store/simStore';

import { Icon } from './Icon';
import type { GameIconName } from './gameIcons';

interface Alert {
  id: string;
  icon: GameIconName;
  text: string;
  tone: 'info' | 'warn' | 'good';
  act: () => void;
}

export function Alerts() {
  const t = useT();
  const lang = useLang();
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const detail = useSim((s) => s.playerDetail);
  const ov = useSim((s) => s.diploOverview);
  const units = useSim((s) => s.units);
  const atWar = useSim((s) => s.playerWars.length > 0);
  const countries = useGame((g) => g.countries);

  const { idle, starving } = useMemo(() => {
    const idle: number[] = [];
    let starving = 0;
    if (units) {
      for (let i = 0; i < units.count; i++) {
        const o = i * U.STRIDE;
        const f = units.data[o + U.FLAGS] | 0;
        if (!(f & UF.OWN)) continue;
        if (!(f & (UF.MOVING | UF.ENGAGED))) idle.push(units.data[o + U.ID]);
        if (f & UF.LOW_SUPPLY) starving++;
      }
    }
    return { idle, starving };
  }, [units]);

  if (phase !== 'playing' || player < 0 || !detail || detail.index !== player) return null;

  const open = (tab: 'overview' | 'diplomacy' | 'economy' | 'military', id = player + 1) => {
    useGame.setState({ panelTab: tab });
    useGame.getState().select(id);
  };
  const alerts: Alert[] = [];
  for (const j of ov?.justifications ?? []) {
    if (j.ready) {
      const c = countries[j.target];
      alerts.push({
        id: `just${j.target}`,
        icon: 'megaphone',
        tone: 'good',
        text: t('alert.justReady', { b: c ? countryName(c, lang) : '?' }),
        act: () => {
          useGame.setState({ panelTab: 'diplomacy' });
          useGame.getState().focusCountry(j.target + 1);
        },
      });
    }
  }
  // Süren muharebeler: en büyüğüne doğrudan cephe görünümüyle inilir
  const battles = stickyFronts(units);
  if (battles.length > 0) {
    alerts.unshift({
      id: 'front',
      icon: 'sword-clash',
      tone: battles[0].hot ? 'warn' : 'good',
      text: t(battles[0].hot ? 'front.alert' : 'front.alert.quiet', { n: battles.length }),
      act: () => useSim.setState({ front: { lon: battles[0].lon, lat: battles[0].lat } }),
    });
  }
  if (atWar && idle.length > 0 && !detail.autoCommand) {
    alerts.push({
      id: 'idle',
      icon: 'flag-objective',
      tone: 'warn',
      text: t('alert.idleUnits', { n: idle.length }),
      act: () => {
        useSim.setState({ selectedUnits: idle });
        toast(t('alert.idleHint'));
      },
    });
  }
  if (detail.inTransit > 0) {
    alerts.push({ id: 'sea', icon: 'battleship', tone: 'info', text: t('alert.inTransit', { n: detail.inTransit }), act: () => undefined });
  }
  if (detail.blockade >= 0.3) {
    alerts.push({
      id: 'blockade',
      icon: 'anchor',
      tone: 'warn',
      text: t('alert.blockade', { x: Math.round(detail.blockade * 100) }),
      act: () => open('overview'),
    });
  }
  if (starving > 0) {
    alerts.push({
      id: 'supply',
      icon: 'truck',
      tone: 'warn',
      text: t('alert.lowSupply', { n: starving }),
      act: () => useGame.getState().setMapMode('logistics'),
    });
  }
  if (detail.training.length === 0 && detail.unitCards.some((c) => c.affordable)) {
    alerts.push({ id: 'train', icon: 'visored-helm', tone: 'info', text: t('alert.noTraining'), act: () => open('military') });
  }
  if (!detail.research.current && detail.research.levels.some((l) => l < 4)) {
    alerts.push({ id: 'research', icon: 'atom', tone: 'info', text: t('alert.noResearch'), act: () => useSim.setState({ researchOpen: true }) });
  }
  if (detail.construction.length === 0) {
    alerts.push({ id: 'build', icon: 'factory', tone: 'info', text: t('alert.noConstruction'), act: () => open('economy') });
  }
  if ((ov?.influence ?? 0) >= 100) {
    alerts.push({ id: 'infl', icon: 'public-speaker', tone: 'info', text: t('alert.influence'), act: () => open('diplomacy') });
  }
  if (!alerts.length) return null;

  return (
    <div
      className="pointer-events-auto absolute start-[calc(min(25rem*var(--panel-scale,1),44vw)+1.5rem)] end-[calc(min(21rem*var(--panel-scale,1),36vw)+1.5rem)] top-16 flex flex-wrap content-start justify-center gap-1.5"
      data-testid="alerts"
    >
      {alerts.map((a) => (
        <button
          key={a.id}
          className="hud-chip text-[calc(0.82rem*var(--text-scale,1))]"
          data-tone={a.tone}
          data-alert={a.id}
          onClick={a.act}
        >
          <Icon name={a.icon} className="h-4 w-4" />
          {a.text}
        </button>
      ))}
    </div>
  );
}
