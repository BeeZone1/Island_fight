// Персонаж (блочная фигурка) и локальное управление движением.
import * as THREE from 'three';
import { PLAYER, ISLANDS, CANNON } from '/shared/config.js';
import { heightAt, seatPos } from '/shared/terrain.js';

export const ANIM = { idle: 0, run: 1, air: 2, gun: 3 };

export class Character {
  constructor(color, name) {
    this.group = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.8 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2c3e50, roughness: 0.8 });
    const black = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const sh = (m) => ((m.castShadow = true), m);

    this.body = new THREE.Group();
    this.group.add(this.body);
    const torso = sh(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.95, 0.5), shirt));
    torso.position.y = 1.2;
    this.body.add(torso);
    const head = sh(new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), skin));
    head.position.y = 2.0;
    this.body.add(head);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.16, 0.66), shirt);
    band.position.y = 2.18;
    this.body.add(band);
    for (const x of [-0.14, 0.14]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.02), black);
      eye.position.set(x, 2.03, 0.32);
      this.body.add(eye);
    }
    const limb = (w, h, mat, x, y) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      const m = sh(new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat));
      m.position.y = -h / 2;
      pivot.add(m);
      this.body.add(pivot);
      return pivot;
    };
    this.legL = limb(0.36, 0.72, pants, -0.22, 0.73);
    this.legR = limb(0.36, 0.72, pants, 0.22, 0.73);
    this.armL = limb(0.26, 0.8, shirt, -0.6, 1.62);
    this.armR = limb(0.26, 0.8, shirt, 0.6, 1.62);
    this.phase = 0;

    if (name) {
      this.tag = makeNameTag(name, color);
      this.tag.position.y = 3.0;
      this.group.add(this.tag);
    }
  }

  animate(anim, dt, speed = 1) {
    if (anim === ANIM.run) this.phase += dt * 11 * speed;
    else this.phase *= Math.pow(0.001, dt);
    const s = Math.sin(this.phase);
    const amp = anim === ANIM.run ? 0.9 : 0;
    this.legL.rotation.x = s * amp;
    this.legR.rotation.x = -s * amp;
    this.armL.rotation.x = -s * amp * 0.8;
    this.armR.rotation.x = s * amp * 0.8;
    this.body.position.y = anim === ANIM.run ? Math.abs(Math.cos(this.phase)) * 0.12 : 0;
    if (anim === ANIM.air) {
      this.armL.rotation.x = this.armR.rotation.x = -2.6;
      this.legL.rotation.x = 0.5;
      this.legR.rotation.x = -0.3;
    }
    if (anim === ANIM.gun) {
      this.armL.rotation.x = this.armR.rotation.x = -1.3;
    }
  }

  setBlink(on, t) {
    this.group.visible = on ? Math.floor(t * 10) % 2 === 0 : true;
  }
}

function makeNameTag(name, color) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 30px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,0.5)';
  const w = Math.min(250, g.measureText(name).width + 24);
  g.fillRect(128 - w / 2, 10, w, 44);
  g.fillStyle = '#' + new THREE.Color(color).getHexString();
  g.fillText(name, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(4, 1, 1);
  s.renderOrder = 10;
  return s;
}

/** Физика локального игрока — клиент сам считает движение, сервер только проверяет границы. */
export class LocalPlayer {
  constructor(slot, colliders) {
    this.slot = slot;
    this.colliders = colliders;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.ry = 0;
    this.onGround = false;
    this.anim = ANIM.idle;
    this.falling = 0; // > 0 — ждём телепорта после падения в воду
  }

  teleport(x, y, z) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.falling = 0;
  }

  knock(kx, ky, kz) {
    this.vel.x += kx;
    this.vel.z += kz;
    this.vel.y = Math.max(this.vel.y, ky);
    this.onGround = false;
    this.stun = 0.35;
  }

  /** @returns {'fell'|null} */
  update(dt, input, camYaw, mounted, cannonYaw) {
    if (mounted) {
      const s = seatPos(this.slot, cannonYaw);
      this.pos.set(s.x, s.y, s.z);
      this.vel.set(0, 0, 0);
      this.ry = cannonYaw;
      this.anim = ANIM.gun;
      return null;
    }
    if (this.falling > 0) {
      this.falling -= dt;
      this.vel.x *= 0.9;
      this.vel.z *= 0.9;
      this.pos.y = Math.max(this.pos.y - dt * 3, -3);
      return null;
    }
    this.stun = Math.max(0, (this.stun ?? 0) - dt);
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
    let wx = 0, wz = 0;
    if (input.f) { wx += fx; wz += fz; }
    if (input.b) { wx -= fx; wz -= fz; }
    if (input.r) { wx += rx; wz += rz; }
    if (input.l) { wx -= rx; wz -= rz; }
    const wl = Math.hypot(wx, wz);
    const ground = heightAt(this.pos.x, this.pos.z);
    const inWater = ground < -0.3;
    let speed = input.sprint ? PLAYER.sprint : PLAYER.speed;
    if (inWater) speed *= 0.5;
    const tx = wl ? (wx / wl) * speed : 0;
    const tz = wl ? (wz / wl) * speed : 0;
    const accel = this.stun > 0 ? 0.5 : this.onGround ? 14 : 3;
    const k = 1 - Math.exp(-accel * dt);
    this.vel.x += (tx - this.vel.x) * k;
    this.vel.z += (tz - this.vel.z) * k;
    if (input.jump && this.onGround) {
      this.vel.y = PLAYER.jump;
      this.onGround = false;
    }
    this.vel.y -= PLAYER.gravity * dt;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;

    // препятствия
    for (const c of this.colliders) {
      const dx = this.pos.x - c.x;
      const dz = this.pos.z - c.z;
      const d = Math.hypot(dx, dz);
      const min = c.r + 0.45;
      if (d < min && d > 1e-4) {
        this.pos.x = c.x + (dx / d) * min;
        this.pos.z = c.z + (dz / d) * min;
      }
    }

    const h = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= h) {
      this.pos.y = h;
      if (this.vel.y < 0) this.vel.y = 0;
      this.onGround = true;
    } else if (this.pos.y > h + 0.3) {
      this.onGround = false;
    } else if (this.vel.y <= 0) {
      // прилипание к земле на спусках
      this.pos.y = h;
      this.vel.y = 0;
      this.onGround = true;
    }

    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 0.5 && wl) this.ry = lerpAngle(this.ry, Math.atan2(this.vel.x, this.vel.z), 1 - Math.exp(-12 * dt));
    this.anim = !this.onGround ? ANIM.air : hs > 1 ? ANIM.run : ANIM.idle;

    if (h < PLAYER.deepWater && this.pos.y < 0.2) {
      this.falling = 2;
      return 'fell';
    }
    return null;
  }

  distToCannon() {
    const I = ISLANDS[this.slot];
    return Math.hypot(this.pos.x - I.x, this.pos.z - I.z);
  }

  canMount() {
    return this.distToCannon() < CANNON.mountDist;
  }
}

export function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
