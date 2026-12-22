// Авторитетная симуляция матча: снаряды, взрывы, урон по игрокам, пикапы, респаун, победа.
import { ISLANDS, ISLAND_RADIUS, PLAYER, CANNON, WEAPONS, PICKUP, PICKUP_TYPES, FALL_DAMAGE } from '../shared/config.js';
import { heightAt, launch, shellGravity, trajectory, randomLandPoint, seatPos, createCraterField, setCraterField, digCrater } from '../shared/terrain.js';
import { BotBrain } from './bot.js';

const r2 = (v) => Math.round(v * 100) / 100;

export class Game {
  /** @param {({name:string,isBot:boolean}|null)[]} slots длины 3; null — пустой остров (игра вдвоём) */
  constructor(slots) {
    this.time = 0;
    this.shells = [];
    this.pickups = [];
    this.events = [];
    this.nextId = 1;
    this.over = false;
    this.winner = null;
    this.nextPickupAt = PICKUP.firstAt;
    this.burns = []; // горящие зоны напалма
    // своё поле воронок у каждого матча; активируется перед любой работой с рельефом
    this.craters = createCraterField();
    this.use();
    this.players = slots.map((s, i) => {
      const sp = randomLandPoint(i, Math.random, 0.12, 0.4);
      const empty = !s;
      return {
        slot: i,
        empty, // пустой остров: игрока нет, сразу «выбыл» — все циклы его пропускают
        name: s?.name ?? '',
        isBot: !!s?.isBot,
        connected: true,
        x: sp.x, y: sp.y, z: sp.z, ry: 0, anim: 0,
        vx: 0, vz: 0,
        hp: empty ? 0 : PLAYER.hp,
        lives: empty ? 0 : PLAYER.lives,
        dead: empty,
        out: empty,
        respawnAt: 0,
        invulnUntil: 0,
        mounted: false,
        yaw: Math.atan2(-ISLANDS[i].x, -ISLANDS[i].z), // пушка смотрит в центр карты
        pitch: 0.6,
        reloadUntil: 0,
        weapon: null,
        lastAttacker: null,
        lastAttackTime: -99,
        stats: { kills: 0, deaths: 0, shots: 0, hits: 0, damage: 0 },
      };
    });
    this.bots = this.players.filter((p) => p.isBot).map((p) => new BotBrain(this, p));
  }

  use() {
    setCraterField(this.craters);
  }

  spawnInfo() {
    return this.players.map((p) => ({ s: p.slot, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch }));
  }

  // ---------- Ввод от клиентов ----------

  onPos(slot, m) {
    this.use();
    const p = this.players[slot];
    if (!p || p.dead || p.out || p.mounted) return;
    if (![m.x, m.y, m.z].every(Number.isFinite)) return;
    const I = ISLANDS[slot];
    let dx = m.x - I.x;
    let dz = m.z - I.z;
    const d = Math.hypot(dx, dz);
    const maxR = ISLAND_RADIUS * 1.2;
    if (d > maxR) {
      dx *= maxR / d;
      dz *= maxR / d;
    }
    const nx = I.x + dx;
    const nz = I.z + dz;
    // скорость для упреждения у ботов (сглаженная)
    const dt = Math.max(0.03, this.time - (p.lastPosT ?? 0));
    if (dt < 1) {
      p.vx = p.vx * 0.6 + ((nx - p.x) / dt) * 0.4;
      p.vz = p.vz * 0.6 + ((nz - p.z) / dt) * 0.4;
    }
    p.lastPosT = this.time;
    p.x = nx;
    p.z = nz;
    p.y = Math.max(heightAt(nx, nz) - 0.5, Math.min(m.y, 60));
    p.ry = Number.isFinite(m.ry) ? m.ry : 0;
    p.anim = m.a | 0;
  }

  onMount(slot, on) {
    const p = this.players[slot];
    if (!p || p.dead || p.out) return;
    if (on) {
      const I = ISLANDS[slot];
      if (Math.hypot(p.x - I.x, p.z - I.z) > CANNON.mountDist + 1.5) return;
      p.mounted = true;
      this.placeAtSeat(p);
    } else if (p.mounted) {
      p.mounted = false;
    }
  }

