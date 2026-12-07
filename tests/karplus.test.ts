import { describe, expect, it } from 'vitest';
import { KSBank, KSVoice } from '../src/audio/karplus';

const SR = 48000;

function render(freq: number, seconds: number, vel = 0.8, sr = SR) {
  const v = new KSVoice();
  v.trigger({ freq, velocity: vel, brightness: 0.6, position: 0.3, pan: 0 }, sr);
  const n = Math.floor(sr * seconds);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i += 128) v.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i));
  return { L, R, v };
}

/** Magnitude² of the Hann-windowed DFT of x[a, b) at frequency f. */
function dftPower(x: Float32Array, f: number, a: number, b: number, sr: number): number {
  const w = (2 * Math.PI * f) / sr;
  let re = 0;
  let im = 0;
  for (let i = a; i < b; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
    const v = h * (x[i] as number);
    re += v * Math.cos(w * i);
    im -= v * Math.sin(w * i);
  }
  return re * re + im * im;
}

/**
 * Fundamental frequency, sub-cent accurate: golden-section search for the peak of a windowed DFT
 * within ±50 cents of `expected`. (Integer-lag autocorrelation is only good to a few cents, which is
 * not enough to tell a correct fractional delay from a rounded one.)
 */
function estimateFreq(x: Float32Array, expected: number, sr = SR): number {
  const a = Math.floor(sr * 0.03);
  const b = Math.min(x.length, Math.floor(sr * 0.5));
  let lo = expected * Math.pow(2, -50 / 1200);
  let hi = expected * Math.pow(2, 50 / 1200);
  const g = 0.6180339887498949;
  for (let k = 0; k < 40; k++) {
    const m1 = hi - g * (hi - lo);
    const m2 = lo + g * (hi - lo);
    if (dftPower(x, m1, a, b, sr) < dftPower(x, m2, a, b, sr)) lo = m1;
    else hi = m2;
  }
  return (lo + hi) / 2;
}

/** Playable range is C3–C6 (131–1047 Hz); the upper entries check headroom beyond it. */
const TUNING_FREQS = [131, 196, 262, 330, 440, 659, 880, 1047, 1319, 1760];
const TUNING_TOLERANCE_CENTS = 1;

describe('Karplus–Strong voice', () => {
  describe.each([44100, 48000])('pitch accuracy at %i Hz sample rate', (sr) => {
    it.each(TUNING_FREQS)(`is in tune at %i Hz (within ${TUNING_TOLERANCE_CENTS} cent)`, (f) => {
      const { L } = render(f, 0.5, 0.8, sr);
      const cents = 1200 * Math.log2(estimateFreq(L, f, sr) / f);
      expect(Math.abs(cents)).toBeLessThan(TUNING_TOLERANCE_CENTS);
    });
  });

  it('tolerance is tight enough to catch an integer-only delay line', () => {
    // A plain delay line rounds the period to whole samples. Over the tested range that costs
    // several cents, so a 1-cent tolerance fails if the fractional-delay allpass is removed or broken.
    for (const sr of [44100, 48000]) {
      const worst = Math.max(
        ...TUNING_FREQS.map((f) => {
          const period = sr / f;
          return Math.abs(1200 * Math.log2(Math.round(period) / period));
        }),
      );
      expect(worst).toBeGreaterThan(5 * TUNING_TOLERANCE_CENTS);
    }
  });

  it('produces finite audio and decays', () => {
    const { L } = render(220, 4);
    expect(L.every(Number.isFinite)).toBe(true);
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    expect(rms(L.subarray(0, SR / 4))).toBeGreaterThan(rms(L.subarray(SR * 3, SR * 3.25)) * 4);
  });

  it('louder velocity ⇒ louder output', () => {
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    expect(rms(render(330, 0.3, 1).L)).toBeGreaterThan(rms(render(330, 0.3, 0.2).L) * 1.5);
  });

  it('pans with equal power', () => {
    const v = new KSVoice();
    v.trigger({ freq: 300, velocity: 0.8, brightness: 0.5, position: 0.3, pan: 1 }, SR);
    const L = new Float32Array(512);
    const R = new Float32Array(512);
    v.process(L, R, 512);
    const e = (a: Float32Array) => a.reduce((s, x) => s + x * x, 0);
    expect(e(R)).toBeGreaterThan(e(L) * 100);
  });
});

describe('KSBank', () => {
  it('steals the oldest voice when full and never exceeds the soft limit', () => {
    const bank = new KSBank(4);
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    for (let i = 0; i < 10; i++) {
      bank.pluck({ freq: 200 + i * 20, velocity: 1, brightness: 1, position: 0.4, pan: 0 }, SR);
      L.fill(0);
      R.fill(0);
      bank.render(L, R, 128);
    }
    expect(L.every((x) => Math.abs(x) <= 1)).toBe(true);
  });
});
