// Ülke adı etiketleri: tek bir 2D canvas üzerine, yalnızca kamera hareket ettiğinde çizilir.
// Etiket boyutu ülkenin ekrandaki genişliğine göre ölçeklenir; çakışanlar açgözlü (büyükten
// küçüğe) yerleşimle elenir. (HOI4 tarzı harita yazısı.)

import * as THREE from 'three';
import type { CountryMeta } from '../ipc/types';
import { countryName, languageInfo, type Language } from '../i18n';

const LABEL_FONT_STACK =
  '"Rajdhani", "Roboto Condensed", "Noto Sans Arabic", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", system-ui, sans-serif';

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class LabelLayer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly order: CountryMeta[];
  private readonly v = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private dpr = 1;
  private lang: Language = 'en';
  private texts = new Map<number, string>();
  enabled = true;
  /** Etiketi gizlenen ülke ID'leri (ilhak edilenler) */
  hidden = new Set<number>();
  /** Oyuncunun metin boyutu ayarı */
  textScale = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    countries: CountryMeta[],
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Etiket katmanı için 2D bağlam yok');
    this.ctx = ctx;
    this.order = [...countries].sort((a, b) => b.pixel_count - a.pixel_count);
    this.setLanguage('en');
  }

  /** Etiket metinlerini dile göre önbelleğe alır (büyük harf dönüşümü yerel kurallarla: i → İ). */
  setLanguage(lang: Language) {
    this.lang = lang;
    const locale = languageInfo(lang).locale;
    this.texts = new Map(this.order.map((c) => [c.id, countryName(c, lang).toLocaleUpperCase(locale)]));
  }

  resize(w: number, h: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  private project(cam: THREE.Camera, lon: number, lat: number, out: THREE.Vector3, w: number, h: number) {
    out.set(lon, this.heightAt(lon, -lat), -lat).project(cam);
    out.x = (out.x * 0.5 + 0.5) * w;
    out.y = (-out.y * 0.5 + 0.5) * h;
    return out;
  }

  draw(cam: THREE.Camera, selectedId: number) {
    const { ctx, dpr } = this;
    const w = this.canvas.width / dpr;
    const h = this.canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!this.enabled) return;

    const placed: Rect[] = [];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (const c of this.order) {
      if (this.hidden.has(c.id)) continue; // ilhak edilmiş ülke
      const [lon, lat] = c.label;
      const p = this.project(cam, lon, lat, this.v, w, h);
      if (p.z > 1 || p.x < -200 || p.x > w + 200 || p.y < -50 || p.y > h + 50) continue;

      // Ülkenin etiket enlemindeki ekran genişliği (antimeridyen aşan ülkeler için kırpılmış).
      const span = Math.min(c.bbox[2] - c.bbox[0], 60);
      const q = this.project(cam, lon + span * 0.5, lat, this.v2, w, h);
      const screenW = Math.abs(q.x - p.x) * 2;

      const text = this.texts.get(c.id) ?? c.name;
      const spaced = languageInfo(this.lang).letterSpacing;
      // CJK glifleri ~2 kat geniş; Arapça harfler bitişik ve aralıksız yazılmalı.
      const glyphW = this.lang === 'zh' ? 1.15 : spaced ? 0.78 : 0.62;
      const size = Math.min((screenW / (text.length * glyphW)) * Math.min(this.textScale, 1.25), 30 * this.textScale);
      if (size < 9) continue;

      ctx.font = `600 ${size.toFixed(1)}px ${LABEL_FONT_STACK}`;
      const tracking = spaced ? size * 0.15 : 0;
      const tw = ctx.measureText(text).width + tracking * text.length;
      const r: Rect = { x0: p.x - tw / 2, y0: p.y - size * 0.6, x1: p.x + tw / 2, y1: p.y + size * 0.6 };
      if (placed.some((o) => r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0)) continue;
      placed.push(r);

      const alpha = Math.min(1, (size - 9) / 6) * (c.id === selectedId ? 1 : 0.82);
      ctx.letterSpacing = `${tracking.toFixed(1)}px`;
      ctx.direction = languageInfo(this.lang).dir;
      ctx.lineWidth = Math.max(2, size * 0.16);
      ctx.strokeStyle = `rgba(6,10,12,${0.75 * alpha})`;
      ctx.fillStyle = c.id === selectedId ? `rgba(255,221,140,${alpha})` : `rgba(236,232,220,${alpha})`;
      ctx.strokeText(text, p.x, p.y);
      ctx.fillText(text, p.x, p.y);
    }
  }
}
