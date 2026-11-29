// Nehirler: Natural Earth hatlarından arazi üzerine serilen ince şeritler (tek çizim çağrısı).
// Oynanışta nehir hücreleri savunana +%25, geçen birliğe yavaşlama verir (bkz. Rust `nav`).

import * as THREE from 'three';

interface River {
  /** Genişlik sınıfı 1–3 */
  w: number;
  /** [lon, lat, lon, lat, …] */
  p: number[];
}

const WIDTH = [0, 0.045, 0.075, 0.115]; // dünya birimi (derece)

export class RiverLayer {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private rivers: River[] = [];

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x5fa8d6,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    void fetch('/data/rivers.json')
      .then((r) => r.json() as Promise<River[]>)
      .then((rivers) => {
        this.rivers = rivers;
        this.rebuild();
      })
      .catch(() => undefined);
  }

  /** Geometriyi (yeniden) kur — arazi abartısı değişince yükseklikler de değişir. */
  rebuild() {
    if (!this.rivers.length) return;
    const pos: number[] = [];
    const idx: number[] = [];
    for (const r of this.rivers) {
      const half = (WIDTH[r.w] ?? WIDTH[1]) / 2;
      const n = r.p.length / 2;
      const base = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const x = r.p[i * 2];
        const z = -r.p[i * 2 + 1];
        // Şerit normali: komşu noktalar arası yöne dik
        const a = Math.max(0, i - 1);
        const b = Math.min(n - 1, i + 1);
        let dx = r.p[b * 2] - r.p[a * 2];
        let dz = -(r.p[b * 2 + 1] - r.p[a * 2 + 1]);
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        const y = this.heightAt(x, z) + 0.012;
        pos.push(x - dz * half, y, z + dx * half, x + dz * half, y, z - dx * half);
        if (i > 0) {
          const k = base + i * 2;
          idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geo;
    this.mesh.visible = true;
  }

  /** Uzakta şeritler pikselden ince kalır: yumuşakça soldur. */
  update(distance: number, terrainMode: boolean) {
    const fade = 1 - THREE.MathUtils.smoothstep(distance, 90, 170);
    this.mesh.material.opacity = (terrainMode ? 0.95 : 0.8) * fade;
    this.mesh.visible = this.rivers.length > 0 && fade > 0.02;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
