// Синтезированные звуки через WebAudio — без внешних файлов.
export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    // звук выстрела пушки — из файла (client/sounds/kurlik.mp3)
    fetch('/client/sounds/kurlik.mp3')
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((b) => this.ctx.decodeAudioData(b))
      .then((buf) => (this.shotBuf = buf))
      .catch(() => {}); // нет файла — остаётся синтезированный выстрел
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  vol(dist, ref = 40) {
    return Math.min(1, ref / Math.max(ref, dist));
  }

  noiseBurst({ dur, freq, q = 1, gain, type = 'lowpass', sweepTo, delay = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  tone({ freq, to, dur, gain, type = 'sine', delay = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  cannon(dist) {
    const v = this.vol(dist, 30);
    if (this.shotBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.shotBuf;
      const g = this.ctx.createGain();
      g.gain.value = 1.2 * v;
      src.connect(g).connect(this.master);
      src.start();
      return;
    }
    this.noiseBurst({ dur: 1.2, freq: 900, sweepTo: 80, gain: 1.0 * v });
    this.tone({ freq: 90, to: 30, dur: 0.6, gain: 0.9 * v, type: 'sine' });
  }

  explosion(dist, big = 1) {
    const v = this.vol(dist, 35) * Math.min(1.4, big);
    const delay = Math.min(0.5, dist / 340);
    this.noiseBurst({ dur: 1.6 * Math.sqrt(big), freq: 1400, sweepTo: 60, gain: 1.1 * v, delay });
    this.tone({ freq: 70, to: 25, dur: 0.9, gain: 0.8 * v, delay });
  }

  splash(dist) {
    const v = this.vol(dist, 35);
    this.noiseBurst({ dur: 1.0, freq: 2500, sweepTo: 400, gain: 0.6 * v, type: 'bandpass', q: 0.7, delay: Math.min(0.5, dist / 340) });
  }

  whistle() {
    this.tone({ freq: 1800, to: 500, dur: 1.4, gain: 0.12, type: 'triangle' });
  }

  hit() {
    this.tone({ freq: 220, to: 80, dur: 0.25, gain: 0.5, type: 'square' });
  }

  pickup() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, dur: 0.18, gain: 0.25, type: 'triangle', delay: i * 0.07 }));
  }

  crate() {
    this.tone({ freq: 880, to: 1320, dur: 0.25, gain: 0.15, type: 'sine' });
  }

  click() {
    this.tone({ freq: 400, to: 300, dur: 0.06, gain: 0.15, type: 'square' });
  }

  death() {
    this.tone({ freq: 400, to: 60, dur: 1.0, gain: 0.4, type: 'sawtooth' });
  }

  countdown(last) {
    this.tone({ freq: last ? 880 : 440, dur: last ? 0.5 : 0.15, gain: 0.3, type: 'sine' });
  }
}
