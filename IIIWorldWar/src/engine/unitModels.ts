// Meshy ile üretilen birim modelleri (public/models/units/*.glb, bkz. tools/meshy/units.py).
//
// Manifest varsa her tür için GLB yüklenir, tüm alt mesh'ler tek geometride (malzeme grupları
// korunarak) birleştirilir ve normalize edilir: ön yüz +X, taban y=0, merkez orijin, türe göre
// sabit boy. Sonuç doğrudan InstancedMesh'e takılır — birim sayısı ne olursa olsun tür başına
// tek draw call (malzeme grubu başına bir). Model yoksa ya da yüklenemezse kodla üretilen yedek
// modeller kullanılmaya devam eder.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { UNIT_KINDS } from '../sim/frame';

export interface UnitModel {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

interface Manifest {
  format: number;
  models: Record<string, { file: string; yaw?: number }>;
}

/** Türe göre hedef uzunluk (yedek modellerle aynı ölçek). */
const LENGTH: Record<string, number> = {
  infantry: 0.55,
  mechanized: 0.9,
  armor: 0.95,
  artillery: 1.0,
  airWing: 0.8,
  fleet: 1.15,
};

export function normalize(geo: THREE.BufferGeometry, kind: string, yawDeg = 0): THREE.BufferGeometry {
  geo.computeBoundingBox();
  let bb = geo.boundingBox!;
  // En uzun yatay eksen ileri (+X) kabul edilir.
  if (bb.max.z - bb.min.z > bb.max.x - bb.min.x) geo.rotateY(Math.PI / 2);
  if (yawDeg) geo.rotateY(THREE.MathUtils.degToRad(yawDeg));
  geo.computeBoundingBox();
  bb = geo.boundingBox!;
  const len = Math.max(bb.max.x - bb.min.x, 1e-6);
  const s = (LENGTH[kind] ?? 0.9) / len;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.scale(s, s, s);
  geo.computeBoundingSphere();
  return geo;
}

function flatten(root: THREE.Object3D): UnitModel | null {
  root.updateMatrixWorld(true);
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    // Birleştirme için ortak öznitelik seti
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    geos.push(g.index ? g.toNonIndexed() : g);
    mats.push(m);
  });
  if (!geos.length) return null;
  const geometry = mergeGeometries(geos, true);
  if (!geometry) return null;
  for (const m of mats) {
    // Örnek rengi (ülke tonu) malzeme rengiyle çarpılır; dokular korunur.
    if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) (m as THREE.MeshStandardMaterial).envMapIntensity = 0.6;
  }
  return { geometry, material: mats.length === 1 ? mats[0] : mats };
}

/** Bulunan modeller: tür indeksi → model. Manifest yoksa boş. */
let cached: Promise<Map<number, UnitModel>> | null = null;

/** Modeller bir kez yüklenir; harita motoru ve cephe görünümü aynı sonucu paylaşır. */
export function loadUnitModels(base = '/models/units/'): Promise<Map<number, UnitModel>> {
  cached ??= fetchUnitModels(base);
  return cached;
}

async function fetchUnitModels(base: string): Promise<Map<number, UnitModel>> {
  const out = new Map<number, UnitModel>();
  let manifest: Manifest;
  try {
    const r = await fetch(base + 'manifest.json');
    if (!r.ok) return out;
    manifest = await r.json();
  } catch {
    return out;
  }
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(
    UNIT_KINDS.map(async (kind, i) => {
      const entry = manifest.models[kind];
      if (!entry) return;
      try {
        const gltf = await loader.loadAsync(base + entry.file);
        const model = flatten(gltf.scene);
        if (model) {
          normalize(model.geometry, kind, entry.yaw ?? 0);
          out.set(i, model);
        }
      } catch (e) {
        console.warn(`birim modeli yüklenemedi (${kind}), yedek model kullanılacak`, e);
      }
    }),
  );
  return out;
}
