import { CONFIG } from '../config';
import { dist, mid, type Vec2 } from '../core/math';
import { OneEuroFilter } from '../core/oneEuro';

/** MediaPipe landmark indices we use. */
export const LM = { WRIST: 0, THUMB_TIP: 4, INDEX_MCP: 5, INDEX_TIP: 8, MIDDLE_MCP: 9, MIDDLE_TIP: 12, RING_TIP: 16, PINKY_TIP: 20 } as const;
export const FINGERTIPS = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP] as const;

export interface TrackedHand {
  id: number;
  /** 21 landmarks, smoothed, in canvas pixels (already mirrored). */
  lm: Vec2[];
  pinching: boolean;
  /** Midpoint of thumb and index tips, canvas px. */
  pinchPoint: Vec2;
  /** Current and previous fingertip positions (same order as FINGERTIPS); prev is null on first sight. */
  tips: Vec2[];
  prevTips: Vec2[] | null;
  /** True when this frame carried no fresh detection (inside the grace window). */
  stale: boolean;
}

interface Internal {
  id: number;
  filters: OneEuroFilter[];
  normWrist: Vec2;
  lastSeen: number;
  pinching: boolean;
  out: TrackedHand;
}

/**
 * Turns raw per-frame landmarks into stable, smoothed hands with persistent ids and a debounced pinch state.
 * Pure logic — no camera or DOM — so it is unit-testable with synthetic landmarks.
 */
export class GestureEngine {
  private hands: Internal[] = [];
  private nextId = 1;

  /**
   * @param map normalized (already mirrored) → canvas px
   * @param aspect video width / height, to measure distances isotropically
   */
  constructor(private map: (p: Vec2) => Vec2, private aspect: number) {}

  setMapper(map: (p: Vec2) => Vec2, aspect: number): void {
    this.map = map;
    this.aspect = aspect;
  }

  /** Ids of hands that disappeared in the last update (so callers can release per-finger state). */
  lost: number[] = [];

  /** @param raw detected hands, each 21 normalized points. @param tMs timestamp in ms */
  update(raw: Vec2[][], tMs: number): TrackedHand[] {
    this.lost = [];
    const t = tMs / 1000;
    const unmatched = new Set(this.hands.map((h) => h.id));
    const used = new Set<Internal>();
    const result: Internal[] = [];

    // Greedy nearest-wrist matching keeps ids stable while hands cross.
    const candidates = raw
      .filter((lm) => lm.length >= 21)
      .map((lm) => ({ lm, wrist: lm[LM.WRIST] as Vec2 }));
    const pairs: { c: number; h: Internal; d: number }[] = [];
    candidates.forEach((c, ci) => {
      for (const h of this.hands) pairs.push({ c: ci, h, d: dist(c.wrist, h.normWrist) });
    });
    pairs.sort((a, b) => a.d - b.d);
    const assigned = new Map<number, Internal>();
    for (const p of pairs) {
      if (p.d > CONFIG.handMatchDist || assigned.has(p.c) || used.has(p.h)) continue;
      assigned.set(p.c, p.h);
      used.add(p.h);
    }

    candidates.forEach((c, ci) => {
      let h = assigned.get(ci);
      if (!h) {
        h = this.create();
      } else {
        unmatched.delete(h.id);
      }
      this.apply(h, c.lm, t, tMs);
      result.push(h);
    });

    // Grace window for hands that briefly vanished (detector flicker).
    for (const h of this.hands) {
      if (!unmatched.has(h.id)) continue;
      if (tMs - h.lastSeen <= CONFIG.handGraceMs) {
        h.out = { ...h.out, stale: true, prevTips: h.out.tips };
        result.push(h);
      } else {
        this.lost.push(h.id);
      }
    }
    this.hands = result;
    return result.map((h) => h.out);
  }

  private create(): Internal {
    const filters = Array.from({ length: 42 }, () => new OneEuroFilter(CONFIG.filter));
    const h: Internal = {
      id: this.nextId++,
      filters,
      normWrist: { x: 0, y: 0 },
      lastSeen: 0,
      pinching: false,
      out: { id: 0, lm: [], pinching: false, pinchPoint: { x: 0, y: 0 }, tips: [], prevTips: null, stale: false },
    };
    h.out.id = h.id;
    return h;
  }

  private apply(h: Internal, lm: Vec2[], t: number, tMs: number): void {
    const sm: Vec2[] = [];
    for (let i = 0; i < 21; i++) {
      const p = lm[i] as Vec2;
      const x = (h.filters[i * 2] as OneEuroFilter).filter(p.x, t);
      const y = (h.filters[i * 2 + 1] as OneEuroFilter).filter(p.y, t);
      sm.push({ x, y });
    }
    h.normWrist = sm[LM.WRIST] as Vec2;
    h.lastSeen = tMs;

    // Pinch ratio uses the *raw-ish* smoothed landmarks in aspect-corrected space.
    const iso = (p: Vec2): Vec2 => ({ x: p.x * this.aspect, y: p.y });
    const size = dist(iso(sm[LM.WRIST] as Vec2), iso(sm[LM.MIDDLE_MCP] as Vec2));
    const gap = dist(iso(sm[LM.THUMB_TIP] as Vec2), iso(sm[LM.INDEX_TIP] as Vec2));
    const ratio = size > 1e-6 ? gap / size : 1;
    h.pinching = h.pinching ? ratio < CONFIG.pinchOff : ratio < CONFIG.pinchOn;

    const px = sm.map(this.map);
    const prevTips = h.out.tips.length ? h.out.tips : null;
    h.out = {
      id: h.id,
      lm: px,
      pinching: h.pinching,
      pinchPoint: mid(px[LM.THUMB_TIP] as Vec2, px[LM.INDEX_TIP] as Vec2),
      tips: FINGERTIPS.map((i) => px[i] as Vec2),
      prevTips,
      stale: false,
    };
  }
}
