// HUD и меню (DOM).
import { TEAM_CSS, WEAPONS, PICKUP_COLORS, PLAYER, SKINS } from '/shared/config.js';

const $ = (id) => document.getElementById(id);
const hex = (n) => '#' + n.toString(16).padStart(6, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Hud {
  constructor() {
    this.el = {};
    for (const id of ['hud', 'menu', 'scoreboard', 'killfeed', 'center-msg', 'hint', 'lives', 'hp-fill', 'hp-text', 'weapon-box', 'weapon-name', 'weapon-sub', 'reload-fill', 'reload-text', 'power-box', 'power-fill', 'damage-vignette', 'help', 'join-form', 'lobby', 'slots', 'lobby-status', 'room-code', 'add-bot', 'rematch-btn', 'results', 'join-error', 'name', 'room', 'join-btn', 'copy-link']) this.el[id] = $(id);
    this.names = ['', '', ''];
    this.vignette = 0;
    this.lastSb = '';
  }

  // ---------- меню ----------
  showMenu(on) {
    this.el.menu.classList.toggle('hidden', !on);
  }
  showHud(on) {
    this.el.hud.classList.toggle('hidden', !on);
  }
  joinError(msg) {
    this.el['join-error'].textContent = msg || '';
  }

  renderLobby(m, mySlot, onKick) {
    this.el['join-form'].classList.add('hidden');
    this.el.lobby.classList.remove('hidden');
    this.el['room-code'].textContent = m.code;
    const slots = this.el.slots;
    slots.innerHTML = '';
    m.slots.forEach((s, i) => {
      const d = document.createElement('div');
      d.className = 'slot' + (s ? '' : ' empty');
      const ready = m.phase === 'over' && s ? (s.rematch ? ' ✅' : ' ⏳') : '';
      d.innerHTML = `<span class="dot" style="background:${TEAM_CSS[i]}"></span><span class="nm">${s ? esc(s.name) + (s.isBot ? ' 🤖' : '') + (i === mySlot ? ' (ты)' : '') + ready + `<span class="sk">${esc(SKINS.find((k) => k.id === s.skin)?.name ?? '')}</span>` : 'ожидание игрока…'}</span>`;
      if (s && s.isBot && (m.phase === 'lobby' || m.phase === 'over')) {
        const x = document.createElement('span');
        x.className = 'x';
        x.textContent = '✕';
        x.title = 'Убрать бота';
        x.onclick = () => onKick(i);
        d.appendChild(x);
      }
      slots.appendChild(d);
    });
    const free = m.slots.filter((s) => !s).length;
    const count = m.slots.length - free;
    const st = this.el['lobby-status'];
    if (m.phase === 'countdown') st.textContent = `Старт через ${m.countdown}…`;
    else if (m.phase === 'over') st.textContent = count >= 2 ? 'Нажмите «Реванш», когда будете готовы' : 'Для реванша нужно хотя бы 2 игрока';
    else if (count < 2) st.textContent = 'Нужен ещё хотя бы 1 игрок — позовите друга по коду комнаты или добавьте бота';
    else st.textContent = free ? 'Можно начинать вдвоём (третий остров будет пустым) или подождать третьего — при 3 игроках бой начнётся сам' : '';
    this.el['add-bot'].classList.toggle('hidden', !free || m.phase === 'countdown');
    // «Начать бой» — когда собралось 2 игрока (при 3 старт автоматический)
    $('start-btn').classList.toggle('hidden', m.phase !== 'lobby' || count < 2 || !free);
    this.el['rematch-btn'].classList.toggle('hidden', m.phase !== 'over' || count < 2);
  }

  renderResults(m, mySlot) {
    const r = this.el.results;
    r.classList.remove('hidden');
    const w = m.winner;
    const title = w == null ? 'Ничья!' : w === mySlot ? '🏆 Победа!' : `Победил ${esc(m.stats.find((s) => s.s === w)?.name ?? '')}`;
    const rows = m.stats
      .map((s) => `<tr><td><span style="color:${TEAM_CSS[s.s]}">●</span> ${esc(s.name)}${s.s === w ? ' 🏆' : ''}</td><td>${s.kills}</td><td>${s.deaths}</td><td>${s.hits}/${s.shots}</td><td>${s.damage}</td></tr>`)
      .join('');
    r.innerHTML = `<h2>${title}</h2><table><tr><th>Игрок</th><th>Убийства</th><th>Смерти</th><th>Попадания</th><th>Урон</th></tr>${rows}</table>`;
  }

  hideResults() {
    this.el.results.classList.add('hidden');
  }

  // ---------- игра ----------
  scoreboard(players, mySlot) {
    const html = players
      .filter((p) => !p.e) // пустой остров при игре вдвоём
      .map((p) => {
        const hpw = Math.max(0, (p.hp / PLAYER.hp) * 100);
        const lives = '♥'.repeat(Math.max(0, p.l)) || '✖';
        return `<div class="sb ${p.o ? 'out' : ''}" style="border-color:${TEAM_CSS[p.s]}"><div class="n"><span>${esc(this.names[p.s])}${p.s === mySlot ? ' (ты)' : ''}</span><span style="color:#ff6b81">${lives}</span></div><div class="hpb"><div style="width:${p.d ? 0 : hpw}%;background:${TEAM_CSS[p.s]}"></div></div></div>`;
      })
      .join('');
    if (html !== this.lastSb) {
      this.el.scoreboard.innerHTML = html;
      this.lastSb = html;
    }
  }

  me(p, reloadLeft) {
    if (!p) return;
    const hp = p.d ? 0 : p.hp;
    this.el['hp-fill'].style.width = `${hp}%`;
    this.el['hp-fill'].style.background = hp > 50 ? 'linear-gradient(90deg,#2ecc71,#7dff9e)' : hp > 25 ? 'linear-gradient(90deg,#f39c12,#ffd166)' : 'linear-gradient(90deg,#c0392b,#ff6b6b)';
    this.el['hp-text'].textContent = `${hp} HP${p.inv ? ' · неуязвим' : ''}`;
    this.el.lives.textContent = '❤️'.repeat(Math.max(0, p.l)) + '🖤'.repeat(Math.max(0, PLAYER.lives - p.l));
    const w = p.w;
    const kind = w ? w.k : 'normal';
    this.el['weapon-name'].textContent = WEAPONS[kind].name;
    this.el['weapon-sub'].textContent = w ? `${w.n} выстр. · ${Math.ceil(w.t)} с · ${WEAPONS[kind].desc}` : 'обычные ядра · ∞';
    this.el['weapon-box'].style.borderColor = w ? hex(PICKUP_COLORS[kind]) : '#888';
    const rel = WEAPONS[kind].reload ?? 2.5;
    const f = reloadLeft > 0 ? 1 - reloadLeft / rel : 1;
    this.el['reload-fill'].style.width = `${Math.max(0, Math.min(1, f)) * 100}%`;
    this.el['reload-fill'].style.background = reloadLeft > 0 ? '#4aa3ff' : '#2ecc71';
    this.el['reload-text'].textContent = reloadLeft > 0 ? `ПЕРЕЗАРЯДКА ${reloadLeft.toFixed(1)}` : 'ПУШКА ГОТОВА';
  }

  power(on, v) {
    this.el['power-box'].classList.toggle('hidden', !on);
    if (on) this.el['power-fill'].style.width = `${v * 100}%`;
  }

  hint(text) {
    if (this.el.hint.textContent !== text) this.el.hint.textContent = text;
  }

  center(html) {
    if (this.el['center-msg'].innerHTML !== html) this.el['center-msg'].innerHTML = html;
  }

  feed(html) {
    const d = document.createElement('div');
    d.innerHTML = html;
    this.el.killfeed.prepend(d);
    while (this.el.killfeed.children.length > 6) this.el.killfeed.lastChild.remove();
    setTimeout(() => d.remove(), 6000);
  }

  name(slot) {
    return `<b style="color:${TEAM_CSS[slot]}">${esc(this.names[slot])}</b>`;
  }

  damage(amount) {
    this.vignette = Math.min(1, this.vignette + amount / 60);
  }

  damageNumber(x, y, v, big) {
    const d = document.createElement('div');
    d.className = 'dmg-num';
    d.textContent = `-${v}`;
    d.style.left = `${x}px`;
    d.style.top = `${y}px`;
    if (big) d.style.fontSize = '30px';
    this.el.hud.appendChild(d);
    setTimeout(() => d.remove(), 1000);
  }

  toggleHelp() {
    this.el.help.classList.toggle('hidden');
  }

  update(dt) {
    this.vignette = Math.max(0, this.vignette - dt * 1.2);
    this.el['damage-vignette'].style.opacity = this.vignette.toFixed(2);
  }
}
