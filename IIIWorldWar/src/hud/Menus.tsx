import { useEffect, useState } from 'react';
import { inTauri, quitApp } from '../ipc/bridge';
import { countryName, formatGameDate, useLang, useT } from '../i18n';
import { sim } from '../sim/controller';
import { tickToDate } from '../sim/frame';
import type { SaveInfo } from '../sim/types';
import { useGame } from '../store/gameStore';
import { toast, useSim } from '../store/simStore';
import { mp } from '../sim/multiplayer';
import { useMp } from '../store/mpStore';

function MenuButton({ children, onClick, testId }: { children: string; onClick: () => void; testId?: string }) {
  return (
    <button className="hud-btn w-full !py-2.5 text-base" onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}

/** Açılış ana menüsü (harita arkada döner). */
export function MainMenu() {
  const t = useT();
  const phase = useSim((s) => s.phase);
  const backend = useSim((s) => s.backend);
  const app = useGame((s) => s.appInfo);
  const setSettingsOpen = useGame((s) => s.setSettingsOpen);
  if (phase !== 'menu') return null;

  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-gradient-to-r from-black/80 via-black/40 to-transparent rtl:bg-gradient-to-l">
      <div className="absolute start-[8%] top-1/2 w-80 -translate-y-1/2">
        <h1 className="hud-title text-6xl leading-[0.95] tracking-[0.08em]">
          III World
          <br />
          War
        </h1>
        <div className="mt-2 text-sm font-semibold tracking-[0.12em] text-olive-400 uppercase">{t('app.subtitle')}</div>
        <div className="hud-panel mt-8 flex flex-col gap-2 p-3">
          <MenuButton testId="menu-new" onClick={() => sim.newGame()}>
            {t('menu.newGame')}
          </MenuButton>
          {mp.available && (
            <MenuButton testId="menu-mp" onClick={() => useMp.setState({ dialogOpen: true })}>
              {t('menu.multiplayer')}
            </MenuButton>
          )}
          <MenuButton testId="menu-load" onClick={() => useSim.setState({ saveDialog: 'load' })}>
            {t('menu.load')}
          </MenuButton>
          <MenuButton onClick={() => setSettingsOpen(true)}>{t('menu.settings')}</MenuButton>
          {inTauri && <MenuButton onClick={() => quitApp()}>{t('menu.quit')}</MenuButton>}
        </div>
        <div className="mt-8 font-mono text-[calc(0.75rem*var(--text-scale,1))] text-ink-600">
          v{app?.version} · {backend ? t(backend === 'native' ? 'menu.backend.native' : 'menu.backend.wasm') : '…'}
        </div>
      </div>
    </div>
  );
}

/** Yeni oyun: ülke seçimi bandı. */
export function PickBanner() {
  const t = useT();
  const phase = useSim((s) => s.phase);
  if (phase !== 'pick') return null;
  return (
    <div className="hud-panel pointer-events-auto absolute start-1/2 top-16 flex -translate-x-1/2 items-center gap-4 px-5 py-2 rtl:translate-x-1/2">
      <div>
        <div className="hud-title text-lg">{t('pick.title')}</div>
        <div className="text-sm text-olive-400">{t('pick.hint')}</div>
      </div>
      <button
        className="hud-btn text-sm"
        onClick={() => {
          void sim.leaveMultiplayer();
          useSim.setState({ phase: 'menu' });
        }}
      >
        {t('pick.back')}
      </button>
    </div>
  );
}

/** Oyun içi Esc menüsü. Açıkken simülasyon duraklatılır. */
export function PauseMenu() {
  const t = useT();
  const open = useSim((s) => s.pauseMenuOpen);
  const setSettingsOpen = useGame((s) => s.setSettingsOpen);
  if (!open) return null;
  const close = () => useSim.setState({ pauseMenuOpen: false });
  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/55">
      <div className="hud-panel w-72 overflow-hidden" data-testid="pause-menu">
        <h2 className="hud-ribbon hud-title py-2 text-center text-xl">{t('pause.title')}</h2>
        <div className="flex flex-col gap-2 p-4">
          <MenuButton onClick={close}>{t('pause.resume')}</MenuButton>
          <MenuButton testId="pause-save" onClick={() => useSim.setState({ saveDialog: 'save' })}>
            {t('pause.save')}
          </MenuButton>
          <MenuButton onClick={() => useSim.setState({ saveDialog: 'load' })}>{t('menu.load')}</MenuButton>
          <MenuButton onClick={() => setSettingsOpen(true)}>{t('menu.settings')}</MenuButton>
          <MenuButton
            onClick={() => {
              void sim.setPaused(true);
              void sim.leaveMultiplayer();
              useGame.getState().select(0);
              useSim.setState({ phase: 'menu', pauseMenuOpen: false });
            }}
          >
            {t('pause.mainMenu')}
          </MenuButton>
          {inTauri && <MenuButton onClick={() => quitApp()}>{t('menu.quit')}</MenuButton>}
        </div>
      </div>
    </div>
  );
}

