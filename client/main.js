// Точка входа клиента: рендер, ввод, камера, сеть, обработка событий.
import * as THREE from 'three';
import { buildWorld } from './world.js';
import { Character, LocalPlayer, ANIM, lerpAngle } from './player.js';
import { Effects } from './effects.js';
import { Sound } from './audio.js';
import { Net } from './net.js';
import { Hud } from './hud.js';
import { loadEnvironment, loadGltf } from './assets.js';
import { ISLANDS, TEAM_COLORS, CANNON, WEAPONS, PLAYER, MAX_PLAYERS, FALL_DAMAGE, SKINS } from '/shared/config.js';
import { muzzlePos, aimDir, launch, trajectory, heightAt, shellGravity, digCrater, setCraterField, createCraterField } from '/shared/terrain.js';

// ---------- рендер ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
document.getElementById('game').appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.3, 5000);
const hud = new Hud();
const sound = new Sound();
const net = new Net();

// модели грузятся до построения мира; пока — кнопка «Играть» неактивна
const joinBtn = hud.el['join-btn'];
joinBtn.disabled = true;
joinBtn.textContent = 'Загрузка моделей…';
const A = await loadEnvironment((f) => (joinBtn.textContent = `Загрузка моделей… ${Math.round(f * 100)}%`)).catch((e) => {
  console.warn('Модели не загрузились — используется упрощённая графика', e);
  return null;
});
joinBtn.disabled = false;
joinBtn.textContent = 'Играть';
// персонажей подгружаем фоном, чтобы к старту матча они были в кеше
for (const k of SKINS) loadGltf(`/client/models/pirate/Characters_${k.id}.gltf`).catch(() => {});

const world = buildWorld(scene, renderer, A);
const fx = new Effects(scene, world.islandMeshes, A);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- состояние ----------
const S = {
  phase: 'menu', // menu | lobby | playing | over
  slot: -1,
  me: null,
  chars: [],
  mounted: false,
  serverMounted: false,
  aimYaw: 0,
  aimPitch: 0.6,
  charging: false,
  chargeT: 0,
  lastPower: 0.6,
  camYaw: 0,
  camPitch: 0.35,
  zoom: false,
  sendT: 0,
  reloadLeft: 0,
  myState: null,
  warned: new Set(),
  lastCountdown: null,
};
const keys = {};

// линия предпросмотра траектории
const PREVIEW_N = 600;
const previewGeo = new THREE.BufferGeometry();
previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PREVIEW_N * 3), 3));
const previewLine = new THREE.Line(previewGeo, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 1.6, gapSize: 1.2, transparent: true, opacity: 0.85, depthWrite: false }));
previewLine.frustumCulled = false;
previewLine.visible = false;
scene.add(previewLine);

// ---------- меню ----------
const nameInput = hud.el.name;
const roomInput = hud.el.room;
nameInput.value = localStorage.getItem('if_name') || '';
const skinSelects = [document.getElementById('skin'), document.getElementById('lobby-skin')];
for (const sel of skinSelects) {
  sel.innerHTML = SKINS.map((k) => `<option value="${k.id}">${k.name}</option>`).join('');
  sel.value = localStorage.getItem('if_skin') || SKINS[0].id;
  sel.onchange = () => {
    localStorage.setItem('if_skin', sel.value);
    for (const o of skinSelects) o.value = sel.value;
    if (S.phase === 'lobby' || S.phase === 'over') net.send({ type: 'skin', skin: sel.value });
  };
}
roomInput.value = new URLSearchParams(location.search).get('room') || '';

hud.el['join-btn'].onclick = join;
for (const el of [nameInput, roomInput]) el.addEventListener('keydown', (e) => e.key === 'Enter' && join());
hud.el['add-bot'].onclick = () => net.send({ type: 'addBot' });
hud.el['rematch-btn'].onclick = () => net.send({ type: 'rematch' });
hud.el['copy-link'].onclick = () => {
  const url = `${location.origin}/?room=${hud.el['room-code'].textContent}`;
  navigator.clipboard?.writeText(url);
  hud.el['copy-link'].textContent = 'скопировано!';
  setTimeout(() => (hud.el['copy-link'].textContent = 'скопировать ссылку'), 1500);
};

