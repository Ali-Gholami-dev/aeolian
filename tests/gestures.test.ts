import { describe, expect, it } from 'vitest';
import { GestureEngine, LM } from '../src/tracking/gestures';
import type { Vec2 } from '../src/core/math';

/** Synthetic hand: wrist→middle-MCP distance 0.2, thumb–index gap controlled. */
function hand(cx: number, cy: number, gap: number): Vec2[] {
  const lm: Vec2[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  lm[LM.WRIST] = { x: cx, y: cy + 0.1 };
  lm[LM.MIDDLE_MCP] = { x: cx, y: cy - 0.1 };
  lm[LM.THUMB_TIP] = { x: cx - gap / 2, y: cy - 0.15 };
  lm[LM.INDEX_TIP] = { x: cx + gap / 2, y: cy - 0.15 };
  return lm;
}

const eng = () => new GestureEngine((p) => ({ x: p.x * 1000, y: p.y * 1000 }), 1);

describe('GestureEngine', () => {
  it('detects pinch with hysteresis (no flicker between on/off thresholds)', () => {
    const g = eng();
    let t = 0;
    const step = (gap: number) => g.update([hand(0.5, 0.5, gap)], (t += 33))[0]!.pinching;
    expect(step(0.15)).toBe(false); // ratio 0.75
    for (let i = 0; i < 5; i++) step(0.04); // ratio 0.2 → pinch
    expect(step(0.04)).toBe(true);
    expect(step(0.07)).toBe(true); // ratio 0.35: between on (0.27) and off (0.42) → stays pinched
    expect(step(0.07)).toBe(true);
    for (let i = 0; i < 20; i++) step(0.15); // release
    expect(step(0.15)).toBe(false);
    expect(step(0.07)).toBe(false); // 0.35 again, but now it stays open
  });

  it('keeps ids stable as two hands move and swap order in the detector output', () => {
    const g = eng();
    let t = 0;
    const a = g.update([hand(0.3, 0.5, 0.2), hand(0.7, 0.5, 0.2)], (t += 33));
    const idsA = a.map((h) => h.id);
    const b = g.update([hand(0.71, 0.5, 0.2), hand(0.31, 0.5, 0.2)], (t += 33)); // reversed order
    const left = b.find((h) => h.lm[LM.WRIST]!.x < 500)!;
    expect(left.id).toBe(idsA[0]);
  });

  it('survives a one-frame detector dropout (grace window) then drops the hand', () => {
    const g = eng();
    let t = 0;
    g.update([hand(0.5, 0.5, 0.04)], (t += 33));
    for (let i = 0; i < 4; i++) g.update([hand(0.5, 0.5, 0.04)], (t += 33));
    const dropped = g.update([], (t += 33));
    expect(dropped).toHaveLength(1);
    expect(dropped[0]!.stale).toBe(true);
    expect(dropped[0]!.pinching).toBe(true);
    g.update([], (t += 200));
    expect(g.lost).toHaveLength(1);
  });

  it('provides previous fingertip positions for crossing detection', () => {
    const g = eng();
    const first = g.update([hand(0.5, 0.5, 0.2)], 33)[0]!;
    expect(first.prevTips).toBeNull();
    const second = g.update([hand(0.52, 0.5, 0.2)], 66)[0]!;
    expect(second.prevTips).toHaveLength(5);
  });
});
