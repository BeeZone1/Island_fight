// Фоновая музыка: перемешанный плейлист из client/music/tracks.json с плавными переходами.
// Треки собираются tools/build-music.sh; если их нет — музыка просто молчит.
const FADE = 3; // секунд на переход между треками

export class Music {
  constructor() {
    this.tracks = [];
    this.ti = -1;
    this.idx = 0;
    this.started = false;
    this.vol = Number(localStorage.getItem('if_music_vol') ?? 0.4);
    this.muted = localStorage.getItem('if_music_mute') === '1';
    this.els = [0, 1].map(() => {
      const e = new Audio();
      e.preload = 'none';
      e.g = 0; // текущая громкость перехода 0..1
      e.target = 0;
      e.addEventListener('ended', () => e === this.els[this.idx] && this.next());
      return e;
    });
    this.ready = fetch('/client/music/tracks.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        this.tracks = list;
      })
      .catch(() => {});
  }

  /** Вызывать из обработчика клика: браузеры не дают играть звук без действия пользователя. */
  async start() {
    if (this.started) return;
    this.started = true;
    await this.ready;
    if (this.tracks.length) this.next();
  }

  /**
   * Следующий трек — случайный: «мешок» из всех треков, перемешанный по Фишеру–Йетсу.
   * Когда мешок пуст, перемешиваем заново; один и тот же трек два раза подряд не играет.
   */
  pick() {
    const n = this.tracks.length;
    if (n === 1) return 0;
    if (!this.bag?.length) {
      this.bag = [...Array(n).keys()];
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
      if (this.bag[this.bag.length - 1] === this.ti) this.bag.unshift(this.bag.pop()); // не повторять стык
    }
    return this.bag.pop();
  }

  next() {
    if (!this.tracks.length) return;
    this.ti = this.pick();
    const prev = this.els[this.idx];
    this.idx ^= 1;
    const e = this.els[this.idx];
    e.src = `/client/music/${this.tracks[this.ti].file}`;
    e.g = 0;
    e.target = 1;
    e.play().catch(() => {});
    prev.target = 0;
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
    if (cur.duration && cur.target === 1 && cur.currentTime > cur.duration - FADE) this.next();
    for (const e of this.els) {
      const step = dt / FADE;
      e.g += Math.max(-step, Math.min(step, e.target - e.g));
      e.volume = Math.max(0, Math.min(1, e.g * this.vol * (this.muted ? 0 : 1)));
      if (e.target === 0 && e.g <= 0 && !e.paused) e.pause();
    }
  }
}
