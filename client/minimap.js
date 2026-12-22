// Мини-карта: рельеф (с воронками) + игроки, сундуки, летящие ядра, своя наводка.
import { ISLANDS, TEAM_CSS, PICKUP_COLORS } from '/shared/config.js';
import { heightAt } from '/shared/terrain.js';

const EXTENT = 380; // метров от центра карты до края мини-карты

export class Minimap {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.W = canvas.width;
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = this.W;
    this.bg = this.base.getContext('2d');
    this.img = this.bg.createImageData(this.W, this.W);
    this.k = this.W / 2 / EXTENT; // пикселей на метр
    this.reset();
  }

  toPx(x, z) {
    return [this.W / 2 + x * this.k, this.W / 2 + z * this.k];
  }

  /** Полностью перерисовать рельеф (начало матча). */
  reset() {
    this.paint(0, 0, this.W - 1, this.W - 1);
  }

  /** Перерисовать рельеф вокруг новой воронки. */
  crater(x, z, r) {
    const [px, pz] = this.toPx(x, z);
    const pr = Math.ceil(r * this.k) + 2;
    this.paint(Math.max(0, Math.floor(px - pr)), Math.max(0, Math.floor(pz - pr)), Math.min(this.W - 1, Math.ceil(px + pr)), Math.min(this.W - 1, Math.ceil(pz + pr)));
  }

  paint(x0, y0, x1, y1) {
    const d = this.img.data;
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const h = heightAt((px - this.W / 2) / this.k, (py - this.W / 2) / this.k);
        let r, g, b;
        if (h < -3) [r, g, b] = [14, 64, 96];
        else if (h < 0) [r, g, b] = [36, 110, 150]; // мелководье и вода в воронках
        else if (h < 1.8) [r, g, b] = [226, 205, 150];
        else if (h > 8) [r, g, b] = [120, 150, 90];
        else [r, g, b] = [86, 150, 60];
        const i = (py * this.W + px) * 4;
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = 255;
      }
    }
    this.bg.putImageData(this.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  /** state: { mySlot, players:[{s,x,z,dead}|null], me:{x,z,ry}|null, aim:{yaw}|null, shells, crates, cam:{x,z,ghost} } */
  draw(st) {
    const g = this.g;
    const W = this.W;
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath();
    g.arc(W / 2, W / 2, W / 2 - 1, 0, Math.PI * 2);
    g.clip();
    g.drawImage(this.base, 0, 0);

    // своя пушка: линия направления выстрела
    if (st.aim) {
      const I = ISLANDS[st.mySlot];
      const [ax, az] = this.toPx(I.x, I.z);
      const L = 260 * this.k;
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.setLineDash([4, 3]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(ax, az);
      g.lineTo(ax + Math.sin(st.aim.yaw) * L, az + Math.cos(st.aim.yaw) * L);
      g.stroke();
      g.setLineDash([]);
    }

    // сундуки
    for (const c of st.crates ?? []) {
      const [x, z] = this.toPx(c.x, c.z);
      g.fillStyle = '#' + PICKUP_COLORS[c.k].toString(16).padStart(6, '0');
      g.strokeStyle = '#000';
      g.lineWidth = 1;
      g.fillRect(x - 3, z - 3, 6, 6);
      g.strokeRect(x - 3, z - 3, 6, 6);
    }

    // летящие ядра (без точек падения — только где они сейчас)
    for (const s of st.shells ?? []) {
      const [x, z] = this.toPx(s.rx, s.rz);
      g.fillStyle = s.o === st.mySlot ? '#ffffff' : '#ff3b3b';
      g.beginPath();
      g.arc(x, z, s.k === 'mega' || s.k === 'drill' ? 3 : 2, 0, Math.PI * 2);
      g.fill();
    }

    // игроки
    for (const p of st.players ?? []) {
      if (!p || p.s === st.mySlot) continue;
      const [x, z] = this.toPx(p.x, p.z);
      g.fillStyle = p.dead ? '#777' : TEAM_CSS[p.s];
      g.strokeStyle = '#fff';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(x, z, 4.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // я — стрелка по направлению взгляда
    if (st.me) {
      const [x, z] = this.toPx(st.me.x, st.me.z);
      const a = st.me.ry;
      const fx = Math.sin(a), fz = Math.cos(a);
      g.fillStyle = TEAM_CSS[st.mySlot];
      g.strokeStyle = '#fff';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x + fx * 8, z + fz * 8);
      g.lineTo(x - fx * 5 + fz * 5, z - fz * 5 - fx * 5);
      g.lineTo(x - fx * 5 - fz * 5, z - fz * 5 + fx * 5);
      g.closePath();
      g.fill();
      g.stroke();
    }

    // дух-наблюдатель
    if (st.cam?.ghost) {
      const [x, z] = this.toPx(st.cam.x, st.cam.z);
      g.strokeStyle = '#e0f7ff';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, z, 5, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }
}
