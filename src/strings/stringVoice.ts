import { clamp, type Vec2 } from '../core/math';

const MODES = 6;

/** A placed string with a small modal-vibration model used for the visuals (audio is synthesized separately). */
export class StringVoice {
  readonly amp = new Float32Array(MODES);
  private readonly phase = new Float32Array(MODES);
  private readonly omega = new Float32Array(MODES);
  private readonly gamma = new Float32Array(MODES);
  /** 1 = fully visible, fades to 0 when evicted. */
  alpha = 0;
  dying = false;
  lastPluckAt = -1e9;

  constructor(
    readonly id: number,
    public a: Vec2,
    public b: Vec2,
    readonly midi: number,
    readonly freq: number,
    /** 0 = lowest note, 1 = highest */
    readonly pitchNorm: number,
  ) {
    // Visual (slowed-down) mode frequencies: lower notes visibly swing slower.
    const base = 4.5 + 9 * pitchNorm;
    for (let k = 0; k < MODES; k++) {
      this.omega[k] = 2 * Math.PI * base * (k + 1);
      this.gamma[k] = (1.5 + 1.1 * k) * (1.25 - 0.5 * pitchNorm);
    }
  }

  get length(): number {
    return Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
  }

  get hue(): number {
    return 175 + 150 * this.pitchNorm;
  }

  /** 0..1 visual energy (for glow intensity). */
  get energy(): number {
    let e = 0;
    for (let k = 0; k < MODES; k++) e += (this.amp[k] as number) ** 2;
    return clamp(Math.sqrt(e) / 14, 0, 1);
  }

  /** @param u pluck position 0..1 along the string, @param vel 0..1 */
  pluck(u: number, vel: number, now: number): void {
    const maxPx = Math.min(34, this.length * 0.16) * (0.4 + 0.9 * vel);
    for (let k = 0; k < MODES; k++) {
      this.amp[k] = (this.amp[k] as number) + (maxPx * Math.sin((k + 1) * Math.PI * u)) / Math.pow(k + 1, 1.35);
    }
    this.lastPluckAt = now;
  }

  update(dt: number): void {
    for (let k = 0; k < MODES; k++) {
      this.amp[k] = (this.amp[k] as number) * Math.exp(-(this.gamma[k] as number) * dt);
      this.phase[k] = (this.phase[k] as number) + (this.omega[k] as number) * dt;
    }
    this.alpha = clamp(this.alpha + (this.dying ? -dt * 2.2 : dt * 5), 0, 1);
  }

  /** Perpendicular displacement (px) at u ∈ [0,1]. */
  displacement(u: number): number {
    let d = 0;
    for (let k = 0; k < MODES; k++) {
      d += (this.amp[k] as number) * Math.sin((k + 1) * Math.PI * u) * Math.cos(this.phase[k] as number);
    }
    return d;
  }
}
