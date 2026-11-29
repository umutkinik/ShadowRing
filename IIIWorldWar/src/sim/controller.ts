// Oyun akışı denetleyicisi: arka ucu başlatır, kareleri store'a aktarır ve yüksek seviyeli
// eylemleri (yeni oyun, ülke seç, hız, kayıt) sunar. React bileşenleri yalnızca buradan konuşur.

import type { CountryMeta } from '../ipc/types';
import { useGame } from '../store/gameStore';
import { toast, useSim } from '../store/simStore';
import { createBackend, type SimBackend, type Speed } from './backend';
import { decodeFrame } from './frame';
import type { SimCommand } from './types';
import { normalizeLanguage, translator } from '../i18n';

const t = () => translator(normalizeLanguage(useGame.getState().settings.interface.language));

let backend: SimBackend | null = null;

export async function initSim(countries: CountryMeta[]) {
  backend = await createBackend(countries);
  useSim.setState({ backend: backend.kind });
  await backend.subscribe((buf) => {
    try {
      useSim.getState().applyFrame(decodeFrame(buf));
    } catch (e) {
      console.error(e);
    }
  });
  await backend.newGame();
  // İlişki satırı: odak ülke (seçili, yoksa oyuncu) değişince yenile.
  let lastKey = '';
  const refreshRelations = () => {
    const focus = useGame.getState().selectedId - 1 >= 0 ? useGame.getState().selectedId - 1 : useSim.getState().player;
    const key = `${focus}:${useSim.getState().revision}`;
    if (key === lastKey || !backend) return;
    lastKey = key;
    if (focus < 0) {
      useSim.setState({ relations: null });
      return;
    }
    void backend.relations(focus).then((row) => useSim.setState({ relations: { index: focus, row } }));
  };
  useGame.subscribe((s, p) => s.selectedId !== p.selectedId && refreshRelations());
  useSim.subscribe((s, p) => (s.player !== p.player || s.revision !== p.revision) && refreshRelations());
}

const need = () => {
  if (!backend) throw new Error('Simülasyon hazır değil');
  return backend;
};

export const sim = {
  get backend() {
    return backend;
  },

  async newGame() {
    await need().newGame();
    useGame.getState().select(0);
    useSim.setState({ phase: 'pick', pauseMenuOpen: false });
  },

  async playAs(index: number) {
    const b = need();
    await b.command({ type: 'setPlayer', country: index });
    await b.setSpeed(1);
    await b.setPaused(false);
    useSim.setState({ phase: 'playing' });
  },

  async setSpeed(speed: Speed) {
    await need().setSpeed(speed);
    if (useSim.getState().paused) await need().setPaused(false);
  },

  async setPaused(paused: boolean) {
    await need().setPaused(paused);
  },

  async togglePause() {
    await need().setPaused(!useSim.getState().paused);
  },

  command: (cmd: SimCommand) => need().command(cmd),
  detail: (index: number) => need().detail(index),
  listSaves: () => need().listSaves(),
  deleteSave: (id: string) => need().deleteSave(id),
  listMods: () => need().listMods(),

  async save(name: string) {
    const info = await need().save(name);
    toast(t()('save.saved', { name: info.header.name }));
    return info;
  },

  async load(id: string) {
    await need().load(id);
    useGame.getState().select(0);
    useSim.setState({ phase: 'playing', pauseMenuOpen: false, saveDialog: null });
    // Menünün kapanması "devam" tetiklemesin: yüklenen oyun duraklatılmış başlar.
    await need().setPaused(true);
  },
};
