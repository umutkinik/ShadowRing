// Dünya haritası: yükseklik haritasıyla kabartılmış ızgara + ID/palet tabanlı shader.

import * as THREE from 'three';
import type { CountryMeta, IdRaster, Quality } from '../ipc/types';
import type { HeightField } from './assets';
import { METERS_TO_UNITS, WORLD_HEIGHT, WORLD_WIDTH, decodeHeight } from './geo';
import { buildPalette, politicalColor, regionColor } from './palette';
import commonGlsl from './shaders/terrain_common.glsl?raw';
import fragGlsl from './shaders/terrain.frag.glsl?raw';
import vertGlsl from './shaders/terrain.vert.glsl?raw';
import type { MapMode } from '../store/gameStore';
import { NAV_H, NAV_W } from '../sim/types';

const SEGMENTS: Record<Quality, [number, number]> = {
  low: [720, 360],
  medium: [1080, 540],
  high: [1600, 800],
  ultra: [2400, 1200],
};

const withIncludes = (src: string) => src.replace('#include "terrain_common"', commonGlsl);

export class WorldMap {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly material: THREE.ShaderMaterial;
  private readonly idTex: THREE.DataTexture;
  private readonly heightTex: THREE.DataTexture;
  private readonly paletteTex: THREE.DataTexture;
  private readonly politicalTex: THREE.DataTexture;
  private readonly occTex: THREE.DataTexture;
  private readonly supplyTex: THREE.DataTexture;
  private readonly fogTex: THREE.DataTexture;
  private readonly sideTex: THREE.DataTexture;
  private forestTex: THREE.Texture;
  private quality: Quality | null = null;
  private exaggeration = 1;

