// Ускоренная симуляция матча 3 ботов без сети: проверяет, что логика доходит до победы без ошибок.
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { WEAPONS, ISLANDS } from '../shared/config.js';
import { solveAim, trajectory, launch, heightAt } from '../shared/terrain.js';

// 1) Решение наводки действительно попадает в цель
for (const kind of ['normal', 'mega', 'triple']) {
  const target = { x: ISLANDS[1].x + 10, y: heightAt(ISLANDS[1].x + 10, ISLANDS[1].z) + 0.5, z: ISLANDS[1].z };
  const aim = solveAim(0, target, kind, kind === 'mega');
  assert.ok(aim, `solveAim(${kind}) нашёл решение`);
  const { pos, vel } = launch(0, aim.yaw, aim.pitch, aim.power, kind);
  const { impact } = trajectory(pos, vel, kind, 1 / 120);
  const miss = Math.hypot(impact.x - target.x, impact.z - target.z);
  assert.ok(miss < 3, `${kind}: промах ${miss.toFixed(2)} < 3`);
  assert.ok(impact.t > 2.5 && impact.t < 8, `${kind}: время полёта ${impact.t.toFixed(2)}с`);
  console.log(`ok  наводка ${kind}: промах ${miss.toFixed(2)}м, полёт ${impact.t.toFixed(2)}с`);
}

// 2) Урон убывает с расстоянием и не наносится вне радиуса
{
  const g = new Game([{ name: 'A', isBot: false }, { name: 'B', isBot: false }, { name: 'C', isBot: false }]);
  const [a, b, c] = g.players;
  const shell = { owner: 0, kind: 'normal' };
  const R = WEAPONS.normal.radius;
  b.x = 0; b.y = 0; b.z = 0;
  c.x = R + 1; c.y = 0; c.z = 0;
  g.explode(shell, 0, 1, 0, false);
  assert.ok(b.hp < 100 && b.hp <= 100 - WEAPONS.normal.damage * 0.9, `урон в эпицентре (hp=${b.hp})`);
  assert.equal(c.hp, 100, 'вне радиуса урона нет');
  assert.equal(a.stats.hits, 1);
  console.log('ok  урон по радиусу');
  // смерть и респаун
  g.damage(b, 999, 0, 'test');
  assert.ok(b.dead && b.lives === 2 && !b.out);
  g.time = b.respawnAt + 0.01;
  g.update(0.001);
  assert.ok(!b.dead && b.hp === 100, 'респаун');
  console.log('ok  смерть/респаун');
  // выход по жизням
  for (let i = 0; i < 2; i++) {
    b.invulnUntil = 0;
    g.damage(b, 999, 0, 'test');
    g.time = b.respawnAt + 0.01;
    g.update(0.001);
  }
  assert.ok(b.out, 'нет жизней — выбыл');
  g.disconnect(2);
  g.update(0.01);
  assert.ok(g.over && g.winner === 0, 'победитель — последний оставшийся');
  console.log('ok  выбывание и победа');
}

// 3) Полный матч 3 ботов
{
  const g = new Game([0, 1, 2].map((i) => ({ name: 'bot' + i, isBot: true })));
  const dt = 1 / 30;
  let t = 0;
  const kinds = new Set();
  let pickups = 0;
  while (!g.over && t < 900) {
    g.update(dt);
    const snap = g.snapshot();
    JSON.stringify(snap);
    for (const s of g.shells) kinds.add(s.kind);
    pickups += snap.ev.filter((e) => e.e === 'pickup').length;
    t += dt;
  }
  assert.ok(g.over, `матч закончился (симуляция ${t.toFixed(0)}с)`);
  const r = g.results();
  console.log(`ok  матч ботов: ${t.toFixed(0)}с, победитель ${r.winner}, подобрано ящиков ${pickups}, типы снарядов: ${[...kinds].join(', ')}`);
  console.table(r.stats);
}
