// HTTP-статика + WebSocket: комнаты, лобби, игровой цикл.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { TICK_RATE, MAX_PLAYERS } from '../shared/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const ALLOWED = ['/client/', '/shared/', '/node_modules/three/build/', '/node_modules/three/examples/jsm/'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/' || url === '/index.html') url = '/client/index.html';
  const file = path.normalize(path.join(ROOT, url));
  if (!file.startsWith(ROOT + path.sep) || !ALLOWED.some((a) => url.startsWith(a))) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();
let nextClientId = 1;
const BOT_NAMES = ['Капитан Крюк', 'Бот Барбосса', 'Адмирал Пушкин', 'Сержант Ядро', 'Пират Пиксель', 'Канонир Кузя'];

const clean = (s, n) => String(s ?? '').replace(/[<>]/g, '').trim().slice(0, n);

class Room {
  constructor(code) {
    this.code = code;
    this.slots = new Array(MAX_PLAYERS).fill(null); // {id, ws, name, isBot}
    this.phase = 'lobby'; // lobby | countdown | playing | over
    this.countdown = 0;
    this.game = null;
  }

  humans() {
    return this.slots.filter((s) => s && !s.isBot);
  }

  send(c, msg) {
    if (c && c.ws && c.ws.readyState === 1) c.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const c of this.slots) this.send(c, data);
  }

  lobbyState() {
    return {
      type: 'lobby',
      code: this.code,
      phase: this.phase,
      countdown: Math.ceil(this.countdown),
      slots: this.slots.map((s) => (s ? { name: s.name, isBot: s.isBot, rematch: !!s.rematch } : null)),
    };
  }

  syncLobby() {
    this.broadcast(this.lobbyState());
  }

  join(client, name) {
    if (this.phase === 'playing' || this.phase === 'countdown') return 'Игра в этой комнате уже идёт';
    const slot = this.slots.indexOf(null);
    if (slot < 0) return 'Комната заполнена (3 из 3)';
    client.name = clean(name, 16) || `Игрок ${slot + 1}`;
    client.slot = slot;
    client.room = this;
    client.rematch = false;
    this.slots[slot] = client;
    this.send(client, { type: 'welcome', slot, code: this.code });
    this.afterChange();
    return null;
  }

  addBot() {
    if (this.phase === 'playing' || this.phase === 'countdown') return;
    const slot = this.slots.indexOf(null);
    if (slot < 0) return;
    const used = new Set(this.slots.filter(Boolean).map((s) => s.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Бот ${slot + 1}`;
    this.slots[slot] = { id: nextClientId++, ws: null, name, isBot: true, slot, rematch: true };
    this.afterChange();
  }

  kick(slot) {
    if (this.phase === 'playing' || this.phase === 'countdown') return;
    if (this.slots[slot]?.isBot) this.slots[slot] = null;
    this.afterChange();
  }

  leave(client) {
    const slot = this.slots.indexOf(client);
    if (slot < 0) return;
    if (this.phase === 'playing' && this.game) {
      this.game.disconnect(slot);
      this.slots[slot] = { ...client, ws: null, gone: true };
    } else {
      this.slots[slot] = null;
      if (this.phase === 'countdown') this.phase = 'lobby';
      this.afterChange();
    }
    if (!this.humans().some((h) => !h.gone)) rooms.delete(this.code);
  }

  afterChange() {
    const full = this.slots.every(Boolean);
    if (this.phase === 'lobby' && full) {
      this.phase = 'countdown';
      this.countdown = 3.99;
    } else if (this.phase === 'over' && full && this.slots.every((s) => s.rematch)) {
      this.phase = 'countdown';
      this.countdown = 3.99;
    } else if (this.phase === 'over' && !full) {
      this.phase = 'lobby';
    }
    this.syncLobby();
  }

  rematch(client) {
    if (this.phase !== 'over') return;
    client.rematch = true;
    this.afterChange();
  }

  start() {
    this.phase = 'playing';
    for (const s of this.slots) s.rematch = false;
    this.game = new Game(this.slots.map((s) => ({ name: s.name, isBot: s.isBot })));
    this.broadcast({ type: 'start', players: this.slots.map((s, i) => ({ s: i, name: s.name, isBot: s.isBot })), spawns: this.game.spawnInfo() });
  }

  tick(dt) {
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (this.countdown <= 0) this.start();
      else if (Math.ceil(this.countdown) !== before) this.syncLobby();
      return;
    }
    if (this.phase !== 'playing') return;
    this.game.update(dt);
    this.broadcast(this.game.snapshot());
    if (this.game.over) {
      this.phase = 'over';
      this.broadcast(this.game.results());
      // освобождаем места ушедших игроков, ботам — сразу «готов к реваншу»
      this.slots = this.slots.map((s) => (s && s.gone ? null : s));
      for (const s of this.slots) if (s) s.rematch = !!s.isBot;
      this.afterChange();
    }
  }

  onMessage(client, m) {
    const g = this.game;
    const playing = this.phase === 'playing' && g;
    switch (m.type) {
      case 'addBot':
        this.addBot();
        break;
      case 'kick':
        this.kick(m.slot | 0);
        break;
      case 'rematch':
        this.rematch(client);
        break;
      case 'pos':
        if (playing) g.onPos(client.slot, m);
        break;
      case 'mount':
        if (playing) g.onMount(client.slot, !!m.on);
        break;
      case 'aim':
        if (playing) g.onAim(client.slot, Number(m.yaw), Number(m.pitch));
        break;
      case 'fire':
        if (playing) g.onFire(client.slot, m);
        break;
      case 'fell':
        if (playing) g.onFell(client.slot);
        break;
    }
  }
}

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  while (rooms.has(c));
  return c;
}

wss.on('connection', (ws) => {
  const client = { id: nextClientId++, ws, name: '', isBot: false, slot: -1, room: null };
  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'join') {
      if (client.room) return;
      let code = clean(m.room, 8).toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!code) code = randomCode();
      let room = rooms.get(code);
      if (!room) rooms.set(code, (room = new Room(code)));
      const err = room.join(client, m.name);
      if (err) {
        ws.send(JSON.stringify({ type: 'error', message: err }));
        if (!room.slots.some(Boolean)) rooms.delete(code);
      }
      return;
    }
    if (m.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', t: m.t }));
      return;
    }
    if (client.room) client.room.onMessage(client, m);
  });
  ws.on('close', () => client.room?.leave(client));
  ws.on('error', () => {});
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const room of rooms.values()) {
    try {
      room.tick(dt);
    } catch (e) {
      console.error(`[room ${room.code}]`, e);
    }
  }
}, 1000 / TICK_RATE);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Island Fight запущен: http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  в локальной сети: http://${a.address}:${PORT}`);
  }
});