async function join() {
  sound.unlock();
  hud.joinError('');
  const name = nameInput.value.trim() || 'Капитан';
  localStorage.setItem('if_name', name);
  try {
    if (!net.ws || net.ws.readyState !== 1) await net.connect();
  } catch (e) {
    hud.joinError(e.message);
    return;
  }
  net.send({ type: 'join', room: roomInput.value.trim(), name, skin: skinSelects[0].value });
}

net.on('error', (m) => hud.joinError(m.message));
net.on('close', () => {
  hud.showHud(false);
  hud.showMenu(true);
  hud.el['join-form'].classList.remove('hidden');
  hud.el.lobby.classList.add('hidden');
  hud.joinError('Соединение с сервером потеряно. Обновите страницу.');
  S.phase = 'menu';
  document.exitPointerLock?.();
});
net.on('welcome', (m) => {
  S.slot = m.slot;
  S.phase = 'lobby';
  history.replaceState(null, '', `/?room=${m.code}`);
});
net.on('lobby', (m) => {
  if (S.phase === 'menu') return;
  m.slots.forEach((s, i) => s && (hud.names[i] = s.name));
  if (S.phase === 'playing') return;
  hud.renderLobby(m, S.slot, (slot) => net.send({ type: 'kick', slot }));
  // если сервер выдал другого персонажа (выбранный уже занят) — показываем его
  const mine = m.slots[S.slot];
  if (mine?.skin) for (const o of skinSelects) o.value = mine.skin;
  if (m.phase === 'countdown' && m.countdown !== S.lastCountdown) {
    sound.countdown(false);
    S.lastCountdown = m.countdown;
  }
  if (m.phase !== 'countdown') S.lastCountdown = null;
});
net.on('start', (m) => S.phase !== 'menu' && startMatch(m));
net.on('state', (m) => S.phase !== 'menu' && onState(m));
net.on('over', (m) => {
  if (S.phase === 'menu') return;
  S.phase = 'over';
  showPause(false);
  S.charging = false;
  document.exitPointerLock?.();
  setTimeout(() => {
    if (S.phase !== 'over') return;
    hud.showMenu(true);
    hud.renderResults(m, S.slot);
  }, 2500);
  const w = m.winner;
  if (w != null) S.chars[w]?.playOnce('Wave');
  hud.center(w === S.slot ? '🏆 ПОБЕДА!' : w == null ? 'Ничья' : `Победил ${hud.name(w)}`);
});

function startMatch(m) {
  S.phase = 'playing';
  m.players.forEach((p) => (hud.names[p.s] = p.name));
  hud.showMenu(false);
  hud.hideResults();
  hud.showHud(true);
  hud.center('');
  net.reset();
  fx.clearDynamic();
  resetTerrain();
  for (const c of S.chars) scene.remove(c.group);
  S.chars = m.players.map((p) => {
    const c = new Character(TEAM_COLORS[p.s], p.s === S.slot ? null : p.name, A ? p.skin : null);
    scene.add(c.group);
    return c;
  });
  S.me = new LocalPlayer(S.slot, world.colliders[S.slot]);
  const sp = m.spawns[S.slot];
  S.me.teleport(sp.x, sp.y, sp.z);
  S.mounted = S.serverMounted = false;
  S.charging = false;
  S.warned.clear();
  m.spawns.forEach((s) => world.cannons[s.s].setAim(s.yaw, s.pitch));
  S.aimYaw = sp.yaw;
  S.aimPitch = sp.pitch;
  const I = ISLANDS[S.slot];
  S.camYaw = Math.atan2(I.x, I.z);
  S.me.ry = Math.atan2(-I.x, -I.z); // лицом к центру карты
  S.camPitch = 0.35;
  showPause(false);
  hud.center('В БОЙ!<small>Беги к пушке в центре острова и жми E</small>');
  setTimeout(() => S.phase === 'playing' && hud.center(''), 2500);
  sound.countdown(true);
  lockPointer();
}

