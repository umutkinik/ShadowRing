// Çok oyunculu köprü (yalnızca masaüstü): oyun kur / katıl / LAN'da ara + lobi olayları.
// Kareler tek oyunculu ile aynı Channel'dan gelir; burada yalnızca oturum durumu yönetilir.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../ipc/bridge';
import { steam } from '../ipc/steam';
import { MP_IDLE, useMp, type MpPlayer } from '../store/mpStore';

export interface LanGame {
  address: string;
  id: number;
  name: string;
  port: number;
  players: number;
  maxPlayers: number;
  protocol: number;
  tick: number;
}

interface Session {
  hosting: boolean;
  port: number;
}

const NAME_KEY = 'ww3.playerName';
/** Kayıtlı ad; yoksa Steam adı. */
export const loadPlayerName = () => localStorage.getItem(NAME_KEY) || steam.status.name || '';
export const savePlayerName = (n: string) => localStorage.setItem(NAME_KEY, n);

export const mp = {
  available: inTauri,

  async host(name: string, port = 0) {
    const s = await invoke<Session>('mp_host', { name, port });
    useMp.setState({ active: true, hosting: true, port: s.port });
  },

  async join(address: string, name: string) {
    await invoke<Session>('mp_join', { address, name });
    useMp.setState({ active: true, hosting: false, port: 0 });
  },

  async leave() {
    useMp.setState({ ...MP_IDLE });
    await invoke('mp_leave');
  },

  discover: () => invoke<LanGame[]>('mp_discover'),
};

/** Lobi olaylarını dinle. `onClosed`: bağlantı beklenmedik biçimde koptu; `onError`: sunucu hata kodu. */
export async function initMultiplayer(onClosed: (why: string) => void, onError: (code: string) => void) {
  if (!inTauri) return;
  await listen<{ clientId: number; host: boolean; serverName: string }>('mp:welcome', (e) =>
    useMp.setState({ clientId: e.payload.clientId, host: e.payload.host, serverName: e.payload.serverName }),
  );
  await listen<{ players: MpPlayer[] }>('mp:lobby', (e) => useMp.setState({ players: e.payload.players }));
  await listen<string>('mp:error', (e) => onError(e.payload));
  await listen<string>('mp:closed', (e) => {
    // Kendi ayrılışımızda durum zaten sıfırlandı.
    if (!useMp.getState().active) return;
    useMp.setState({ ...MP_IDLE });
    onClosed(e.payload);
  });
}