  constructor(
    private readonly raster: IdRaster,
    private readonly heights: HeightField,
    normalTex: THREE.Texture,
    private readonly countries: CountryMeta[],
    maxAnisotropy: number,
  ) {
    this.idTex = new THREE.DataTexture(
      raster.ids,
      raster.width,
      raster.height,
      THREE.RedIntegerFormat,
      THREE.UnsignedShortType,
    );
    this.idTex.internalFormat = 'R16UI';
    this.idTex.magFilter = this.idTex.minFilter = THREE.NearestFilter;
    this.idTex.generateMipmaps = false;
    this.idTex.needsUpdate = true;

    this.heightTex = new THREE.DataTexture(
      heights.data,
      heights.width,
      heights.height,
      THREE.RedFormat,
      THREE.UnsignedByteType,
    );
    this.heightTex.wrapS = THREE.RepeatWrapping;
    this.heightTex.magFilter = THREE.LinearFilter;
    this.heightTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.heightTex.generateMipmaps = true;
    this.heightTex.unpackAlignment = 1;
    this.heightTex.needsUpdate = true;

    normalTex.flipY = false;
    normalTex.colorSpace = THREE.NoColorSpace;
    normalTex.wrapS = THREE.RepeatWrapping;
    normalTex.anisotropy = maxAnisotropy;
    normalTex.needsUpdate = true;

    this.paletteTex = new THREE.DataTexture(
      buildPalette(countries, politicalColor),
      countries.length + 1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.paletteTex.magFilter = this.paletteTex.minFilter = THREE.NearestFilter;
    this.paletteTex.needsUpdate = true;

    this.politicalTex = new THREE.DataTexture(
      buildPalette(countries, politicalColor),
      countries.length + 1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.politicalTex.magFilter = this.politicalTex.minFilter = THREE.NearestFilter;
    this.politicalTex.needsUpdate = true;

    const nav = NAV_W * NAV_H;
    this.occTex = new THREE.DataTexture(new Uint16Array(nav), NAV_W, NAV_H, THREE.RedIntegerFormat, THREE.UnsignedShortType);
    this.occTex.internalFormat = 'R16UI';
    this.occTex.magFilter = this.occTex.minFilter = THREE.NearestFilter;
    this.occTex.needsUpdate = true;
    const r8 = (fill: number) => {
      const t = new THREE.DataTexture(new Uint8Array(nav).fill(fill), NAV_W, NAV_H, THREE.RedFormat, THREE.UnsignedByteType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.RepeatWrapping;
      t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    };
    this.supplyTex = r8(0);
    this.fogTex = r8(255);
    this.sideTex = new THREE.DataTexture(new Uint8Array(nav * 2), NAV_W, NAV_H, THREE.RGFormat, THREE.UnsignedByteType);
    this.sideTex.magFilter = this.sideTex.minFilter = THREE.LinearFilter;
    this.sideTex.wrapS = THREE.RepeatWrapping;
    this.sideTex.unpackAlignment = 1;
    this.sideTex.needsUpdate = true;

    // Orman maskesi sonradan yüklenir (yüklenene kadar 1x1 boş doku)
    this.forestTex = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
    this.forestTex.needsUpdate = true;
    new THREE.TextureLoader().load('/textures/forest.webp', (tex) => {
      tex.flipY = false;
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = maxAnisotropy;
      this.forestTex.dispose();
      this.forestTex = tex;
      this.material.uniforms.uForest.value = tex;
    });

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: withIncludes(vertGlsl),
      fragmentShader: withIncludes(fragGlsl),
      uniforms: {
        uHeight: { value: this.heightTex },
        uNormal: { value: normalTex },
        uIds: { value: this.idTex },
        uPalette: { value: this.paletteTex },
        uIdSize: { value: new THREE.Vector2(raster.width, raster.height) },
        uHeightScale: { value: METERS_TO_UNITS },
        uMapMode: { value: 0 },
        uHovered: { value: 0 },
        uSelected: { value: 0 },
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.45, 0.75, -0.5).normalize() },
        uBorderWidth: { value: 1.6 },
        uReliefStrength: { value: 1.0 },
        uPaletteMix: { value: 0.72 },
        uNatural: { value: 1 },
        uOcc: { value: this.occTex },
        uPolitical: { value: this.politicalTex },
        uSupply: { value: this.supplyTex },
        uFog: { value: this.fogTex },
        uSide: { value: this.sideTex },
        uForest: { value: this.forestTex },
        uNavSize: { value: new THREE.Vector2(NAV_W, NAV_H) },
        uFogEnabled: { value: 0 },
        uOverlay: { value: 0 },
      },
    });

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.frustumCulled = false;
    this.setQuality('high');
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    const [sx, sy] = SEGMENTS[q];
    const geo = new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_HEIGHT, sx, sy);
    geo.rotateX(-Math.PI / 2); // XZ düzlemi, +Y yukarı; uv.y = 1 kuzey (−Z)
    this.mesh.geometry.dispose();
    this.mesh.geometry = geo;
  }

  setExaggeration(e: number) {
    this.exaggeration = e;
    this.material.uniforms.uHeightScale.value = METERS_TO_UNITS * e;
  }

  /** İlhak edilen ülke ID → yeni sahibinin ID'si: siyasi renkler buna göre boyanır. */
  private owners = new Map<number, number>();
  private mode: MapMode = 'political';

  setOwners(owners: Map<number, number>) {
    this.owners = owners;
    this.politicalTex.image.data = buildPalette(this.countries, this.ownerColor(politicalColor));
    this.politicalTex.needsUpdate = true;
    this.setMapMode(this.mode);
  }

  private ownerColor(color: (c: CountryMeta) => [number, number, number]) {
    return (c: CountryMeta) => color(this.countries[(this.owners.get(c.id) ?? c.id) - 1] ?? c);
  }

  /** Statik paletli modlar burada; canlı veri modları (ekonomi, diplomasi) `setPalette` ile beslenir. */
  setMapMode(mode: MapMode) {
    this.mode = mode;
    const u = this.material.uniforms;
    // Doğal arazi yalnızca siyasi modda öne çıkar; veri modlarında (ekonomi, ikmal…) renk okunaklı kalmalı
    u.uNatural.value = mode === 'political' ? 1 : 0;
    if (mode === 'terrain') {
      u.uMapMode.value = 1;
      return;
    }
    u.uMapMode.value = 0;
    u.uOverlay.value = mode === 'logistics' ? 1 : mode === 'intel' ? 2 : 0;
    if (mode === 'political' || mode === 'region' || mode === 'logistics' || mode === 'intel') {
      this.setPalette(
        buildPalette(this.countries, mode === 'region' ? regionColor : this.ownerColor(politicalColor)),
        mode === 'region' ? 0.8 : 0.72,
      );
    }
  }

  setPalette(rgba: Uint8Array, mix = 0.8) {
    this.paletteTex.image.data = rgba;
    this.material.uniforms.uPaletteMix.value = mix;
    this.paletteTex.needsUpdate = true;
  }

  /** İşgal ızgarası (WW3L). */
  setOccupation(occ: Uint16Array) {
    (this.occTex.image.data as Uint16Array).set(occ);
    this.occTex.needsUpdate = true;
  }

  setSupply(supply: Uint8Array | null) {
    if (!supply) return;
    (this.supplyTex.image.data as Uint8Array).set(supply);
    this.supplyTex.needsUpdate = true;
  }

  /** Cephe tarafları: hücre başına [dost, düşman] (0/255). */
  setSides(rg: Uint8Array) {
    (this.sideTex.image.data as Uint8Array).set(rg);
    this.sideTex.needsUpdate = true;
  }

  /** Görünürlük ızgarası; `null` → sis kapalı (gözlemci / ülke seçimi). */
  setFog(fog: Uint8Array | null) {
    this.material.uniforms.uFogEnabled.value = fog ? 1 : 0;
    if (!fog) return;
    (this.fogTex.image.data as Uint8Array).set(fog);
    this.fogTex.needsUpdate = true;
  }

  setHovered(id: number) {
    this.material.uniforms.uHovered.value = id;
  }

  setSelected(id: number) {
    this.material.uniforms.uSelected.value = id;
  }

  tick(time: number) {
    this.material.uniforms.uTime.value = time;
  }

  /** Verilen dünya noktasındaki arazi yüksekliği (dünya birimi, deniz = 0). */
  heightAt(x: number, z: number): number {
    // Çizilen ağla birebir aynı yüzey: yükseklik ağın köşelerinde örneklenir ve üçgen içinde
    // doğrusal aradeğerlenir. Dokudan doğrudan okumak, köşeler arasında ağın üstünde ya da altında
    // kalan değerler verir — birlikler araziye gömülür ya da havada durur.
    const [sx, sy] = SEGMENTS[this.quality ?? 'high'];
    const gx = ((((x + 180) / 360) % 1) + 1) % 1 * sx;
    const gy = Math.min(Math.max((z + 90) / 180, 0), 0.999999) * sy;
    const ix = Math.min(Math.floor(gx), sx - 1);
    const iy = Math.min(Math.floor(gy), sy - 1);
    const s = gx - ix;
    const t = gy - iy;
    const ha = this.vertexHeight(ix / sx, iy / sy);
    const hb = this.vertexHeight(ix / sx, (iy + 1) / sy);
    const hc = this.vertexHeight((ix + 1) / sx, (iy + 1) / sy);
    const hd = this.vertexHeight((ix + 1) / sx, iy / sy);
    // PlaneGeometry hücreyi (a,b,d) ve (b,c,d) üçgenlerine böler
    const h = s + t <= 1 ? ha + s * (hd - ha) + t * (hb - ha) : hc + (1 - s) * (hb - hc) + (1 - t) * (hd - hc);
    return h * METERS_TO_UNITS * this.exaggeration;
  }

  /** Ağ köşesindeki yükseklik (metre, deniz = 0): GPU'daki çift doğrusal doku örneklemesinin eşi. */
  private vertexHeight(u: number, v: number): number {
    const { width, height, data } = this.heights;
    const fx = u * width - 0.5;
    const fy = Math.min(Math.max(v * height - 0.5, 0), height - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const y1 = Math.min(y0 + 1, height - 1);
    const xa = ((x0 % width) + width) % width;
    const xb = (xa + 1) % width;
    const top = data[y0 * width + xa] * (1 - tx) + data[y0 * width + xb] * tx;
    const bot = data[y1 * width + xa] * (1 - tx) + data[y1 * width + xb] * tx;
    return Math.max(decodeHeight(top * (1 - ty) + bot * ty), 0);
  }

  /** Verilen dünya noktasındaki ülke ID'si (0 = deniz). */
  idAt(x: number, z: number): number {
    const { width, height, ids } = this.raster;
    if (x < -180 || x > 180 || z < -90 || z > 90) return 0;
    const px = Math.min(Math.floor(((x + 180) / 360) * width), width - 1);
    const py = Math.min(Math.floor(((z + 90) / 180) * height), height - 1);
    return ids[py * width + px];
  }

  /**
   * Işını kabartılmış araziyle kesiştirir: önce y=0 düzlemi, ardından yükseklik
   * örneklenerek birkaç sabit-nokta iterasyonu (strateji haritası için yeterince kesin).
   */
  intersect(ray: THREE.Ray, out: THREE.Vector3): THREE.Vector3 | null {
    if (ray.direction.y >= -1e-6) return null;
    let h = 0;
    for (let i = 0; i < 4; i++) {
      const t = (h - ray.origin.y) / ray.direction.y;
      ray.at(t, out);
      const nh = this.heightAt(out.x, out.z);
      if (Math.abs(nh - h) < 1e-4) break;
      h = nh;
    }
    if (out.x < -180 || out.x > 180 || out.z < -90 || out.z > 90) return null;
    return out;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.idTex.dispose();
    this.heightTex.dispose();
    this.paletteTex.dispose();
    this.politicalTex.dispose();
    this.occTex.dispose();
    this.supplyTex.dispose();
    this.fogTex.dispose();
    this.sideTex.dispose();
    this.forestTex.dispose();
    (this.material.uniforms.uNormal.value as THREE.Texture).dispose();
  }
}
