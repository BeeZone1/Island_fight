// Детерминированный рельеф, декорации и баллистика — одинаковые на сервере и клиенте.
import { ISLANDS, ISLAND_RADIUS, CANNON, GRAVITY, WEAPONS, CENTER_HEIGHT } from './config.js';

export function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PHASES = [
  [0.3, 1.7, 2.9],
  [4.1, 0.6, 5.3],
  [2.2, 3.8, 1.1],
];

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Радиус берега острова в направлении ang (неровная береговая линия). */
export function coastRadius(i, ang) {
  const p = PHASES[i];
  return ISLAND_RADIUS * (1 + 0.07 * Math.sin(ang * 3 + p[0]) + 0.04 * Math.sin(ang * 5 + p[1]) + 0.03 * Math.sin(ang * 9 + p[2]));
}

/** Высота рельефа острова i в локальных координатах (относительно центра острова). */
export function islandHeight(i, lx, lz) {
  const p = PHASES[i];
  const r = Math.hypot(lx, lz) / coastRadius(i, Math.atan2(lz, lx));
  let h = CENTER_HEIGHT - smooth(0.72, 1.08, r) * 11; // плато 5 → дно -6
  const mask = smooth(0.16, 0.3, r) * (1 - smooth(0.55, 0.8, r));
  h += mask * (Math.sin(lx * 0.07 + p[0]) * Math.cos(lz * 0.06 + p[1]) * 3.5 + Math.sin((lx + lz) * 0.13 + p[2]) * 1.3 + 1.5);
  return h;
}

const SEABED = -6;
const R2 = (ISLAND_RADIUS * 1.3) ** 2;

/** Высота рельефа в мировых координатах (уровень моря = 0). */
export function heightAt(x, z) {
  let best = SEABED;
  for (let i = 0; i < ISLANDS.length; i++) {
    const dx = x - ISLANDS[i].x;
    const dz = z - ISLANDS[i].z;
    if (dx * dx + dz * dz < R2) best = Math.max(best, islandHeight(i, dx, dz));
  }
  return best;
}

export function nearestIsland(x, z) {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < ISLANDS.length; i++) {
    const d = (x - ISLANDS[i].x) ** 2 + (z - ISLANDS[i].z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Случайная точка на суше острова i (в мировых координатах). */
export function randomLandPoint(i, rand = Math.random, rMin = 0.25, rMax = 0.7) {
  for (let k = 0; k < 50; k++) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (rMin + rand() * (rMax - rMin));
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = islandHeight(i, lx, lz);
    if (h > 1) return { x: ISLANDS[i].x + lx, y: h, z: ISLANDS[i].z + lz };
  }
  return { x: ISLANDS[i].x + 20, y: islandHeight(i, 20, 0), z: ISLANDS[i].z };
}

/** Пальмы, камни, кусты острова. Коллизии нужны клиенту для движения персонажа. */
export function islandDecor(i) {
  const rand = rng(1000 + i * 77);
  const palms = [];
  const rocks = [];
  const bushes = [];
  const colliders = [];
  const free = (x, z, r) => colliders.every((c) => (c.x - x) ** 2 + (c.z - z) ** 2 > (c.r + r + 1.5) ** 2);
  let tries = 0;
  while (palms.length < 30 && tries++ < 600) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.2 + rand() * 0.68);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = islandHeight(i, lx, lz);
    const x = ISLANDS[i].x + lx;
    const z = ISLANDS[i].z + lz;
    if (h < 0.6 || !free(x, z, 0.6)) continue;
    palms.push({ x, y: h, z, scale: 0.8 + rand() * 0.6, rot: rand() * Math.PI * 2 });
    colliders.push({ x, z, r: 0.6 });
  }
  tries = 0;
  while (rocks.length < 16 && tries++ < 600) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.22 + rand() * 0.66);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = islandHeight(i, lx, lz);
    const x = ISLANDS[i].x + lx;
    const z = ISLANDS[i].z + lz;
    const s = 1.2 + rand() * 2.2;
    if (h < 0 || !free(x, z, s)) continue;
    rocks.push({ x, y: h, z, scale: s, rot: rand() * Math.PI * 2, seed: Math.floor(rand() * 1e6) });
    colliders.push({ x, z, r: s * 0.95 });
  }
  for (let k = 0; k < 40; k++) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.2 + rand() * 0.65);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = islandHeight(i, lx, lz);
    if (h < 1.5) continue;
    bushes.push({ x: ISLANDS[i].x + lx, y: h, z: ISLANDS[i].z + lz, scale: 0.6 + rand() * 0.9 });
  }
  // основание пушки
  colliders.push({ x: ISLANDS[i].x, z: ISLANDS[i].z, r: CANNON.baseRadius });
  return { palms, rocks, bushes, colliders };
}

