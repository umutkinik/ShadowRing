import { BASE } from './assets.js';

const SFX = ['arrow', 'build', 'click', 'coin', 'defeat', 'die', 'flame', 'hit', 'magic', 'quake', 'roar', 'thunder', 'upgrade', 'victory', 'wing'];

/** WebAudio tabanlı ses: Unity projesindeki sentez SFX'ler + savaş müziği. */
export class AudioManager {
  constructor() {
    this.ctx = null; this.buffers = {}; this.last = {}; this.muted = localStorage.getItem('gh_muted') === '1';
    this.music = new Audio(`${BASE}audio/music_battle.mp3`);
    this.music.loop = true; this.music.volume = 0.32;
    const unlock = () => { this.init(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
  }
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.gain = this.ctx.createGain(); this.gain.gain.value = this.muted ? 0 : 1; this.gain.connect(this.ctx.destination);
    for (const n of SFX) fetch(`${BASE}audio/sfx_${n}.wav`).then(r => r.arrayBuffer()).then(b => this.ctx.decodeAudioData(b)).then(b => { this.buffers[n] = b; }).catch(() => {});
    if (!this.muted) this.music.play().catch(() => {});
  }
  play(name, volume = 1, rate = 1) {
    if (!this.ctx || this.muted) return;
    const b = this.buffers[name]; if (!b) return;
    const now = this.ctx.currentTime;
    if (now - (this.last[name] || 0) < 0.045) return; // aynı sesin üst üste binmesini sınırla
    this.last[name] = now;
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = b; s.playbackRate.value = rate; g.gain.value = volume;
    s.connect(g); g.connect(this.gain); s.start();
  }
  setMuted(m) {
    this.muted = m; localStorage.setItem('gh_muted', m ? '1' : '0');
    if (this.gain) this.gain.gain.value = m ? 0 : 1;
    if (m) this.music.pause(); else if (this.ctx) this.music.play().catch(() => {});
  }
}
