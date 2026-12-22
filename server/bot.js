// Простой ИИ: бегает по своему острову, садится за пушку, стреляет с упреждением,
// уворачивается от летящих в него снарядов и собирает ящики с оружием.
import { ISLANDS, ISLAND_RADIUS, CANNON, PLAYER, WEAPONS } from '../shared/config.js';
import { heightAt, solveAim, seatPos, randomLandPoint, angleLerp } from '../shared/terrain.js';

export class BotBrain {
  constructor(game, p) {
    this.g = game;
    this.p = p;
    this.state = 'idle';
    this.target = null;
    this.timer = 0;
    this.aim = null;
    this.victim = null;
    this.skill = 0.75 + Math.random() * 0.2;
    // люди больше не видят точку падения, поэтому боты уворачиваются реже и позже
    this.reaction = 0.9 + Math.random() * 0.4; // за сколько секунд до падения бот реагирует
    this.dodgeChance = 0.3 + Math.random() * 0.1;
  }

  update(dt) {
    const p = this.p;
    const g = this.g;
    if (p.dead || p.out) {
      this.state = 'idle';
      return;
    }
    this.timer -= dt;

    // угроза: вражеский снаряд упадёт рядом
    const threat = g.shells.find((s) => {
      if (s.owner === p.slot || !s.pred) return false;
      const r = WEAPONS[s.kind].radius;
      if (s.pred.t > this.reaction || Math.hypot(s.pred.x - p.x, s.pred.z - p.z) > r + 2.5) return false;
      // один бросок кубика на снаряд: иногда бот «не замечает» угрозу
      s.noticed ??= {};
      s.noticed[p.slot] ??= Math.random() < this.dodgeChance;
      return s.noticed[p.slot];
    });
    if (threat) {
      if (this.state !== 'dodge') {
        if (p.mounted) g.onMount(p.slot, false);
        const r = WEAPONS[threat.kind].radius;
        let ax = p.x - threat.pred.x;
        let az = p.z - threat.pred.z;
        const d = Math.hypot(ax, az) || 1;
        // убегаем от точки падения, немного в сторону центра острова, чтобы не упасть в воду
        const I = ISLANDS[p.slot];
        const cx = I.x - p.x;
        const cz = I.z - p.z;
        const cd = Math.hypot(cx, cz) || 1;
        ax = ax / d + (cx / cd) * 0.6;
        az = az / d + (cz / cd) * 0.6;
        const n = Math.hypot(ax, az) || 1;
        this.target = this.clampToIsland(p.x + (ax / n) * (r + 8), p.z + (az / n) * (r + 8));
        if (heightAt(this.target.x, this.target.z) < 0.5) {
          const alt = randomLandPoint(p.slot, Math.random, 0.12, 0.5);
          this.target = { x: alt.x, z: alt.z };
        }
        this.state = 'dodge';
        this.timer = 2.5;
      }
    }

    switch (this.state) {
      case 'idle': {
        const crate = g.pickups.find((c) => c.island === p.slot);
        if (crate && !p.weapon) {
          this.state = 'crate';
          this.target = { x: crate.x, z: crate.z };
          this.crateId = crate.id;
        } else {
          this.state = 'toCannon';
        }
        break;
      }
      case 'dodge':
        if (this.walk(this.target, dt, true) || this.timer <= 0) this.state = 'idle';
        break;
      case 'crate': {
        const c = g.pickups.find((k) => k.id === this.crateId);
        if (!c) {
          this.state = 'idle';
          break;
        }
        this.walk({ x: c.x, z: c.z }, dt, true);
        break;
      }
      case 'toCannon': {
        const seat = seatPos(p.slot, p.yaw);
        if (this.walk(seat, dt, false) || Math.hypot(p.x - ISLANDS[p.slot].x, p.z - ISLANDS[p.slot].z) < CANNON.mountDist) {
          g.onMount(p.slot, true);
          if (p.mounted) {
            this.state = 'gun';
            this.victim = null;
            this.timer = 0.6 + Math.random() * 1;
          }
        }
        break;
      }
      case 'gun': {
        if (!p.mounted) {
          this.state = 'idle';
          break;
        }
        // забрать ящик, если появился
        if (!p.weapon && g.pickups.some((c) => c.island === p.slot) && g.time >= p.reloadUntil - 1) {
          g.onMount(p.slot, false);
          this.state = 'idle';
          break;
        }
        const enemies = g.players.filter((e) => e.slot !== p.slot && !e.dead && !e.out);
        if (!enemies.length) break;
        if (!this.victim || this.victim.dead || this.victim.out) {
          // чаще целимся в людей
          const humans = enemies.filter((e) => !e.isBot);
          const pool = humans.length && Math.random() < 0.6 ? humans : enemies;
          this.victim = pool[Math.floor(Math.random() * pool.length)];
        }
        const kind = p.weapon ? p.weapon.type : 'normal';
        const v = this.victim;
        let aim = solveAim(p.slot, { x: v.x, y: v.y + 0.5, z: v.z }, kind, kind === 'mega');
        if (aim) {
          const lead = aim.t * (0.6 + 0.4 * this.skill);
          aim = solveAim(p.slot, { x: v.x + v.vx * lead, y: v.y + 0.5, z: v.z + v.vz * lead }, kind, kind === 'mega') ?? aim;
        }
        if (!aim) break;
        if (!this.aim || this.aim.victim !== v || this.timer <= 0) {
          const err = (1 - this.skill) * 0.9;
          this.aim = {
            victim: v,
            yawErr: (Math.random() - 0.5) * 0.06 * err * 3,
            powErr: (Math.random() - 0.5) * 0.08 * err * 3,
          };
        }
        const maxTurn = 1.6 * dt;
        const dyaw = angleLerp(0, aim.yaw + this.aim.yawErr - p.yaw, 1);
        const dpitch = aim.pitch - p.pitch;
        g.onAim(p.slot, p.yaw + Math.max(-maxTurn, Math.min(maxTurn, dyaw)), p.pitch + Math.max(-maxTurn, Math.min(maxTurn, dpitch)));
        const aligned = Math.abs(dyaw) < 0.03 && Math.abs(dpitch) < 0.04;
        if (aligned && this.timer <= 0 && g.time >= p.reloadUntil) {
          g.onFire(p.slot, { power: aim.power + this.aim.powErr });
          this.aim = null;
          this.victim = Math.random() < 0.5 ? this.victim : null;
          this.timer = 0.2 + Math.random() * 0.8;
          // иногда слезает и перебегает
          if (Math.random() < 0.2) {
            g.onMount(p.slot, false);
            this.state = 'wander';
            const pt = randomLandPoint(p.slot, Math.random, 0.1, 0.3);
            this.target = { x: pt.x, z: pt.z };
            this.timer = 2 + Math.random() * 2;
          }
        }
        break;
      }
      case 'wander':
        if (this.walk(this.target, dt, true) || this.timer <= 0) this.state = 'toCannon';
        break;
    }
  }

