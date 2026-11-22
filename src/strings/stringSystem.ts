import { CONFIG } from '../config';
import { clamp, pointSegment, segmentIntersect, type Vec2 } from '../core/math';
import { buildLadder, lengthToIndex, midiToFreq, type Scale } from '../core/scales';
import { StringVoice } from './stringVoice';

export interface PluckEvent {
  string: StringVoice;
  /** Position along the string 0..1. */
  u: number;
  velocity: number;
  /** Point in canvas px where the pluck happened. */
  point: Vec2;
}

/**
 * Owns the set of placed strings: pitch mapping, eviction, and pluck detection.
 * Pure logic (no DOM / audio) so it can be unit-tested.
 */
export class StringSystem {
  readonly strings: StringVoice[] = [];
  private nextId = 1;
  private ladder: number[] = [];
  private diag = 1000;
  /** (finger, string) pairs that must move away before they can pluck again. */
  private readonly disarmed = new Set<string>();

  constructor(
    scale: Scale,
    private readonly rootMidi: number = CONFIG.rootMidi,
    private readonly octaves: number = CONFIG.octaves,
  ) {
    this.ladder = buildLadder(scale, rootMidi, octaves);
  }

  setScale(scale: Scale): void {
    this.ladder = buildLadder(scale, this.rootMidi, this.octaves);
    // Re-tune placed strings so the instrument always stays in key.
    for (let i = 0; i < this.strings.length; i++) {
      const s = this.strings[i] as StringVoice;
      this.strings[i] = this.make(s.a, s.b, s);
    }
  }

  setViewport(diagonal: number): void {
    this.diag = Math.max(1, diagonal);
  }

  get ladderSize(): number {
    return this.ladder.length;
  }

  lengthNorm(a: Vec2, b: Vec2): number {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const min = CONFIG.minLengthFrac * this.diag;
    const max = CONFIG.maxLengthFrac * this.diag;
    return clamp((len - min) / (max - min), 0, 1);
  }

  /** Quantized note index for a candidate string; pass the previous index for hysteresis. */
  noteIndex(a: Vec2, b: Vec2, prev?: number): number {
    return lengthToIndex(this.lengthNorm(a, b), this.ladder.length, prev);
  }

  midiAt(index: number): number {
    return this.ladder[clamp(index, 0, this.ladder.length - 1)] as number;
  }

  isValidLength(a: Vec2, b: Vec2): boolean {
    return Math.hypot(b.x - a.x, b.y - a.y) >= CONFIG.minLengthFrac * this.diag;
  }

  private make(a: Vec2, b: Vec2, from?: StringVoice): StringVoice {
    const idx = this.noteIndex(a, b);
    const midi = this.midiAt(idx);
    const s = new StringVoice(from?.id ?? this.nextId++, { ...a }, { ...b }, midi, midiToFreq(midi), idx / (this.ladder.length - 1));
    if (from) {
      s.alpha = from.alpha;
      s.dying = from.dying;
    }
    return s;
  }

  /** Commit a new string. Returns it, or null when too short. */
  add(a: Vec2, b: Vec2): StringVoice | null {
    if (!this.isValidLength(a, b)) return null;
    const s = this.make(a, b);
    this.strings.push(s);
    const alive = this.strings.filter((x) => !x.dying);
    if (alive.length > CONFIG.maxStrings) (alive[0] as StringVoice).dying = true;
    return s;
  }

  clear(): void {
    for (const s of this.strings) s.dying = true;
  }

  update(dt: number): void {
    for (const s of this.strings) s.update(dt);
    for (let i = this.strings.length - 1; i >= 0; i--) {
      const s = this.strings[i] as StringVoice;
      if (s.dying && s.alpha <= 0) {
        this.strings.splice(i, 1);
        for (const k of this.disarmed) if (k.endsWith(`:${s.id}`)) this.disarmed.delete(k);
      }
    }
  }

  /**
   * Feed one pointer/fingertip movement segment. Returns the plucks it caused.
   * A pluck needs a real crossing of the string; afterwards the finger must leave by `rearmPx`
   * before the same string can be plucked again (prevents tracker jitter from machine-gunning notes).
   */
  processFinger(fingerKey: string, prev: Vec2, cur: Vec2, dtSec: number, now: number): PluckEvent[] {
    const events: PluckEvent[] = [];
    const speed = Math.hypot(cur.x - prev.x, cur.y - prev.y) / Math.max(dtSec, 1 / 120);
    const velocity = clamp(0.3 + (speed / (this.diag * 1.6)) * 1.4, 0.3, 1);
    for (const s of this.strings) {
      if (s.dying) continue;
      const key = `${fingerKey}:${s.id}`;
      const { d } = pointSegment(cur, s.a, s.b);
      if (this.disarmed.has(key)) {
        if (d > CONFIG.rearmPx) this.disarmed.delete(key);
        continue;
      }
      const hit = segmentIntersect(prev, cur, s.a, s.b);
      if (!hit) continue;
      if (now - s.lastPluckAt < 35) continue;
      this.disarmed.add(key);
      s.pluck(hit.u, velocity, now);
      events.push({
        string: s,
        u: hit.u,
        velocity,
        point: { x: prev.x + (cur.x - prev.x) * hit.t, y: prev.y + (cur.y - prev.y) * hit.t },
      });
    }
    return events;
  }

  /** Forget re-arm state for a finger that disappeared. */
  releaseFinger(fingerKey: string): void {
    for (const k of this.disarmed) if (k.startsWith(`${fingerKey}:`)) this.disarmed.delete(k);
  }
}