  onAim(slot, yaw, pitch) {
    const p = this.players[slot];
    if (!p || !p.mounted || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    p.yaw = yaw;
    p.pitch = Math.min(CANNON.pitchMax, Math.max(CANNON.pitchMin, pitch));
    this.placeAtSeat(p);
  }

  onFire(slot, m) {
    const p = this.players[slot];
    if (!p || p.dead || p.out || !p.mounted || this.over) return false;
    if (this.time < p.reloadUntil) return false;
    if (Number.isFinite(m.yaw) && Number.isFinite(m.pitch)) this.onAim(slot, m.yaw, m.pitch);
    const power = Math.min(1, Math.max(0, Number(m.power) || 0));
    const kind = p.weapon ? p.weapon.type : 'normal';
    const w = WEAPONS[kind];
    if (kind === 'triple') {
      for (const off of [-w.spread, 0, w.spread]) this.addShell(p, launch(slot, p.yaw + off, p.pitch, power, kind), kind);
    } else {
      this.addShell(p, launch(slot, p.yaw, p.pitch, power, kind), kind);
    }
    p.reloadUntil = this.time + (w.reload ?? CANNON.reload);
    p.stats.shots++;
    if (p.weapon) {
      p.weapon.shots--;
      if (p.weapon.shots <= 0) p.weapon = null;
    }
    this.events.push({ e: 'fire', s: slot, k: kind, p: r2(power) });
    return true;
  }

  onFell(slot) {
    this.use();
    const p = this.players[slot];
    if (!p || p.dead || p.out) return;
    const killer = this.time - p.lastAttackTime < 6 ? p.lastAttacker : null;
    this.events.push({ e: 'splashP', x: r2(p.x), z: r2(p.z) });
    if (this.time >= p.invulnUntil) this.damage(p, FALL_DAMAGE, killer, 'water');
    if (!p.dead) {
      const sp = randomLandPoint(slot, Math.random, 0.12, 0.35);
      Object.assign(p, { x: sp.x, y: sp.y, z: sp.z, vx: 0, vz: 0 });
      this.events.push({ e: 'tp', s: slot, x: r2(sp.x), y: r2(sp.y), z: r2(sp.z) });
    }
  }

  disconnect(slot) {
    const p = this.players[slot];
    if (!p || p.out) return;
    p.connected = false;
    p.out = true;
    p.dead = true;
    p.mounted = false;
    p.lives = 0;
    this.events.push({ e: 'left', s: slot });
  }

  // ---------- Симуляция ----------

  placeAtSeat(p) {
    const s = seatPos(p.slot, p.yaw);
    p.x = s.x;
    p.y = s.y;
    p.z = s.z;
    p.ry = p.yaw;
    p.vx = 0;
    p.vz = 0;
  }

  addShell(owner, { pos, vel }, kind, extra = {}) {
    this.shells.push({ id: this.nextId++, owner: owner.slot, kind, x: pos.x, y: pos.y, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z, t: 0, ...extra });
  }

  update(dt) {
    if (this.over) return;
    this.use();
    this.time += dt;
    for (const b of this.bots) b.update(dt);
    // бот, оказавшийся в глубокой воде (например, под ним вырыли воронку), «тонет» как и человек
    for (const b of this.bots) {
      const p = b.p;
      if (!p.dead && !p.out && !p.mounted && heightAt(p.x, p.z) < PLAYER.deepWater) this.onFell(p.slot);
    }

    for (const p of this.players) {
      if (p.dead && !p.out && this.time >= p.respawnAt) this.respawn(p);
      if (p.weapon && this.time >= p.weapon.until) p.weapon = null;
    }

    const sub = 2;
    for (let k = 0; k < sub; k++) this.stepShells(dt / sub);
    this.updateBurns(dt);
    this.updatePickups();
    this.checkOver();
  }

  stepShells(dt) {
    const alive = [];
    for (const s of this.shells) {
      s.t += dt;
      if (s.kind === 'homing') this.steerHoming(s, dt);
      s.vy -= shellGravity(s.kind) * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      if (s.kind === 'cluster' && s.vy < 0 && s.t > 0.8) {
        const h = Math.max(heightAt(s.x, s.z), 0);
        if (s.y - h < 38) {
          this.splitCluster(s);
          continue;
        }
      }

      // прямое попадание по игроку
      let direct = false;
      for (const p of this.players) {
        if (p.dead || p.out || (p.slot === s.owner && s.t < 1.5)) continue;
        const dx = s.x - p.x, dy = s.y - (p.y + PLAYER.hitHeight), dz = s.z - p.z;
        if (dx * dx + dy * dy + dz * dz < (PLAYER.hitRadius + WEAPONS[s.kind].size) ** 2) {
          direct = true;
          break;
        }
      }
      // столкновения с пушкой намеренно нет: ядра пролетают сквозь неё, укрыться за ней нельзя
      const h = heightAt(s.x, s.z);
      const ground = Math.max(h, 0);
      if (!direct && s.y <= ground && h >= 0 && (s.bounces ?? 0) < (WEAPONS[s.kind].bounces ?? 0)) {
        // попрыгунчик: отражаемся от земли с потерей скорости
        s.bounces = (s.bounces ?? 0) + 1;
        s.y = ground + 0.05;
        // короткие прыжки: ~45 м после первого касания, ~8 м после второго — мяч остаётся на острове
        s.vy = Math.abs(s.vy) * 0.35;
        s.vx *= 0.5;
        s.vz *= 0.5;
        this.events.push({ e: 'bounce', x: r2(s.x), y: r2(ground), z: r2(s.z) });
        alive.push(s);
        continue;
      }
      if (direct || s.y <= ground) {
        this.explode(s, s.x, Math.max(s.y, ground), s.z, !direct && h < 0);
        continue;
      }
      if (s.t > 30 || Math.abs(s.x) > 1500 || Math.abs(s.z) > 1500) continue;
      alive.push(s);
    }
    this.shells = alive;
  }

  steerHoming(s, dt) {
    if (s.t < 0.7) return;
    if (s.lockedPred) return; // в конце полёта наведение отключается — можно увернуться
    // цель — ближайший живой враг к точке падения
    const pred = s.pred ?? trajectory(s, { x: s.vx, y: s.vy, z: s.vz }, s.kind, 1 / 15, 20, false).impact;
    if (pred.t < 0.9) {
      s.lockedPred = true;
      return;
    }
    let target = null;
    let bd = Infinity;
    for (const p of this.players) {
      if (p.dead || p.out || p.slot === s.owner) continue;
      const d = (p.x - pred.x) ** 2 + (p.z - pred.z) ** 2;
      if (d < bd) {
        bd = d;
        target = p;
      }
    }
    if (!target) return;
    const tx = target.x - s.x;
    const tz = target.z - s.z;
    const hd = Math.hypot(tx, tz);
    const hs = Math.max(20, Math.hypot(s.vx, s.vz));
    const T = Math.max(0.5, hd / hs);
    const g = shellGravity(s.kind);
    const desired = { x: (tx / hd) * hs, y: (target.y + 0.5 - s.y + 0.5 * g * T * T) / T, z: (tz / hd) * hs };
    const k = Math.min(1, 1.3 * dt);
    s.vx += (desired.x - s.vx) * k;
    s.vy += (desired.y - s.vy) * k;
    s.vz += (desired.z - s.vz) * k;
  }

  splitCluster(s) {
    const owner = this.players[s.owner];
    const n = WEAPONS.cluster.bomblets;
    this.events.push({ e: 'split', x: r2(s.x), y: r2(s.y), z: r2(s.z) });
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const sp = 4 + Math.random() * 5;
      this.addShell(owner, { pos: { x: s.x, y: s.y, z: s.z }, vel: { x: s.vx + Math.cos(a) * sp, y: s.vy + Math.random() * 4, z: s.vz + Math.sin(a) * sp } }, 'bomblet');
    }
  }

