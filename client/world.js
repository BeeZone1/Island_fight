// Сцена: небо, море, острова с пальмами и камнями, гигантские пушки.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ISLANDS, ISLAND_RADIUS, TEAM_COLORS, CANNON, CENTER_HEIGHT } from '/shared/config.js';
import { islandHeight, baseIslandHeight, islandDecor, rng, heightAt, getCraterField, GRID_W } from '/shared/terrain.js';

/**
 * @param A модели окружения из assets.js (или null — тогда процедурная растительность)
 * @param Q пресет качества из quality.js
 */
export function buildWorld(scene, renderer, A = null, Q = { shadows: true, shadowMap: 2048, grass: 1, bushes: 1, flowers: 1, seaSegments: 400 }) {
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
  scene.fog = new THREE.Fog(0x9fb4c4, 550, 1900);

  const hemi = new THREE.HemisphereLight(0xbfdcff, 0x4a3a1a, 0.55);
  scene.add(hemi);
  // луна: мягкий голубой свет без теней (тени даёт только солнце)
  const moon = new THREE.DirectionalLight(0x9db4ff, 0);
  scene.add(moon, moon.target);
  const moonDisc = makeGlowSprite(0xe8eeff, 260);
  scene.add(moonDisc);
  const stars = makeStars();
  scene.add(stars);
  const sun = new THREE.DirectionalLight(0xffe6c4, 2.4);
  sun.position.copy(sunDir).multiplyScalar(250);
  sun.castShadow = Q.shadows;
  if (Q.shadows) sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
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
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000, Q.seaSegments, Q.seaSegments), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.receiveShadow = false; // иначе длинная закатная тень острова обрезается границей теневой камеры
  scene.add(sea);

  const seabed = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x0b3a4f, roughness: 1 }));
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
  const tv = new THREE.Vector3();
  const ts = new THREE.Vector3();

  // всё, что может провалиться в воронку: { x, z, y, ims, k, m, col, hidden }
  const decorItems = [];
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  /**
   * Ставит много копий модели через InstancedMesh. list: [{x, y, z, rot, s, col?}] — y = уровень земли.
   * destructible: объект исчезает, если под ним вырыли воронку.
   */
  function instances(model, list, castShadow = true, destructible = true) {
    if (!list.length) return;
    const lift = -model.box.min.y; // ставим основание модели на землю
    const ims = model.parts.map(({ geometry, material }) => {
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      im.castShadow = castShadow;
      im.receiveShadow = true;
      scene.add(im);
      return im;
    });
    list.forEach((p, k) => {
      q.setFromAxisAngle(up, p.rot);
      m4.compose(tv.set(p.x, p.y + lift * p.s - (p.sink ?? 0.15), p.z), q, ts.setScalar(p.s));
      for (const im of ims) im.setMatrixAt(k, m4);
      if (destructible) decorItems.push({ x: p.x, z: p.z, y: p.y, ims, k, m: m4.clone(), col: p.col ?? null, hidden: false });
    });
    for (const im of ims) im.computeBoundingSphere();
  }
  const byIndex = (list, n) => Array.from({ length: n }, (_, k) => list.filter((_, j) => j % n === k));

  const islandGeo = []; // { geo, base: Float32Array } — исходные высоты вершин для перестройки воронок
  const c = new THREE.Color();
  const sand = new THREE.Color(0xe8d49c);
  const wet = new THREE.Color(0xa8925e);
  const grass = new THREE.Color(0x63a83c);
  const grass2 = new THREE.Color(0x3f8a2d);
  const rock = new THREE.Color(0x9a9a8a);
  const bed = new THREE.Color(0x0b3a4f);
  const dirt = new THREE.Color(0x5e4329);
  const scorch = new THREE.Color(0x2e2419);

  /** Цвет вершины: по высоте + выжженная земля в воронках (delta < 0). */
  function vertexColor(h, lx, lz, delta, out) {
    const n = Math.sin(lx * 0.3) * Math.cos(lz * 0.27) * 0.5 + 0.5;
    if (h < -1.5) out.copy(wet).lerp(bed, THREE.MathUtils.clamp((-h - 1.5) / 3.5, 0, 1));
    else if (h < 0.2) out.copy(wet).lerp(sand, THREE.MathUtils.clamp((h + 1.5) / 1.7, 0, 1));
    else if (h < 1.8) out.copy(sand);
    else if (h < 2.8) out.copy(sand).lerp(grass, (h - 1.8) / 1.0);
    else out.copy(grass).lerp(grass2, n);
    if (h > 8) out.lerp(rock, THREE.MathUtils.clamp((h - 8) / 2, 0, 0.7));
    if (delta < -0.15 && h > -0.5) {
      out.lerp(dirt, THREE.MathUtils.clamp(-delta / 1.5, 0, 0.9));
      out.lerp(scorch, THREE.MathUtils.clamp((-delta - 2) / 4, 0, 0.6) * n);
    }
    return out;
  }

  /** Перестраивает высоты и цвета вершин острова i в прямоугольнике сетки. */
  function refreshIsland(i, ix0 = 0, ix1 = GRID_W - 1, iz0 = 0, iz1 = GRID_W - 1) {
    const { geo, base } = islandGeo[i];
    const pos = geo.attributes.position;
    const col = geo.attributes.color;
    const d = getCraterField()[i];
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const k = iz * GRID_W + ix;
        const h = base[k] + d[k];
        pos.setY(k, h);
        vertexColor(h, pos.getX(k), pos.getZ(k), d[k], c);
        col.setXYZ(k, c.r, c.g, c.b);
      }
    }
    // нормали — по разностям высот соседних вершин сетки, только в обновлённой области
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    const two = 2 * ((ISLAND_RADIUS * 2.5) / (GRID_W - 1));
    const H = (x, z) => pos.getY(Math.min(GRID_W - 1, Math.max(0, z)) * GRID_W + Math.min(GRID_W - 1, Math.max(0, x)));
    for (let iz = Math.max(0, iz0 - 1); iz <= Math.min(GRID_W - 1, iz1 + 1); iz++) {
      for (let ix = Math.max(0, ix0 - 1); ix <= Math.min(GRID_W - 1, ix1 + 1); ix++) {
        const nx = -(H(ix + 1, iz) - H(ix - 1, iz)) / two;
        const nz = -(H(ix, iz + 1) - H(ix, iz - 1)) / two;
        const l = Math.hypot(nx, 1, nz);
        nrm.setXYZ(iz * GRID_W + ix, nx / l, 1 / l, nz / l);
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    nrm.needsUpdate = true;
  }

  for (let i = 0; i < ISLANDS.length; i++) {
    const I = ISLANDS[i];
    const size = ISLAND_RADIUS * 2.5;
    const geo = new THREE.PlaneGeometry(size, size, GRID_W - 1, GRID_W - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const base = new Float32Array(pos.count);
    for (let k = 0; k < pos.count; k++) base[k] = baseIslandHeight(i, pos.getX(k), pos.getZ(k));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    islandGeo.push({ geo, base });
    refreshIsland(i);
    const mesh = new THREE.Mesh(geo, groundMat);
    mesh.position.set(I.x, 0, I.z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    islandMeshes.push(mesh);

    // каменная площадка под пушку
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(9.3, 9.8, 1.2, 40), new THREE.MeshStandardMaterial({ color: 0x8c8378, roughness: 0.9 }));
    plat.position.set(I.x, CENTER_HEIGHT - 0.55, I.z);
    plat.receiveShadow = true;
    scene.add(plat);

    // декор
    const decor = islandDecor(i);
    colliders.push(decor.colliders);
    if (A) decorateWithModels(i, decor);
    else {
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
    }

    // флаг команды на краю площадки
    const flag = makeFlag(TEAM_COLORS[i]);
    flag.position.set(I.x + 7.6, CENTER_HEIGHT, I.z + 2.5); // внутри неразрушаемой зоны
    scene.add(flag);
  }

  function decorateWithModels(i, decor) {
    const I = ISLANDS[i];
    const rand = rng(500 + i * 13);
    // пальмы: 3 варианта, высота ~7–12 м (коллизии — из shared/terrain.js)
    const palms = decor.palms.map((p, k) => ({ x: p.x, y: p.y, z: p.z, rot: p.rot, s: 0, col: decor.colliders[k] }));
    byIndex(palms, 3).forEach((list, v) => {
      const m = A[`palm${v + 1}`];
      for (const p of list) p.s = (8.5 * decor.palms[palms.indexOf(p)].scale) / m.size.y;
      instances(m, list);
    });
    // камни-укрытия: ширина подогнана под радиус коллизии
    const rocks = decor.rocks.map((r, k) => ({ x: r.x, y: r.y, z: r.z, rot: r.rot, w: r.scale * 2, sink: r.scale * 0.15, col: decor.colliders[decor.palms.length + k] }));
    byIndex(rocks, 5).forEach((list, v) => {
      const m = A[`rock${v + 1}`];
      for (const r of list) r.s = r.w / Math.max(m.size.x, m.size.z);
      instances(m, list);
    });
    // кусты, папоротники, цветы (без коллизий)
    const kinds = [
      ['bush', 1.1, 1.9],
      ['bushF', 1.1, 1.8],
      ['plant', 0.7, 1.1],
      ['fern', 0.22, 0.35],
      ['flower3', 1.2, 1.8],
      ['flower4', 1.0, 1.5],
    ];
    const bushes = decor.bushes.map((b, k) => ({ ...b, k: k % kinds.length }));
    // на слабой графике оставляем только часть мелкой растительности (детерминированно, по индексу)
    const keep = (j, frac) => (j * 0.618034) % 1 < frac;
    kinds.forEach(([name, a, b], k) => {
      const flower = name === 'flower3' || name === 'flower4';
      instances(A[name], bushes.filter((x, j) => x.k === k && keep(j, flower ? Q.flowers : Q.bushes)).map((x) => ({ x: x.x, y: x.y, z: x.z, rot: rand() * 6.28, s: a + rand() * (b - a), sink: 0.1 })), name !== 'flower3' && name !== 'flower4');
    });
    // трава — много мелких пучков, без теней
    const grass = [[], []];
    for (let k = 0; k < Math.round(500 * Q.grass); k++) {
      const a = rand() * Math.PI * 2;
      const r = ISLAND_RADIUS * (0.1 + rand() * 0.8);
      const lx = Math.cos(a) * r;
      const lz = Math.sin(a) * r;
      const h = islandHeight(i, lx, lz);
      if (h < 2.2 || Math.hypot(lx, lz) < 12) continue;
      grass[k % 2].push({ x: I.x + lx, y: h, z: I.z + lz, rot: rand() * 6.28, s: 0.9 + rand() * 0.8, sink: 0.05 });
    }
    instances(A.grass, grass[0], false);
    instances(A.grassW, grass[1], false);

    // бочки у площадки пушки
    const barrels = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.4 + i;
      const x = I.x + Math.cos(a) * 11.5;
      const z = I.z + Math.sin(a) * 11.5;
      barrels.push({ x, y: islandHeight(i, x - I.x, z - I.z), z, rot: rand() * 6, s: 2.2, sink: 0.05 });
    }
    instances(A.barrel, barrels);

    // скелет кита и черепа — в случайных местах на суше
    for (const [name, sc] of [['bones', 2.2], ['skulls', 1.4]]) {
      const lp = randomLand(i, rand);
      instances(A[name], [{ ...lp, rot: rand() * 6.28, s: sc, sink: 0.4 }]);
    }

    // причал: несколько секций от берега в море (направление — прочь от центра карты)
    const out = Math.atan2(I.z, I.x) + 0.5;
    let shore = 0;
    for (let r = ISLAND_RADIUS * 0.6; r < ISLAND_RADIUS * 1.2; r += 1) {
      if (islandHeight(i, Math.cos(out) * r, Math.sin(out) * r) < 0.4) {
        shore = r;
        break;
      }
    }
    const docks = [];
    const step = A.dock.size.z * 3 * 0.98;
    for (let k = 0; k < 6; k++) {
      const r = shore - 4 + k * step;
      docks.push({ x: I.x + Math.cos(out) * r, y: 0.3, z: I.z + Math.sin(out) * r, rot: Math.PI / 2 - out, s: 3, sink: 1.2 });
    }
    instances(A.dock, docks, true, false);
  }

  function randomLand(i, rand) {
    for (let k = 0; k < 50; k++) {
      const a = rand() * Math.PI * 2;
      const r = ISLAND_RADIUS * (0.3 + rand() * 0.45);
      const h = islandHeight(i, Math.cos(a) * r, Math.sin(a) * r);
      if (h > 2) return { x: ISLANDS[i].x + Math.cos(a) * r, y: h, z: ISLANDS[i].z + Math.sin(a) * r };
    }
    return { x: ISLANDS[i].x + 30, y: CENTER_HEIGHT, z: ISLANDS[i].z };
  }

  // корабли в море: большие — в проливах между островами, маленький — кружит в центре карты
  const ships = [];
  if (A) {
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + Math.PI / 3 + (k * 2 * Math.PI) / 3; // направление на пролив
      const g = A.shipL.scene.clone();
      g.scale.setScalar(2.6);
      g.position.set(Math.cos(a) * 300, -1.2, Math.sin(a) * 300);
      g.rotation.y = -a;
      scene.add(g);
      ships.push({ g, base: g.position.clone(), phase: k * 2 });
    }
    const small = A.shipS.scene.clone();
    small.scale.setScalar(3);
    scene.add(small);
    ships.push({ g: small, orbit: 35, phase: 0 });
  }

  const cannons = ISLANDS.map((I, i) => {
    const c = new Cannon(TEAM_COLORS[i]);
    c.group.position.set(I.x, CENTER_HEIGHT, I.z);
    c.setAim(Math.atan2(-I.x, -I.z), 0.6);
    scene.add(c.group);
    return c;
  });

  // ---------- день и ночь ----------
  const DAY_CYCLE = 120; // минута дня + минута ночи
  const cDay = new THREE.Color(0xffe6c4), cDusk = new THREE.Color(0xff9a5a);
  const fogDay = new THREE.Color(0x9fb4c4), fogNight = new THREE.Color(0x0a1222), fogDusk = new THREE.Color(0xc98a60);
  const hemiSkyDay = new THREE.Color(0xbfdcff), hemiSkyNight = new THREE.Color(0x2a3c66);
  const hemiGndDay = new THREE.Color(0x4a3a1a), hemiGndNight = new THREE.Color(0x0a0a12);
  const sm = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);

  /** tod — время суток в секундах (у всех игроков общее — время матча). */
  function dayNight(tod, focus) {
    const p = (tod / DAY_CYCLE + 0.06) % 1; // матч начинается ранним утром
    const elev = Math.sin(p * Math.PI * 2) * THREE.MathUtils.degToRad(62); // > 0 — день
    const az = THREE.MathUtils.degToRad(90 + p * 360); // восход на востоке, закат на западе
    sunDir.setFromSphericalCoords(1, Math.PI / 2 - elev, az);
    u.sunPosition.value.copy(sunDir);
    const h = sunDir.y;
    const day = sm(-0.1, 0.2, h);
    const dusk = (1 - sm(0, 0.3, Math.abs(h))) * sm(-0.25, 0, h); // закат/рассвет у горизонта
    u.rayleigh.value = 0.4 + 1.2 * day;
    sun.intensity = 2.4 * sm(-0.03, 0.15, h);
    sun.color.copy(cDusk).lerp(cDay, sm(0.05, 0.45, h));
    hemi.intensity = 0.14 + 0.41 * day;
    hemi.color.copy(hemiSkyNight).lerp(hemiSkyDay, day);
    hemi.groundColor.copy(hemiGndNight).lerp(hemiGndDay, day);
    scene.environmentIntensity = 0.06 + 0.29 * day;
    scene.fog.color.copy(fogNight).lerp(fogDay, day).lerp(fogDusk, dusk * 0.55);
    const night = 1 - sm(-0.15, 0.05, h);
    moon.intensity = 0.5 * night;
    moon.position.copy(focus).addScaledVector(sunDir, -250);
    moon.target.position.copy(focus);
    moonDisc.position.copy(focus).addScaledVector(sunDir, -4200);
    moonDisc.material.opacity = night;
    stars.material.opacity = night;
    stars.position.copy(focus);
    stars.rotation.y = tod * 0.004;
    return { day, isNight: h < 0 };
  }

  function update(dt, t, focus, tod = t) {
    dayNight(tod, focus);
    seaUniforms.uTime.value = t;
    sea.position.x = Math.round(focus.x / 10) * 10;
    sea.position.z = Math.round(focus.z / 10) * 10;
    // тени следуют за камерой/игроком
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, 250);
    for (const c of cannons) c.update(dt);
    for (const sh of ships) {
      if (sh.orbit) {
        const a = t * 0.03 + sh.phase;
        sh.g.position.set(Math.cos(a) * sh.orbit, -0.6 + Math.sin(t * 0.9) * 0.25, Math.sin(a) * sh.orbit);
        sh.g.rotation.y = -a; // нос по касательной к кругу
      } else {
        sh.g.position.y = sh.base.y + Math.sin(t * 0.7 + sh.phase) * 0.35;
      }
      sh.g.rotation.z = Math.sin(t * 0.6 + sh.phase) * 0.03;
      sh.g.rotation.x = Math.sin(t * 0.45 + sh.phase) * 0.02;
    }
  }

  /** Воронка выкопана (см. digCrater) — обновить меш и убрать то, что провалилось. */
  function applyCrater(res) {
    if (!res) return;
    refreshIsland(res.i, Math.max(0, res.ix0 - 1), Math.min(GRID_W - 1, res.ix1 + 1), Math.max(0, res.iz0 - 1), Math.min(GRID_W - 1, res.iz1 + 1));
    const I = ISLANDS[res.i];
    const cell = (ISLAND_RADIUS * 2.5) / (GRID_W - 1);
    const x0 = I.x - ISLAND_RADIUS * 1.25 + res.ix0 * cell, x1 = I.x - ISLAND_RADIUS * 1.25 + res.ix1 * cell;
    const z0 = I.z - ISLAND_RADIUS * 1.25 + res.iz0 * cell, z1 = I.z - ISLAND_RADIUS * 1.25 + res.iz1 * cell;
    const touched = new Set();
    for (const it of decorItems) {
      if (it.hidden || it.x < x0 || it.x > x1 || it.z < z0 || it.z > z1) continue;
      if (heightAt(it.x, it.z) > it.y - 0.7) continue;
      it.hidden = true;
      for (const im of it.ims) {
        im.setMatrixAt(it.k, ZERO);
        touched.add(im);
      }
      if (it.col) {
        it.col.ox ??= it.col.x;
        it.col.x = 1e9; // коллизия больше не мешает
      }
    }
    for (const im of touched) im.instanceMatrix.needsUpdate = true;
  }

  /** Новый матч: острова и декор как новые. */
  function resetTerrain() {
    for (let i = 0; i < ISLANDS.length; i++) refreshIsland(i);
    const touched = new Set();
    for (const it of decorItems) {
      if (!it.hidden) continue;
      it.hidden = false;
      for (const im of it.ims) {
        im.setMatrixAt(it.k, it.m);
        touched.add(im);
      }
      if (it.col && it.col.ox != null) it.col.x = it.col.ox;
    }
    for (const im of touched) im.instanceMatrix.needsUpdate = true;
  }

  return { islandMeshes, colliders, cannons, update, sun, applyCrater, resetTerrain };
}

// ---------- ночное небо ----------

function makeStars() {
  const n = 1800;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // только верхняя полусфера
    const u1 = Math.random(), u2 = Math.random();
    const phi = Math.acos(1 - u1 * 0.95);
    const th = u2 * Math.PI * 2;
    const r = 4400;
    pos.set([Math.sin(phi) * Math.cos(th) * r, Math.cos(phi) * r, Math.sin(phi) * Math.sin(th) * r], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = -1;
  return pts;
}

function makeGlowSprite(color, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.25)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  s.scale.setScalar(size);
  s.renderOrder = -1;
  return s;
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