// ---------- Пушка и баллистика ----------

export function aimDir(yaw, pitch) {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
}

export function muzzlePos(island, yaw, pitch) {
  const d = aimDir(yaw, pitch);
  const I = ISLANDS[island];
  return { x: I.x + d.x * CANNON.barrelLen, y: CANNON.pivotY + d.y * CANNON.barrelLen, z: I.z + d.z * CANNON.barrelLen };
}

export function seatPos(island, yaw) {
  const I = ISLANDS[island];
  const x = I.x - Math.sin(yaw) * CANNON.seatDist;
  const z = I.z - Math.cos(yaw) * CANNON.seatDist;
  return { x, y: heightAt(x, z), z };
}

export function powerToSpeed(power) {
  return CANNON.vmin + Math.min(1, Math.max(0, power)) * (CANNON.vmax - CANNON.vmin);
}

export function launch(island, yaw, pitch, power, kind) {
  const w = WEAPONS[kind];
  const d = aimDir(yaw, pitch);
  const v = powerToSpeed(power) * w.speedMul;
  return { pos: muzzlePos(island, yaw, pitch), vel: { x: d.x * v, y: d.y * v, z: d.z * v } };
}

export function shellGravity(kind) {
  return GRAVITY * WEAPONS[kind].gravMul;
}

/**
 * Траектория без наведения: массив точек до попадания в землю/воду.
 * Возвращает { points, impact:{x,y,z,t,water} }.
 */
export function trajectory(pos, vel, kind, dt = 1 / 30, maxT = 14, collect = true) {
  const g = shellGravity(kind);
  let x = pos.x, y = pos.y, z = pos.z, vx = vel.x, vy = vel.y, vz = vel.z;
  const points = collect ? [{ x, y, z }] : null;
  let t = 0;
  while (t < maxT) {
    vy -= g * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    t += dt;
    if (collect) points.push({ x, y, z });
    const h = heightAt(x, z);
    const ground = Math.max(h, 0);
    if (y <= ground) return { points, impact: { x, y: ground, z, t, water: h < 0 } };
  }
  return { points, impact: { x, y, z, t, water: true } };
}

/**
 * Решение задачи наводки: какие yaw/pitch/power нужны, чтобы попасть в точку.
 * Перебирает несколько углов возвышения; учитывает тип снаряда.
 */
export function solveAim(island, target, kind = 'normal', preferHigh = false) {
  const I = ISLANDS[island];
  const w = WEAPONS[kind];
  const g = shellGravity(kind);
  const yaw = Math.atan2(target.x - I.x, target.z - I.z);
  const pitches = preferHigh ? [55, 62, 48, 68, 40, 32, 25, 18] : [42, 35, 50, 28, 58, 20, 65, 12];
  for (const deg of pitches) {
    const th = (deg * Math.PI) / 180;
    const m = muzzlePos(island, yaw, th);
    const d = Math.hypot(target.x - m.x, target.z - m.z);
    const dy = target.y - m.y;
    const c = Math.cos(th);
    const denom = 2 * c * c * (d * Math.tan(th) - dy);
    if (denom <= 0) continue;
    const v = Math.sqrt((g * d * d) / denom);
    const power = (v / w.speedMul - CANNON.vmin) / (CANNON.vmax - CANNON.vmin);
    if (power >= 0 && power <= 1) return { yaw, pitch: th, power, t: d / (v * c) };
  }
  return null;
}

export function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
