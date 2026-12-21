// Загрузка glTF-моделей (Quaternius Pirate Kit + Stylized Nature MegaKit, CC0).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const loader = new GLTFLoader();
const cache = new Map();

export function loadGltf(url) {
  if (!cache.has(url)) cache.set(url, loader.loadAsync(url));
  return cache.get(url);
}

/**
 * Разбирает модель на пары (геометрия с «запечённой» трансформацией узла, материал) —
 * удобно для InstancedMesh: одна модель → несколько InstancedMesh с общими матрицами.
 */
export function toParts(scene) {
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.length === 1) parts.push({ geometry: g, material: mats[0] });
    else for (const grp of g.groups) {
      const sub = g.clone();
      sub.clearGroups();
      sub.setDrawRange(grp.start, grp.count);
      parts.push({ geometry: sub, material: mats[grp.materialIndex] });
    }
  });
  const box = new THREE.Box3().setFromObject(scene);
  return { parts, box, size: box.getSize(new THREE.Vector3()) };
}

const ENV = {
  palm1: 'pirate/Environment_PalmTree_1',
  palm2: 'pirate/Environment_PalmTree_2',
  palm3: 'pirate/Environment_PalmTree_3',
  rock1: 'pirate/Environment_Rock_1',
  rock2: 'pirate/Environment_Rock_2',
  rock3: 'pirate/Environment_Rock_3',
  rock4: 'pirate/Environment_Rock_4',
  rock5: 'pirate/Environment_Rock_5',
  chest: 'pirate/Prop_Chest_Closed',
  ball: 'pirate/Prop_CannonBall',
  bomb: 'pirate/Prop_Bomb',
  barrel: 'pirate/Prop_Barrel',
  shipL: 'pirate/Ship_Large',
  shipS: 'pirate/Ship_Small',
  dock: 'pirate/Environment_Dock',
  skulls: 'pirate/Environment_Skulls',
  bones: 'pirate/Environment_LargeBones',
  bush: 'nature/Bush_Common',
  bushF: 'nature/Bush_Common_Flowers',
  fern: 'nature/Fern_1',
  plant: 'nature/Plant_1_Big',
  flower3: 'nature/Flower_3_Group',
  flower4: 'nature/Flower_4_Group',
  grass: 'nature/Grass_Common_Tall',
  grassW: 'nature/Grass_Wispy_Tall',
};

// листва кустов в паке — белая маска, цвет задаётся здесь
const TINT = { Leaves_TwistedTree: 0x4f9e3a, Leaves_NormalTree: 0x5fae45 };

/** Загружает модели окружения. Возвращает { name: { scene, parts, box, size } }. */
export async function loadEnvironment(onProgress) {
  const out = {};
  const names = Object.keys(ENV);
  let done = 0;
  await Promise.all(
    names.map(async (n) => {
      const g = await loadGltf(`/client/models/${ENV[n]}.gltf`);
      g.scene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          const t = TINT[o.material.name];
          if (t != null) {
            o.material.color.setHex(t);
            // в COLOR_0 у листвы лежат данные для ветра, а не цвет — иначе кусты чернеют
            o.material.vertexColors = false;
            o.material.needsUpdate = true;
          }
        }
      });
      out[n] = { scene: g.scene, ...toParts(g.scene) };
      onProgress?.(++done / names.length);
    })
  );
  return out;
}

/** Персонаж со скелетом и анимациями — каждый вызов возвращает независимую копию. */
export async function loadCharacter(skin) {
  const g = await loadGltf(`/client/models/pirate/Characters_${skin}.gltf`);
  const scene = SkeletonUtils.clone(g.scene);
  scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.frustumCulled = false; // у skinned-мешей bounding sphere не следует за анимацией
    }
  });
  return { scene, animations: g.animations };
}
