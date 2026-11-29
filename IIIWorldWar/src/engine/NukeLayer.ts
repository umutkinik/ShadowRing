// Nükleer izler: kalıcı yanık lekeleri + patlama anında parlama ve mantar bulutu.

import * as THREE from 'three';
import { NAV_H, NAV_W } from '../sim/types';

const BLAST_SECONDS = 9;

const BLAST_VERT = /* glsl */ `
  uniform float uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    mv.y += uSize * 0.35;
    gl_Position = projectionMatrix * mv;
  }
`;
const BLAST_FRAG = /* glsl */ `
  uniform float uT; // 0..1
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    // Mantar: geniş şapka + ince sap
    float cap = length(vec2(p.x, (p.y - 0.35) * 1.5));
    float stem = max(abs(p.x) * 3.2, abs(p.y + 0.35) * 1.25);
    float rise = smoothstep(0.0, 0.35, uT);
    float shape = min(cap / (0.25 + 0.55 * rise), stem / (0.55 * rise + 0.1));
    float body = 1.0 - smoothstep(0.75, 1.0, shape);
    float flash = (1.0 - smoothstep(0.0, 0.12, uT)) * (1.0 - smoothstep(0.0, 1.0, length(p)));
    float heat = 1.0 - smoothstep(0.05, 0.5, uT);
    vec3 fire = mix(vec3(1.0, 0.42, 0.08), vec3(1.8, 1.6, 1.2), heat * (1.0 - shape));
    vec3 smoke = vec3(0.20, 0.18, 0.17);
    vec3 col = mix(smoke, fire, heat) + vec3(2.5) * flash;
    float a = max(body * (1.0 - smoothstep(0.7, 1.0, uT)), flash);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

function scarTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(8,6,5,0.9)');
  grad.addColorStop(0.5, 'rgba(30,18,10,0.65)');
  grad.addColorStop(1, 'rgba(60,30,10,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function cellCenter(cell: number): [number, number] {
  const x = cell % NAV_W;
  const y = Math.floor(cell / NAV_W);
  return [((x + 0.5) / NAV_W) * 360 - 180, 90 - ((y + 0.5) / NAV_H) * 180];
}

export class NukeLayer {
  readonly group = new THREE.Group();
  private readonly scars: THREE.InstancedMesh;
  private readonly blasts: { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; start: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private key = '';

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: scarTexture(), transparent: true, depthTest: false, depthWrite: false });
    this.scars = new THREE.InstancedMesh(geo, mat, 300);
    this.scars.count = 0;
    this.scars.frustumCulled = false;
    this.scars.renderOrder = 2;
    this.group.add(this.scars);
  }

  /** Kalıcı izler (vurulan hücreler). */
  setScars(cells: number[]) {
    const key = cells.join();
    if (key === this.key) return;
    this.key = key;
    const n = Math.min(cells.length, 300);
    for (let i = 0; i < n; i++) {
      const [lon, lat] = cellCenter(cells[i]);
      this.m.makeScale(1.6, 1, 1.6);
      this.m.setPosition(lon, this.heightAt(lon, -lat) + 0.02, -lat);
      this.scars.setMatrixAt(i, this.m);
    }
    this.scars.count = n;
    this.scars.instanceMatrix.needsUpdate = true;
  }

  /** Patlama canlandırması başlat. */
  blast(cell: number, now: number) {
    const [lon, lat] = cellCenter(cell);
    const mat = new THREE.ShaderMaterial({
      vertexShader: BLAST_VERT,
      fragmentShader: BLAST_FRAG,
      uniforms: { uT: { value: 0 }, uSize: { value: 1 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.position.set(lon, this.heightAt(lon, -lat), -lat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 30;
    this.group.add(mesh);
    this.blasts.push({ mesh, start: now });
  }

  /** Etkin patlama var mı (kare yeniden çizilmeli). */
  update(now: number, distance: number): boolean {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      const t = (now - b.start) / BLAST_SECONDS;
      if (t >= 1) {
        this.group.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
        this.blasts.splice(i, 1);
        continue;
      }
      b.mesh.material.uniforms.uT.value = t;
      // Uzaktan da görülsün: boyut kamera uzaklığıyla büyür
      b.mesh.material.uniforms.uSize.value = Math.max(3, distance * 0.16) * (0.6 + 0.6 * Math.min(1, t * 3));
    }
    return this.blasts.length > 0;
  }

  dispose() {
    this.scars.geometry.dispose();
    (this.scars.material as THREE.Material).dispose();
    for (const b of this.blasts) {
      b.mesh.geometry.dispose();
      b.mesh.material.dispose();
    }
  }
}
