// Synthesized sound effects (Web Audio). No audio files to load or license:
// every sound is a few oscillators / filtered noise bursts shaped by envelopes.

const STORAGE_KEY = 'lockstep.volume';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private vol: number;

  constructor() {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    this.vol = Number.isFinite(saved) && localStorage.getItem(STORAGE_KEY) !== null ? saved : 0.6;
    // Browsers only allow audio after a user gesture.
    const unlock = () => {
      this.ensure();
      void this.ctx?.resume();
    };
    window.addEventListener('pointerdown', unlock, { once: false, passive: true });
    window.addEventListener('keydown', unlock, { once: false });
  }

  get volume() {
    return this.vol;
  }

  setVolume(v: number) {
    this.vol = Math.max(0, Math.min(1, v));
    localStorage.setItem(STORAGE_KEY, String(this.vol));
    if (this.master) this.master.gain.value = this.vol;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.vol;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  private ready(): AudioContext | null {
    const c = this.ensure();
    return c && c.state === 'running' && this.vol > 0 ? c : null;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slideTo?: number) {
    const c = this.ready();
    if (!c || !this.master) return;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, freq: number, q: number, gain: number, when = 0, type: BiquadFilterType = 'bandpass') {
    const c = this.ready();
    if (!c || !this.master || !this.noiseBuf) return;
    const t = c.currentTime + when;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  click() {
    this.tone(1800, 0.04, 'square', 0.04);
  }

  hover() {
    this.tone(2400, 0.02, 'sine', 0.015);
  }

  punch(power: number) {
    this.noise(0.09, 2200, 0.8, 0.35 + power * 0.1);
    this.tone(160, 0.12, 'sine', 0.4 + power * 0.1, 0, 70);
  }

  kick(power: number) {
    this.noise(0.16, 900, 0.7, 0.4 + power * 0.1);
    this.tone(95, 0.22, 'sine', 0.55 + power * 0.1, 0, 45);
  }

  bump(power: number) {
    this.noise(0.08, 500, 1, 0.12 + power * 0.15, 0, 'lowpass');
  }

  elimination() {
    this.tone(520, 0.5, 'sawtooth', 0.12, 0, 90);
    this.noise(0.6, 300, 0.5, 0.35, 0.05, 'lowpass');
  }

  lockIn() {
    this.tone(880, 0.07, 'square', 0.06);
    this.tone(1320, 0.09, 'square', 0.06, 0.07);
  }

  tick() {
    this.tone(1000, 0.05, 'sine', 0.05);
  }

  vote(on: boolean) {
    this.tone(on ? 660 : 440, 0.08, 'triangle', 0.08);
  }

  matchStart() {
    [440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.12, i * 0.09));
  }

  roundStart() {
    this.tone(330, 0.12, 'triangle', 0.08);
    this.tone(495, 0.16, 'triangle', 0.08, 0.1);
  }

  resolve() {
    this.noise(0.3, 1200, 0.4, 0.1, 0, 'highpass');
    this.tone(220, 0.25, 'sawtooth', 0.05, 0, 440);
  }

  matchEnd(won: boolean) {
    const notes = won ? [523, 659, 784, 1046] : [392, 330, 262];
    notes.forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.14, i * 0.14));
  }

  coins() {
    [1319, 1568, 2093].forEach((f, i) => this.tone(f, 0.12, 'square', 0.05, i * 0.07));
  }
}
