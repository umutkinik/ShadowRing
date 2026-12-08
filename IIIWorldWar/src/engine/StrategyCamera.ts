// Strateji haritası kamerası: kaydırma (pan), imlece doğru yakınlaştırma (zoom-to-cursor) ve
// yakınlaştıkça otomatik artan eğim (tilt). Tüm hareketler üstel yumuşatma ile sönümlenir.

import * as THREE from 'three';

// Ağ ve yükseklik verisinin çözünürlüğü bundan yakını kaldırmaz (yüzey köşeli, düz görünür)
export const MIN_DISTANCE = 4.2;
export const MAX_DISTANCE = 240;
const NEAR_TILT = THREE.MathUtils.degToRad(52); // dikeyden sapma, yakın
const FAR_TILT = THREE.MathUtils.degToRad(6); // uzak (neredeyse tepeden)
const LAT_LIMIT = 84;

interface CamState {
  x: number;
  z: number;
  distance: number;
}

export class StrategyCamera {
  readonly camera: THREE.PerspectiveCamera;
  private cur: CamState = { x: 25, z: -30, distance: 125 };
  private goal: CamState = { ...this.cur };
  private readonly scratch = new THREE.PerspectiveCamera();
  private readonly ray = new THREE.Raycaster();
  /** Son karede kamera hareket etti mi (etiket katmanı gibi tüketiciler için). */
  moved = true;
  private dirty = true;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.05, 2000);
    this.apply(this.camera, this.cur);
  }

  get distance() {
    return this.cur.distance;
  }

  /** Kameranın baktığı zemin noktası (x, z) */
  get centerX() {
    return this.cur.x;
  }
  get centerZ() {
    return this.cur.z;
  }

  setAspect(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  static tiltFor(distance: number) {
    const t = THREE.MathUtils.smoothstep(Math.log(distance), Math.log(4), Math.log(140));
    return THREE.MathUtils.lerp(NEAR_TILT, FAR_TILT, t);
  }

  /** Sinematik çekim: normal eğim yerine sabit, alçak bir açı (karışım 0..1 yumuşatılır). */
  private cine: { tilt: number; saved: CamState } | null = null;
  private cineMix = 0;

  /** Sinematik çekime geç: verilen noktaya alçak açıyla yaklaş. Önceki görünüm saklanır. */
  cinematic(x: number, z: number, distance: number, tilt: number) {
    this.cine = { tilt, saved: this.cine?.saved ?? { ...this.goal } };
    this.goal = { x, z, distance };
  }

  /** Sinematik çekimi bitir, önceki görünüme dön. */
  endCinematic() {
    if (!this.cine) return;
    this.goal = this.cine.saved;
    this.cine = null;
    this.clamp(this.goal);
  }

  get inCinematic() {
    return this.cine !== null;
  }

  private cineTilt = NEAR_TILT;

  private apply(cam: THREE.PerspectiveCamera, s: CamState) {
    const tilt = THREE.MathUtils.lerp(StrategyCamera.tiltFor(s.distance), this.cineTilt, this.cineMix);
    cam.position.set(s.x, Math.cos(tilt) * s.distance, s.z + Math.sin(tilt) * s.distance);
    cam.lookAt(s.x, 0, s.z);
    cam.updateMatrixWorld(true);
  }

  private clamp(s: CamState) {
    s.distance = THREE.MathUtils.clamp(s.distance, MIN_DISTANCE, MAX_DISTANCE);
    // Görüş alanı haritanın kuzey/güney kenarını aşmasın (kenarın ötesi boşluk olarak görünür).
    // Kamera hedefin güneyinde durur ve kuzeye bakar: ekranın üstü kuzey, altı güney.
    const tilt = StrategyCamera.tiltFor(s.distance);
    const half = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const height = Math.cos(tilt) * s.distance;
    const back = Math.sin(tilt) * s.distance;
    const north = height * Math.tan(Math.min(tilt + half, 1.45)) - back; // hedeften kuzeye görünen mesafe
    const south = back - height * Math.tan(tilt - half); // hedeften güneye görünen mesafe
    const lo = -90 + north;
    const hi = 90 - south;
    s.z = lo > hi ? (lo + hi) / 2 : THREE.MathUtils.clamp(s.z, Math.max(lo, -LAT_LIMIT), Math.min(hi, LAT_LIMIT));
    // Doğu/batı kenarı: ekranın en geniş yeri uzak (kuzey) kenardır; orada bile ±180° aşılmasın.
    const farRay = height / Math.cos(Math.min(tilt + half, 1.45));
    const halfW = farRay * Math.tan(half) * this.camera.aspect;
    s.x = halfW >= 180 ? 0 : THREE.MathUtils.clamp(s.x, -180 + halfW, 180 - halfW);
  }

  /** NDC konumundaki y=0 düzlemi noktası (verilen durum için). */
  private groundAt(s: CamState, ndc: THREE.Vector2, out: THREE.Vector3): THREE.Vector3 | null {
    const cam = this.scratch;
    cam.copy(this.camera);
    this.apply(cam, s);
    this.ray.setFromCamera(ndc, cam);
    const r = this.ray.ray;
    if (r.direction.y >= -1e-6) return null;
    return r.at(-r.origin.y / r.direction.y, out);
  }

  /** İmleç altındaki nokta sabit kalacak şekilde yakınlaştır. factor < 1 → yaklaş. */
  zoomAt(ndc: THREE.Vector2, factor: number) {
    const before = this.groundAt(this.goal, ndc, new THREE.Vector3());
    this.goal.distance = THREE.MathUtils.clamp(this.goal.distance * factor, MIN_DISTANCE, MAX_DISTANCE);
    const after = this.groundAt(this.goal, ndc, new THREE.Vector3());
    if (before && after) {
      this.goal.x += before.x - after.x;
      this.goal.z += before.z - after.z;
    }
    this.clamp(this.goal);
  }

  /** "Tut-sürükle" kaydırma: önceki ve şimdiki imleç altındaki zemin farkı kadar kaydır. */
  dragPan(prevNdc: THREE.Vector2, ndc: THREE.Vector2) {
    const a = this.groundAt(this.cur, prevNdc, new THREE.Vector3());
    const b = this.groundAt(this.cur, ndc, new THREE.Vector3());
    if (!a || !b) return;
    for (const s of [this.cur, this.goal]) {
      s.x += a.x - b.x;
      s.z += a.z - b.z;
      this.clamp(s);
    }
    this.apply(this.camera, this.cur);
    this.dirty = true;
  }

  /** Ekran yönünde kaydırma (klavye / kenar kaydırma). dx,dz ∈ [-1,1], saniye başına. */
  panBy(dx: number, dz: number, dt: number) {
    const speed = this.goal.distance * 0.9 * dt;
    this.goal.x += dx * speed;
    this.goal.z += dz * speed;
    this.clamp(this.goal);
  }

  zoomBy(factor: number) {
    this.goal.distance *= factor;
    this.clamp(this.goal);
  }

  /** Sınır kutusunu ([minLon, minLat, maxLon, maxLat]) ekrana sığdır. */
  flyTo(bbox: [number, number, number, number], fallbackCenter?: [number, number]) {
    let [minLon, minLat, maxLon, maxLat] = bbox;
    let cx = (minLon + maxLon) / 2;
    let cy = (minLat + maxLat) / 2;
    if (maxLon - minLon > 180 && fallbackCenter) {
      // Antimeridyeni aşan ülkeler (Rusya, Fiji, ABD-Alaska…) için etiket noktasını kullan.
      [cx, cy] = fallbackCenter;
      minLon = cx - 60;
      maxLon = cx + 60;
    }
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const visH = 2 * Math.tan(fov / 2);
    const dW = ((maxLon - minLon) * 1.5) / (visH * this.camera.aspect);
    const dH = ((maxLat - minLat) * 1.7) / visH;
    this.goal = { x: cx, z: -cy, distance: Math.max(dW, dH, 6) };
    this.clamp(this.goal);
  }

  reset() {
    this.goal = { x: 15, z: -25, distance: 150 };
  }

  update(dt: number) {
    // Sinematik geçişler daha yavaş ve yumuşaktır
    const slow = this.cine !== null || this.cineMix > 0.001;
    const k = 1 - Math.exp(-dt * (slow ? 2.6 : 9));
    const c = this.cur;
    const g = this.goal;
    const dx = g.x - c.x;
    const dz = g.z - c.z;
    const dd = Math.log(g.distance) - Math.log(c.distance);
    if (this.cine) this.cineTilt = this.cine.tilt;
    const dm = (this.cine ? 1 : 0) - this.cineMix;
    this.cineMix = Math.abs(dm) < 1e-3 ? (this.cine ? 1 : 0) : this.cineMix + dm * k;
    if (Math.abs(dx) + Math.abs(dz) + Math.abs(dd) + Math.abs(dm) < 1e-5) {
      this.moved = this.dirty;
      this.dirty = false;
      return;
    }
    this.dirty = false;
    c.x += dx * k;
    c.z += dz * k;
    c.distance = Math.exp(Math.log(c.distance) + dd * k);
    this.apply(this.camera, c);
    this.moved = true;
  }
}
