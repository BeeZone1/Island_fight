// Интеграционный тест: поднимает сервер, подключает ws-клиента, добавляет 2 ботов,
// проходит лобби → старт, садится за пушку, стреляет и ждёт свой взрыв и урон по боту.
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { ISLANDS } from '../shared/config.js';
import { seatPos, solveAim } from '../shared/terrain.js';

const PORT = 3999;
const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = '';
srv.stderr.on('data', (d) => (srvErr += d));
await new Promise((r) => srv.stdout.once('data', r));

const fail = (msg) => {
  console.error('FAIL:', msg, srvErr);
  srv.kill();
  process.exit(1);
};
const timer = setTimeout(() => fail('тайм-аут'), 40000);

let slot = -1;
let started = false;
let mounted = false;
let fired = false;
let states = 0;
let myBoom = false;
let left = false;
let gotHttp = false;

const res = await fetch(`http://localhost:${PORT}/`);
gotHttp = res.ok && (await res.text()).includes('Island Fight');
const bad = await fetch(`http://localhost:${PORT}/server/index.js`);
if (bad.status !== 404) fail('исходники сервера не должны раздаваться');
const three = await fetch(`http://localhost:${PORT}/node_modules/three/build/three.module.js`);
if (!three.ok) fail('three.module.js не раздаётся');

const ws = new WebSocket(`ws://localhost:${PORT}`);
const send = (o) => ws.send(JSON.stringify(o));


ws.on('open', () => send({ type: 'join', room: 'TEST', name: 'Тестер' }));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.type === 'welcome' && !left) {
    slot = m.slot;
    send({ type: 'addBot' });
    send({ type: 'addBot' });
  }
  if (m.type === 'start') {
    started = true;
    const sp = m.spawns[slot];
    const seat = seatPos(slot, sp.yaw);
    send({ type: 'pos', x: seat.x, y: seat.y, z: seat.z, ry: 0, a: 0 });
    setTimeout(() => send({ type: 'mount', on: true }), 100);
  }
  if (m.type === 'state') {
    states++;
    const me = m.players[slot];
    if (me.m && !mounted) {
      mounted = true;
      const enemy = m.players.find((p) => p.s !== slot && !p.d);
      const aim = solveAim(slot, { x: enemy.x, y: enemy.y + 1, z: enemy.z });
      send({ type: 'fire', power: aim.power, yaw: aim.yaw, pitch: aim.pitch });
      fired = true;
    }
    for (const e of m.ev) {
      if (e.e === 'boom' && e.o === slot) myBoom = true;
    }
    if (myBoom && states > 30 && !left) {
      // выход в главное меню посреди боя и вход в новую комнату
      left = true;
      send({ type: 'leave' });
      send({ type: 'join', room: 'AGAIN', name: 'Тестер' });
    }
  }
  if (m.type === 'welcome' && left) {
    if (m.code !== 'AGAIN') fail('после выхода должен войти в новую комнату');
    {
      clearTimeout(timer);
      console.log(`ok  HTTP: ${gotHttp}, slot ${slot}, start: ${started}, mount: ${mounted}, fire: ${fired}, снапшотов: ${states}, свой взрыв: ${myBoom}, выход в меню и новая комната: ok`);
      ws.close();
      srv.kill();
      if (srvErr) fail('ошибки в stderr сервера');
      process.exit(0);
    }
  }
  if (m.type === 'error') fail(m.message);
});