// ---------- меню паузы и выход в главное меню ----------
const pauseEl = document.getElementById('pause');
function showPause(on) {
  pauseEl.classList.toggle('hidden', !on);
  if (on) {
    S.charging = false;
    S.zoom = false;
    for (const k in keys) keys[k] = false;
  }
}
document.getElementById('resume-btn').onclick = () => {
  showPause(false);
  lockPointer();
};
document.getElementById('quit-btn').onclick = backToMenu;
document.getElementById('menu-btn').onclick = backToMenu;
document.addEventListener('pointerlockchange', () => {
  // Esc в браузере снимает захват мыши — в этот момент открываем меню
  if (document.pointerLockElement !== canvas && S.phase === 'playing') showPause(true);
});

function resetTerrain() {
  setCraterField(createCraterField());
  world.resetTerrain();
}

function backToMenu() {
  net.send({ type: 'leave' });
  resetTerrain();
  S.phase = 'menu';
  S.slot = -1;
  S.me = null;
  S.myState = null;
  S.mounted = S.serverMounted = false;
  S.charging = false;
  for (const c of S.chars) scene.remove(c.group);
  S.chars = [];
  fx.clearDynamic();
  net.reset();
  previewLine.visible = false;
  showPause(false);
  hud.showHud(false);
  hud.center('');
  hud.hideResults();
  hud.showMenu(true);
  hud.el['join-form'].classList.remove('hidden');
  hud.el.lobby.classList.add('hidden');
  roomInput.value = '';
  history.replaceState(null, '', '/');
  document.exitPointerLock?.();
}

// ---------- ввод ----------
function lockPointer() {
  try {
    canvas.requestPointerLock?.()?.catch?.(() => {});
  } catch {}
}
canvas.addEventListener('click', () => {
  sound.unlock();
  if (S.phase === 'playing' && document.pointerLockElement !== canvas) lockPointer();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas || S.phase !== 'playing') return;
  if (S.mounted) {
    const k = S.zoom ? 0.0007 : 0.0022;
    S.aimYaw -= e.movementX * k;
    S.aimPitch = THREE.MathUtils.clamp(S.aimPitch - e.movementY * k, CANNON.pitchMin, CANNON.pitchMax);
  } else {
    S.camYaw -= e.movementX * 0.003;
    S.camPitch = THREE.MathUtils.clamp(S.camPitch + e.movementY * 0.003, -0.25, 1.3);
  }
});
document.addEventListener('mousedown', (e) => {
  if (S.phase !== 'playing' || document.pointerLockElement !== canvas) return;
  if (e.button === 0 && S.mounted) {
    S.charging = true;
    S.chargeT = 0;
  }
  if (e.button === 2) S.zoom = true;
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 0 && S.charging) {
    S.charging = false;
    fire();
  }
  if (e.button === 2) S.zoom = false;
});
document.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (!pauseEl.classList.contains('hidden') && e.code !== 'Escape') return;
  keys[e.code] = true;
  if (e.code === 'Escape' && S.phase === 'playing' && document.pointerLockElement !== canvas) showPause(pauseEl.classList.contains('hidden'));
  if (e.code === 'Tab') {
    e.preventDefault();
    hud.toggleHelp();
  }
  if (e.code === 'KeyE' && !e.repeat && S.phase === 'playing') toggleMount();
  if (e.code === 'Space') e.preventDefault();
});
document.addEventListener('keyup', (e) => (keys[e.code] = false));
window.addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
  S.charging = false;
});

function toggleMount() {
  const p = S.myState;
  if (!S.me || !p || p.d) return;
  if (S.mounted) {
    S.mounted = false;
    S.charging = false;
    net.send({ type: 'mount', on: false });
    // спрыгиваем назад от пушки
    S.me.vel.set(-Math.sin(S.aimYaw) * 4, 5, -Math.cos(S.aimYaw) * 4);
    S.camYaw = S.aimYaw + Math.PI;
  } else if (S.me.canMount()) {
    const q = S.me.pos;
    net.send({ type: 'pos', x: q.x, y: q.y, z: q.z, ry: S.me.ry, a: 0 });
    net.send({ type: 'mount', on: true });
  }
}

