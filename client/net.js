// WebSocket-клиент + буфер снапшотов для интерполяции.
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.snaps = [];
    this.offset = null; // локальное время − серверное (сек)
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      this.ws = new WebSocket(`${proto}://${location.host}`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('Не удалось подключиться к серверу'));
      this.ws.onclose = () => this.emit('close', {});
      this.ws.onmessage = (e) => {
        let m;
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        if (m.type === 'state') this.pushSnap(m);
        this.emit(m.type, m);
      };
    });
  }

  on(type, fn) {
    this.handlers[type] = fn;
  }

  emit(type, m) {
    this.handlers[type]?.(m);
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  reset() {
    this.snaps = [];
    this.offset = null;
  }

  pushSnap(s) {
    const local = performance.now() / 1000;
    const o = local - s.t;
    // берём минимальную задержку, медленно «забываем» её, чтобы пережить дрейф часов
    if (this.offset == null || o < this.offset) this.offset = o;
    else this.offset += (o - this.offset) * 0.02;
    this.snaps.push(s);
    if (this.snaps.length > 40) this.snaps.shift();
  }

  latest() {
    return this.snaps[this.snaps.length - 1];
  }

  serverNow() {
    return this.offset == null ? 0 : performance.now() / 1000 - this.offset;
  }

  /** Два снапшота вокруг момента t и коэффициент интерполяции. */
  sample(t) {
    const s = this.snaps;
    if (!s.length) return null;
    if (t <= s[0].t) return { a: s[0], b: s[0], f: 0 };
    for (let i = s.length - 1; i > 0; i--) {
      if (s[i - 1].t <= t) {
        const a = s[i - 1];
        const b = s[i];
        return { a, b, f: b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 1 };
      }
    }
    const l = s[s.length - 1];
    return { a: l, b: l, f: 1 };
  }
}
