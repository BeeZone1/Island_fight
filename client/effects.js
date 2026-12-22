// Визуальные эффекты: частицы, взрывы, всплески, горящие зоны напалма, снаряды, ящики.
import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { WEAPONS, PICKUP_COLORS, TEAM_COLORS } from '/shared/config.js';
import { heightAt } from '/shared/terrain.js';

const softTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

class Particles {
  constructor(scene, max, additive) {
    this.max = max;
    this.keep = 1;
    this.n = 0;
    this.p = [];
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: softTex }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC;
        uniform float scale;
        void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec4 vC;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC.rgb, vC.a * t.a); if (gl_FragColor.a < 0.01) discard; }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    scene.add(this.points);
  }

  emit(o) {
    if (this.keep < 1 && Math.random() > this.keep) return; // слабая графика — меньше частиц
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({ x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, life: o.life, age: 0, s0: o.size, s1: o.size1 ?? o.size, c: o.color, a: o.alpha ?? 1, g: o.gravity ?? 0, drag: o.drag ?? 0 });
  }

  update(dt) {
    const alive = [];
    for (const q of this.p) {
      q.age += dt;
      if (q.age >= q.life) continue;
      q.vy -= q.g * dt;
      const d = Math.exp(-q.drag * dt);
      q.vx *= d; q.vy *= d; q.vz *= d;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      alive.push(q);
    }
    this.p = alive;
    const n = alive.length;
    for (let i = 0; i < n; i++) {
      const q = alive[i];
      const t = q.age / q.life;
      this.pos[i * 3] = q.x;
      this.pos[i * 3 + 1] = q.y;
      this.pos[i * 3 + 2] = q.z;
      this.col[i * 4] = q.c.r;
      this.col[i * 4 + 1] = q.c.g;
      this.col[i * 4 + 2] = q.c.b;
      this.col[i * 4 + 3] = q.a * (1 - t) * Math.min(1, q.age * 20);
      this.size[i] = q.s0 + (q.s1 - q.s0) * t;
    }
    const geo = this.points.geometry;
    geo.setDrawRange(0, n);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
  }
}

const C = (hex) => new THREE.Color(hex);
const FIRE = [C(0xffe08a), C(0xffa53a), C(0xff6a1a)];
const SMOKE = [C(0x55524e), C(0x6a6662), C(0x7d7872)];
const WATER = C(0xe6f4ff);