  explode(s, x, y, z, water) {
    const w = WEAPONS[s.kind];
    // координаты округляем так же, как в событии, — клиенты выкопают ровно такую же воронку
    const cx = r2(x), cz = r2(z);
    this.events.push({ e: 'boom', x: cx, y: r2(y), z: cz, k: s.kind, w: water ? 1 : 0, o: s.owner });
    if (digCrater(cx, cz, s.kind)) this.settlePickups(cx, cz, (w.crater?.r ?? 0) + 1);
    if (w.burn && !water) {
      const by = Math.max(heightAt(cx, cz), 0);
      this.burns.push({ x: cx, y: by, z: cz, r: w.burn.r, dps: w.burn.dps, until: this.time + w.burn.t, owner: s.owner, kind: s.kind });
      this.events.push({ e: 'burn', x: cx, y: r2(by), z: cz, r: w.burn.r, t: w.burn.t });
    }
    const owner = this.players[s.owner];
    for (const p of this.players) {
      if (p.dead || p.out) continue;
      const cx = p.x, cy = p.y + PLAYER.hitHeight, cz = p.z;
      const d = Math.hypot(cx - x, cy - y, cz - z);
      if (d >= w.radius) continue;
      const f = 1 - d / w.radius;
      const dmg = Math.round(w.damage * (0.3 + 0.7 * f));
      const hd = Math.hypot(cx - x, cz - z) || 1;
      const kb = 6 + 16 * f;
      const ev = { e: 'hit', s: p.slot, d: 0, by: s.owner, kx: r2(((cx - x) / hd) * kb), ky: r2(5 + 7 * f), kz: r2(((cz - z) / hd) * kb) };
      if (this.time < p.invulnUntil) {
        this.events.push(ev);
        continue;
      }
      ev.d = dmg;
      this.events.push(ev);
      if (owner && owner.slot !== p.slot) {
        owner.stats.hits++;
        owner.stats.damage += Math.min(dmg, p.hp);
      }
      this.damage(p, dmg, s.owner, s.kind);
    }
  }

