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

/** Исходная (неразрушенная) высота рельефа острова i в локальных координатах. */
export function baseIslandHeight(i, lx, lz) {
  const p = PHASES[i];
  const r = Math.hypot(lx, lz) / coastRadius(i, Math.atan2(lz, lx));
  let h = CENTER_HEIGHT - smooth(0.8, 1.06, r) * 11; // плато 5 → дно -6
  const mask = smooth(0.1, 0.22, r) * (1 - smooth(0.62, 0.86, r));
  h += mask * (Math.sin(lx * 0.07 + p[0]) * Math.cos(lz * 0.06 + p[1]) * 3.5 + Math.sin((lx + lz) * 0.13 + p[2]) * 1.3 + 1.5);
  return h;
}

const SEABED = -6;
const R2 = (ISLAND_RADIUS * 1.3) ** 2;

// ---------- Разрушаемость: воронки ----------
// Для каждого острова — сетка смещений высоты, совпадающая с вершинами меша острова
// (PlaneGeometry(GRID_SIZE, GRID_SIZE, GRID_N, GRID_N), вершина k = iz * GRID_W + ix).
export const GRID_N = 300;
export const GRID_W = GRID_N + 1;
export const GRID_SIZE = ISLAND_RADIUS * 2.5;
export const GRID_CELL = GRID_SIZE / GRID_N;
// вокруг пушки земля неразрушаема: основание 5.5 м, место стрелка — 7 м, сесть можно с 9.5 м
export const PROTECT_R = 9.5;
const PROTECT_FADE = 2;

export function createCraterField() {
  return ISLANDS.map(() => new Float32Array(GRID_W * GRID_W));
}
// активное поле: у каждой комнаты на сервере своё, сервер переключает его перед симуляцией
let field = createCraterField();
export function setCraterField(f) {
  field = f;
}
export function getCraterField() {
  return field;
}

/** Смещение высоты от воронок (билинейная интерполяция по сетке). */
function craterDelta(i, lx, lz) {
  const gx = (lx + GRID_SIZE / 2) / GRID_CELL;
  const gz = (lz + GRID_SIZE / 2) / GRID_CELL;
  if (gx < 0 || gz < 0 || gx >= GRID_N || gz >= GRID_N) return 0;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const d = field[i];
  const k = iz * GRID_W + ix;
  const a = d[k], b = d[k + 1], c = d[k + GRID_W], e = d[k + GRID_W + 1];
  if (a === 0 && b === 0 && c === 0 && e === 0) return 0;
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + e * fx) * fz;
}

/** Высота рельефа острова i с учётом воронок. */
export function islandHeight(i, lx, lz) {
  return baseIslandHeight(i, lx, lz) + craterDelta(i, lx, lz);
}

/**
 * Выкапывает воронку от взрыва снаряда kind в точке (x, z) — одинаково на сервере и клиенте.
 * Возвращает затронутую область сетки { i, ix0, ix1, iz0, iz1 } или null.
 */
export function digCrater(x, z, kind) {
  const cr = WEAPONS[kind]?.crater;
  if (!cr) return null;
  const i = nearestIsland(x, z);
  const lx = x - ISLANDS[i].x;
  const lz = z - ISLANDS[i].z;
  if (Math.hypot(lx, lz) - cr.r > ISLAND_RADIUS * 1.15) return null; // открытое море
  const half = GRID_SIZE / 2;
  const ix0 = Math.max(0, Math.floor((lx - cr.r + half) / GRID_CELL));
  const ix1 = Math.min(GRID_N, Math.ceil((lx + cr.r + half) / GRID_CELL));
  const iz0 = Math.max(0, Math.floor((lz - cr.r + half) / GRID_CELL));
  const iz1 = Math.min(GRID_N, Math.ceil((lz + cr.r + half) / GRID_CELL));
  if (ix0 > ix1 || iz0 > iz1) return null;
  const d = field[i];
  let changed = false;
  for (let iz = iz0; iz <= iz1; iz++) {
    const vz = iz * GRID_CELL - half;
    for (let ix = ix0; ix <= ix1; ix++) {
      const vx = ix * GRID_CELL - half;
      const t = Math.hypot(vx - lx, vz - lz) / cr.r;
      if (t >= 1) continue;
      const protect = smooth(PROTECT_R, PROTECT_R + PROTECT_FADE, Math.hypot(vx, vz));
      if (protect <= 0) continue;
      const f = (1 - t * t) * (1 - t * t);
      const k = iz * GRID_W + ix;
      const floor = SEABED - baseIslandHeight(i, vx, vz); // глубже дна не копаем
      const nd = Math.max(floor, d[k] - cr.depth * f * protect);
      if (nd < d[k]) {
        d[k] = nd;
        changed = true;
      }
    }
  }
  return changed ? { i, ix0, ix1, iz0, iz1 } : null;
}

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
  while (palms.length < 80 && tries++ < 2500) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.12 + rand() * 0.8);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = baseIslandHeight(i, lx, lz);
    const x = ISLANDS[i].x + lx;
    const z = ISLANDS[i].z + lz;
    if (h < 0.6 || !free(x, z, 0.6)) continue;
    palms.push({ x, y: h, z, scale: 0.8 + rand() * 0.6, rot: rand() * Math.PI * 2 });
    colliders.push({ x, z, r: 0.6 });
  }
  tries = 0;
  while (rocks.length < 50 && tries++ < 2500) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.14 + rand() * 0.76);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = baseIslandHeight(i, lx, lz);
    const x = ISLANDS[i].x + lx;
    const z = ISLANDS[i].z + lz;
    const s = 1.2 + rand() * 2.2;
    if (h < 0 || !free(x, z, s)) continue;
    rocks.push({ x, y: h, z, scale: s, rot: rand() * Math.PI * 2, seed: Math.floor(rand() * 1e6) });
    colliders.push({ x, z, r: s * 0.95 });
  }
  for (let k = 0; k < 160; k++) {
    const a = rand() * Math.PI * 2;
    const r = ISLAND_RADIUS * (0.12 + rand() * 0.78);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r;
    const h = baseIslandHeight(i, lx, lz);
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
export function trajectory(pos, vel, kind, dt = 1 / 30, maxT = 20, collect = true) {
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
  const minDeg = (CANNON.pitchMin * 180) / Math.PI;
  const maxDeg = (CANNON.pitchMax * 180) / Math.PI;
  const pitches = (preferHigh ? [55, 62, 48, 68, 40, 32, 72] : [42, 35, 50, 31, 58, 65, 72]).filter((d) => d >= minDeg && d <= maxDeg);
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
