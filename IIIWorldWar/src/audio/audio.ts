// Ses motoru (Web Audio): üretken orkestral ortam müziği + arayüz/savaş efektleri.
//
// Ses dosyası gerektirmez — her şey sentezlenir. `public/audio/music/manifest.json`
// (ör. ["tema1.ogg","tema2.ogg"]) varsa sentez yerine o parçalar sırayla çalınır.
// Tarayıcı kuralı gereği ses, ilk kullanıcı etkileşiminde (tık / tuş) başlar.

export interface AudioVolumes {
  master: number;
  music: number;
  sfx: number;
}

type Sfx = 'bomb' | 'jet' | 'nuke' | 'click' | 'order' | 'select' | 'war' | 'peace' | 'trained' | 'accept' | 'reject' | 'alert';

// Re minör çevresinde ağır, askeri bir akor dizisi (MIDI kökleri + aralıklar)
const PROGRESSION: [number, number[]][] = [
  [38, [0, 7, 12, 15, 19]], // Dm
  [34, [0, 7, 12, 16, 19]], // Bb
  [41, [0, 7, 12, 16, 19]], // F
  [36, [0, 7, 12, 16, 19]], // C
  [38, [0, 7, 12, 15, 19]], // Dm
  [43, [0, 7, 12, 15, 19]], // Gm
  [33, [0, 7, 12, 16, 19]], // A
  [38, [0, 7, 12, 15, 22]], // Dm7
];
const MELODY = [0, 2, 3, 5, 7, 8, 10, 12]; // doğal minör
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private reverb!: GainNode;
  private noise!: AudioBuffer;
  private vol: AudioVolumes = { master: 0.8, music: 0.6, sfx: 0.8 };
  private bar = 0;
  private nextBar = 0;
  private timer: number | null = null;
  private intensity = 0; // 0 barış · 1 savaş
  private battles = 0;
  private nextBoom = 0;
  private playlist: HTMLAudioElement | null = null;
  private lastClick = 0;

  /** İlk kullanıcı etkileşiminde çağrılır (birden çok kez güvenle çağrılabilir). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    // Basit salon yankısı: geri beslemeli iki gecikme hattı
    this.reverb = ctx.createGain();
    this.reverb.gain.value = 0.5;
    for (const [time, fb] of [
      [0.31, 0.45],
      [0.47, 0.38],
    ]) {
      const d = ctx.createDelay(1);
      d.delayTime.value = time;
      const g = ctx.createGain();
      g.gain.value = fb;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2200;
      this.reverb.connect(d);
      d.connect(lp).connect(g).connect(d);
      g.connect(this.musicBus);
    }
    // Gürültü tamponu (davul, patlama)
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const ch = this.noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    this.nextBar = ctx.currentTime + 0.3;
    this.timer = window.setInterval(() => this.schedule(), 250);
    void this.tryPlaylist();
  }

  setVolumes(v: AudioVolumes) {
    this.vol = v;
    this.applyVolumes();
  }

  /** Oyuncu savaşta mı (müzik sertleşir), kaç muharebe sürüyor (uzak top sesleri). */
  setWarState(atWar: boolean, battles: number) {
    this.intensity = atWar ? 1 : 0;
    this.battles = battles;
  }

  private applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.vol.music * 0.55, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    if (this.playlist) this.playlist.volume = Math.min(1, this.vol.master * this.vol.music);
  }

  /** İsteğe bağlı gerçek müzik dosyaları. */
  private async tryPlaylist() {
    try {
      const r = await fetch('/audio/music/manifest.json');
      if (!r.ok) return;
      const list = (await r.json()) as string[];
      if (!Array.isArray(list) || !list.length) return;
      let i = Math.floor(Math.random() * list.length);
      const el = new Audio();
      const next = () => {
        el.src = `/audio/music/${list[i % list.length]}`;
        i++;
        void el.play().catch(() => undefined);
      };
      el.addEventListener('ended', next);
      this.playlist = el;
      this.applyVolumes();
      next();
    } catch {
      /* manifest yok: sentez müziği çalar */
    }
  }

  // ------------------------------------------------------------------ müzik

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    // Uzak top sesleri
    if (this.battles > 0 && now >= this.nextBoom) {
      this.boom(now + 0.05, 0.25 + Math.random() * 0.25);
      this.nextBoom = now + (1.2 + Math.random() * 4) / Math.min(4, 0.5 + this.battles * 0.25);
    }
    if (this.playlist) return;
    while (this.nextBar < now + 1.2) {
      this.playBar(this.nextBar);
      this.nextBar += this.barLen();
      this.bar++;
    }
  }

  private barLen() {
    return this.intensity > 0.5 ? 4.8 : 6.4;
  }

  private playBar(t: number) {
    const len = this.barLen();
    const [root, iv] = PROGRESSION[this.bar % PROGRESSION.length];
    // Yaylı yastığı
    for (const i of iv) this.pad(hz(root + 12 + i), t, len * 1.15, 0.055);
    // Bas
    this.pad(hz(root), t, len * 1.1, 0.12, 'sine');
    this.pad(hz(root - 12), t, len * 1.1, 0.08, 'sine');
    // Timpani: ölçü başı + savaşta marş ritmi
    this.drum(t, hz(root), 0.5);
    if (this.intensity > 0.5) {
      const beat = len / 8;
      for (let b = 0; b < 8; b++) {
        if (b % 2 === 0) this.drum(t + b * beat, hz(root), b === 0 ? 0 : 0.22);
        this.snare(t + b * beat + (b % 4 === 3 ? beat / 2 : 0), b % 2 ? 0.12 : 0.06);
      }
    } else if (this.bar % 2 === 1) {
      this.drum(t + len * 0.75, hz(root + 7), 0.25);
    }
    // Korno ezgisi: iki ölçüde bir kısa motif
    if (this.bar % 2 === 0) {
      const steps = 2 + Math.floor(Math.random() * 3);
      let deg = [0, 2, 4, 7][Math.floor(Math.random() * 4)];
      for (let s = 0; s < steps; s++) {
        const at = t + len * (0.15 + s * 0.2);
        this.horn(hz(root + 24 + MELODY[Math.min(7, Math.max(0, deg))]), at, len * 0.24);
        deg += Math.random() < 0.5 ? -1 : 1;
      }
    }
  }

  private pad(freq: number, t: number, dur: number, gain: number, type: OscillatorType = 'sawtooth') {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(type === 'sine' ? 400 : 500, t);
    lp.frequency.linearRampToValueAtTime(type === 'sine' ? 400 : 1300 + this.intensity * 500, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(500, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.linearRampToValueAtTime(gain * 0.8, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    for (const det of type === 'sine' ? [0] : [-7, 6]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    lp.connect(g);
    g.connect(this.musicBus);
    g.connect(this.reverb);
  }

  private horn(freq: number, t: number, dur: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.6);
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    o.connect(lp);
    o2.connect(g2).connect(lp);
    lp.connect(g);
    g.connect(this.musicBus);
    g.connect(this.reverb);
    for (const x of [o, o2]) {
      x.start(t);
      x.stop(t + dur + 0.7);
    }
  }

  private drum(t: number, freq: number, gain: number) {
    if (gain <= 0) return;
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(Math.min(freq * 2, 160), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(freq * 0.8, 40), t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g);
    g.connect(this.musicBus);
    g.connect(this.reverb);
    o.start(t);
    o.stop(t + 1);
  }

  private noiseHit(t: number, dur: number, gain: number, freq: number, type: BiquadFilterType, bus: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private snare(t: number, gain: number) {
    this.noiseHit(t, 0.12, gain, 1800, 'bandpass', this.musicBus);
  }

  private boom(t: number, gain: number) {
    const ctx = this.ctx!;
    this.noiseHit(t, 1.4, gain, 180, 'lowpass', this.sfxBus);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 1.2);
  }

  // ------------------------------------------------------------------ efektler

  private tone(freq: number, t: number, dur: number, gain: number, type: OscillatorType = 'triangle', slideTo?: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.02, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(kind: Sfx) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.01;
    switch (kind) {
      case 'click':
        if (t - this.lastClick < 0.04) return;
        this.lastClick = t;
        this.noiseHit(t, 0.04, 0.18, 2600, 'bandpass', this.sfxBus);
        this.tone(520, t, 0.06, 0.08, 'square');
        break;
      case 'select':
        this.tone(660, t, 0.08, 0.1);
        break;
      case 'order':
        this.tone(392, t, 0.09, 0.14);
        this.tone(523, t + 0.08, 0.14, 0.14);
        this.noiseHit(t, 0.2, 0.06, 900, 'bandpass', this.sfxBus);
        break;
      case 'war':
        // Alarm kornosu + davul
        for (const [f, at] of [
          [146.8, 0],
          [146.8, 0.5],
          [174.6, 1.0],
        ] as const) {
          this.tone(f, t + at, 0.9, 0.22, 'sawtooth');
          this.tone(f * 1.5, t + at, 0.9, 0.1, 'sawtooth');
          this.boom(t + at, 0.5);
        }
        break;
      case 'peace':
      case 'accept':
        for (const [f, at] of [
          [523, 0],
          [659, 0.12],
          [784, 0.24],
        ] as const)
          this.tone(f, t + at, kind === 'peace' ? 0.9 : 0.4, 0.12, 'sine');
        break;
      case 'reject':
        this.tone(220, t, 0.25, 0.14, 'sawtooth', 150);
        break;
      case 'trained':
        for (let i = 0; i < 5; i++) this.noiseHit(t + i * 0.06, 0.08, 0.12 + i * 0.02, 1700, 'bandpass', this.sfxBus);
        this.tone(392, t + 0.3, 0.3, 0.12);
        break;
      case 'nuke':
        // Uzun, derin patlama + sarsıntı
        this.boom(t, 1.0);
        this.boom(t + 0.35, 0.8);
        this.noiseHit(t, 5.0, 0.6, 90, 'lowpass', this.sfxBus);
        this.tone(55, t, 4.5, 0.5, 'sine', 24);
        break;
      case 'bomb':
        this.boom(t, 0.55);
        this.noiseHit(t, 1.1, 0.35, 240, 'lowpass', this.sfxBus);
        break;
      case 'jet':
        // Yaklaşıp uzaklaşan jet uğultusu
        this.noiseHit(t, 5.5, 0.22, 700, 'bandpass', this.sfxBus);
        this.tone(190, t, 5.0, 0.07, 'sawtooth', 120);
        break;
      case 'alert':
        this.tone(880, t, 0.12, 0.1, 'square');
        this.tone(880, t + 0.18, 0.12, 0.1, 'square');
        break;
    }
  }

  dispose() {
    if (this.timer !== null) clearInterval(this.timer);
    this.playlist?.pause();
    void this.ctx?.close();
    this.ctx = null;
  }
}

export const audio = new AudioEngine();

/** Global bağlama: ilk etkileşimde aç, düğme tıklarına ses ver. */
export function bindAudio() {
  const unlock = () => audio.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  window.addEventListener(
    'click',
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest?.('button, [role=button], input[type=range]');
      if (el && !(el as HTMLButtonElement).disabled) audio.play('click');
    },
    { capture: true },
  );
}
