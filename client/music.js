// Фоновая музыка: случайный порядок (запоминается между перезагрузками) и плавные переходы.
// Треки собираются tools/build-music.sh в client/music/ + tracks.json; если их нет — тишина.
const FADE = 3; // секунд на переход между треками
const STATE_KEY = 'if_music_state'; // { bag: [файлы, что ещё не играли в этом круге], last: файл }
const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

/** Перемешивание Фишера–Йетсу. */
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Music {
  constructor() {
    this.tracks = [];
    this.ti = -1;
    this.idx = 0;
    this.started = false;
    this.blocked = false; // браузер не дал начать воспроизведение — повторим при следующем касании
    this.vol = Number(localStorage.getItem('if_music_vol') ?? 0.4);
    this.muted = localStorage.getItem('if_music_mute') === '1';
    this.els = [0, 1].map(() => {
      const e = new Audio();
      e.preload = 'none';
      e.g = 0; // текущая громкость перехода 0..1
      e.target = 0;
      e.silent = false; // сейчас в элементе «заглушка», а не трек
      e.addEventListener('ended', () => !e.silent && e === this.els[this.idx] && this.next());
      return e;
    });
    this.ready = fetch('/client/music/tracks.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        this.tracks = list;
      })
      .catch(() => {});

    // если автозапуск заблокирован (особенно iOS) — пробуем снова при любом касании или клавише
    const retry = () => {
      if (!this.started || !this.blocked) return;
      this.blocked = false;
      this.els[this.idx].play().catch(() => (this.blocked = true));
    };
    for (const ev of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(ev, retry, { passive: true });
  }

  /**
   * Вызывать прямо из обработчика клика/касания. Сначала синхронно «разблокируем» оба
   * аудиоэлемента (iOS разрешает им потом играть без жеста — иначе второй трек для
   * перехода не запустится), и только потом ждём список треков.
   */
  async start() {
    if (this.started) return;
    this.started = true;
    for (const e of this.els) {
      e.silent = true;
      e.volume = 0;
      e.src = SILENCE;
      e.play()
        .then(() => e.silent && e.pause()) // если за это время уже запустили трек — не трогаем
        .catch(() => (this.blocked = true));
    }
    await this.ready;
    if (this.tracks.length) this.next();
  }

  /**
   * Следующий трек — случайный. «Мешок» из всех треков перемешивается заново, когда пустеет,
   * и хранится в localStorage: перезагрузка страницы не начинает круг сначала, а первый трек
   * нового круга никогда не совпадает с последним сыгранным (в том числе в прошлый визит).
   */
  pick() {
    const files = this.tracks.map((t) => t.file);
    if (files.length === 1) return 0;
    let st = {};
    try {
      st = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
    } catch {}
    let bag = (st.bag ?? []).filter((f) => files.includes(f));
    if (!bag.length) {
      bag = shuffle([...files]);
      if (bag[bag.length - 1] === st.last) {
        const j = Math.floor(Math.random() * (bag.length - 1));
        [bag[j], bag[bag.length - 1]] = [bag[bag.length - 1], bag[j]];
      }
    }
    const file = bag.pop();
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({ bag, last: file }));
    } catch {}
    return files.indexOf(file);
  }

  next() {
    if (!this.tracks.length) return;
    this.ti = this.pick();
    const prev = this.els[this.idx];
    this.idx ^= 1;
    const e = this.els[this.idx];
    e.silent = false;
    e.src = `/client/music/${this.tracks[this.ti].file}`;
    e.g = 0;
    e.target = 1;
    e.play().catch(() => (this.blocked = true));
    prev.target = 0;
    console.info('[музыка]', this.tracks[this.ti].title);
  }

  setVolume(v) {
    this.vol = Math.min(1, Math.max(0, v));
    localStorage.setItem('if_music_vol', String(this.vol));
  }

  toggleMute(force) {
    this.muted = force ?? !this.muted;
    localStorage.setItem('if_music_mute', this.muted ? '1' : '0');
    return this.muted;
  }

  update(dt) {
    if (!this.started) return;
    const cur = this.els[this.idx];
    // за FADE секунд до конца трека начинаем переход к следующему
    if (!cur.silent && cur.duration && cur.target === 1 && cur.currentTime > cur.duration - FADE) this.next();
    for (const e of this.els) {
      const step = dt / FADE;
      e.g += Math.max(-step, Math.min(step, e.target - e.g));
      e.volume = Math.max(0, Math.min(1, e.g * this.vol * (this.muted ? 0 : 1)));
      if (e.target === 0 && e.g <= 0 && !e.paused && !e.silent) e.pause();
    }
  }
}
