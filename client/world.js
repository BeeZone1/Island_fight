// Сцена: небо, море, острова с пальмами и камнями, гигантские пушки.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ISLANDS, ISLAND_RADIUS, TEAM_COLORS, CANNON, CENTER_HEIGHT } from '/shared/config.js';
import { islandHeight, islandDecor, rng } from '/shared/terrain.js';

export function buildWorld(scene, renderer) {
  // ---------- небо и свет ----------
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const u = sky.material.uniforms;
  u.turbidity.value = 6;
  u.rayleigh.value = 1.6;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.85;
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 34), THREE.MathUtils.degToRad(200));
  u.sunPosition.value.copy(sunDir);
  scene.add(sky);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(sky.clone());
  scene.environment = pmrem.fromScene(envScene).texture;
  scene.environmentIntensity = 0.35;
  scene.fog = new THREE.Fog(0x9fb4c4, 320, 1100);

  scene.add(new THREE.HemisphereLight(0xbfdcff, 0x4a3a1a, 0.55));
  const sun = new THREE.DirectionalLight(0xffe6c4, 2.4);
  sun.position.copy(sunDir).multiplyScalar(250);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -130;
  sc.right = sc.top = 130;
  sc.near = 1;
  sc.far = 600;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // ---------- море ----------
  const seaUniforms = { uTime: { value: 0 } };
  const seaMat = new THREE.MeshStandardMaterial({ color: 0x0e5878, roughness: 0.22, metalness: 0.1, transparent: true, opacity: 0.9 });
  seaMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = seaUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vWave;')
      .replace(
        '#include <beginnormal_vertex>',
        `float a1 = position.x*0.08 + uTime*1.1; float a2 = position.y*0.11 + uTime*0.8; float a3 = (position.x+position.y)*0.045 + uTime*0.6;
         float dzdx = 0.08*0.35*cos(a1) + 0.045*0.5*cos(a3);
         float dzdy = -0.11*0.3*sin(a2) + 0.045*0.5*cos(a3);
         vec3 objectNormal = normalize(vec3(-dzdx, -dzdy, 1.0));
         #ifdef USE_TANGENT
         vec3 objectTangent = vec3( tangent.xyz );
         #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3(position);
         transformed.z += sin(a1)*0.35 + cos(a2)*0.3 + sin(a3)*0.5;
         vWave = transformed.z;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWave;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.rgb += vec3(0.08) * smoothstep(0.5, 1.0, vWave);');
  };
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000, 300, 300), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.receiveShadow = false; // иначе длинная закатная тень острова обрезается границей теневой камеры
  scene.add(sea);

  const seabed = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: 0x0b3a4f, roughness: 1 }));
  seabed.rotation.x = -Math.PI / 2;
  seabed.position.y = -6.5;
  scene.add(seabed);

  // ---------- острова ----------
  const islandMeshes = [];
  const colliders = [];
  const groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const palmGeo = makePalmGeometry();
  const palmMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8580, roughness: 0.9, flatShading: true });
  const bushGeo = new THREE.IcosahedronGeometry(1, 0);
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x3f7f2a, roughness: 0.9, flatShading: true });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < ISLANDS.length; i++) {
    const I = ISLANDS[i];
    const size = ISLAND_RADIUS * 2.5;
    const geo = new THREE.PlaneGeometry(size, size, 190, 190);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const sand = new THREE.Color(0xe8d49c);
    const wet = new THREE.Color(0xa8925e);
    const grass = new THREE.Color(0x63a83c);
    const grass2 = new THREE.Color(0x3f8a2d);
    const rock = new THREE.Color(0x9a9a8a);
    const bed = new THREE.Color(0x0b3a4f);
    for (let k = 0; k < pos.count; k++) {
      const lx = pos.getX(k);
      const lz = pos.getZ(k);
      const h = islandHeight(i, lx, lz);
      pos.setY(k, h);
      const n = Math.sin(lx * 0.3) * Math.cos(lz * 0.27) * 0.5 + 0.5;
      if (h < -1.5) c.copy(wet).lerp(bed, THREE.MathUtils.clamp((-h - 1.5) / 3.5, 0, 1));
      else if (h < 0.2) c.copy(wet).lerp(sand, THREE.MathUtils.clamp((h + 1.5) / 1.7, 0, 1));
      else if (h < 1.8) c.copy(sand);
      else if (h < 2.8) c.copy(sand).lerp(grass, (h - 1.8) / 1.0);
      else c.copy(grass).lerp(grass2, n);
      if (h > 8) c.lerp(rock, THREE.MathUtils.clamp((h - 8) / 2, 0, 0.7));
      colors.set([c.r, c.g, c.b], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, groundMat);
    mesh.position.set(I.x, 0, I.z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    islandMeshes.push(mesh);

    // каменная площадка под пушку
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(10, 11, 1.2, 40), new THREE.MeshStandardMaterial({ color: 0x8c8378, roughness: 0.9 }));
    plat.position.set(I.x, CENTER_HEIGHT - 0.55, I.z);
    plat.receiveShadow = true;
    scene.add(plat);

    // декор
    const decor = islandDecor(i);
    colliders.push(decor.colliders);
    const palms = new THREE.InstancedMesh(palmGeo, palmMat, decor.palms.length);
    decor.palms.forEach((p, k) => {
      q.setFromAxisAngle(up, p.rot);
      m4.compose(new THREE.Vector3(p.x, p.y - 0.2, p.z), q, new THREE.Vector3(p.scale, p.scale, p.scale));
      palms.setMatrixAt(k, m4);
    });
    palms.castShadow = true;
    palms.receiveShadow = true;
    scene.add(palms);

    const rocks = new THREE.InstancedMesh(makeRockGeometry(i), rockMat, decor.rocks.length);
    decor.rocks.forEach((r, k) => {
      q.setFromAxisAngle(up, r.rot);
      m4.compose(new THREE.Vector3(r.x, r.y - r.scale * 0.25, r.z), q, new THREE.Vector3(r.scale, r.scale * 0.8, r.scale));
      rocks.setMatrixAt(k, m4);
    });
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    scene.add(rocks);

    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, decor.bushes.length);
    decor.bushes.forEach((b, k) => {
      q.setFromAxisAngle(up, k);
      m4.compose(new THREE.Vector3(b.x, b.y + b.scale * 0.3, b.z), q, new THREE.Vector3(b.scale * 1.3, b.scale * 0.8, b.scale * 1.3));
      bushes.setMatrixAt(k, m4);
    });
    bushes.castShadow = true;
    scene.add(bushes);

    // флаг команды на краю площадки
    const flag = makeFlag(TEAM_COLORS[i]);
    flag.position.set(I.x + 9, CENTER_HEIGHT, I.z + 3);
    scene.add(flag);
  }

  const cannons = ISLANDS.map((I, i) => {
    const c = new Cannon(TEAM_COLORS[i]);
    c.group.position.set(I.x, CENTER_HEIGHT, I.z);
    c.setAim(Math.atan2(-I.x, -I.z), 0.6);
    scene.add(c.group);
    return c;
  });

  function update(dt, t, focus) {
    seaUniforms.uTime.value = t;
    sea.position.x = Math.round(focus.x / 10) * 10;
    sea.position.z = Math.round(focus.z / 10) * 10;
    // тени следуют за камерой/игроком
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, 250);
    for (const c of cannons) c.update(dt);
  }

  return { islandMeshes, colliders, cannons, update, sun };
}

// ---------- пушка ----------

export class Cannon {
  constructor(color) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.75, roughness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x24262a, metalness: 0.8, roughness: 0.4 });
    const team = new THREE.MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.5 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.85 });
    this.group = new THREE.Group();
    const shadow = (m) => ((m.castShadow = true), (m.receiveShadow = true), m);

    const base = shadow(new THREE.Mesh(new THREE.CylinderGeometry(5, 5.6, 2.2, 32), dark));
    base.position.y = 1.1;
    this.group.add(base);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.3, 0.35, 8, 40), team);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 2.2;
    this.group.add(ring);

    this.yawGroup = new THREE.Group();
    this.yawGroup.position.y = 2.2;
    this.group.add(this.yawGroup);
    const deck = shadow(new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 0.8, 32), wood));
    deck.position.y = 0.4;
    this.yawGroup.add(deck);
    for (const sx of [-2.6, 2.6]) {
      const cheek = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.9, 5.6, 5), metal));
      cheek.position.set(sx, 3.2, 0);
      this.yawGroup.add(cheek);
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.1, 16), team);
      bolt.rotation.z = Math.PI / 2;
      bolt.position.set(sx, CANNON.pivotY - CENTER_HEIGHT - 2.2, 0);
      this.yawGroup.add(bolt);
    }
    // лестница к месту стрелка
    const step = shadow(new THREE.Mesh(new THREE.BoxGeometry(3, 0.5, 1.6), wood));
    step.position.set(0, 0.2, -5.2);
    this.yawGroup.add(step);

    this.pitchGroup = new THREE.Group();
    this.pitchGroup.position.y = CANNON.pivotY - CENTER_HEIGHT - 2.2;
    this.yawGroup.add(this.pitchGroup);
    this.barrel = new THREE.Group();
    this.pitchGroup.add(this.barrel);
    const L = CANNON.barrelLen;
    const tube = shadow(new THREE.Mesh(new THREE.CylinderGeometry(1.35, 2.0, L + 3, 32, 1, false), metal));
    tube.geometry.rotateX(Math.PI / 2);
    tube.position.z = (L - 3) / 2;
    this.barrel.add(tube);
    const muzzle = shadow(new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.45, 12, 32), dark));
    muzzle.position.z = L;
    this.barrel.add(muzzle);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(1.1, 24), new THREE.MeshBasicMaterial({ color: 0x050505 }));
    bore.position.z = L + 0.01;
    this.barrel.add(bore);
    for (const z of [2, 7.5]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(z < 5 ? 1.95 : 1.7, 0.28, 8, 32), team);
      band.position.z = z;
      this.barrel.add(band);
    }
    const breech = shadow(new THREE.Mesh(new THREE.SphereGeometry(2.05, 24, 16), metal));
    breech.position.z = -1.5;
    breech.scale.z = 0.8;
    this.barrel.add(breech);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), dark);
    knob.position.z = -3.4;
    this.barrel.add(knob);

    this.flash = new THREE.Mesh(new THREE.SphereGeometry(2.5, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0 }));
    this.flash.position.z = L + 2;
    this.barrel.add(this.flash);
    this.recoil = 0;
  }

  setAim(yaw, pitch) {
    this.yaw = yaw;
    this.pitch = pitch;
    this.yawGroup.rotation.y = yaw;
    this.pitchGroup.rotation.x = -pitch;
  }

  fire() {
    this.recoil = 1;
  }

  update(dt) {
    this.recoil = Math.max(0, this.recoil - dt * 1.6);
    this.barrel.position.z = -2.2 * Math.sin(this.recoil * Math.PI * 0.5) ** 2;
    const f = Math.max(0, this.recoil - 0.75) * 4;
    this.flash.material.opacity = f;
    this.flash.scale.setScalar(1 + (1 - f) * 1.5);
  }
}

// ---------- геометрия декора ----------

function colorize(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function makePalmGeometry() {
  const parts = [];
  // изогнутый ствол
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.4, 2.5, 0), new THREE.Vector3(1.3, 5, 0), new THREE.Vector3(2.4, 7.2, 0)]);
  const trunk = new THREE.TubeGeometry(curve, 10, 0.32, 7, false);
  parts.push(colorize(trunk.toNonIndexed(), 0x8b6b45));
  const top = new THREE.Vector3(2.4, 7.2, 0);
  // листья
  for (let k = 0; k < 8; k++) {
    const leaf = new THREE.PlaneGeometry(1.1, 4.5, 1, 6);
    const p = leaf.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const y = p.getY(v) + 2.25; // 0..4.5
      const x = p.getX(v) * (1 - y / 5);
      p.setXYZ(v, x, -0.12 * y * y, y);
    }
    leaf.rotateY((k / 8) * Math.PI * 2);
    leaf.rotateX(0); // уже лежит горизонтально
    leaf.translate(top.x, top.y, top.z);
    parts.push(colorize(leaf.toNonIndexed(), k % 2 ? 0x2f8a2a : 0x3fa035));
  }
  for (let k = 0; k < 3; k++) {
    const nut = new THREE.SphereGeometry(0.28, 6, 5);
    nut.translate(top.x + Math.cos(k * 2.1) * 0.35, top.y - 0.35, top.z + Math.sin(k * 2.1) * 0.35);
    parts.push(colorize(nut.toNonIndexed(), 0x5a3d1e));
  }
  const g = mergeGeometries(parts);
  g.computeVertexNormals();
  return g;
}

function makeRockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const r = rng(seed * 31 + 7);
  const p = g.attributes.position;
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!map.has(key)) map.set(key, 0.75 + r() * 0.45);
    const s = map.get(key);
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s, p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return g;
}

function makeFlag(color) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 9, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
  pole.position.y = 4.5;
  pole.castShadow = true;
  g.add(pole);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2), new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide }));
  cloth.position.set(1.6, 7.9, 0);
  cloth.castShadow = true;
  g.add(cloth);
  return g;
}
