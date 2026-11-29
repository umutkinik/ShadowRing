// Çok oyunculu arayüz: oyun kur / LAN'da bul / IP ile katıl penceresi ve oyuncu listesi.

import { useEffect, useState } from 'react';
import { countryName, useLang, useT } from '../i18n';
import { sim } from '../sim/controller';
import { loadPlayerName, mp, savePlayerName, type LanGame } from '../sim/multiplayer';
import { useGame } from '../store/gameStore';
import { useMp } from '../store/mpStore';
import { toast } from '../store/simStore';

import { Flag, Icon } from './Icon';

export function MultiplayerDialog() {
  const t = useT();
  const open = useMp((s) => s.dialogOpen);
  const [name, setName] = useState(loadPlayerName);
  const [address, setAddress] = useState('');
  const [games, setGames] = useState<LanGame[] | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    setGames(null);
    mp.discover()
      .then(setGames)
      .catch(() => setGames([]));
  };
  useEffect(() => {
    if (open) refresh();
  }, [open]);

  if (!open) return null;
  const close = () => useMp.setState({ dialogOpen: false });
  const who = name.trim() || t('mp.defaultName');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    savePlayerName(name.trim());
    try {
      await fn();
      close();
    } catch (e) {
      toast(mpError(t, e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="hud-panel w-[34rem] overflow-hidden" data-testid="mp-dialog">
        <h2 className="hud-ribbon hud-title flex items-center gap-2 px-4 py-2 text-xl">
          <Icon name="meeple-group" className="h-5 w-5" />
          {t('mp.title')}
        </h2>
        <div className="space-y-4 p-4">
          <label className="block">
            <span className="text-sm text-olive-400">{t('mp.yourName')}</span>
            <input
              className="hud-well mt-1 w-full px-2 py-1.5 text-ink-100 outline-none"
              value={name}
              maxLength={24}
              placeholder={t('mp.defaultName')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <div className="hud-well p-3">
            <div className="hud-title text-sm">{t('mp.host')}</div>
            <p className="mt-1 text-sm text-olive-400">{t('mp.hostHint')}</p>
            <button className="hud-btn mt-2 w-full text-sm" disabled={busy} data-testid="mp-host" onClick={() => run(() => sim.hostGame(who))}>
              {t('mp.hostButton')}
            </button>
          </div>

          <div className="hud-well p-3">
            <div className="flex items-center justify-between">
              <div className="hud-title text-sm">{t('mp.lan')}</div>
              <button className="hud-btn !px-2 !py-0.5 text-xs" onClick={refresh}>
                {t('mp.refresh')}
              </button>
            </div>
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
              {games === null && <div className="text-sm text-ink-600">{t('mp.searching')}</div>}
              {games?.length === 0 && <div className="text-sm text-ink-600">{t('mp.noGames')}</div>}
              {games?.map((g) => (
                <button
                  key={g.id}
                  className="flex w-full items-center gap-2 px-2 py-1 text-start text-sm hover:bg-white/5"
                  disabled={busy}
                  onClick={() => run(() => sim.joinGame(g.address, who))}
                >
                  <span className="min-w-0 flex-1 truncate font-bold text-ink-100">{g.name}</span>
                  <span className="font-mono text-xs text-olive-400">{g.address}</span>
                  <span className="font-mono text-xs text-khaki">
                    {g.players}/{g.maxPlayers}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="hud-well p-3">
            <div className="hud-title text-sm">{t('mp.direct')}</div>
            <div className="mt-2 flex gap-2">
              <input
                className="hud-well min-w-0 flex-1 px-2 py-1.5 font-mono text-sm text-ink-100 outline-none"
                value={address}
                placeholder="192.168.1.20:47625"
                onChange={(e) => setAddress(e.target.value)}
              />
              <button
                className="hud-btn text-sm"
                disabled={busy || !address.trim()}
                data-testid="mp-join"
                onClick={() => run(() => sim.joinGame(address, who))}
              >
                {t('mp.join')}
              </button>
            </div>
            <p className="mt-1 text-xs text-ink-600">{t('mp.directHint')}</p>
          </div>

          <div className="flex justify-end">
            <button className="hud-btn text-sm" onClick={close}>
              {t('war.cancel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Sunucu hata kodu / bağlantı hatası → okunur mesaj. */
export function mpError(t: ReturnType<typeof useT>, raw: string): string {
  if (raw.includes('country_taken')) return t('mp.err.countryTaken');
  if (raw.includes('server_full')) return t('mp.err.full');
  if (raw.includes('version_mismatch')) return t('mp.err.version');
  if (raw.includes('data_mismatch')) return t('mp.err.data');
  return t('mp.err.connect', { x: raw });
}

/** Oturumdaki oyuncular (sağ sütun). */
export function PlayersPanel() {
  const t = useT();
  const lang = useLang();
  const active = useMp((s) => s.active);
  const players = useMp((s) => s.players);
  const me = useMp((s) => s.clientId);
  const hosting = useMp((s) => s.hosting);
  const port = useMp((s) => s.port);
  const countries = useGame((g) => g.countries);
  const focusCountry = useGame((g) => g.focusCountry);
  if (!active) return null;
  return (
    <aside className="hud-panel pointer-events-auto shrink-0 overflow-hidden" data-testid="mp-players">
      <div className="hud-ribbon flex items-center gap-2 px-3 py-1.5">
        <Icon name="meeple-group" className="h-4 w-4 text-brass-300" />
        <span className="hud-title flex-1 text-sm">{t('mp.players', { n: players.length })}</span>
        {hosting && <span className="font-mono text-xs text-olive-400">:{port}</span>}
      </div>
      <div className="space-y-0.5 p-2">
        {players.map((p) => {
          const c = p.country !== null ? countries[p.country] : undefined;
          return (
            <button
              key={p.id}
              className="flex w-full items-center gap-2 px-1.5 py-1 text-start text-sm hover:bg-white/5"
              onClick={() => p.country !== null && focusCountry(p.country + 1)}
            >
              <Flag iso2={c?.iso2} className="h-4" />
              <span className={`min-w-0 flex-1 truncate font-bold ${p.id === me ? 'text-radar-400' : 'text-ink-100'}`}>{p.name}</span>
              {p.host && <Icon name="crown" className="h-4 w-4 text-brass-300" />}
              <span className="max-w-28 truncate text-xs text-olive-400">{c ? countryName(c, lang) : t('mp.choosing')}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