  clampToIsland(x, z) {
    const I = ISLANDS[this.p.slot];
    let dx = x - I.x;
    let dz = z - I.z;
    const d = Math.hypot(dx, dz);
    const max = ISLAND_RADIUS * 0.72;
    if (d > max) {
      dx *= max / d;
      dz *= max / d;
    }
    return { x: I.x + dx, z: I.z + dz };
  }

  /** Шагает к цели, возвращает true при достижении. */
  walk(target, dt, sprint) {
    const p = this.p;
    if (p.mounted) this.g.onMount(p.slot, false);
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) {
      p.anim = 0;
      p.vx = p.vz = 0;
      return true;
    }
    const sp = (sprint ? PLAYER.sprint : PLAYER.speed) * 0.92;
    const step = Math.min(d, sp * dt);
    // обход воронок с водой: пробуем отклониться от прямого курса всё сильнее
    const dir = Math.atan2(dx, dz);
    let nx = p.x;
    let nz = p.z;
    let found = false;
    for (const off of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3]) {
      const tx = p.x + Math.sin(dir + off) * Math.max(step, 1.5);
      const tz = p.z + Math.cos(dir + off) * Math.max(step, 1.5);
      if (heightAt(tx, tz) > 0.3) {
        nx = p.x + Math.sin(dir + off) * step;
        nz = p.z + Math.cos(dir + off) * step;
        found = true;
        break;
      }
    }
    if (!found) {
      p.anim = 0;
      return true; // некуда идти — пусть мозг выберет другую цель
    }
    // обходим основание пушки
    const I = ISLANDS[p.slot];
    const cx = nx - I.x;
    const cz = nz - I.z;
    const cd = Math.hypot(cx, cz);
    const minR = CANNON.baseRadius + 0.7;
    if (cd < minR) {
      nx = I.x + (cx / (cd || 1)) * minR;
      nz = I.z + (cz / (cd || 1)) * minR;
    }
    p.vx = (nx - p.x) / dt;
    p.vz = (nz - p.z) / dt;
    p.x = nx;
    p.z = nz;
    p.y = heightAt(nx, nz);
    p.ry = Math.atan2(dx, dz);
    p.anim = 1;
    return false;
  }
}
