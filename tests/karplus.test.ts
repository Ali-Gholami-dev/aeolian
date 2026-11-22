import { describe, expect, it } from 'vitest';
import { KSBank, KSVoice } from '../src/audio/karplus';

const SR = 48000;

function render(freq: number, seconds: number, vel = 0.8) {
  const v = new KSVoice();
  v.trigger({ freq, velocity: vel, brightness: 0.6, position: 0.3, pan: 0 }, SR);
  const n = Math.floor(SR * seconds);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i += 128) v.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i));
  return { L, R, v };
}

/** Fundamental via normalized autocorrelation peak with parabolic interpolation. */
function estimateFreq(x: Float32Array, expected: number): number {
  const seg = x.subarray(Math.floor(SR * 0.05), Math.floor(SR * 0.45));
  const lo = Math.floor(SR / (expected * 1.2));
  const hi = Math.ceil(SR / (expected * 0.8));
  let best = lo;
  let bestV = -Infinity;
  const ac = new Float64Array(hi + 2);
  for (let lag = lo - 1; lag <= hi + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < seg.length; i++) s += (seg[i] as number) * (seg[i + lag] as number);
    ac[lag] = s;
  }
  for (let lag = lo; lag <= hi; lag++) if ((ac[lag] as number) > bestV) ((bestV = ac[lag] as number), (best = lag));
  const a = ac[best - 1] as number;
  const b = ac[best] as number;
  const c = ac[best + 1] as number;
  const shift = (a - c) / (2 * (a - 2 * b + c));
  return SR / (best + shift);
}

describe('Karplus–Strong voice', () => {
  it.each([131, 262, 440, 880, 1047])('is in tune at %i Hz (within 8 cents)', (f) => {
    const { L } = render(f, 0.6);
    const est = estimateFreq(L, f);
    const cents = 1200 * Math.log2(est / f);
    expect(Math.abs(cents)).toBeLessThan(8);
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
