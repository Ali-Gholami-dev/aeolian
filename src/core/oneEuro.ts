/**
 * One Euro filter (Casiez, Roussel, Vogel — CHI 2012).
 * Adaptive low-pass: heavy smoothing when the signal is slow (kills landmark jitter),
 * light smoothing when it is fast (keeps latency low for plucking gestures).
 */
const alpha = (cutoff: number, dt: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export class OneEuroFilter {
  private xPrev = 0;
  private dxPrev = 0;
  private tPrev = -1;

  constructor(private readonly p: OneEuroParams) {}

  reset(): void {
    this.tPrev = -1;
  }

  /** @param t timestamp in seconds */
  filter(x: number, t: number): number {
    if (this.tPrev < 0) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = t;
      return x;
    }
    const dt = Math.max(1e-4, t - this.tPrev);
    this.tPrev = t;
    const dx = (x - this.xPrev) / dt;
    const dxHat = this.dxPrev + alpha(this.p.dCutoff, dt) * (dx - this.dxPrev);
    this.dxPrev = dxHat;
    const cutoff = this.p.minCutoff + this.p.beta * Math.abs(dxHat);
    const xHat = this.xPrev + alpha(cutoff, dt) * (x - this.xPrev);
    this.xPrev = xHat;
    return xHat;
  }
}
