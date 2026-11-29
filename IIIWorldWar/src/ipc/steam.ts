// Steam köprüsü (masaüstü + `--features steam`). Steam yoksa tüm çağrılar etkisizdir.

import { invoke } from '@tauri-apps/api/core';
import { inTauri } from './bridge';

export interface SteamStatus {
  available: boolean;
  name: string;
  id: string;
}

export type Achievement = 'FIRST_WAR' | 'FIRST_VICTORY' | 'FIRST_ALLIANCE' | 'FIRST_MULTIPLAYER';

let status: SteamStatus = { available: false, name: '', id: '' };

export const steam = {
  get status() {
    return status;
  },
  async init() {
    if (!inTauri) return;
    status = await invoke<SteamStatus>('steam_status').catch(() => status);
  },
  unlock(id: Achievement) {
    if (status.available) void invoke('steam_unlock', { id }).catch(() => undefined);
  },
  presence(text: string | null) {
    if (status.available) void invoke('steam_presence', { text }).catch(() => undefined);
  },
};
