import { describe, expect, it } from 'vitest';
import { pointSegment, segmentIntersect } from '../src/core/math';
import { OneEuroFilter } from '../src/core/oneEuro';
import { SCALES, buildLadder, lengthToIndex, midiToFreq } from '../src/core/scales';

describe('segmentIntersect', () => {
  it('finds a crossing and its parameters', () => {
    const r = segmentIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
    expect(r?.t).toBeCloseTo(0.5);
    expect(r?.u).toBeCloseTo(0.5);
  });
  it('returns null for non-crossing and parallel segments', () => {
    expect(segmentIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 2, y: 1 })).toBeNull();
    expect(segmentIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBeNull();
  });
});

describe('pointSegment', () => {
  it('clamps to endpoints', () => {
    expect(pointSegment({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ d: 5, t: 0 });
    expect(pointSegment({ x: 5, y: 2 }, { x: 0, y: 0 }, { x: 10, y: 0 }).d).toBe(2);
  });
});

describe('OneEuroFilter', () => {
  const p = { minCutoff: 1.4, beta: 9, dCutoff: 1 };
  it('attenuates jitter around a still signal', () => {
    const f = new OneEuroFilter(p);
    let raw = 0;
    let out = 0;
    for (let i = 0; i < 200; i++) {
      const noise = (i % 2 ? 1 : -1) * 0.01;
      const y = f.filter(0.5 + noise, i / 30);
      if (i > 30) {
        raw += Math.abs(noise);
        out += Math.abs(y - 0.5);
      }
    }
    expect(out).toBeLessThan(raw * 0.4);
  });
  it('follows fast motion with small lag', () => {
    const f = new OneEuroFilter(p);
    let y = 0;
    for (let i = 0; i <= 30; i++) y = f.filter(i / 30, i / 30); // 1 unit/s ramp
    expect(Math.abs(y - 1)).toBeLessThan(0.08);
  });
});

describe('scales', () => {
  it('builds an ascending ladder ending on the top root', () => {
    const l = buildLadder(SCALES[0]!, 48, 3);
    expect(l[0]).toBe(48);
    expect(l.at(-1)).toBe(84);
    expect([...l].sort((a, b) => a - b)).toEqual(l);
    expect(l.length).toBe(16);
  });
  it('maps long strings to low notes and short to high', () => {
    expect(lengthToIndex(1, 16)).toBe(0);
    expect(lengthToIndex(0, 16)).toBe(15);
  });
  it('holds the current note inside the hysteresis band', () => {
    const base = 1 - 8 / 15; // continuous value lands exactly on step 8
    const idx = lengthToIndex(base, 16);
    expect(idx).toBe(8);
    expect(lengthToIndex(base + 0.3 / 15, 16, idx)).toBe(idx); // 0.3 step away: held
    expect(lengthToIndex(base - 0.3 / 15, 16, idx)).toBe(idx);
    expect(lengthToIndex(base - 1.2 / 15, 16, idx)).toBe(9); // clearly into the neighbour: moves
  });
  it('A4 is 440 Hz', () => expect(midiToFreq(69)).toBeCloseTo(440));
});