/** Kaydet / yükle penceresi. */
export function SaveDialog() {
  const t = useT();
  const lang = useLang();
  const mode = useSim((s) => s.saveDialog);
  const backend = useSim((s) => s.backend);
  const countries = useGame((s) => s.countries);
  const [saves, setSaves] = useState<SaveInfo[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = () => sim.listSaves().then(setSaves).catch((e) => toast(String(e), 'error'));
  useEffect(() => {
    if (!mode) return;
    void refresh();
    const s = useSim.getState();
    const player = s.player >= 0 ? countries[s.player] : undefined;
    const date = tickToDate(s.tick).toISOString().slice(0, 10);
    setName(`${player?.iso3 ?? 'WW3'} ${date}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (!mode) return null;
  const close = () => useSim.setState({ saveDialog: null });
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const iso = (i: string | null) => countries.find((c) => c.iso3 === i);

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/55">
      <div className="hud-panel flex max-h-[80vh] w-[36rem] flex-col" data-testid="save-dialog">
        <div className="hud-ribbon flex items-center justify-between px-5 py-2.5">
          <h2 className="hud-title text-xl">{t(mode === 'save' ? 'save.titleSave' : 'save.titleLoad')}</h2>
          <span className="font-mono text-[calc(0.75rem*var(--text-scale,1))] text-ink-600">
            {t(backend === 'native' ? 'save.storageNative' : 'save.storageWeb')}
          </span>
        </div>

        {mode === 'save' && (
          <form
            className="flex gap-2 px-5 pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await sim.save(name);
                await refresh();
                close();
              });
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('save.name')}
              maxLength={64}
              className="flex-1 border border-brass-400/25 bg-ink-900/80 px-3 py-1.5 font-mono text-sm text-brass-300 outline-none focus:border-brass-400/70"
              data-testid="save-name"
            />
            <button className="hud-btn text-sm" data-active="true" disabled={busy || !name.trim()} type="submit">
              {t('save.save')}
            </button>
          </form>
        )}

        <ul className="min-h-24 flex-1 overflow-y-auto px-5 py-3">
          {saves.length === 0 && <li className="py-6 text-center text-ink-600">{t('save.empty')}</li>}
          {saves.map((s) => {
            const c = iso(s.header.playerIso3);
            return (
              <li key={s.id} className="flex items-center gap-3 border-b border-ink-700/70 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{s.header.name}</div>
                  <div className="font-mono text-[calc(0.78rem*var(--text-scale,1))] text-olive-400">
                    {c ? countryName(c, lang) : '—'} · {formatGameDate(tickToDate(s.header.tick), lang)}
                  </div>
                  <div className="font-mono text-[calc(0.72rem*var(--text-scale,1))] text-ink-600">
                    {new Date(s.header.savedAtMs).toLocaleString(lang)} · {(s.size / 1024).toFixed(0)} KB
                  </div>
                </div>
                {mode === 'load' && (
                  <button className="hud-btn text-xs" disabled={busy} onClick={() => run(() => sim.load(s.id))}>
                    {t('save.load')}
                  </button>
                )}
                {mode === 'save' && (
                  <button className="hud-btn text-xs" disabled={busy} onClick={() => setName(s.header.name)}>
                    ✎
                  </button>
                )}
                <button
                  className="hud-btn text-xs hover:!border-alert-500 hover:!text-alert-500"
                  disabled={busy}
                  onClick={() => run(async () => (await sim.deleteSave(s.id), refresh()))}
                >
                  {t('save.delete')}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end border-t border-brass-400/20 px-5 py-3">
          <button className="hud-btn text-sm" onClick={close}>
            {t('save.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const toastState = useSim((s) => s.toast);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!toastState) return;
    setVisible(true);
    const h = setTimeout(() => setVisible(false), 3000);
    return () => clearTimeout(h);
  }, [toastState]);
  if (!toastState || !visible) return null;
  return (
    <div
      className={`hud-panel pointer-events-none absolute start-1/2 bottom-24 z-50 -translate-x-1/2 px-5 py-2 font-mono text-sm rtl:translate-x-1/2 ${
        toastState.kind === 'error' ? 'text-alert-500' : 'text-radar-400'
      }`}
      data-testid="toast"
    >
      {toastState.text}
    </div>
  );
}

/** Canlı veri harita modları için lejant. */
export function MapLegend() {
  const t = useT();
  const lang = useLang();
  const mode = useGame((s) => s.mapMode);
  const relations = useSim((s) => s.relations);
  const country = useGame((s) => (relations ? s.countries[relations.index] : undefined));
  if (mode !== 'economy' && mode !== 'diplomacy' && mode !== 'logistics' && mode !== 'intel') return null;

  const gradient = {
    economy: 'linear-gradient(90deg,#7a2b2b,#b0603a,#c9a23f,#5f9a4a,#3fa0a8)',
    diplomacy: 'linear-gradient(90deg,#b8322a,#c0703a,#6b7178,#4f86b8,#2f6fd0)',
    logistics: 'linear-gradient(90deg,#2a2a2a,#c7381f,#f2c640,#4cb85e)',
    intel: 'linear-gradient(90deg,#141a1e,#1d3a33,#5fd3b0)',
  }[mode];
  const title =
    mode === 'economy'
      ? t('legend.economy')
      : mode === 'logistics'
        ? t('legend.logistics')
        : mode === 'intel'
          ? t('legend.intel')
          : country
            ? t('legend.diplomacy', { name: countryName(country, lang) })
            : t('legend.diplomacyNone');
  const [lo, hi] = {
    economy: ['$300', '$100k'],
    diplomacy: [t('rel.hostile'), t('rel.allied')],
    logistics: [t('legend.noSupply'), t('legend.fullSupply')],
    intel: [t('legend.hidden'), t('legend.visible')],
  }[mode];

  return (
    <div className="hud-panel pointer-events-none absolute end-2 bottom-16 w-64 px-3 py-2" data-testid="legend">
      <div className="hud-label">{title}</div>
      <div className="mt-1.5 h-2 w-full" style={{ background: gradient }} />
      <div className="mt-1 flex justify-between font-mono text-[calc(0.72rem*var(--text-scale,1))] text-ink-600">
        <span>{lo}</span>
        <span>{hi}</span>
      </div>
    </div>
  );
}