  /** Горящие зоны напалма: урон в секунду всем живым внутри (дробный урон копится). */
  updateBurns(dt) {
    this.burns = this.burns.filter((b) => this.time < b.until);
    for (const b of this.burns) {
      for (const p of this.players) {
        if (p.dead || p.out || this.time < p.invulnUntil) continue;
        if (Math.hypot(p.x - b.x, p.z - b.z) > b.r || Math.abs(p.y - b.y) > 4) continue;
        p.burnAcc = (p.burnAcc ?? 0) + b.dps * dt;
        if (p.burnAcc < 1) continue;
        const dmg = Math.floor(p.burnAcc);
        p.burnAcc -= dmg;
        const owner = this.players[b.owner];
        if (owner && owner.slot !== p.slot) owner.stats.damage += Math.min(dmg, p.hp);
        this.events.push({ e: 'hit', s: p.slot, d: dmg, by: b.owner, kx: 0, ky: 0, kz: 0, burn: 1 });
        this.damage(p, dmg, b.owner, b.kind);
      }
    }
  }

  /** Ящики над воронкой опускаются на новую землю, а попавшие в воду — тонут. */
  settlePickups(x, z, r) {
    this.pickups = this.pickups.filter((c) => {
      if (Math.hypot(c.x - x, c.z - z) > r) return true;
      const h = heightAt(c.x, c.z);
      if (h < 0.2) return false;
      c.y = Math.min(c.y, h);
      return true;
    });
  }

  damage(p, dmg, by, cause) {
    if (p.dead || p.out) return;
    if (by != null && by !== p.slot) {
      p.lastAttacker = by;
      p.lastAttackTime = this.time;
    }
    p.hp = Math.max(0, p.hp - dmg);
    if (p.hp <= 0) this.kill(p, by, cause);
  }

  kill(p, by, cause) {
    p.dead = true;
    p.mounted = false;
    p.lives--;
    p.stats.deaths++;
    p.weapon = null;
    const killer = by != null && by !== p.slot ? this.players[by] : null;
    if (killer) killer.stats.kills++;
    if (p.lives <= 0) p.out = true;
    else p.respawnAt = this.time + PLAYER.respawnTime;
    this.events.push({ e: 'kill', v: p.slot, k: killer ? killer.slot : -1, c: cause, out: p.out ? 1 : 0 });
  }