function currentPower() {
  const x = (S.chargeT / CANNON.chargePeriod) % 2;
  return x <= 1 ? x : 2 - x;
}

function fire() {
  if (!S.mounted) return;
  if (S.reloadLeft > 0) {
    sound.click();
    return;
  }
  const power = currentPower();
  S.lastPower = power;
  net.send({ type: 'fire', power, yaw: S.aimYaw, pitch: S.aimPitch });
  S.reloadLeft = 0.3; // до подтверждения сервера
}

// ---------- сеть: снапшоты и события ----------
function onState(m) {
  const me = m.players[S.slot];
  const prev = S.myState;
  S.myState = me;
  if (me) {
    S.reloadLeft = me.rl;
    if (me.m && !S.serverMounted) {
      S.mounted = true;
      S.aimYaw = me.yw;
      S.aimPitch = me.p;
    } else if (!me.m && S.serverMounted) {
      S.mounted = false;
      S.charging = false;
    }
    S.serverMounted = !!me.m;
    if (prev && !prev.d && me.d) S.mounted = false;
  }
  hud.scoreboard(m.players, S.slot);
  for (const e of m.ev) handleEvent(e, m);
}

function playerPos(slot) {
  if (slot === S.slot && S.me) return S.me.pos;
  return S.chars[slot]?.group.position ?? new THREE.Vector3();
}

