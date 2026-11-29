import { create } from 'zustand';

export interface MpPlayer {
  id: number;
  name: string;
  /** 0 tabanlı ülke indeksi ya da null (henüz seçmedi) */
  country: number | null;
  host: boolean;
}

export interface MpState {
  /** Çok oyunculu oturum etkin mi */
  active: boolean;
  /** Sunucu bu makinede mi çalışıyor */
  hosting: boolean;
  /** Ben ev sahibi miyim (hız / duraklatma yetkisi) */
  host: boolean;
  clientId: number;
  serverName: string;
  port: number;
  players: MpPlayer[];
  dialogOpen: boolean;
}

export const MP_IDLE = {
  active: false,
  hosting: false,
  host: false,
  clientId: 0,
  serverName: '',
  port: 0,
  players: [] as MpPlayer[],
};

export const useMp = create<MpState>()(() => ({ ...MP_IDLE, dialogOpen: false }));
