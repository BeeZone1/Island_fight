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

// 2б) Воронки: яма с водой, неразрушаемая зона у пушки, у каждого матча своё поле
{
  const { digCrater, heightAt: hAt, setCraterField, createCraterField } = await import('../shared/terrain.js');
  const { PROTECT_R } = await import('../shared/terrain.js');
  const g1 = new Game([{ name: 'A', isBot: false }, { name: 'B', isBot: false }, { name: 'C', isBot: false }]);
  g1.use();
  const I = ISLANDS[1];
  const px = I.x + 60, pz = I.z;
  const before = hAt(px, pz);
  g1.explode({ owner: 0, kind: 'normal' }, px, before, pz, false);
  const after1 = hAt(px, pz);
  assert.ok(after1 < before - 5, `воронка углубила землю (${before.toFixed(1)} → ${after1.toFixed(1)})`);
  g1.explode({ owner: 0, kind: 'normal' }, px, after1, pz, false);
  assert.ok(hAt(px, pz) < 0, 'после двух попаданий в яме вода (высота < 0)');
  // у пушки земля не меняется даже от мега-бомбы
  const cx = I.x + PROTECT_R - 3, cz = I.z;
  const hc = hAt(cx, cz);
  g1.explode({ owner: 0, kind: 'mega' }, I.x + 8, 5, I.z, false);
  assert.ok(Math.abs(hAt(cx, cz) - hc) < 1e-6 && Math.abs(hAt(I.x, I.z) - 5) < 1e-6, 'зона у пушки неразрушаема');
  // второй матч — своё чистое поле
  const g2 = new Game([{ name: 'A', isBot: true }, { name: 'B', isBot: true }, { name: 'C', isBot: true }]);
  g2.use();
  assert.ok(Math.abs(hAt(px, pz) - before) < 1e-6, 'у другого матча воронок нет');
  g1.use();
  assert.ok(hAt(px, pz) < 0, 'воронки первого матча на месте');
  // клиент повторяет воронку по событию и получает ту же высоту
  const field = createCraterField();
  setCraterField(field);
  digCrater(Math.round(px * 100) / 100, pz, 'normal');
  digCrater(Math.round(px * 100) / 100, pz, 'normal');
  const hClient = hAt(px, pz);
  g1.use();
  assert.ok(Math.abs(hClient - hAt(px, pz)) < 1e-6, 'клиент и сервер получают одинаковый рельеф');
  console.log(`ok  воронки: ${before.toFixed(1)} → ${after1.toFixed(1)} → ${hAt(px, pz).toFixed(1)} м, зона пушки цела, поля матчей раздельны`);
}

// 3) Полный матч 3 ботов
{
  const g = new Game([0, 1, 2].map((i) => ({ name: 'bot' + i, isBot: true })));
  const dt = 1 / 30;
  let t = 0;
  const kinds = new Set();
  let pickups = 0;
  while (!g.over && t < 1800) {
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
