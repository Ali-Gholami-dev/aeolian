import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { SCALES } from '../src/core/scales';
import { StringSystem } from '../src/strings/stringSystem';

const mk = () => {
  const s = new StringSystem(SCALES[0]!);
  s.setViewport(Math.hypot(1280, 720));
  return s;
};

describe('StringSystem', () => {
  it('rejects strings that are too short', () => {
    const s = mk();
    expect(s.add({ x: 100, y: 100 }, { x: 110, y: 100 })).toBeNull();
    expect(s.strings.length).toBe(0);
  });

  it('longer strings sound lower', () => {
    const s = mk();
    const long = s.add({ x: 50, y: 300 }, { x: 1100, y: 300 })!;
    const short = s.add({ x: 400, y: 500 }, { x: 560, y: 500 })!;
    expect(long.freq).toBeLessThan(short.freq);
  });

  it('plucks on a crossing, with the right position along the string', () => {
    const s = mk();
    s.add({ x: 100, y: 300 }, { x: 500, y: 300 });
    const ev = s.processFinger('f', { x: 200, y: 340 }, { x: 200, y: 260 }, 1 / 30, 1000);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.u).toBeCloseTo(0.25, 2);
    expect(ev[0]!.string.energy).toBeGreaterThan(0);
  });

  it('does not machine-gun while a finger jitters on the string, and re-arms after leaving', () => {
    const s = mk();
    s.add({ x: 100, y: 300 }, { x: 500, y: 300 });
    let t = 1000;
    let n = s.processFinger('f', { x: 200, y: 340 }, { x: 200, y: 296 }, 1 / 30, (t += 33)).length; // real crossing
    // tracker jitter of a few px, back and forth across the line
    const jitter = [296, 304, 297, 303, 298, 302, 299];
    for (let i = 1; i < jitter.length; i++) {
      n += s.processFinger('f', { x: 200, y: jitter[i - 1]! }, { x: 200, y: jitter[i]! }, 1 / 30, (t += 33)).length;
    }
    expect(n).toBe(1);
    // leave clearly, then cross again → re-armed
    s.processFinger('f', { x: 200, y: 299 }, { x: 200, y: 200 }, 1 / 30, (t += 33));
    expect(s.processFinger('f', { x: 200, y: 200 }, { x: 200, y: 350 }, 1 / 30, (t += 33))).toHaveLength(1);
  });

  it('faster sweeps are louder', () => {
    const s = mk();
    s.add({ x: 100, y: 300 }, { x: 500, y: 300 });
    const slow = s.processFinger('a', { x: 200, y: 305 }, { x: 200, y: 295 }, 0.1, 1000)[0]!;
    const s2 = mk();
    s2.add({ x: 100, y: 300 }, { x: 500, y: 300 });
    const fast = s2.processFinger('a', { x: 200, y: 600 }, { x: 200, y: 0 }, 1 / 60, 1000)[0]!;
    expect(fast.velocity).toBeGreaterThan(slow.velocity);
  });

  it('evicts the oldest string beyond maxStrings (fades, then removed)', () => {
    const s = mk();
    for (let i = 0; i < CONFIG.maxStrings + 2; i++) s.add({ x: 50, y: 50 + i * 40 }, { x: 600, y: 50 + i * 40 });
    for (let i = 0; i < 60; i++) s.update(1 / 30);
    expect(s.strings.length).toBe(CONFIG.maxStrings);
  });

  it('retunes existing strings when the scale changes (stays in key)', () => {
    const s = mk();
    s.add({ x: 50, y: 300 }, { x: 800, y: 300 });
    s.setScale(SCALES[2]!);
    const midi = s.strings[0]!.midi;
    expect(((midi - CONFIG.rootMidi) % 12 + 12) % 12).toSatisfy((x: number) => SCALES[2]!.intervals.includes(x));
  });
});