export class Effects {
  constructor(scene, islandMeshes, A = null, particleScale = 1) {
    this.scene = scene;
    this.A = A;
    this.islandMeshes = islandMeshes;
    this.fire = new Particles(scene, 2500, true);
    this.smoke = new Particles(scene, 2500, false);
    this.fire.keep = this.smoke.keep = particleScale;
    this.shake = 0;
    this.time = 0;

    // пул вспышек (фиксированное число источников света — без перекомпиляции шейдеров)
    this.lights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 80, 1.5);
      scene.add(l);
      this.lights.push({ l, t: 0, max: 0 });
    }
    this.fireballs = [];
    this.rings = [];
    this.decals = [];
    const sc = document.createElement('canvas');
    sc.width = sc.height = 128;
    const g = sc.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    gr.addColorStop(0, 'rgba(15,10,5,0.95)');
    gr.addColorStop(0.55, 'rgba(30,20,10,0.75)');
    gr.addColorStop(1, 'rgba(30,20,10,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    this.decalMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });

    this.shellMeshes = new Map();
    this.burns = []; // горящие зоны напалма { x, y, z, r, until }
    this.crates = new Map();
    this.shellGeo = new THREE.SphereGeometry(1, 16, 12);
    this.rocketGeo = (() => {
      const body = new THREE.CylinderGeometry(0.45, 0.45, 2.4, 10);
      body.rotateX(Math.PI / 2);
      return body;
    })();
    this.markerGeo = new THREE.RingGeometry(0.86, 1, 48);
    this.markerGeo.rotateX(-Math.PI / 2);
    this.markerFill = new THREE.CircleGeometry(1, 48);
    this.markerFill.rotateX(-Math.PI / 2);
    this.crateGeo = new THREE.BoxGeometry(1.8, 1.8, 1.8);
    this.beamGeo = new THREE.CylinderGeometry(0.6, 1.2, 60, 16, 1, true);
    this.beamGeo.translate(0, 30, 0);
  }

  flash(x, y, z, intensity, color = 0xffaa55) {
    const slot = this.lights.reduce((a, b) => (a.t < b.t ? a : b));
    slot.l.position.set(x, y + 3, z);
    slot.l.color.setHex(color);
    slot.max = intensity;
    slot.t = 1;
  }

  explosion(x, y, z, kind, water, camPos) {
    const w = WEAPONS[kind] ?? WEAPONS.normal;
    const R = w.radius;
    const big = R / 9;
    if (water) {
      this.splash(x, z, big);
    } else {
      for (let i = 0; i < 40 * big; i++) {
        const a = Math.random() * Math.PI * 2;
        const e = Math.random() * 1.2;
        const sp = (8 + Math.random() * 18) * Math.sqrt(big);
        this.fire.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * Math.cos(e) * sp, vy: Math.sin(e) * sp + 4, vz: Math.sin(a) * Math.cos(e) * sp, life: 0.4 + Math.random() * 0.5, size: 3 * big, size1: 6 * big, color: FIRE[i % 3], drag: 3 });
      }
      for (let i = 0; i < 30 * big; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = Math.random() * 7 * big;
        this.smoke.emit({ x: x + Math.cos(a) * 1.5, y: y + 1, z: z + Math.sin(a) * 1.5, vx: Math.cos(a) * sp, vy: 3 + Math.random() * 6, vz: Math.sin(a) * sp, life: 1.8 + Math.random() * 2, size: 4 * big, size1: 11 * big, color: SMOKE[i % 3], alpha: 0.45, drag: 1.2 });
      }
      // обломки земли
      for (let i = 0; i < 18 * big; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 6 + Math.random() * 12;
        this.smoke.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * sp, vy: 10 + Math.random() * 14, vz: Math.sin(a) * sp, life: 1.4, size: 0.9, color: C(0x5a4630), gravity: 30 });
      }
      // след на земле теперь — настоящая воронка (world.applyCrater), декаль не нужна
      const fb = new THREE.Mesh(this.shellGeo, new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      fb.position.set(x, y + 1, z);
      this.scene.add(fb);
      this.fireballs.push({ m: fb, t: 0, R });
      this.flash(x, y, z, 600 * big);
    }
    // ударная волна
    const ring = new THREE.Mesh(this.markerGeo, new THREE.MeshBasicMaterial({ color: water ? 0xffffff : 0xffd9a0, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    ring.position.set(x, Math.max(y, 0) + 0.3, z);
    this.scene.add(ring);
    this.rings.push({ m: ring, t: 0, R: R * 1.3 });

    const d = camPos.distanceTo(new THREE.Vector3(x, y, z));
    this.shake = Math.max(this.shake, Math.min(1.4, (R * 3) / Math.max(d, 8)));
  }

  splash(x, z, big = 1) {
    for (let i = 0; i < 70 * big; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random();
      const sp = 2 + r * 5;
      this.smoke.emit({ x: x + Math.cos(a) * r * 2, y: 0.3, z: z + Math.sin(a) * r * 2, vx: Math.cos(a) * sp, vy: 10 + Math.random() * 18 * Math.sqrt(big), vz: Math.sin(a) * sp, life: 1.6 + Math.random() * 0.6, size: 1.6 * big, size1: 3.5 * big, color: WATER, alpha: 0.85, gravity: 22 });
    }
  }

  smallSplash(x, z) {
    for (let i = 0; i < 25; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit({ x, y: 0.2, z, vx: Math.cos(a) * 3, vy: 5 + Math.random() * 6, vz: Math.sin(a) * 3, life: 1, size: 0.8, size1: 1.5, color: WATER, alpha: 0.85, gravity: 20 });
    }
  }

  pop(x, y, z, k = 1) {
    for (let i = 0; i < 25 * k; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (4 + Math.random() * 8) * k;
      this.fire.emit({ x, y, z, vx: Math.cos(a) * sp, vy: (Math.random() - 0.5) * 8, vz: Math.sin(a) * sp, life: 0.4, size: 2.5 * k, size1: 4 * k, color: FIRE[i % 3], drag: 2 });
    }
    this.flash(x, y, z, 300 * k, 0xffcc66);
  }

  /** Горящая зона напалма: пламя и дым на t секунд в круге радиуса r. */
  burnZone(x, y, z, r, t) {
    this.burns.push({ x, y, z, r, until: this.time + t });
  }

  updateBurns(dt) {
    this.burns = this.burns.filter((b) => this.time < b.until);
    for (const b of this.burns) {
      const left = b.until - this.time;
      const n = Math.ceil(b.r * b.r * 0.25 * dt * 10 * Math.min(1, left)); // гаснет в последнюю секунду
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * b.r;
        const px = b.x + Math.cos(a) * rr;
        const pz = b.z + Math.sin(a) * rr;
        const py = Math.max(heightAt(px, pz), 0) + 0.2;
        this.fire.emit({ x: px, y: py, z: pz, vx: 0, vy: 2 + Math.random() * 3, vz: 0, life: 0.5 + Math.random() * 0.5, size: 1.6, size1: 0.4, color: FIRE[i % 3] });
        if (i % 4 === 0) this.smoke.emit({ x: px, y: py + 1, z: pz, vy: 3, life: 2, size: 2, size1: 5, color: SMOKE[i % 3], alpha: 0.35 });
      }
      if (Math.random() < dt * 4) this.flash(b.x, b.y, b.z, 120, 0xff7722);
    }
  }

  muzzle(pos, dir) {
    for (let i = 0; i < 30; i++) {
      const s = 10 + Math.random() * 25;
      this.fire.emit({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * s + (Math.random() - 0.5) * 6, vy: dir.y * s + (Math.random() - 0.5) * 6, vz: dir.z * s + (Math.random() - 0.5) * 6, life: 0.25 + Math.random() * 0.2, size: 3, size1: 5, color: FIRE[i % 3], drag: 5 });
      this.smoke.emit({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * s * 0.4 + (Math.random() - 0.5) * 4, vy: dir.y * s * 0.4 + Math.random() * 3, vz: dir.z * s * 0.4 + (Math.random() - 0.5) * 4, life: 2 + Math.random(), size: 3, size1: 9, color: C(0xbbbbbb), alpha: 0.55, drag: 2 });
    }
    this.flash(pos.x, pos.y, pos.z, 400, 0xffcc77);
  }

  deathPuff(x, y, z, color) {
    const c = C(color);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit({ x, y: y + 1, z, vx: Math.cos(a) * 4, vy: Math.random() * 6, vz: Math.sin(a) * 4, life: 1.2, size: 1, size1: 0.2, color: i % 2 ? c : C(0xffffff), gravity: 6 });
    }
  }

  pickupBurst(x, y, z, kind) {
    const c = C(PICKUP_COLORS[kind]);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      this.fire.emit({ x, y: y + 1, z, vx: Math.cos(a) * 6, vy: 4 + Math.random() * 8, vz: Math.sin(a) * 6, life: 0.8, size: 1.4, size1: 0.3, color: c, gravity: 10 });
    }
  }

  decal(x, y, z, size) {
    const mesh = this.islandMeshes.find((m) => Math.hypot(m.position.x - x, m.position.z - z) < 110);
    if (!mesh || y < 0.05) return;
    const geo = new DecalGeometry(mesh, new THREE.Vector3(x, y, z), new THREE.Euler(-Math.PI / 2, 0, Math.random() * Math.PI * 2), new THREE.Vector3(size, size, 12));
    const d = new THREE.Mesh(geo, this.decalMat);
    d.receiveShadow = true;
    this.scene.add(d);
    this.decals.push(d);
    if (this.decals.length > 60) {
      const old = this.decals.shift();
      this.scene.remove(old);
      old.geometry.dispose();
    }
  }

  // ---------- снаряды ----------

  syncShells(shells, now, mySlot) {
    const seen = new Set();
    for (const s of shells) {
      seen.add(s.id);
      let m = this.shellMeshes.get(s.id);
      if (!m) {
        m = this.makeShell(s.k);
        this.scene.add(m);
        this.shellMeshes.set(s.id, m);
      }
      m.position.set(s.rx, s.ry, s.rz);
      if (s.k === 'homing') m.lookAt(s.rx + s.vx, s.ry + s.vy, s.rz + s.vz);
      // след
      if (Math.random() < 0.9) {
        const hot = s.k === 'homing' || s.k === 'mega' || s.k === 'napalm';
        this.smoke.emit({ x: s.rx, y: s.ry, z: s.rz, vx: 0, vy: 0.5, vz: 0, life: hot ? 1.6 : 0.9, size: hot ? 1.8 : 1.0, size1: hot ? 4 : 2.4, color: C(0xdddddd), alpha: 0.5 });
        if (hot) this.fire.emit({ x: s.rx, y: s.ry, z: s.rz, life: 0.25, size: 2.2, size1: 0.5, color: FIRE[1] });
      }
    }
    for (const [id, m] of this.shellMeshes) {
      if (!seen.has(id)) {
        this.scene.remove(m);
        this.shellMeshes.delete(id);
      }
    }
  }

  makeShell(kind) {
    const w = WEAPONS[kind] ?? WEAPONS.normal;
    if (kind === 'homing') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(this.rocketGeo, new THREE.MeshStandardMaterial({ color: 0xeeeeee, metalness: 0.4, roughness: 0.4 }));
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1, 10), new THREE.MeshStandardMaterial({ color: 0xff3030 }));
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 1.7;
      g.add(body, tip);
      return g;
    }
    if (this.A) {
      // ядро или бомба из Pirate Kit, подогнанные под размер снаряда
      const bomb = kind === 'mega' || kind === 'cluster' || kind === 'napalm' || kind === 'drill';
      const src = bomb ? this.A.bomb : this.A.ball;
      const g = src.scene.clone();
      g.scale.setScalar((2 * w.size) / Math.max(src.size.x, src.size.z));
      // подсветка цветом оружия, чтобы особые снаряды было видно издалека
      const glow = { mega: 0x881010, cluster: 0x884400, napalm: 0xaa4400, drill: 0x553311, sniper: 0x007788, bouncer: 0x880044, rapid: 0x335511 }[kind];
      if (glow) {
        g.traverse((o) => {
          if (o.isMesh) {
            o.material = o.material.clone();
            o.material.emissive = new THREE.Color(glow);
          }
        });
      }
      return g;
    }
    const mat = new THREE.MeshStandardMaterial({ color: w.color, metalness: 0.6, roughness: 0.35, emissive: kind === 'mega' ? 0x550000 : kind === 'cluster' || kind === 'bomblet' ? 0x552200 : 0x000000 });
    const m = new THREE.Mesh(this.shellGeo, mat);
    m.scale.setScalar(w.size);
    m.castShadow = true;
    return m;
  }

  // ---------- ящики с оружием ----------

  syncCrates(pickups, t) {
    const seen = new Set();
    for (const c of pickups) {
      seen.add(c.id);
      let g = this.crates.get(c.id);
      if (!g) {
        g = new THREE.Group();
        const col = PICKUP_COLORS[c.k];
        let box;
        if (this.A) {
          // сундук с сокровищами, светящийся цветом оружия
          const src = this.A.chest;
          box = new THREE.Group();
          const chest = src.scene.clone();
          chest.scale.setScalar(2.4 / src.size.x);
          chest.position.y = -src.box.getCenter(new THREE.Vector3()).y * chest.scale.y;
          chest.traverse((o) => {
            if (o.isMesh) {
              o.material = o.material.clone();
              o.material.emissive = new THREE.Color(col);
              o.material.emissiveIntensity = 0.12;
            }
          });
          box.add(chest);
        } else {
          box = new THREE.Mesh(this.crateGeo, new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.3 }));
          box.castShadow = true;
          box.add(new THREE.LineSegments(new THREE.EdgesGeometry(this.crateGeo), new THREE.LineBasicMaterial({ color: 0xffffff })));
        }
        const beam = new THREE.Mesh(this.beamGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        g.add(box, beam);
        g.userData.box = box;
        g.position.set(c.x, c.y, c.z);
        this.scene.add(g);
        this.crates.set(c.id, g);
      }
      const box = g.userData.box;
      box.position.y = 1.4 + Math.sin(t * 3 + c.id) * 0.3;
      box.rotation.y = t * 1.5;
      box.rotation.x = this.A ? 0 : 0.3;
      g.visible = c.t > 4 || Math.floor(t * 6) % 2 === 0; // мигает перед исчезновением
    }
    for (const [id, g] of this.crates) {
      if (!seen.has(id)) {
        this.scene.remove(g);
        this.crates.delete(id);
      }
    }
  }

  clearDynamic() {
    for (const id of [...this.shellMeshes.keys()]) {
      this.scene.remove(this.shellMeshes.get(id));
      this.shellMeshes.delete(id);
    }
    this.syncCrates([], 0);
    this.burns = [];
    for (const d of this.decals) {
      this.scene.remove(d);
      d.geometry.dispose();
    }
    this.decals = [];
  }

  update(dt) {
    this.time += dt;
    this.updateBurns(dt);
    this.fire.update(dt);
    this.smoke.update(dt);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    for (const s of this.lights) {
      s.t = Math.max(0, s.t - dt * 3);
      s.l.intensity = s.max * s.t * s.t;
    }
    this.fireballs = this.fireballs.filter((f) => {
      f.t += dt;
      const k = f.t / 0.45;
      if (k >= 1) {
        this.scene.remove(f.m);
        f.m.material.dispose();
        return false;
      }
      f.m.scale.setScalar(f.R * (0.3 + 0.7 * Math.sqrt(k)));
      f.m.material.opacity = 1 - k;
      return true;
    });
    this.rings = this.rings.filter((r) => {
      r.t += dt;
      const k = r.t / 0.6;
      if (k >= 1) {
        this.scene.remove(r.m);
        r.m.material.dispose();
        return false;
      }
      r.m.scale.setScalar(r.R * k);
      r.m.material.opacity = 1 - k;
      return true;
    });
  }
}
