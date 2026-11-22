/**
 * Extended Karplus–Strong plucked-string synthesis (Jaffe & Smith, 1983).
 *
 *   excitation → [ delay N ] → [ 2-point average lowpass ] → [ 1st-order allpass (fractional delay) ] → loss ─┐
 *                    ▲                                                                                      │
 *                    └──────────────────────────────────────────────────────────────────────────────────────┘
 *
 * The averager reads y[i-N] and y[i-N+1], i.e. it is centred at N - 0.5 samples. With the allpass adding d
 * samples, the loop delay is N - 0.5 + d = sampleRate / freq, so the pitch is accurate to a few cents
 * instead of being quantized to integer delay lengths.
 * Pure TypeScript, no Web Audio dependencies → runs in the AudioWorklet and in unit tests.
 */

export interface PluckParams {
  freq: number;
  /** 0..1 pluck strength (also scales loudness). */
  velocity: number;
  /** 0..1 spectral brightness of the excitation. */
  brightness: number;
  /** 0..1 position along the string (comb-filters the excitation like a real pluck position). */
  position: number;
  /** -1..1 stereo position. */
  pan: number;
}

const MAX_DELAY = 4096;

export class KSVoice {
  private readonly buf = new Float32Array(MAX_DELAY);
  private n = 2;
  private idx = 0;
  private apA = 0;
  private apX = 0;
  private apY = 0;
  private rho = 0.999;
  private gainL = 0.5;
  private gainR = 0.5;
  private rng = 0x9e3779b9;
  active = false;
  /** Samples since trigger, used for voice stealing. */
  age = 0;

  private rand(): number {
    // xorshift32 → [-1, 1)
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return (this.rng / 0x80000000) - 1;
  }

  trigger(p: PluckParams, sampleRate: number): void {
    const period = sampleRate / p.freq;
    const n = Math.max(2, Math.min(MAX_DELAY - 1, Math.floor(period)));
    const d = period + 0.5 - n; // in [0.5, 1.5): the range where a 1st-order allpass is well-behaved
    this.n = n;
    this.apA = (1 - d) / (1 + d);
    this.apX = 0;
    this.apY = 0;
    this.idx = 0;

    // Loss per pass chosen so the T60 is ~2.6 s for mid notes, longer for low, shorter for high.
    const t60 = Math.max(0.5, 3.4 - 0.9 * Math.log2(p.freq / 130.8));
    this.rho = Math.pow(0.001, 1 / (p.freq * t60));

    // Excitation: noise burst, lowpassed according to brightness, with a pluck-position comb.
    const c = 0.12 + 0.88 * p.brightness * (0.5 + 0.5 * p.velocity);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += c * (this.rand() - lp);
      this.buf[i] = lp;
    }
    const k = Math.max(1, Math.round(p.position * n));
    for (let i = n - 1; i >= 0; i--) this.buf[i] = (this.buf[i] ?? 0) - (this.buf[(i - k + n) % n] ?? 0) * 0.9;
    // normalize RMS then apply velocity-dependent amplitude
    let e = 0;
    for (let i = 0; i < n; i++) e += (this.buf[i] ?? 0) ** 2;
    const norm = e > 0 ? (0.35 * (0.25 + 0.75 * p.velocity ** 1.3)) / Math.sqrt(e / n) : 0;
    for (let i = 0; i < n; i++) this.buf[i] = (this.buf[i] ?? 0) * norm;

    const ang = ((p.pan + 1) * Math.PI) / 4; // equal-power
    this.gainL = Math.cos(ang);
    this.gainR = Math.sin(ang);
    this.age = 0;
    this.active = true;
  }

  /** Adds this voice into the stereo output buffers over [0, len). */
  process(outL: Float32Array, outR: Float32Array, len: number): void {
    if (!this.active) return;
    const { buf, n, rho, apA } = this;
    let idx = this.idx;
    let apX = this.apX;
    let apY = this.apY;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const x0 = buf[idx] as number;
      const x1 = buf[idx + 1 === n ? 0 : idx + 1] as number;
      const avg = 0.5 * (x0 + x1) * rho;
      const y = apA * avg + apX - apA * apY;
      apX = avg;
      apY = y;
      buf[idx] = y;
      idx = idx + 1 === n ? 0 : idx + 1;
      outL[i] = (outL[i] as number) + x0 * this.gainL;
      outR[i] = (outR[i] as number) + x0 * this.gainR;
      const a = Math.abs(x0);
      if (a > peak) peak = a;
    }
    this.idx = idx;
    this.apX = apX;
    this.apY = apY;
    this.age += len;
    if (peak < 1e-5 && this.age > 2048) this.active = false;
  }
}

/** Fixed polyphony with oldest-voice stealing. */
export class KSBank {
  private readonly voices: KSVoice[];

  constructor(size = 24) {
    this.voices = Array.from({ length: size }, () => new KSVoice());
  }

  pluck(p: PluckParams, sampleRate: number): void {
    let v = this.voices.find((x) => !x.active);
    if (!v) v = this.voices.reduce((a, b) => (b.age > a.age ? b : a));
    v.trigger(p, sampleRate);
  }

  clear(): void {
    for (const v of this.voices) v.active = false;
  }

  /** Renders `len` samples into freshly zeroed-by-caller buffers; applies a soft limiter. */
  render(outL: Float32Array, outR: Float32Array, len: number): void {
    for (const v of this.voices) v.process(outL, outR, len);
    for (let i = 0; i < len; i++) {
      outL[i] = Math.tanh(outL[i] as number);
      outR[i] = Math.tanh(outR[i] as number);
    }
  }
}
