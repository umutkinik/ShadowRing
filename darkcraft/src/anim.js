// Karakter hareketi: gerçek iskelet yürüyüşü + iskeletsiz modeller için gölgelendiricide yürüyüş.
import * as THREE from 'three';
import { getModel } from './engine/assets.js';

/**
 * Tüm rigli modeller (kahramanlar ve boss'lar) aynı 24 kemikli iskeleti kullanır.
 * Boss'un yürüme klibindeki yalnızca dönüş (quaternion) izlerini alıp her kahramana uygularız:
 * kemik adları aynı olduğu için klip doğrudan bağlanır, boy farkı dönüşleri etkilemez.
 */
let WALK = null;
export function heroWalkClip() {
  if (WALK) return WALK;
  const src = getModel('shroud_king').animations[0];
  WALK = src.clone();
  WALK.tracks = WALK.tracks.filter(t => t.name.endsWith('.quaternion'));
  WALK.name = 'hero_walk';
  return WALK;
}

/** Yürüme klibindeki kök ilerlemesini sabitle — model yerinde yürüsün, konumu kod sürsün. */
const inPlaceCache = new Map();
export function inPlace(clip) {
  if (inPlaceCache.has(clip)) return inPlaceCache.get(clip);
  const c = clip.clone();
  for (const t of c.tracks) {
    if (!t.name.endsWith('.position')) continue;
    for (let i = 3; i < t.values.length; i += 3) { t.values[i] = t.values[0]; t.values[i + 2] = t.values[2]; }
  }
  inPlaceCache.set(clip, c);
  return c;
}

/** İskeletsiz modellerin yürüyüş türü: 1 iki ayaklı, 2 dört ayaklı, 3 kanat çırpan, 4 çok bacaklı */
export const GAIT = { void_spawn: 1, bloodclaw: 1, stone_behemoth: 1, zarok: 1, wolfrider: 2, sky_terror: 3, morwen: 4 };

const GAIT_GLSL = {
  1: /* glsl */`
    float leg = smoothstep(0.47, 0.03, hy);
    float side = clamp(rx * 5.0, -1.0, 1.0);
    transformed.z += sin(uPhase) * side * 0.24 * H * leg * uAmp;
    transformed.y += max(0.0, cos(uPhase) * side) * 0.08 * H * leg * uAmp;
    float arm = smoothstep(0.42, 0.58, hy) * smoothstep(0.88, 0.7, hy) * smoothstep(0.3, 0.62, abs(rx));
    transformed.z -= sin(uPhase) * sign(rx) * 0.14 * H * arm * uAmp;
    transformed.x += sin(uPhase * 2.0) * 0.012 * H * smoothstep(0.4, 1.0, hy) * uAmp;`,
  2: /* glsl */`
    float leg = smoothstep(0.4, 0.03, hy);
    float side = clamp(rx * 5.0, -1.0, 1.0), fr = clamp(rz * 4.0, -1.0, 1.0);
    float s = side * fr;
    transformed.z += sin(uPhase) * s * 0.22 * H * leg * uAmp;
    transformed.y += max(0.0, cos(uPhase) * s) * 0.09 * H * leg * uAmp;
    transformed.y += sin(uPhase * 2.0) * 0.02 * H * smoothstep(0.35, 0.6, hy) * uAmp;`,
  3: /* glsl */`
    float w = smoothstep(0.16, 1.0, abs(rx));
    transformed.y += sin(uPhase) * w * w * 0.36 * uW.x * 0.5;
    transformed.z -= abs(sin(uPhase)) * w * 0.06 * uW.x;`,
  4: /* glsl */`
    float leg = smoothstep(0.42, 0.04, hy);
    float ang = atan(rz, rx), sec = floor((ang + 3.1416) / 0.7854);
    float ph = uPhase + mod(sec, 2.0) * 3.1416;
    transformed.y += max(0.0, sin(ph)) * 0.13 * H * leg * uAmp;
    transformed.x += cos(ph) * 0.07 * H * leg * uAmp * sign(rx);
    transformed.z += cos(ph) * 0.05 * H * leg * uAmp;`,
};

/**
 * Modelin malzemelerini örneğe özel kopyalar ve gölgelendiriciye yürüyüş (kind>0) ile
 * vuruş parlaması ekler. Dönen uniform'lar her karede güncellenir.
 */
export function rigMaterials(obj, kind = 0) {
  const u = { uPhase: { value: Math.random() * 6.28 }, uAmp: { value: 0 }, uHit: { value: 0 }, uHitCol: { value: new THREE.Color(1, 0.9, 0.8) } };
  const mats = [];
  obj.traverse(m => {
    if (!m.isMesh) return;
    const mat = m.material.clone();
    m.material = mat; mats.push(mat);
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, size = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
    const uB = { value: new THREE.Vector4(c.x, bb.min.y, c.z, Math.max(size.y, 1e-4)) }, uW = { value: new THREE.Vector2(size.x, size.z) };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u, { uB, uW });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uHit; uniform vec3 uHitCol;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uHitCol * uHit;');
      if (kind) {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uPhase, uAmp; uniform vec4 uB; uniform vec2 uW;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
              float H = uB.w;
              float rx = (transformed.x - uB.x) / max(uW.x * 0.5, 1e-4);
              float rz = (transformed.z - uB.z) / max(uW.y * 0.5, 1e-4);
              float hy = (transformed.y - uB.y) / H;
              ${GAIT_GLSL[kind]}
            }`);
      }
    };
    mat.customProgramCacheKey = () => 'rig' + kind + (m.isSkinnedMesh ? 's' : '');
  });
  u.dispose = () => mats.forEach(m => m.dispose());
  return u;
}
