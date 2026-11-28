import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export const BASE = import.meta.env.BASE_URL;

const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const texLoader = new THREE.TextureLoader();

const models = new Map(); // name -> { scene, animations, size, min, center }
const pending = new Map();

const GLOWING = new Set(['act3_spire', 'act3_rocks', 'tier3_base', 'void_spawn', 'morwen', 'zarok', 'sky_terror']);
function prepare(gltf, name) {
  let skinned = false;
  gltf.scene.traverse(o => { if (o.isSkinnedMesh) skinned = true; });
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const m = o.material;
    m.side = THREE.FrontSide;
    if (skinned) {
      // Meshy rig dışa aktarımı taban rengi dokusunu emissive'e de bağlıyor → kendinden ışıklı
      // ve krom gibi görünüyor. Gerçek PBR ışıklandırma için düzelt.
      m.emissiveMap = null;
      m.emissive.set(0x000000);
      m.metalness = 0;
      m.roughness = 0.78;
      m.color.multiplyScalar(0.78); // beyaz kumaşlar güneşte patlamasın
      m.side = THREE.DoubleSide;
      o.frustumCulled = false;
    } else if (m.emissiveMap && !GLOWING.has(name)) {
      m.emissiveMap = null; m.emissive.set(0x000000);
    } else if (m.emissiveMap) {
      m.emissive.set(0xffffff);
      m.emissiveIntensity = name === 'tier3_base' ? 0.7 : 2.0; // lav, kristal, göz parlamaları bloom'a girer
    }
    if (!skinned && /^(act|tier)/.test(name)) m.color.multiplyScalar(name === 'act2_gate' ? 0.5 : 0.72); // güneşte patlamasın
    m.envMapIntensity = 1;
    m.needsUpdate = true;
  });
  const box = new THREE.Box3().setFromObject(gltf.scene, true);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  return { scene: gltf.scene, animations: gltf.animations, size, min: box.min.clone(), center, skinned };
}

export function loadModel(name) {
  if (models.has(name)) return Promise.resolve(models.get(name));
  if (pending.has(name)) return pending.get(name);
  const p = gltfLoader.loadAsync(`${BASE}models/${name}.glb`).then(g => {
    const m = prepare(g, name);
    models.set(name, m);
    pending.delete(name);
    return m;
  });
  pending.set(name, p);
  return p;
}

export function loadModels(names, onProgress) {
  let done = 0;
  return Promise.all(names.map(n => loadModel(n).then(m => { onProgress && onProgress(++done, names.length); return m; })));
}

export const getModel = name => models.get(name);

/**
 * Modelin klonunu döndürür: ayakları y=0'da, xz merkezde.
 * opts.height → y boyutu hedefi; opts.maxDim → en büyük boyut hedefi; opts.scale → doğrudan ölçek.
 */
export function instantiate(name, opts = {}) {
  const m = models.get(name);
  if (!m) throw new Error('model not loaded: ' + name);
  const inner = m.skinned ? SkeletonUtils.clone(m.scene) : m.scene.clone(true);
  let s = opts.scale ?? 1;
  if (opts.height) s = opts.height / m.size.y;
  if (opts.maxDim) s = opts.maxDim / Math.max(m.size.x, m.size.y, m.size.z);
  inner.position.set(-m.center.x * s, -m.min.y * s, -m.center.z * s);
  inner.scale.multiplyScalar(s);
  const root = new THREE.Group();
  root.add(inner);
  root.userData.height = m.size.y * s;
  root.userData.radius = Math.max(m.size.x, m.size.z) * s * 0.5;
  root.userData.inner = inner;
  return root;
}

export function loadTexture(file, { srgb = true, repeat = true } = {}) {
  return texLoader.loadAsync(`${BASE}textures/${file}`).then(t => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  });
}

/** Dokunun ortalama rengini (lineer) döndürür — çim bıçaklarını zemine uydurmak için. */
export function averageColor(texture) {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const ctx = c.getContext('2d');
  ctx.drawImage(texture.image, 0, 0, 8, 8);
  const d = ctx.getImageData(0, 0, 8, 8).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
}
