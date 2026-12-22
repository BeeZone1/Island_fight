// Сенсорное управление для телефонов и планшетов (iOS и Android, Pointer Events).
// Слева — плавающий джойстик, правая часть экрана — обзор свайпом, справа кнопки по ситуации.
import { IS_TOUCH } from './quality.js';

const STICK_R = 55; // радиус хода джойстика в пикселях

export class TouchControls {
  /**
   * @param root контейнер #touch
   * @param h обработчики: look(dx, dy), fireDown(), fireUp(), jump(on), down(on), mount(), zoom(), ghost(), menu(), music()
   */
  constructor(root, h) {
    this.active = IS_TOUCH;
    this.h = h;
    this.move = { x: 0, y: 0 }; // -1..1, y > 0 — вперёд
    this.mode = '';
    if (!this.active) return;
    this.root = root;
    document.body.classList.add('touch');
    root.innerHTML = `
      <div class="t-look"></div>
      <div class="t-stick"><div class="t-base"><div class="t-knob"></div></div></div>
      <div class="t-top">
        <button class="t-btn t-small" data-b="music">🎵</button>
        <button class="t-btn t-small" data-b="ghost">👻</button>
        <button class="t-btn t-small" data-b="menu">☰</button>
      </div>
      <div class="t-right">
        <button class="t-btn t-zoom" data-b="zoom">🔭</button>
        <button class="t-btn t-mount" data-b="mount">🎯</button>
        <button class="t-btn t-down" data-b="down">⤓</button>
        <button class="t-btn t-jump" data-b="jump">⤒</button>
        <button class="t-btn t-fire" data-b="fire">ОГОНЬ</button>
      </div>`;
    this.base = root.querySelector('.t-base');
    this.knob = root.querySelector('.t-knob');
    this.mountBtn = root.querySelector('.t-mount');
    root.classList.add('hidden'); // показываем только в бою (setMode)

    // кнопки
    const act = {
      fire: [() => h.fireDown(), () => h.fireUp()],
      jump: [() => h.jump(true), () => h.jump(false)],
      down: [() => h.down(true), () => h.down(false)],
      mount: [() => h.mount()],
      zoom: [() => h.zoom()],
      ghost: [() => h.ghost()],
      menu: [() => h.menu()],
      music: [() => h.music()],
    };
    for (const el of root.querySelectorAll('[data-b]')) {
      const [down, up] = act[el.dataset.b];
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture?.(e.pointerId);
        el.classList.add('on');
        down?.();
      });
      const release = (e) => {
        if (!el.classList.contains('on')) return;
        e.preventDefault();
        el.classList.remove('on');
        up?.();
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    }

    // джойстик: появляется там, где коснулись левой части экрана
    const stick = root.querySelector('.t-stick');
    let sid = null, ox = 0, oy = 0;
    stick.addEventListener('pointerdown', (e) => {
      if (sid !== null) return;
      e.preventDefault();
      sid = e.pointerId;
      stick.setPointerCapture?.(e.pointerId);
      ox = e.clientX;
      oy = e.clientY;
      this.base.style.left = `${ox}px`;
      this.base.style.top = `${oy}px`;
      this.base.classList.add('on');
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== sid) return;
      let dx = e.clientX - ox;
      let dy = e.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > STICK_R) {
        dx *= STICK_R / d;
        dy *= STICK_R / d;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.move.x = dx / STICK_R;
      this.move.y = -dy / STICK_R;
    });
    const stickEnd = (e) => {
      if (e.pointerId !== sid) return;
      sid = null;
      this.move.x = this.move.y = 0;
      this.knob.style.transform = '';
      this.base.classList.remove('on');
    };
    stick.addEventListener('pointerup', stickEnd);
    stick.addEventListener('pointercancel', stickEnd);

    // обзор / наводка: свайп по остальной части экрана
    const look = root.querySelector('.t-look');
    let lid = null, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => {
      if (lid !== null) return;
      e.preventDefault();
      lid = e.pointerId;
      look.setPointerCapture?.(e.pointerId);
      lx = e.clientX;
      ly = e.clientY;
    });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lid) return;
      h.look(e.clientX - lx, e.clientY - ly);
      lx = e.clientX;
      ly = e.clientY;
    });
    const lookEnd = (e) => e.pointerId === lid && (lid = null);
    look.addEventListener('pointerup', lookEnd);
    look.addEventListener('pointercancel', lookEnd);

    // iOS: не даём странице масштабироваться жестами
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  /** Джойстик отклонён почти до края — бег со спринтом. */
  get sprint() {
    return Math.hypot(this.move.x, this.move.y) > 0.92;
  }

  /** Показывает нужные кнопки: на ногах / за пушкой / дух. */
  setMode({ visible, mounted, canMount, ghost, alive }) {
    if (!this.active) return;
    const key = [visible, mounted, canMount, ghost, alive].map(Number).join('');
    if (key === this.mode) return;
    this.mode = key;
    const r = this.root;
    r.classList.toggle('hidden', !visible);
    const show = (sel, on) => r.querySelector(sel).classList.toggle('hidden', !on);
    const body = alive && !ghost;
    show('.t-fire', body && mounted);
    show('.t-zoom', body && mounted);
    show('.t-jump', (body && !mounted) || ghost);
    show('.t-down', ghost);
    show('.t-mount', body && (mounted || canMount));
    this.mountBtn.textContent = mounted ? '⬇' : '🎯';
    if (!visible) {
      this.move.x = this.move.y = 0;
      for (const b of r.querySelectorAll('.t-btn.on')) b.classList.remove('on');
    }
  }
}

/** Полный экран и горизонтальная ориентация (Android). На iPhone — через «На экран Домой». */
export function enterFullscreen() {
  if (!IS_TOUCH) return;
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req || document.fullscreenElement) return;
  Promise.resolve(req.call(el, { navigationUI: 'hide' }))
    .then(() => screen.orientation?.lock?.('landscape'))
    .catch(() => {});
}