function handleEvent(e, m) {
  const camPos = camera.position;
  switch (e.e) {
    case 'fire': {
      const p = m.players[e.s];
      const yaw = e.s === S.slot ? S.aimYaw : p.yw;
      const pitch = e.s === S.slot ? S.aimPitch : p.p;
      world.cannons[e.s].fire();
      const mp = muzzlePos(e.s, yaw, pitch);
      fx.muzzle(mp, aimDir(yaw, pitch));
      sound.cannon(camPos.distanceTo(new THREE.Vector3(mp.x, mp.y, mp.z)));
      if (e.s === S.slot) fx.shake = Math.max(fx.shake, 0.5);
      break;
    }
    case 'boom': {
      // та же воронка, что выкопал сервер (те же округлённые координаты и тот же порядок)
      world.applyCrater(digCrater(e.x, e.z, e.k));
      fx.explosion(e.x, e.y, e.z, e.k, e.w, camPos);
      const d = camPos.distanceTo(new THREE.Vector3(e.x, e.y, e.z));
      if (e.w) sound.splash(d);
      else sound.explosion(d, (WEAPONS[e.k]?.radius ?? 9) / 9);
      break;
    }
    case 'split':
      fx.pop(e.x, e.y, e.z);
      sound.explosion(camPos.distanceTo(new THREE.Vector3(e.x, e.y, e.z)), 0.4);
      break;
    case 'hit':
      if (e.d > 0 && !m.players[e.s]?.d) S.chars[e.s]?.playOnce('HitReact');
      if (e.s === S.slot) {
        S.me?.knock(e.kx, e.ky, e.kz);
        if (e.d > 0) {
          hud.damage(e.d);
          sound.hit();
        }
      } else if (e.by === S.slot && e.d > 0) {
        const v = playerPos(e.s).clone().add(new THREE.Vector3(0, 2.5, 0)).project(camera);
        if (v.z < 1) hud.damageNumber(((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight, e.d, e.d >= 40);
        sound.tone({ freq: 1200, dur: 0.12, gain: 0.2, type: 'triangle' });
      }
      break;
    case 'kill': {
      const cause = { water: 'утонул', normal: '💣', triple: '💣💣💣', cluster: '🎆', bomblet: '🎆', homing: '🚀', mega: '☢️' }[e.c] ?? '💥';
      const pos = playerPos(e.v);
      fx.deathPuff(pos.x, pos.y, pos.z, TEAM_COLORS[e.v]);
      if (e.k >= 0) hud.feed(`${hud.name(e.k)} ${cause} ${hud.name(e.v)}${e.out ? ' — выбыл!' : ''}`);
      else hud.feed(`${hud.name(e.v)} ${e.c === 'water' ? 'утонул' : 'подорвался'}${e.out ? ' — выбыл!' : ''}`);
      if (e.v === S.slot) {
        sound.death();
        S.mounted = false;
        S.charging = false;
      }
      break;
    }
    case 'respawn':
    case 'tp':
      if (e.s === S.slot && S.me) S.me.teleport(e.x, e.y, e.z);
      if (e.e === 'tp' && e.s === S.slot) {
        hud.center(`Не лезь в воду!<small>−${FALL_DAMAGE} HP</small>`);
        setTimeout(() => hud.center(''), 1500);
      }
      break;
    case 'splashP':
      fx.smallSplash(e.x, e.z);
      break;
    case 'pickup': {
      const pos = playerPos(e.s);
      fx.pickupBurst(pos.x, pos.y, pos.z, e.k);
      if (e.s === S.slot) {
        sound.pickup();
        hud.center(`${WEAPONS[e.k].name}!<small>${WEAPONS[e.k].desc} · 3 выстрела</small>`);
        setTimeout(() => hud.center(''), 1800);
      } else hud.feed(`${hud.name(e.s)} подобрал: ${WEAPONS[e.k].name}`);
      break;
    }
    case 'crate':
      if (e.s === S.slot) {
        sound.crate();
        hud.feed(`📦 На твоём острове ящик: <b>${WEAPONS[e.k].name}</b>`);
      }
      break;
    case 'left':
      hud.feed(`${hud.name(e.s)} покинул игру`);
      break;
  }
}

// ---------- игровой цикл ----------
const timer = new THREE.Timer();
const tmpV = new THREE.Vector3();
const camTarget = new THREE.Vector3();
let elapsed = 0;

function frame(ts) {
  timer.update(ts);
  const dt = Math.min(0.05, timer.getDelta());
  elapsed += dt;
  if (S.phase === 'playing' || S.phase === 'over') updateGame(dt);
  else if (S.phase !== 'probe') menuCamera(); // 'probe' — ручная камера для тестов
  fx.update(dt);
  hud.update(dt);
  world.update(dt, elapsed, S.me && S.phase !== 'menu' && S.phase !== 'lobby' ? S.me.pos : camTarget.set(0, 0, 0));
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function menuCamera() {
  const a = elapsed * 0.05;
  camera.fov = 55;
  camera.updateProjectionMatrix();
  camera.position.set(Math.sin(a) * 460, 190, Math.cos(a) * 460);
  camera.lookAt(0, 0, 0);
}

function updateGame(dt) {
  const me = S.me;
  const my = S.myState;
  const alive = my ? !my.d : true;
  const out = my?.o;

  // ввод → локальная физика
  if (me && alive && S.phase === 'playing') {
    if (S.mounted) {
      const r = (S.zoom ? 0.25 : 0.8) * dt;
      if (keys.KeyA || keys.ArrowLeft) S.aimYaw += r;
      if (keys.KeyD || keys.ArrowRight) S.aimYaw -= r;
      if (keys.KeyW || keys.ArrowUp) S.aimPitch = Math.min(CANNON.pitchMax, S.aimPitch + r * 0.6);
      if (keys.KeyS || keys.ArrowDown) S.aimPitch = Math.max(CANNON.pitchMin, S.aimPitch - r * 0.6);
    }
    const input = { f: keys.KeyW || keys.ArrowUp, b: keys.KeyS || keys.ArrowDown, l: keys.KeyA || keys.ArrowLeft, r: keys.KeyD || keys.ArrowRight, sprint: keys.ShiftLeft || keys.ShiftRight, jump: keys.Space };
    const res = me.update(dt, input, S.camYaw, S.mounted, S.aimYaw);
    if (res === 'fell') net.send({ type: 'fell' });
    if (S.charging) S.chargeT += dt;
    S.reloadLeft = Math.max(0, S.reloadLeft - dt);
    S.sendT -= dt;
    if (S.sendT <= 0) {
      S.sendT = 0.05;
      if (S.mounted) net.send({ type: 'aim', yaw: +S.aimYaw.toFixed(4), pitch: +S.aimPitch.toFixed(4) });
      else net.send({ type: 'pos', x: +me.pos.x.toFixed(2), y: +me.pos.y.toFixed(2), z: +me.pos.z.toFixed(2), ry: +me.ry.toFixed(2), a: me.anim });
    }
  }

  // интерполяция остальных игроков
  const now = net.serverNow();
  const smp = net.sample(now - 0.1);
  if (smp) {
    const { a, b, f } = smp;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const c = S.chars[i];
      const pa = a.players[i];
      const pb = b.players[i];
      if (!c || !pa || !pb) continue;
      if (i === S.slot) continue;
      c.group.visible = true;
      c.setDead(!!pb.d);
      const jump = Math.hypot(pb.x - pa.x, pb.z - pa.z) > 15; // телепорт — без интерполяции
      c.group.position.set(jump ? pb.x : pa.x + (pb.x - pa.x) * f, jump ? pb.y : pa.y + (pb.y - pa.y) * f, jump ? pb.z : pa.z + (pb.z - pa.z) * f);
      c.group.rotation.y = lerpAngle(pa.ry, pb.ry, f);
      c.animate(pb.m ? ANIM.gun : pb.a, dt);
      if (pb.inv) c.setBlink(true, elapsed);
      world.cannons[i].setAim(lerpAngle(pa.yw, pb.yw, f), pa.p + (pb.p - pa.p) * f);
    }
  }

  // свой персонаж и своя пушка
  const myChar = S.chars[S.slot];
  if (myChar && me) {
    myChar.group.visible = true;
    myChar.setDead(!alive || !!out);
    myChar.group.position.copy(me.pos);
    myChar.group.rotation.y = me.ry;
    myChar.animate(me.anim, dt, Math.hypot(me.vel.x, me.vel.z) / PLAYER.speed);
    if (my?.inv) myChar.setBlink(true, elapsed);
    if (S.mounted) world.cannons[S.slot].setAim(S.aimYaw, S.aimPitch);
    else if (my) world.cannons[S.slot].setAim(lerpAngle(world.cannons[S.slot].yaw, my.yw, 0.2), my.p);
  }

  // снаряды и ящики — экстраполяция последнего снапшота к «сейчас»
  const last = net.latest();
  let danger = false;
  if (last) {
    const dts = THREE.MathUtils.clamp(now - last.t, 0, 0.25);
    const shells = last.shells.map((s) => {
      const g = shellGravity(s.k);
      return { ...s, rx: s.x + s.vx * dts, ry: s.y + s.vy * dts - 0.5 * g * dts * dts, rz: s.z + s.vz * dts, pt: s.pt - dts };
    });
    fx.syncShells(shells, elapsed, S.slot);
    fx.syncCrates(last.pickups, elapsed);
    if (me && alive) {
      for (const s of shells) {
        if (s.o === S.slot || s.pt > 1.6) continue;
        const R = (WEAPONS[s.k] ?? WEAPONS.normal).radius;
        if (Math.hypot(s.px - me.pos.x, s.pz - me.pos.z) < R + 1.5) {
          danger = true;
          if (!S.warned.has(s.id)) {
            S.warned.add(s.id);
            sound.whistle();
          }
        }
      }
    }
  }

  // HUD
  hud.warning(danger && S.phase === 'playing');
  hud.me(my, S.reloadLeft);
  hud.power(S.charging, currentPower());
  if (S.phase === 'playing') {
    if (out) hud.center('Ты выбыл<small>наблюдай за боем</small>');
    else if (my && my.d) hud.center(`Ты погиб<small>возрождение через ${Math.ceil(my.rs)}…</small>`);
    else if (hud.el['center-msg'].textContent.startsWith('Ты')) hud.center('');
    if (!alive || out) hud.hint('');
    else if (S.mounted) hud.hint('Мышь — наводка · ЛКМ удерживать — заряд · ПКМ — прицел · E — слезть');
    else if (me?.canMount()) hud.hint('E — сесть за пушку');
    else if (document.pointerLockElement !== canvas) hud.hint('Кликни по экрану, чтобы управлять');
    else hud.hint('');
  }

  updatePreview();
  updateCamera(dt, alive && !out);
}

function updatePreview() {
  if (!S.mounted || S.phase !== 'playing') {
    previewLine.visible = false;
    return;
  }
  const kind = S.myState?.w?.k ?? 'normal';
  const power = S.charging ? currentPower() : S.lastPower;
  const { pos, vel } = launch(S.slot, S.aimYaw, S.aimPitch, power, kind);
  const { points } = trajectory(pos, vel, kind, 1 / 30, 20);
  const n = Math.min(PREVIEW_N, Math.floor(points.length * 0.6)); // видна только часть дуги — остальное на глаз
  const arr = previewGeo.attributes.position.array;
  for (let i = 0; i < n; i++) {
    arr[i * 3] = points[i].x;
    arr[i * 3 + 1] = points[i].y;
    arr[i * 3 + 2] = points[i].z;
  }
  previewGeo.setDrawRange(0, n);
  previewGeo.attributes.position.needsUpdate = true;
  previewLine.computeLineDistances();
  previewLine.material.color.setHex(S.reloadLeft > 0 ? 0x888888 : S.charging ? 0xffaa33 : 0xffffff);
  previewLine.visible = true;
}

function updateCamera(dt, alive) {
  const me = S.me;
  const out = S.myState?.o;
  let fov = 65;
  if (out || S.phase === 'over') {
    // наблюдатель — облёт карты
    const a = elapsed * 0.08;
    tmpV.set(Math.sin(a) * 420, 220, Math.cos(a) * 420);
    camera.position.lerp(tmpV, 1 - Math.exp(-2 * dt));
    camera.lookAt(0, 0, 0);
  } else if (S.mounted) {
    const I = ISLANDS[S.slot];
    const hx = Math.sin(S.aimYaw), hz = Math.cos(S.aimYaw);
    // правый вектор: камера чуть смещена вбок, чтобы дуга траектории читалась как кривая
    const rx = -hz, rz = hx;
    const back = S.zoom ? 4 : 18;
    const side = S.zoom ? 0 : 6;
    const upH = S.zoom ? 12 : 9;
    camera.position.set(I.x - hx * back - rx * side, CANNON.pivotY + upH, I.z - hz * back - rz * side);
    const look = S.zoom ? 360 : 200;
    camera.lookAt(I.x + hx * look - rx * side * 0.3, S.zoom ? 2 : CANNON.pivotY - 4, I.z + hz * look - rz * side * 0.3);
    fov = S.zoom ? 16 : 62;
  } else if (me) {
    const dist = 9;
    camTarget.set(me.pos.x, me.pos.y + 1.9, me.pos.z);
    const cp = Math.cos(S.camPitch);
    tmpV.set(camTarget.x + Math.sin(S.camYaw) * cp * dist, camTarget.y + Math.sin(S.camPitch) * dist, camTarget.z + Math.cos(S.camYaw) * cp * dist);
    const minY = Math.max(heightAt(tmpV.x, tmpV.z), 0) + 0.6;
    if (tmpV.y < minY) tmpV.y = minY;
    camera.position.copy(tmpV);
    camera.lookAt(camTarget.x, camTarget.y + 0.6, camTarget.z);
  }
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * (1 - Math.exp(-12 * dt));
    camera.updateProjectionMatrix();
  }
  if (fx.shake > 0) {
    const s = fx.shake * 0.5;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
    camera.position.z += (Math.random() - 0.5) * s;
  }
}

requestAnimationFrame(frame);

// для отладки из консоли
window.__game = { S, net, fx, world, camera, scene, A, fire, toggleMount, showPause, backToMenu };
