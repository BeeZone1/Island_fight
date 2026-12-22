// HTTP-статика + WebSocket: комнаты, лобби, игровой цикл.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { TICK_RATE, MAX_PLAYERS, SKINS } from '../shared/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const ALLOWED = ['/client/', '/shared/', '/node_modules/three/build/', '/node_modules/three/examples/jsm/'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg' };
const GZIP = new Set(['.html', '.js', '.css', '.json', '.gltf', '.bin']);
const gzCache = new Map(); // файл -> { mtime, data }

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/' || url === '/index.html') url = '/client/index.html';
  const file = path.normalize(path.join(ROOT, url));
  if (!file.startsWith(ROOT + path.sep) || !ALLOWED.some((a) => url.startsWith(a))) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return res.writeHead(404).end('Not found');
    const ext = path.extname(file);
    // no-cache + Last-Modified: браузер каждый раз сверяется с сервером и получает 304,
    // если файл не менялся, — после обновления моделей никто не застрянет на старых
    const lastMod = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString();
    if (req.headers['if-modified-since'] === lastMod) return res.writeHead(304).end();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Last-Modified': lastMod, 'Accept-Ranges': 'bytes' };
    // музыка: отдаём кусками по Range — так браузер начинает играть, не скачав трек целиком
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && ext === '.mp3') {
      const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) return res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    if (ext === '.mp3') {
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      fs.createReadStream(file).pipe(res);
      return;
    }
    const gz = GZIP.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    fs.readFile(file, (err2, data) => {
      if (err2) return res.writeHead(404).end('Not found');
      if (!gz) return res.writeHead(200, headers).end(data);
      // сжимаем один раз и кешируем в памяти (модели в base64 сжимаются в ~4 раза)
      let c = gzCache.get(file);
      if (!c || c.mtime !== st.mtimeMs) gzCache.set(file, (c = { mtime: st.mtimeMs, data: zlib.gzipSync(data, { level: 6 }) }));
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).end(c.data);
    });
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
      slots: this.slots.map((s) => (s ? { name: s.name, isBot: s.isBot, rematch: !!s.rematch, skin: s.skin } : null)),
    };
  }

  syncLobby() {
    this.broadcast(this.lobbyState());
  }

  /** Свободный персонаж: предпочтительный, иначе первый не занятый другими. */
  pickSkin(want, except = null) {
    const used = new Set(this.slots.filter((s) => s && s !== except).map((s) => s.skin));
    if (SKINS.some((k) => k.id === want) && !used.has(want)) return want;
    const free = SKINS.filter((k) => !used.has(k.id));
    return (free.length ? free[Math.floor(Math.random() * free.length)] : SKINS[0]).id;
  }

  join(client, name, skin) {
    if (this.phase === 'playing' || this.phase === 'countdown') return 'Игра в этой комнате уже идёт';
    const slot = this.slots.indexOf(null);
    if (slot < 0) return 'Комната заполнена (3 из 3)';
    client.name = clean(name, 16) || `Игрок ${slot + 1}`;
    client.slot = slot;
    client.room = this;
    client.rematch = false;
    this.slots[slot] = client;
    client.skin = this.pickSkin(skin, client);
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
    this.slots[slot] = { id: nextClientId++, ws: null, name, isBot: true, slot, rematch: true, skin: this.pickSkin(null) };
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
    const present = this.slots.filter(Boolean);
    const full = present.length === MAX_PLAYERS;
    if (this.phase === 'lobby' && full) {
      this.beginCountdown(); // втроём — старт сам
    } else if (this.phase === 'over' && present.length >= 2 && present.every((s) => s.rematch)) {
      this.beginCountdown(); // реванш, когда все присутствующие готовы
    } else if ((this.phase === 'over' || this.phase === 'countdown') && present.length < 2) {
      this.phase = 'lobby';
    }
    this.syncLobby();
  }

  beginCountdown() {
    this.phase = 'countdown';
    this.countdown = 3.99;
  }

  /** Кнопка «Начать бой»: можно начинать при 2+ игроках, третий остров останется пустым. */
  requestStart() {
    if (this.phase !== 'lobby' || this.slots.filter(Boolean).length < 2) return;
    this.beginCountdown();
    this.syncLobby();
  }

  rematch(client) {
    if (this.phase !== 'over') return;
    client.rematch = true;
    this.afterChange();
  }

  start() {
    this.phase = 'playing';
    for (const s of this.slots) if (s) s.rematch = false;
    // пустой слот (игра вдвоём) передаётся как null — его остров остаётся без игрока
    this.game = new Game(this.slots.map((s) => (s ? { name: s.name, isBot: s.isBot } : null)));
    this.broadcast({ type: 'start', players: this.slots.map((s, i) => (s ? { s: i, name: s.name, isBot: s.isBot, skin: s.skin } : null)), spawns: this.game.spawnInfo() });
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
      case 'start':
        this.requestStart();
        break;
      case 'kick':
        this.kick(m.slot | 0);
        break;
      case 'rematch':
        this.rematch(client);
        break;
      case 'skin':
        if (this.phase === 'lobby' || this.phase === 'over') {
          client.skin = this.pickSkin(String(m.skin), client);
          this.syncLobby();
        }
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
      const err = room.join(client, m.name, String(m.skin ?? ''));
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
    if (m.type === 'leave') {
      // выход в главное меню: в бою персонаж выбывает, в лобби слот освобождается
      client.room?.leave(client);
      client.room = null;
      client.slot = -1;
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