  respawn(p) {
    const sp = randomLandPoint(p.slot, Math.random, 0.12, 0.45);
    Object.assign(p, { x: sp.x, y: sp.y, z: sp.z, vx: 0, vz: 0, hp: PLAYER.hp, dead: false, mounted: false, invulnUntil: this.time + PLAYER.invuln });
    this.events.push({ e: 'respawn', s: p.slot, x: r2(sp.x), y: r2(sp.y), z: r2(sp.z) });
  }

  updatePickups() {
    if (this.time >= this.nextPickupAt) {
      const [a, b] = PICKUP.interval;
      this.nextPickupAt = this.time + a + Math.random() * (b - a);
      for (const p of this.players) {
        if (p.out || this.pickups.some((c) => c.island === p.slot)) continue;
        const sp = randomLandPoint(p.slot, Math.random, 0.15, 0.7);
        const kind = PICKUP_TYPES[Math.floor(Math.random() * PICKUP_TYPES.length)];
        this.pickups.push({ id: this.nextId++, island: p.slot, kind, x: sp.x, y: sp.y, z: sp.z, until: this.time + PICKUP.lifetime });
        this.events.push({ e: 'crate', s: p.slot, k: kind });
      }
    }
    this.pickups = this.pickups.filter((c) => {
      if (this.time >= c.until) return false;
      for (const p of this.players) {
        if (p.dead || p.out) continue;
        if (Math.hypot(p.x - c.x, p.z - c.z) < PICKUP.radius && Math.abs(p.y - c.y) < 3.5) {
          p.weapon = { type: c.kind, shots: WEAPONS[c.kind].shots ?? PICKUP.shots, until: this.time + PICKUP.duration };
          this.events.push({ e: 'pickup', s: p.slot, k: c.kind });
          return false;
        }
      }
      return true;
    });
  }

  checkOver() {
    const left = this.players.filter((p) => !p.out);
    if (left.length <= 1) {
      this.over = true;
      this.winner = left.length ? left[0].slot : null;
      this.events.push({ e: 'over', w: this.winner });
    }
  }

  // ---------- Снапшот ----------

  snapshot() {
    this.use();
    for (const s of this.shells) {
      const tr = trajectory(s, { x: s.vx, y: s.vy, z: s.vz }, s.kind, 1 / 20, 20, false);
      s.pred = tr.impact;
    }
    const ev = this.events;
    this.events = [];
    return {
      type: 'state',
      t: r2(this.time),
      players: this.players.map((p) => ({
        s: p.slot,
        e: p.empty ? 1 : 0,
        x: r2(p.x), y: r2(p.y), z: r2(p.z), ry: r2(p.ry), a: p.anim,
        hp: p.hp, l: p.lives, d: p.dead ? 1 : 0, o: p.out ? 1 : 0, m: p.mounted ? 1 : 0,
        yw: r2(p.yaw), p: r2(p.pitch),
        rl: r2(Math.max(0, p.reloadUntil - this.time)),
        inv: this.time < p.invulnUntil ? 1 : 0,
        rs: p.dead && !p.out ? r2(p.respawnAt - this.time) : 0,
        w: p.weapon ? { k: p.weapon.type, n: p.weapon.shots, t: r2(p.weapon.until - this.time) } : null,
      })),
      shells: this.shells.map((s) => ({
        id: s.id, k: s.kind, o: s.owner,
        x: r2(s.x), y: r2(s.y), z: r2(s.z), vx: r2(s.vx), vy: r2(s.vy), vz: r2(s.vz),
        px: r2(s.pred.x), py: r2(s.pred.y), pz: r2(s.pred.z), pt: r2(s.pred.t),
      })),
      pickups: this.pickups.map((c) => ({ id: c.id, k: c.kind, x: r2(c.x), y: r2(c.y), z: r2(c.z), t: r2(c.until - this.time) })),
      ev,
    };
  }

  results() {
    return {
      type: 'over',
      winner: this.winner,
      stats: this.players.filter((p) => !p.empty).map((p) => ({ s: p.slot, name: p.name, isBot: p.isBot, lives: p.lives, ...p.stats })),
    };
  }
}

